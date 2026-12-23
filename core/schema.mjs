// JSONCore MVP — minimal JSON Schema validator (draft 2020-12 subset), zero dependencies.
// Supported: type (unions, integer/null), const, enum, properties, required,
// additionalProperties (bool|schema), items (schema), minItems/maxItems, minLength/maxLength,
// pattern, minimum/maximum/exclusive*, multipleOf, anyOf/allOf/oneOf/not,
// local $ref ("#/..."), unevaluatedProperties (bool).
// Annotation-like keywords ($schema, title, description, default, examples, $id, $defs, format)
// are ignored. $ref: same-document pointers ("#/...", "#") AND local file refs (relative to the
// schema base dir, optional "#/pointer"; e.g. "./common.json#/definitions/x"). File-ref boundaries:
// no URLs/absolute paths (SSRF), no traversal outside baseDir, size cap (maxRefBytes, default 1MB),
// circular file chains rejected (same-document recursion via "#/..." still works), per-run cache.
// Limitations: remote $ref and tuple items raise a clear SchemaError; siblings of $ref are not
// evaluated (pure $ref schemas only).

import fs from 'node:fs';
import path from 'node:path';
import { deepEqual, escapeToken } from './patch.mjs';
import { loadJsonFile } from './store.mjs';

export class SchemaError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'SchemaError';
    this.details = details;
  }
}

const MAX_ERRORS = 20;
const MAX_REF_BYTES = 1024 * 1024; // cap por arquivo referenciado via $ref (1 MB)

function typeOfValue(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v; // string | boolean | object
}

function typeMatches(value, expected) {
  const t = typeOfValue(value);
  if (expected === 'integer') return t === 'integer';
  if (expected === 'number') return t === 'number' || t === 'integer'; // integer satisfies number
  return t === expected;
}

// Walks a JSON Pointer ("#/..." ou "#") em `root`. Lança SchemaError quando não resolvível.
function resolveLocalPointer(pointer, root, refForError) {
  if (pointer === '' || pointer === '#') return root;
  if (!pointer.startsWith('#/')) {
    throw new SchemaError(`unsupported $ref fragment: ${String(refForError)}`);
  }
  let cur = root;
  for (const raw of pointer.slice(2).split('/')) {
    const tok = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (cur === null || typeof cur !== 'object' || !(tok in cur)) {
      throw new SchemaError(`unresolvable $ref: ${String(refForError)}`);
    }
    cur = cur[tok];
  }
  return cur;
}

// Resolve um $ref dentro do ctx da validação. Retorna { schema } (mesmo documento) ou
// { schema, file } (arquivo local — o chain de ciclos é gerido pelo chamador, que empilha
// `file` antes de recursar e desempilha ao voltar).
function resolveRef(ref, ctx) {
  if (typeof ref !== 'string' || ref === '') {
    throw new SchemaError(`$ref must be a non-empty string: ${String(ref)}`);
  }
  // mesmo documento: "#/..." ou "#"
  if (ref.startsWith('#')) {
    return { schema: resolveLocalPointer(ref, ctx.root, ref) };
  }
  // URLs / schemes (http:, urn:, C:\ drive letter, ...) → fronteira SSRF: rejeita
  if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) {
    throw new SchemaError(`remote/absolute $ref rejected (${ref}) — only relative local file refs are supported (SSRF/traversal boundary)`);
  }
  const baseDir = ctx.baseDir;
  if (!baseDir) {
    throw new SchemaError(`$ref to file "${ref}" requires a base directory (schema_path); inline schemas cannot use file refs`);
  }
  const hashIdx = ref.indexOf('#');
  const filePart = hashIdx === -1 ? ref : ref.slice(0, hashIdx);
  const pointer = hashIdx === -1 ? '' : ref.slice(hashIdx);
  if (filePart === '') {
    throw new SchemaError(`$ref "${ref}" has an empty file part`);
  }
  const abs = path.resolve(baseDir, filePart);
  const rel = path.relative(baseDir, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new SchemaError(`$ref "${ref}" escapes the schema base directory (${baseDir}) — rejected (traversal boundary)`);
  }
  let st;
  try { st = fs.statSync(abs); } catch { throw new SchemaError(`$ref file not found: ${abs} (ref "${ref}")`); }
  if (!st.isFile()) throw new SchemaError(`$ref target is not a file: ${abs}`);
  const maxBytes = typeof ctx.maxRefBytes === 'number' && ctx.maxRefBytes > 0 ? ctx.maxRefBytes : MAX_REF_BYTES;
  if (st.size > maxBytes) {
    throw new SchemaError(`$ref file too large (${st.size} > ${maxBytes} bytes): ${abs}`);
  }
  if (ctx.refChain.includes(abs)) {
    throw new SchemaError(`circular $ref detected: ${[...ctx.refChain, abs].join(' -> ')}`);
  }
  let parsed = ctx.fileCache.get(abs);
  if (parsed === undefined) {
    parsed = loadJsonFile(abs).value; // JSON puro e JSONC (comentários/trailing commas)
    ctx.fileCache.set(abs, parsed);
  }
  const target = pointer ? resolveLocalPointer(pointer, parsed, ref) : parsed;
  return { schema: target, file: abs };
}

function addError(ctx, path, message) {
  if (ctx.errors.length < MAX_ERRORS) {
    ctx.errors.push({ path: path === '' ? '#' : '#' + path, message });
  }
}

// Validate one branch in shadow mode: errors are collected separately so failed
// branches (anyOf/oneOf/not/allOf retries) never pollute the parent's error list.
function tryBranch(value, schema, path, ctx) {
  // shadow compartilha baseDir/maxRefBytes/refChain/fileCache POR REFERÊNCIA (estado de
  // resolução de $ref atravessa branches de anyOf/oneOf/allOf/not).
  const shadow = { root: ctx.root, errors: [], baseDir: ctx.baseDir, maxRefBytes: ctx.maxRefBytes, refChain: ctx.refChain, fileCache: ctx.fileCache };
  const evals = [];
  checkNode(value, schema, path, shadow, evals);
  return { ok: shadow.errors.length === 0, errors: shadow.errors, evals };
}

// opts: { baseDir?: string (dir base para $ref de arquivo — dir do schema_path),
//         maxRefBytes?: number (cap por arquivo referenciado; default 1MB) }
export function validateSchema(value, schema, opts = {}) {
  if (schema === undefined || schema === null) throw new SchemaError('schema is required');
  const ctx = {
    root: schema,
    errors: [],
    baseDir: typeof opts.baseDir === 'string' && opts.baseDir !== '' ? opts.baseDir : null,
    maxRefBytes: typeof opts.maxRefBytes === 'number' && opts.maxRefBytes > 0 ? opts.maxRefBytes : null,
    refChain: [],          // arquivos em $ref ativos (guarda de ciclo) — compartilhado por branches
    fileCache: new Map(),  // abs path → schema parseado (por execução) — compartilhado por branches
  };
  checkNode(value, schema, '', ctx, []);
  return { valid: ctx.errors.length === 0, errors: ctx.errors };
}

function checkNode(value, schema, path, ctx, evals) {
  if (schema === true || schema === undefined) return;
  if (schema === false) { addError(ctx, path, 'schema is false — no value is valid'); return; }
  if (typeof schema !== 'object' || Array.isArray(schema)) {
    throw new SchemaError('schema must be an object or boolean');
  }

  if (typeof schema.$ref === 'string') {
    // in-place applicator: evaluated annotations flow through to the same node level
    const resolved = resolveRef(schema.$ref, ctx);
    // guarda estreita: "#"/pointer que resolve para o PRÓPRIO schema seria recursão infinita
    // (caso degenerado introduzido pelo suporte a "#"; erros claros em vez de stack overflow)
    if (resolved.schema === schema) {
      throw new SchemaError(`circular self-$ref: "${schema.$ref}" resolves to the schema itself`);
    }
    if (resolved.file) {
      // guarda de ciclo: arquivo entra na chain ativa durante a subtree e sai ao voltar
      ctx.refChain.push(resolved.file);
      try {
        checkNode(value, resolved.schema, path, ctx, evals);
      } finally {
        ctx.refChain.pop();
      }
    } else {
      checkNode(value, resolved.schema, path, ctx, evals);
    }
    return;
  }

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => typeMatches(value, t))) {
      addError(ctx, path, `expected type ${types.join(' | ')}, got ${typeOfValue(value)}`);
      return;
    }
  }
  if ('const' in schema && !deepEqual(value, schema.const)) {
    addError(ctx, path, `expected const ${JSON.stringify(schema.const)}, got ${JSON.stringify(value)}`);
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((v) => deepEqual(value, v))) {
    addError(ctx, path, `value ${JSON.stringify(value)} is not in the enum`);
  }

  const t = typeOfValue(value);

  if (t === 'object') {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) {
          addError(ctx, path, `missing required property "${key}"`);
        }
      }
    }
    const props = schema.properties && typeof schema.properties === 'object' && !Array.isArray(schema.properties)
      ? schema.properties : null;
    if (props) {
      for (const [key, sub] of Object.entries(props)) {
        if (Object.prototype.hasOwnProperty.call(value, key)) {
          checkNode(value[key], sub, `${path}/${escapeToken(key)}`, ctx, []); // child evals do NOT leak upward
          evals.push(key);
        }
      }
    }
    if (schema.additionalProperties !== undefined && props) {
      for (const key of Object.keys(value)) {
        if (!Object.prototype.hasOwnProperty.call(props, key)) {
          if (schema.additionalProperties === false) {
            addError(ctx, `${path}/${escapeToken(key)}`, `additional property "${key}" is not allowed`);
          } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
            checkNode(value[key], schema.additionalProperties, `${path}/${escapeToken(key)}`, ctx, []);
          }
        }
      }
    }
  }

  if (t === 'array') {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      addError(ctx, path, `array has ${value.length} item(s), minimum is ${schema.minItems}`);
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      addError(ctx, path, `array has ${value.length} item(s), maximum is ${schema.maxItems}`);
    }
    if (schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items)) {
      for (let i = 0; i < value.length; i++) {
        checkNode(value[i], schema.items, `${path}/${i}`, ctx, []);
      }
    } else if (Array.isArray(schema.items)) {
      throw new SchemaError('tuple items (array of schemas) are unsupported — known limitation');
    }
  }

  if (t === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
      addError(ctx, path, `string length ${value.length} < minLength ${schema.minLength}`);
    }
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
      addError(ctx, path, `string length ${value.length} > maxLength ${schema.maxLength}`);
    }
    if (typeof schema.pattern === 'string') {
      try {
        if (!new RegExp(schema.pattern).test(value)) addError(ctx, path, `string does not match pattern ${schema.pattern}`);
      } catch {
        addError(ctx, path, 'schema pattern is not a valid regex');
      }
    }
  }

  if (t === 'number' || t === 'integer') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) addError(ctx, path, `value ${value} < minimum ${schema.minimum}`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) addError(ctx, path, `value ${value} > maximum ${schema.maximum}`);
    if (typeof schema.exclusiveMinimum === 'number' && value <= schema.exclusiveMinimum) addError(ctx, path, `value ${value} <= exclusiveMinimum ${schema.exclusiveMinimum}`);
    if (typeof schema.exclusiveMaximum === 'number' && value >= schema.exclusiveMaximum) addError(ctx, path, `value ${value} >= exclusiveMaximum ${schema.exclusiveMaximum}`);
    if (typeof schema.multipleOf === 'number' && schema.multipleOf > 0) {
      const q = value / schema.multipleOf;
      if (Math.abs(q - Math.round(q)) > 1e-9) addError(ctx, path, `value ${value} is not a multiple of ${schema.multipleOf}`);
    }
  }

  // in-place applicators: branch evals merge upward only when the branch succeeds
  if (Array.isArray(schema.allOf)) {
    const collected = [];
    let allOk = true;
    for (const sub of schema.allOf) {
      const r = tryBranch(value, sub, path, ctx);
      if (r.ok) collected.push(...r.evals);
      else { allOk = false; for (const e of r.errors) { if (ctx.errors.length < MAX_ERRORS) ctx.errors.push(e); } }
    }
    if (allOk) evals.push(...collected);
  }
  if (Array.isArray(schema.anyOf)) {
    let matched = false;
    const failMsgs = [];
    for (const sub of schema.anyOf) {
      const r = tryBranch(value, sub, path, ctx);
      if (r.ok) { evals.push(...r.evals); matched = true; break; }
      failMsgs.push(r.errors.length ? r.errors[0].message : 'mismatch');
    }
    if (!matched) addError(ctx, path, `value matches no anyOf branch (${failMsgs.slice(0, 3).join('; ')})`);
  }
  if (Array.isArray(schema.oneOf)) {
    let passes = 0;
    const passEvals = [];
    for (const sub of schema.oneOf) {
      const r = tryBranch(value, sub, path, ctx);
      if (r.ok) { passes++; passEvals.push(...r.evals); }
    }
    if (passes === 1) evals.push(...passEvals);
    else if (passes === 0) addError(ctx, path, 'value matches no oneOf branch');
    else addError(ctx, path, `value matches ${passes} oneOf branches (exactly 1 required)`);
  }
  if (schema.not !== undefined) {
    const r = tryBranch(value, schema.not, path, ctx);
    if (r.ok) addError(ctx, path, 'value must NOT match the "not" schema');
  }

  if (schema.unevaluatedProperties === false && t === 'object') {
    const evaluated = new Set(evals);
    for (const key of Object.keys(value)) {
      if (!evaluated.has(key)) {
        addError(ctx, `${path}/${escapeToken(key)}`, `unevaluated property "${key}" is not allowed`);
      }
    }
  }
}
