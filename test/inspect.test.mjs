import test from 'node:test';
import assert from 'node:assert/strict';
import { typeOf, outline } from '../core/inspect.mjs';

test('typeOf classifies JSON values', () => {
  assert.equal(typeOf(null), 'null');
  assert.equal(typeOf([]), 'array');
  assert.equal(typeOf({}), 'object');
  assert.equal(typeOf(1), 'number');
  assert.equal(typeOf('s'), 'string');
  assert.equal(typeOf(true), 'boolean');
});

test('outline: object keys with nested types, depth-limited', () => {
  const doc = { server: { host: 'api', port: 8080 }, tags: ['a', 'b'], n: 1, ok: true };
  const o = outline(doc, 2);
  assert.equal(o.type, 'object');
  assert.equal(o.keyCount, 4);
  assert.equal(o.keys.server.type, 'object');
  assert.equal(o.keys.server.keys.host.type, 'string');
  assert.equal(o.keys.tags.type, 'array');
  assert.equal(o.keys.tags.length, 2);
  assert.equal(o.keys.tags.item.type, 'string');
  assert.equal(o.keys.n.type, 'number');
});

test('outline: depth 0 collapses to types only', () => {
  assert.deepEqual(outline({ a: { b: 1 } }, 0), { type: 'object' });
});

test('outline: maxKeys caps the key map and reports the real count', () => {
  const doc = Object.fromEntries(Array.from({ length: 100 }, (_, i) => ['k' + i, i]));
  const o = outline(doc, 1, 10);
  assert.equal(o.keyCount, 100);
  assert.equal(Object.keys(o.keys).length, 10);
});

test('outline: empty array and null', () => {
  assert.deepEqual(outline([], 2), { type: 'array', length: 0, item: null });
  assert.deepEqual(outline(null, 2), { type: 'null' });
});
