import test from 'node:test';
import assert from 'node:assert/strict';
import { parseJsonc } from '../core/jsonc.mjs';
import { applySurgical } from '../core/surgical.mjs';
import { PatchError } from '../core/patch.mjs';

const surg = (text, ops, opts) => applySurgical(text, ops, parseJsonc(text), opts);
const reparsed = (text) => parseJsonc(text).value;

test('replace: splices the value, comments elsewhere preserved byte for byte', () => {
  const text = '{\n  // top comment\n  "name": "old", // inline\n  "count": 1\n}';
  const r = surg(text, [{ op: 'replace', path: '/name', value: 'new' }]);
  assert.deepEqual(r.value, { name: 'new', count: 1 });
  assert.deepEqual(reparsed(r.text), r.value); // result is valid JSONC
  assert.ok(r.text.includes('// top comment'));
  assert.ok(r.text.includes('// inline'));
  assert.ok(!r.text.includes('"old"'));
});

test('remove last member: comma BEFORE is cleaned, trailing comment survives', () => {
  const text = '{\n  "a": 1,\n  "b": 2 // note\n}';
  const r = surg(text, [{ op: 'remove', path: '/b' }]);
  assert.deepEqual(r.value, { a: 1 });
  assert.deepEqual(reparsed(r.text), r.value);
  assert.ok(r.text.includes('// note'));
  assert.equal(r.text, '{\n  "a": 1 // note\n}');
});

test('remove middle member: comma AFTER is cleaned', () => {
  const text = '{\n  "a": 1,\n  "b": 2,\n  "c": 3\n}';
  const r = surg(text, [{ op: 'remove', path: '/b' }]);
  assert.deepEqual(r.value, { a: 1, c: 3 });
  assert.equal(r.text, '{\n  "a": 1,\n  "c": 3\n}');
});

test('remove array item with comma cleanup', () => {
  const text = '[\n  1,\n  2,\n  3\n]';
  const r = surg(text, [{ op: 'remove', path: '/1' }]);
  assert.deepEqual(r.value, [1, 3]);
  assert.equal(r.text, '[\n  1,\n  3\n]');
});

test('add new key: multiline layout, correct indent, existing content untouched', () => {
  const text = '{\n  "a": 1\n}';
  const r = surg(text, [{ op: 'add', path: '/b', value: 2 }]);
  assert.deepEqual(r.value, { a: 1, b: 2 });
  assert.equal(r.text, '{\n  "a": 1,\n  "b": 2\n}');
});

test('add new key with existing trailing comma: old comma replaced, no double comma', () => {
  const text = '{\n  "a": 1,\n}';
  const r = surg(text, [{ op: 'add', path: '/b', value: 2 }]);
  assert.deepEqual(r.value, { a: 1, b: 2 });
  assert.equal(r.text, '{\n  "a": 1,\n  "b": 2\n}');
});

test('add key to empty multiline object: layout matches', () => {
  const text = '{\n}';
  const r = surg(text, [{ op: 'add', path: '/a', value: { x: 1 } }]);
  assert.deepEqual(r.value, { a: { x: 1 } });
  assert.equal(r.text, '{\n  "a": {\n    "x": 1\n  }\n}');
});

test('add on existing key = replace (RFC 6902), comment preserved', () => {
  const text = '{\n  "a": 1 // keep\n}';
  const r = surg(text, [{ op: 'add', path: '/a', value: 9 }]);
  assert.deepEqual(r.value, { a: 9 });
  assert.ok(r.text.includes('// keep'));
  assert.ok(r.text.includes('"a": 9'));
});

test('add after a multiline last member', () => {
  const text = '{\n  "a": {\n    "x": 1\n  }\n}';
  const r = surg(text, [{ op: 'add', path: '/b', value: 2 }]);
  assert.deepEqual(r.value, { a: { x: 1 }, b: 2 });
  assert.equal(r.text, '{\n  "a": {\n    "x": 1\n  },\n  "b": 2\n}');
});

test('array: insert at index, append with "-", append at index==length, empty arrays', () => {
  const base = '[\n  1,\n  2\n]';
  const r0 = surg(base, [{ op: 'add', path: '/0', value: 0 }]);
  assert.deepEqual(r0.value, [0, 1, 2]);
  assert.equal(r0.text, '[\n  0,\n  1,\n  2\n]');

  const rDash = surg(base, [{ op: 'add', path: '/-', value: 3 }]);
  assert.deepEqual(rDash.value, [1, 2, 3]);
  assert.equal(rDash.text, '[\n  1,\n  2,\n  3\n]');

  const rLen = surg('[\n  1\n]', [{ op: 'add', path: '/1', value: 2 }]);
  assert.deepEqual(rLen.value, [1, 2]);

  const rTrail = surg('[\n  1,\n  2,\n]', [{ op: 'add', path: '/-', value: 3 }]);
  assert.deepEqual(rTrail.value, [1, 2, 3]);
  assert.equal(rTrail.text, '[\n  1,\n  2,\n  3\n]');

  const rEmpty = surg('[]', [{ op: 'add', path: '/-', value: 1 }]);
  assert.deepEqual(rEmpty.value, [1]);
  const rEmptyMl = surg('[\n]', [{ op: 'add', path: '/-', value: 1 }]);
  assert.equal(rEmptyMl.text, '[\n  1\n]');
});

test('array index out of range throws like the value engine', () => {
  assert.throws(
    () => surg('[1, 2]', [{ op: 'add', path: '/5', value: 3 }]),
    (e) => { assert.ok(e instanceof PatchError); assert.match(e.message, /index out of range: 5/); return true; },
  );
});

test('move: value relocated, source removed, unrelated comments preserved', () => {
  const text = '{\n  // meta\n  "a": 1,\n  "b": 2\n}';
  const r = surg(text, [{ op: 'move', from: '/a', path: '/c' }]);
  assert.deepEqual(r.value, { b: 2, c: 1 });
  assert.deepEqual(reparsed(r.text), r.value);
  assert.ok(r.text.includes('// meta'));
  assert.ok(!/"a"/.test(r.text));
});

test('copy: source kept, duplicate created', () => {
  const text = '{\n  "a": 1\n}';
  const r = surg(text, [{ op: 'copy', from: '/a', path: '/c' }]);
  assert.deepEqual(r.value, { a: 1, c: 1 });
});

test('test op: passes without touching text; fails with precise message', () => {
  const text = '{\n  "a": 1 // x\n}';
  const r = surg(text, [{ op: 'test', path: '/a', value: 1 }]);
  assert.equal(r.text, text);
  assert.throws(
    () => surg(text, [{ op: 'test', path: '/a', value: 99 }]),
    (e) => { assert.ok(e instanceof PatchError); assert.match(e.message, /test failed: got 1/); return true; },
  );
});

test('escape repair: unescaped "/" in pointer resolves against JSONC source', () => {
  const text = '{\n  "ui/path": 1\n}';
  const r = surg(text, [{ op: 'replace', path: '/ui/path', value: 2 }]);
  assert.equal(r.repairs, 1);
  assert.deepEqual(r.value, { 'ui/path': 2 });
  assert.ok(r.text.includes('"ui/path": 2'));
});

test('compound multi-op sequence stays consistent (re-parse between ops)', () => {
  const text = '{\n  "a": 1,\n  "b": 2,\n  "c": 3\n}';
  const r = surg(text, [
    { op: 'replace', path: '/a', value: 9 },
    { op: 'add', path: '/d', value: 4 },
    { op: 'remove', path: '/b' },
  ]);
  assert.deepEqual(r.value, { a: 9, c: 3, d: 4 });
  assert.deepEqual(reparsed(r.text), r.value);
  assert.equal(r.text, '{\n  "a": 9,\n  "c": 3,\n  "d": 4\n}');
});

test('root replace rewrites the whole document', () => {
  const r = surg('{"old": true}', [{ op: 'replace', path: '', value: { x: [1] } }]);
  assert.deepEqual(r.value, { x: [1] });
  assert.equal(r.text, '{"x":[1]}\n'); // single-line source → compact insert + trailing newline
});

test('single-line document: compact insertions', () => {
  const r = surg('{"a": 1}', [{ op: 'add', path: '/b', value: 2 }]);
  assert.deepEqual(r.value, { a: 1, b: 2 });
  assert.equal(r.text, '{"a": 1, "b": 2}');
});

test('failing op aborts the sequence (no partial result returned)', () => {
  const text = '{\n  "a": 1\n}';
  assert.throws(
    () => surg(text, [{ op: 'replace', path: '/a', value: 2 }, { op: 'remove', path: '/nope' }]),
    (e) => { assert.ok(e instanceof PatchError); assert.match(e.message, /op 1/); return true; },
  );
  assert.equal(text, '{\n  "a": 1\n}'); // caller's text untouched
});

test('replace nested object value: re-indented at the value column', () => {
  const text = '{\n  "cfg": {\n    "x": 1\n  }\n}';
  const r = surg(text, [{ op: 'replace', path: '/cfg', value: { y: 2 } }]);
  assert.deepEqual(r.value, { cfg: { y: 2 } });
  assert.equal(r.text, '{\n  "cfg": {\n    "y": 2\n  }\n}');
});

// ---- incremental engine regression guards (span maintenance without re-parse) ----

test('incremental: array re-key after remove lets later ops target shifted items', () => {
  const text = '[\n  1,\n  2,\n  3\n]';
  const r = surg(text, [
    { op: 'remove', path: '/0' },
    { op: 'replace', path: '/0', value: 9 },
    { op: 'add', path: '/-', value: 4 },
  ]);
  assert.deepEqual(r.value, [9, 3, 4]);
  assert.equal(r.text, '[\n  9,\n  3,\n  4\n]');
});

test('incremental: target inside a freshly added object member', () => {
  const text = '{\n  "a": 1\n}';
  const r = surg(text, [
    { op: 'add', path: '/cfg', value: { x: 1 } },
    { op: 'replace', path: '/cfg/x', value: 2 },
    { op: 'add', path: '/cfg/y', value: [3] },
  ]);
  assert.deepEqual(r.value, { a: 1, cfg: { x: 2, y: [3] } });
  assert.deepEqual(reparsed(r.text), r.value);
});

test('incremental: insert at index 0 shifts all siblings and pointers', () => {
  const text = '[10, 20, 30]';
  const r = surg(text, [
    { op: 'add', path: '/0', value: 5 },
    { op: 'replace', path: '/3', value: 31 },
  ]);
  assert.deepEqual(r.value, [5, 10, 20, 31]);
  assert.equal(r.text, '[5, 10, 20, 31]');
});

test('incremental: nested arrays re-key through descendants', () => {
  const text = '{\n  "m": [\n    [1, 2],\n    [3, 4]\n  ]\n}';
  const r = surg(text, [
    { op: 'remove', path: '/m/0' },
    { op: 'replace', path: '/m/0/1', value: 9 },
  ]);
  assert.deepEqual(r.value, { m: [[3, 9]] });
  assert.deepEqual(reparsed(r.text), r.value);
});