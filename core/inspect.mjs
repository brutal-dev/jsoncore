// JSONCore MVP — document outline helpers for json_inspect (cheap navigation of large files).

export function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

// Structural outline up to maxDepth: objects → key map, arrays → length + first-item outline.
// Scalars collapse to their type, keeping the outline compact for big documents.
export function outline(value, maxDepth = 2, maxKeys = 60) {
  if (maxDepth <= 0) return { type: typeOf(value) };
  if (Array.isArray(value)) {
    return { type: 'array', length: value.length, item: value.length ? outline(value[0], maxDepth - 1) : null };
  }
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value);
    const out = { type: 'object', keyCount: keys.length, keys: {} };
    for (const k of keys.slice(0, maxKeys)) out.keys[k] = outline(value[k], maxDepth - 1);
    return out;
  }
  return { type: typeOf(value) };
}
