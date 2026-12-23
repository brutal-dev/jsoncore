// JSONCore improved (sandbox) — read-only predicate query over JSON arrays.
// Improvement #1 (inspiração: patchloom doc_query). Sem escrita: consulta o valor já
// carregado pelo engine; gramática mínima de predicado "campo op valor".

import { valueAt, deepEqual } from './patch.mjs';

export class QueryError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'QueryError';
    this.details = details;
  }
}

const OPS = ['!=', '>=', '<=', '=', '>', '<'];
const NUM_RE = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;

// "name=foo" | "port>8000" | "env!=prod" -> { field, op, value } | null
export function parsePredicate(where) {
  if (where === undefined || where === null || where === '') return null;
  if (typeof where !== 'string') throw new QueryError('where must be a string predicate like "field=value"');
  for (const op of OPS) {
    const i = where.indexOf(op);
    if (i <= 0) continue;
    const field = where.slice(0, i).trim();
    const raw = where.slice(i + op.length).trim();
    if (!field) throw new QueryError(`predicate "${where}" has an empty field`);
    let value;
    if (NUM_RE.test(raw)) value = Number(raw);
    else if (raw === 'true') value = true;
    else if (raw === 'false') value = false;
    else if (raw === 'null') value = null;
    else value = raw;
    return { field, op, value };
  }
  throw new QueryError(`predicate "${where}" has no operator (= != > >= < <=)`);
}

function compare(itemValue, predValue, op) {
  const bothNumbers = typeof itemValue === 'number' && typeof predValue === 'number';
  const bothStrings = typeof itemValue === 'string' && typeof predValue === 'string';
  switch (op) {
    case '=': return deepEqual(itemValue, predValue) || (bothNumbers && itemValue === predValue);
    case '!=': return !deepEqual(itemValue, predValue);
    case '>': case '>=': case '<': case '<=': {
      if (bothNumbers) {
        if (op === '>') return itemValue > predValue;
        if (op === '>=') return itemValue >= predValue;
        if (op === '<') return itemValue < predValue;
        return itemValue <= predValue;
      }
      if (bothStrings) {
        if (op === '>') return itemValue > predValue;
        if (op === '>=') return itemValue >= predValue;
        if (op === '<') return itemValue < predValue;
        return itemValue <= predValue;
      }
      return false; // tipos incomparáveis: sem match (fail-closed)
    }
    default: return false;
  }
}

export function matchItem(item, pred) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  if (!Object.prototype.hasOwnProperty.call(item, pred.field)) return false;
  return compare(item[pred.field], pred.value, pred.op);
}

function project(item, fields) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
  const out = {};
  for (const f of fields) if (Object.prototype.hasOwnProperty.call(item, f)) out[f] = item[f];
  return out;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 1000;

// Consulta array em `pointer`; filtra por predicado; projeta campos; trunca em limit.
export function queryArray(value, { pointer, where, fields, limit } = {}) {
  if (typeof pointer !== 'string' || pointer === '') throw new QueryError('pointer is required (RFC 6901)');
  let target;
  try {
    target = valueAt(value, pointer, { repair: false, needLast: true });
  } catch (e) {
    throw new QueryError(`pointer "${pointer}" not found: ${e.message}`, { pointer });
  }
  if (!Array.isArray(target)) throw new QueryError(`target at "${pointer}" is not an array`, { pointer });
  const pred = parsePredicate(where);
  let items = pred ? target.filter((it) => matchItem(it, pred)) : target.slice();
  const total = items.length;
  let lim = DEFAULT_LIMIT;
  if (limit !== undefined && limit !== null) {
    if (typeof limit !== 'number' || limit <= 0) throw new QueryError('limit must be a positive number');
    lim = Math.min(Math.floor(limit), MAX_LIMIT);
  }
  const truncated = total > lim;
  items = items.slice(0, lim);
  if (typeof fields === 'string' && fields !== '') {
    const list = fields.split(',').map((f) => f.trim()).filter(Boolean);
    if (!list.length) throw new QueryError('fields has no valid entries');
    items = items.map((it) => project(it, list));
  }
  return { total, returned: items.length, truncated, items };
}
