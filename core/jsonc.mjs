// JSONCore MVP — comment-aware JSON parser (JSONC subset) with source spans.
// Accepts: // line comments, /* */ block comments (between tokens), trailing commas.
// Also tolerates a leading BOM. NOT supported (clear errors): single-quoted strings,
// unquoted keys, NaN/Infinity, other JSON5 features.
// Returns { value, spans, memberSpans }:
//   spans       Map<canonicalPointer, {start, end}>   — span of every JSON value in the text
//   memberSpans Map<canonicalPointer, {start, end}>   — object members: key quote → value end
// Pointers are canonical RFC 6901 (escapeToken applied), so surgical edits can key off them.

import { escapeToken } from './patch.mjs';

export class JsoncError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'JsoncError';
    this.details = details;
  }
}

function lineCol(text, pos) {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < pos; i++) {
    if (text.charCodeAt(i) === 10) { line++; lineStart = i + 1; }
  }
  return { line, column: pos - lineStart + 1 };
}

const NUM_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

export function parseJsonc(text, filename = '<input>') {
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  let pos = 0;
  const spans = new Map();
  const memberSpans = new Map();

  const at = (msg, p = pos) => {
    const { line, column } = lineCol(text, p);
    throw new JsoncError(`invalid JSONC in ${filename}: ${msg} (line ${line}, column ${column})`, { position: p, line, column });
  };
  const matches = (lit) => {
    if (!text.startsWith(lit, pos)) return false;
    const after = text[pos + lit.length];
    return !(after >= 'a' && after <= 'z') && !(after >= 'A' && after <= 'Z') && !(after >= '0' && after <= '9') && after !== '_';
  };

  function skipTrivia() {
    for (;;) {
      while (pos < text.length && /\s/.test(text[pos])) pos++;
      if (text.startsWith('//', pos)) {
        const nl = text.indexOf('\n', pos);
        pos = nl === -1 ? text.length : nl + 1;
        continue;
      }
      if (text.startsWith('/*', pos)) {
        const end = text.indexOf('*/', pos + 2);
        if (end === -1) at('unterminated block comment', pos);
        pos = end + 2;
        continue;
      }
      return;
    }
  }

  function parseStringRaw() {
    if (text[pos] !== '"') at('expected a string');
    pos++;
    let out = '';
    while (pos < text.length) {
      const c = text[pos];
      if (c === '"') { pos++; return out; }
      if (c === '\\') {
        const e = text[pos + 1];
        pos += 2;
        if (e === '"') out += '"';
        else if (e === '\\') out += '\\';
        else if (e === '/') out += '/';
        else if (e === 'b') out += '\b';
        else if (e === 'f') out += '\f';
        else if (e === 'n') out += '\n';
        else if (e === 'r') out += '\r';
        else if (e === 't') out += '\t';
        else if (e === 'u') {
          const hex = text.slice(pos, pos + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) at('invalid \\u escape', pos - 2);
          const cp = parseInt(hex, 16);
          pos += 4;
          // combine surrogate pairs (\uD83D\uDE00 → one code point)
          if (cp >= 0xD800 && cp <= 0xDBFF && text[pos] === '\\' && text[pos + 1] === 'u') {
            const hex2 = text.slice(pos + 2, pos + 6);
            if (/^[0-9a-fA-F]{4}$/.test(hex2)) {
              const cp2 = parseInt(hex2, 16);
              if (cp2 >= 0xDC00 && cp2 <= 0xDFFF) {
                out += String.fromCodePoint(((cp - 0xD800) * 0x400) + (cp2 - 0xDC00) + 0x10000);
                pos += 6;
                continue;
              }
            }
          }
          out += String.fromCodePoint(cp);
        } else at(`invalid escape \\${e ?? ''}`, pos - 2);
        continue;
      }
      if (c < ' ') at('control character in string', pos);
      out += c;
      pos++;
    }
    at('unterminated string');
  }

  function parseNumber() {
    NUM_RE.lastIndex = pos;
    const m = NUM_RE.exec(text);
    if (!m || m.index !== pos) at('invalid number');
    pos = NUM_RE.lastIndex;
    return Number(m[0]);
  }

  function parseObject(path) {
    pos++; // '{'
    const obj = {};
    for (;;) {
      skipTrivia();
      if (pos >= text.length) at('unterminated object');
      if (text[pos] === '}') { pos++; return obj; }
      if (text[pos] !== '"') {
        if (text[pos] === "'") at('single-quoted strings are not supported (JSON5 feature)');
        if (/[A-Za-z_$]/.test(text[pos])) at('unquoted keys are not supported (JSON5 feature)');
        at(`expected a string key, got ${JSON.stringify(text[pos])}`);
      }
      const keyStart = pos;
      const key = parseStringRaw();
      skipTrivia();
      if (text[pos] !== ':') at('expected ":" after object key');
      pos++;
      const childPtr = path + '/' + escapeToken(key);
      obj[key] = parseValue(childPtr);
      memberSpans.set(childPtr, { start: keyStart, end: spans.get(childPtr).end });
      skipTrivia();
      if (text[pos] === ',') { pos++; continue; }
      if (text[pos] === '}') { pos++; return obj; }
      at('expected "," or "}"');
    }
  }

  function parseArray(path) {
    pos++; // '['
    const arr = [];
    for (;;) {
      skipTrivia();
      if (pos >= text.length) at('unterminated array');
      if (text[pos] === ']') { pos++; return arr; }
      arr.push(parseValue(path + '/' + arr.length));
      skipTrivia();
      if (text[pos] === ',') { pos++; continue; }
      if (text[pos] === ']') { pos++; return arr; }
      at('expected "," or "]"');
    }
  }

  function parseValue(path) {
    skipTrivia();
    if (pos >= text.length) at('unexpected end of input');
    const start = pos;
    const c = text[pos];
    let value;
    if (c === '{') value = parseObject(path);
    else if (c === '[') value = parseArray(path);
    else if (c === '"') value = parseStringRaw();
    else if (matches('true')) { pos += 4; value = true; }
    else if (matches('false')) { pos += 5; value = false; }
    else if (matches('null')) { pos += 4; value = null; }
    else if (c === '-' || (c >= '0' && c <= '9')) value = parseNumber();
    else if (c === "'") at('single-quoted strings are not supported (JSON5 feature)');
    else at(`unexpected character ${JSON.stringify(c)}`);
    spans.set(path, { start, end: pos });
    return value;
  }

  const value = parseValue('');
  skipTrivia();
  if (pos < text.length) at('unexpected trailing content');
  return { value, spans, memberSpans };
}