// JSONCore MVP — file store: strict JSON parsing with precise errors, format detection
// (indent + trailing newline), atomic save with single-generation backup.

import fs from 'node:fs';
import path from 'node:path';
import { parseJsonc } from './jsonc.mjs';

export class StoreError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'StoreError';
    this.details = details;
  }
}

// Strict JSON scanner: finds the exact offset of the first syntax error, independent of
// the runtime's JSON.parse message format (V8 dropped "position N" in newer versions).
// Returns { message, position, line, column } or null when the text is well-formed.
export function findParseError(text) {
  const n = text.length;
  let i = 0;
  const loc = (pos) => {
    const upto = text.slice(0, pos);
    const line = upto.split('\n').length;
    const lastNl = upto.lastIndexOf('\n');
    return { position: pos, line, column: pos - lastNl };
  };
  const fail = (message, pos = i) => {
    const err = new Error(message);
    Object.assign(err, loc(pos));
    throw err;
  };
  const skipWs = () => { while (i < n && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i++; };
  const digit = (c) => c >= '0' && c <= '9';

  function parseString() {
    i++; // opening quote
    for (;;) {
      if (i >= n) fail('unterminated string');
      const c = text[i];
      if (c === '"') { i++; return; }
      if (c === '\\') {
        i++;
        const e = text[i];
        if (e === undefined) fail('unterminated escape sequence');
        if (e === 'u') {
          i++;
          const hex = text.slice(i, i + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('invalid unicode escape');
          i += 4;
        } else if (e === undefined || !'"\\/bfnrt'.includes(e)) {
          fail('invalid escape sequence');
        } else i++;
        continue;
      }
      if (c < ' ') fail('unescaped control character in string');
      i++;
    }
  }
  function parseNumber() {
    if (text[i] === '-') i++;
    if (text[i] === '0') i++;
    else if (text[i] !== undefined && digit(text[i])) { while (i < n && digit(text[i])) i++; }
    else fail('invalid number');
    if (text[i] === '.') {
      i++;
      if (!digit(text[i])) fail('invalid number: digit expected after "."');
      while (i < n && digit(text[i])) i++;
    }
    if (text[i] === 'e' || text[i] === 'E') {
      i++;
      if (text[i] === '+' || text[i] === '-') i++;
      if (!digit(text[i])) fail('invalid number: digit expected in exponent');
      while (i < n && digit(text[i])) i++;
    }
  }
  function parseObject() {
    i++; // {
    skipWs();
    if (text[i] === '}') { i++; return; }
    for (;;) {
      skipWs();
      if (text[i] !== '"') fail('string key expected');
      parseString();
      skipWs();
      if (text[i] !== ':') fail("':' expected after key");
      i++;
      parseValue();
      skipWs();
      if (text[i] === ',') { i++; continue; }
      if (text[i] === '}') { i++; return; }
      fail("',' or '}' expected in object");
    }
  }
  function parseArray() {
    i++; // [
    skipWs();
    if (text[i] === ']') { i++; return; }
    for (;;) {
      parseValue();
      skipWs();
      if (text[i] === ',') { i++; continue; }
      if (text[i] === ']') { i++; return; }
      fail("',' or ']' expected in array");
    }
  }
  function expectLiteral(lit) {
    if (text.startsWith(lit, i)) i += lit.length;
    else fail('invalid literal, expected "' + lit + '"');
  }
  function parseValue() {
    skipWs();
    const c = text[i];
    if (c === '{') return parseObject();
    if (c === '[') return parseArray();
    if (c === '"') return parseString();
    if (text.startsWith('true', i)) return expectLiteral('true');
    if (text.startsWith('false', i)) return expectLiteral('false');
    if (text.startsWith('null', i)) return expectLiteral('null');
    if (c === '-' || digit(c)) return parseNumber();
    fail(c === undefined ? 'unexpected end of input' : 'unexpected token ' + JSON.stringify(c));
  }

  try {
    parseValue();
    skipWs();
    if (i < n) fail('unexpected trailing data');
    return null;
  } catch (e) {
    if (e instanceof RangeError) return undefined; // scanner overflow: signal "unknown", caller falls back
    if (typeof e.position === 'number') return { message: e.message, position: e.position, line: e.line, column: e.column };
    throw e;
  }
}

export function parseStrict(text, filename = '<input>') {
  // Tolerate a leading BOM (common in Windows-saved JSON). Positions are relative to the
  // BOM-stripped text; the BOM is NOT re-emitted on a later write.
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  let located = null;
  try {
    located = findParseError(text);
  } catch {
    located = undefined; // scanner itself failed; fall back to JSON.parse message only
  }
  if (located) {
    throw new StoreError(
      `invalid JSON in ${filename}: ${located.message} (line ${located.line}, column ${located.column})`,
      located,
    );
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    // scanner said OK but the engine disagrees (or scanner overflowed): best-effort location
    const m = String(e.message).match(/position (\d+)/);
    const details = m ? { position: Number(m[1]) } : {};
    if (details.position != null) {
      const upto = text.slice(0, details.position);
      details.line = upto.split('\n').length;
      details.column = details.position - upto.lastIndexOf('\n');
    }
    throw new StoreError(`invalid JSON in ${filename}: ${e.message}`, details);
  }
}

export function detectFormat(text) {
  const defaultFormat = { indent: '  ', trailingNewline: true };
  if (!text) return defaultFormat;
  let indent = '  ';
  for (const raw of text.split('\n')) {
    const m = raw.match(/^[ \t]+/);
    if (m) {
      const ws = m[0];
      indent = ws.includes('\t') ? '\t' : ' '.repeat(Math.min(ws.length, 4));
      break;
    }
  }
  return { indent, trailingNewline: text.endsWith('\n') };
}

export function serialize(value, format = { indent: '  ', trailingNewline: true }) {
  let text = JSON.stringify(value, null, format.indent);
  if (format.trailingNewline) text += '\n';
  return text;
}

export function backupPathFor(filePath) {
  return filePath + '.jsoncore.bak';
}

export function loadJsonFile(filePath) {
  let text;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (e) {
    throw new StoreError(`cannot read ${filePath}: ${e.message}`, { cause: e.code });
  }
  // Strip a leading BOM ONCE, here: keeps `text`, the JSONC spans and parseStrict in
  // agreement (surgical edits splice offsets against `text`). The BOM is not re-emitted
  // on a later write; the backup file still holds the original bytes.
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  let value;
  let jsonc = false;
  let spans = null;
  let memberSpans = null;
  try {
    value = parseStrict(text, filePath); // plain JSON fast path (no spans needed)
  } catch {
    // not plain JSON — try JSONC (comments / trailing commas). Throws JsoncError with
    // line/column when the file is genuinely invalid (better message than plain JSON's).
    const parsed = parseJsonc(text, filePath);
    value = parsed.value;
    spans = parsed.spans;
    memberSpans = parsed.memberSpans;
    jsonc = true;
  }
  return { value, text, format: detectFormat(text), bytes: Buffer.byteLength(text), jsonc, spans, memberSpans };
}

// Atomic write of raw text with optional single-generation backup (shared by
// saveJsonFile and saveTextFile). Returns { backup, bytes }.
function writeAtomicText(filePath, text, backup) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  let didBackup = false;
  if (backup && fs.existsSync(filePath)) {
    fs.copyFileSync(filePath, backupPathFor(filePath));
    didBackup = true;
  }
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  try {
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeSync(fd, text);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, filePath);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* best effort */ }
    throw new StoreError(`atomic write failed for ${filePath}: ${e.message}`);
  }
  return { backup: didBackup ? backupPathFor(filePath) : null, bytes: Buffer.byteLength(text) };
}

export function saveJsonFile(filePath, value, { backup = true, format = null } = {}) {
  let fmt = format;
  if (!fmt) {
    fmt = fs.existsSync(filePath) ? detectFormat(fs.readFileSync(filePath, 'utf8')) : { indent: '  ', trailingNewline: true };
  }
  return writeAtomicText(filePath, serialize(value, fmt), backup);
}

// Raw-text write (surgical JSONC edits): same atomicity + backup contract.
export function saveTextFile(filePath, text, { backup = true } = {}) {
  return writeAtomicText(filePath, text, backup);
}
