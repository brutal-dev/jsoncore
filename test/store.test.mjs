import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseStrict, detectFormat, serialize, loadJsonFile, saveJsonFile, saveTextFile, backupPathFor, StoreError } from '../core/store.mjs';
import { JsoncError } from '../core/jsonc.mjs';
import { applySurgical } from '../core/surgical.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jsoncore-store-'));
const fp = (name) => path.join(tmp, name);

test('parseStrict: valid JSON returns the value', () => {
  assert.deepEqual(parseStrict('{"a": [1, 2]}'), { a: [1, 2] });
});

test('parseStrict/loadJsonFile: leading BOM is tolerated (Windows-saved JSON)', () => {
  assert.deepEqual(parseStrict('\uFEFF{"a": 1}'), { a: 1 });
  const bf = fp('bom.json');
  fs.writeFileSync(bf, '\uFEFF{"a": 1}\n');
  const loaded = loadJsonFile(bf);
  assert.deepEqual(loaded.value, { a: 1 });
  // a BOM'd file parses, and a later save writes clean JSON (no BOM)
  saveJsonFile(bf, { a: 2 }, { format: loaded.format });
  assert.equal(fs.readFileSync(bf, 'utf8').charCodeAt(0) !== 0xFEFF, true);
});

test('parseStrict: invalid JSON reports position, line and column', () => {
  const text = '{\n  "a": 1,\n  "b": oops\n}';
  assert.throws(
    () => parseStrict(text, 'x.json'),
    (e) => {
      assert.ok(e instanceof StoreError);
      assert.match(e.message, /invalid JSON in x\.json/);
      assert.ok(e.details.position != null);
      assert.equal(e.details.line, 3);
      return true;
    },
  );
});

test('detectFormat: 2-space, 4-space, tab, trailing newline', () => {
  assert.deepEqual(detectFormat('{\n  "a": 1\n}\n'), { indent: '  ', trailingNewline: true });
  assert.deepEqual(detectFormat('{\n    "a": 1\n}'), { indent: '    ', trailingNewline: false });
  assert.deepEqual(detectFormat('{\n\t"a": 1\n}\n'), { indent: '\t', trailingNewline: true });
  assert.deepEqual(detectFormat('{"a":1}'), { indent: '  ', trailingNewline: false });
  assert.deepEqual(detectFormat(''), { indent: '  ', trailingNewline: true });
});

test('serialize round-trip preserves the file format', () => {
  for (const text of ['{\n  "a": 1\n}\n', '{\n    "a": 1\n}\n', '{\n\t"a": 1\n}\n']) {
    const fmt = detectFormat(text);
    assert.equal(serialize(parseStrict(text), fmt), text);
  }
});

test('loadJsonFile reads value, text, format and size', () => {
  const file = fp('load.json');
  fs.writeFileSync(file, '{\n  "a": 1\n}\n');
  const loaded = loadJsonFile(file);
  assert.deepEqual(loaded.value, { a: 1 });
  assert.equal(loaded.format.indent, '  ');
  assert.equal(loaded.bytes, Buffer.byteLength('{\n  "a": 1\n}\n'));
});

test('saveJsonFile: atomic write + single-generation backup with old content', () => {
  const file = fp('save.json');
  fs.writeFileSync(file, '{\n  "v": 1\n}\n');
  const out = saveJsonFile(file, { v: 2 });
  assert.equal(fs.readFileSync(file, 'utf8'), '{\n  "v": 2\n}\n');
  assert.ok(out.backup);
  assert.equal(fs.readFileSync(out.backup, 'utf8'), '{\n  "v": 1\n}\n');
  assert.equal(out.backup, backupPathFor(file));
  // second save overwrites the backup generation
  saveJsonFile(file, { v: 3 });
  assert.equal(fs.readFileSync(out.backup, 'utf8'), '{\n  "v": 2\n}\n');
});

test('saveJsonFile: respects the format of the original file', () => {
  const file = fp('tab.json');
  fs.writeFileSync(file, '{\n\t"v": 1\n}');
  saveJsonFile(file, { v: 2 });
  assert.equal(fs.readFileSync(file, 'utf8'), '{\n\t"v": 2\n}');
});

test('saveJsonFile: creates missing directories; no backup on first write', () => {
  const file = fp('nested/dir/new.json');
  const out = saveJsonFile(file, { fresh: true });
  assert.equal(fs.readFileSync(file, 'utf8'), '{\n  "fresh": true\n}\n');
  assert.equal(out.backup, null);
});

test('saveJsonFile: backup can be disabled', () => {
  const file = fp('nobackup.json');
  fs.writeFileSync(file, '{"v":1}\n');
  const out = saveJsonFile(file, { v: 2 }, { backup: false });
  assert.equal(out.backup, null);
  assert.equal(fs.existsSync(backupPathFor(file)), false);
});

test('loadJsonFile: precise error on unreadable or invalid file', () => {
  assert.throws(() => loadJsonFile(fp('missing.json')), /cannot read/);
  const bad = fp('bad.json');
  fs.writeFileSync(bad, '{"a": }');
  assert.throws(() => loadJsonFile(bad), /invalid JSON/);
});

test('loadJsonFile: JSONC file loads with jsonc flag and spans', () => {
  const file = fp('cfg.jsonc');
  const text = '{\n  // comment\n  "a": 1,\n}';
  fs.writeFileSync(file, text);
  const loaded = loadJsonFile(file);
  assert.equal(loaded.jsonc, true);
  assert.deepEqual(loaded.value, { a: 1 });
  assert.ok(loaded.spans && loaded.spans.get('/a'));
  assert.ok(loaded.memberSpans && loaded.memberSpans.get('/a'));
  assert.equal(loaded.text, text);
});

test('loadJsonFile: plain JSON stays on the fast path (jsonc=false, no spans)', () => {
  const file = fp('plain.json');
  fs.writeFileSync(file, '{"a": 1}');
  const loaded = loadJsonFile(file);
  assert.equal(loaded.jsonc, false);
  assert.deepEqual(loaded.value, { a: 1 });
  assert.equal(loaded.spans, null);
});

test('loadJsonFile: genuinely invalid file throws JsoncError with line/column', () => {
  const file = fp('broken.jsonc');
  fs.writeFileSync(file, '{\n  "a": 1,\n  "b" 2\n}');
  assert.throws(
    () => loadJsonFile(file),
    (e) => {
      assert.ok(e instanceof JsoncError);
      assert.equal(e.details.line, 3);
      return true;
    },
  );
});

test('saveTextFile: raw write with atomicity + backup contract', () => {
  const file = fp('raw.jsonc');
  const original = '{\n  // keep me\n  "a": 1\n}\n';
  fs.writeFileSync(file, original);
  const out = saveTextFile(file, '{\n  // keep me\n  "a": 2\n}\n');
  assert.equal(fs.readFileSync(file, 'utf8'), '{\n  // keep me\n  "a": 2\n}\n');
  assert.equal(fs.readFileSync(out.backup, 'utf8'), original);
  assert.equal(out.bytes, Buffer.byteLength('{\n  // keep me\n  "a": 2\n}\n'));
});

test('BOM-ed JSONC: surgical edit stays span-consistent (loadJsonFile strips BOM once)', () => {
  const file = fp('bom-jsonc.json');
  fs.writeFileSync(file, '\uFEFF{\n  // c\n  "a": 1\n}\n');
  const loaded = loadJsonFile(file);
  assert.equal(loaded.jsonc, true);
  assert.equal(loaded.text.charCodeAt(0) !== 0xFEFF, true); // BOM stripped from text → spans agree
  const r = applySurgical(loaded.text, [{ op: 'replace', path: '/a', value: 2 }], loaded, loaded.format);
  assert.deepEqual(r.value, { a: 2 });
  assert.ok(r.text.includes('// c'));
  assert.equal(r.text.charCodeAt(0) !== 0xFEFF, true); // BOM not re-emitted
});
