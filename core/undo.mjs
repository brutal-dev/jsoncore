// JSONCore — per-file undo stack (pure logic; storage I/O lives in server.js).
// Repeated json_patch calls push entries; json_undo pops the most recent one, so
// successive undos walk back through the patch history (most recent first).
// The stack is capped to bound storage growth; legacy single-entry values
// (pre-stack deploys) are migrated by normalizeStack.

export const MAX_UNDO_DEPTH = 10;

// Accepts: undefined/null (no history), legacy single entry object, or an array.
// Always returns a fresh array (never mutates the input).
export function normalizeStack(value) {
  if (!value) return [];
  return Array.isArray(value) ? value.slice() : [value];
}

// Push an entry, enforcing the depth cap (oldest entries dropped first).
export function pushUndo(stack, entry) {
  const next = [...stack, entry];
  return next.length > MAX_UNDO_DEPTH ? next.slice(next.length - MAX_UNDO_DEPTH) : next;
}

// Pop the most recent entry. Returns null for an empty stack, otherwise
// { entry, stack } where `stack` is the remaining history (fresh array).
export function popUndo(stack) {
  if (!stack || stack.length === 0) return null;
  const rest = stack.slice();
  const entry = rest.pop();
  return { entry, stack: rest };
}
