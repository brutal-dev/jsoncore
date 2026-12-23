import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateSchema, SchemaError } from '../core/schema.mjs';

const v = (value, schema) => validateSchema(value, schema);

test('type: primitives, unions, integer satisfies number', () => {
  assert.ok(v(1, { type: 'integer' }).valid);
  assert.ok(v(1.5, { type: 'number' }).valid);
  assert.ok(!v(1.5, { type: 'integer' }).valid);
  assert.ok(v(1, { type: 'number' }).valid); // integer satisfies number
  assert.ok(v('s', { type: ['string', 'number'] }).valid);
  assert.ok(v(null, { type: ['string', 'null'] }).valid);
  assert.ok(!v(true, { type: 'string' }).valid);
  assert.ok(v([], { type: 'array' }).valid);
  assert.ok(v({}, { type: 'object' }).valid);
});

test('const and enum (deep equality)', () => {
  assert.ok(v(2, { const: 2 }).valid);
  assert.ok(!v(3, { const: 2 }).valid);
  assert.ok(v('on', { enum: ['on', 'off'] }).valid);
  assert.ok(!v('maybe', { enum: ['on', 'off'] }).valid);
  assert.ok(v({ a: [1] }, { const: { a: [1] } }).valid);
});

test('required / properties / additionalProperties', () => {
  // per JSON Schema, additionalProperties:false only allows keys listed in properties —
  // 'models' must be declared there too.
  const s = { type: 'object', required: ['models'], properties: { models: { type: 'array' }, version: { const: 2 } }, additionalProperties: false };
  assert.ok(v({ models: [], version: 2 }, s).valid);
  const r1 = v({ version: 2 }, s);
  assert.ok(!r1.valid);
  assert.match(r1.errors[0].message, /missing required property "models"/);
  const r2 = v({ models: [], extra: 1 }, s);
  assert.ok(!r2.valid);
  assert.equal(r2.errors[0].path, '#/extra');
  assert.match(r2.errors[0].message, /additional property "extra" is not allowed/);
});

test('items / minItems / maxItems with pointer paths', () => {
  const s = { type: 'array', minItems: 1, maxItems: 2, items: { type: 'object', required: ['model'] } };
  assert.ok(v([{ model: 'x' }], s).valid);
  assert.ok(!v([], s).valid);
  assert.ok(!v([{ model: 'x' }, { model: 'y' }, { model: 'z' }], s).valid);
  const r = v([{ model: 'x' }, { alias: 1 }], s);
  assert.ok(!r.valid);
  assert.equal(r.errors[0].path, '#/1');
  assert.match(r.errors[0].message, /missing required property "model"/);
});

test('anyOf: matches when a branch passes; names branches otherwise', () => {
  const s = { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'number' } }] };
  assert.ok(v('s', s).valid);
  assert.ok(v([1, 2], s).valid);
  const r = v(['a'], s);
  assert.ok(!r.valid);
  assert.match(r.errors[0].message, /matches no anyOf branch/);
});

test('allOf + $ref + unevaluatedProperties (the Basalt engine/models pattern)', () => {
  const s = {
    type: 'object',
    properties: { model: { type: 'string' } },
    allOf: [{ $ref: '#/$defs/settings' }],
    unevaluatedProperties: false,
    $defs: { settings: { properties: { kv: { type: 'string' } } } },
  };
  assert.ok(v({ model: 'm', kv: 'int8' }, s).valid);
  const r = v({ model: 'm', kv: 'int8', bogus: 1 }, s);
  assert.ok(!r.valid);
  assert.equal(r.errors[0].path, '#/bogus');
  assert.match(r.errors[0].message, /unevaluated property "bogus" is not allowed/);
  const r2 = v({ model: 1, kv: 'int8' }, s);
  assert.ok(!r2.valid);
  assert.match(r2.errors[0].message, /expected type string/);
  // failing allOf branch surfaces its own errors; per spec a failed branch contributes no
  // annotations, so 'kv' is ALSO flagged unevaluated — both errors point at #/kv.
  const r3 = v({ model: 'm', kv: 5 }, s);
  assert.ok(!r3.valid);
  assert.ok(r3.errors.some((e) => /expected type string/.test(e.message)), 'branch error must surface');
  assert.ok(r3.errors.every((e) => !e.path.startsWith('#/#')), 'paths must not be double-prefixed: ' + JSON.stringify(r3.errors));
});

test('oneOf: exactly one branch; not: inverse', () => {
  assert.ok(v(1, { oneOf: [{ type: 'integer' }, { type: 'string' }] }).valid);
  const two = v(1, { oneOf: [{ type: 'integer' }, { type: 'number' }] });
  assert.ok(!two.valid);
  assert.match(two.errors[0].message, /matches 2 oneOf branches/);
  assert.ok(!v('s', { not: { type: 'string' } }).valid);
  assert.ok(v(1, { not: { type: 'string' } }).valid);
});

test('string and number keywords', () => {
  assert.ok(!v('ab', { minLength: 3 }).valid);
  assert.ok(v('abc', { maxLength: 3 }).valid);
  assert.ok(!v('abc', { pattern: '^a+$' }).valid);
  assert.ok(v('aaa', { pattern: '^a+$' }).valid);
  assert.ok(!v(5, { minimum: 10 }).valid);
  assert.ok(!v(10.5, { multipleOf: 10 }).valid);
  assert.ok(v(20, { multipleOf: 10 }).valid);
  assert.ok(!v(5, { exclusiveMinimum: 5 }).valid);
  assert.ok(!v(5, { exclusiveMaximum: 5 }).valid);
});

test('error cap: at most 20 errors collected', () => {
  const s = { type: 'object', required: Array.from({ length: 30 }, (_, i) => 'k' + i) };
  assert.equal(v({}, s).errors.length, 20);
});

test('remote $ref and tuple items raise SchemaError (documented limitations)', () => {
  assert.throws(() => v(1, { $ref: 'https://example.com/s.json' }), SchemaError);
  assert.throws(() => v([1], { type: 'array', items: [{ type: 'number' }, { type: 'string' }] }), SchemaError);
});

test('REAL Basalt schema: shipped config trips exactly one discrepancy (engine.slots not defined)', (t) => {
  const schemaPath = 'E:\\Basalt\\docs\\configuration\\basalt_config.schema.json';
  const configPath = 'E:\\Basalt\\basalt_config.json';
  if (!fs.existsSync(schemaPath) || !fs.existsSync(configPath)) { t.skip('Basalt files not available on this machine'); return; }
  const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const r = v(config, schema);
  // Documented finding: basalt_config.json sets engine.slots, but the shipped schema
  // (generated from data/flags.toml) does not define it -> unevaluatedProperties flags it.
  assert.ok(!r.valid, 'expected the shipped config to violate the shipped schema on engine.slots');
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].path, '#/engine/slots');
  assert.match(r.errors[0].message, /unevaluated property "slots"/);
  // drop the disputed key -> the real config must validate cleanly against the real schema
  const cleaned = JSON.parse(JSON.stringify(config));
  delete cleaned.engine.slots;
  const r2 = v(cleaned, schema);
  assert.ok(r2.valid, 'cleaned config should validate: ' + JSON.stringify(r2.errors));
});
