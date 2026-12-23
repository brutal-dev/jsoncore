import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_UNDO_DEPTH, normalizeStack, pushUndo, popUndo } from '../core/undo.mjs';

test('normalizeStack: null/undefined → []; legacy single entry → wrapped; array → copy', () => {
  assert.deepEqual(normalizeStack(null), []);
  assert.deepEqual(normalizeStack(undefined), []);
  const legacy = { mode: 'text', text: '{"a":1}' };
  assert.deepEqual(normalizeStack(legacy), [legacy]);
  const arr = [{ mode: 'ops', ops: [] }, { mode: 'text', text: 'x' }];
  const out = normalizeStack(arr);
  assert.deepEqual(out, arr);
  assert.notEqual(out, arr); // fresh array — caller's input never mutated
});

test('pushUndo: appends and enforces the depth cap (oldest dropped)', () => {
  let stack = [];
  for (let i = 0; i < MAX_UNDO_DEPTH + 3; i++) stack = pushUndo(stack, { i });
  assert.equal(stack.length, MAX_UNDO_DEPTH);
  assert.equal(stack[0].i, 3); // first 3 dropped
  assert.equal(stack[MAX_UNDO_DEPTH - 1].i, MAX_UNDO_DEPTH + 2); // newest kept
});

test('pushUndo does not mutate the input stack', () => {
  const base = [{ i: 0 }];
  const next = pushUndo(base, { i: 1 });
  assert.equal(base.length, 1);
  assert.equal(next.length, 2);
});

test('popUndo: most recent first; empty → null; remainder is a fresh array', () => {
  const stack = [{ i: 0 }, { i: 1 }, { i: 2 }];
  const r = popUndo(stack);
  assert.equal(r.entry.i, 2);
  assert.deepEqual(r.stack, [{ i: 0 }, { i: 1 }]);
  assert.notEqual(r.stack, stack);
  assert.deepEqual(popUndo([]), null);
  assert.deepEqual(popUndo(null), null);
});

test('undo walk-back: successive pops restore patches in reverse order', () => {
  // simulates three json_patch calls then three json_undo calls
  let stack = [];
  const texts = ['{"a":1}', '{"a":2}', '{"a":3}'];
  for (const t of texts) stack = pushUndo(stack, { mode: 'text', text: t });
  const restored = [];
  while (stack.length) {
    const { entry, stack: rest } = popUndo(stack);
    restored.push(entry.text);
    stack = rest;
  }
  assert.deepEqual(restored, ['{"a":3}', '{"a":2}', '{"a":1}']); // reverse order
});
