// $ref entre arquivos locais (slice 1.3.0): resolução + fronteiras de segurança.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateSchema, SchemaError } from '../core/schema.mjs';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'jsoncore-schemaref-'));
}

test('file $ref: definitions de arquivo irmão (pointer "#/...")', () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'common.json'), JSON.stringify({
    definitions: { port: { type: 'integer', minimum: 0, maximum: 65535 } },
  }));
  const schema = { type: 'object', required: ['port'], properties: { port: { $ref: './common.json#/definitions/port' } } };
  const ok = validateSchema({ port: 8080 }, schema, { baseDir: dir });
  assert.ok(ok.valid, JSON.stringify(ok.errors));
  const bad = validateSchema({ port: 99999 }, schema, { baseDir: dir });
  assert.equal(bad.valid, false);
  assert.match(bad.errors[0].message, /maximum/);
});

test('file $ref: arquivo inteiro (sem pointer) e subdiretório dentro do base', () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'flag.json'), JSON.stringify({ type: 'boolean' }));
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.writeFileSync(path.join(dir, 'sub', 'types.json'), JSON.stringify({ type: 'string' }));
  assert.ok(validateSchema(true, { $ref: 'flag.json' }, { baseDir: dir }).valid);
  assert.equal(validateSchema('x', { $ref: 'flag.json' }, { baseDir: dir }).valid, false);
  assert.ok(validateSchema('a', { $ref: './sub/types.json' }, { baseDir: dir }).valid);
});

test('file $ref: JSONC (comentários/trailing commas) é aceito no arquivo referenciado', () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'c.jsonc'), '{\n  // tipo de nome\n  "type": "string", // ok\n}\n');
  const r = validateSchema('abc', { $ref: './c.jsonc' }, { baseDir: dir });
  assert.ok(r.valid, JSON.stringify(r.errors));
});

test('file $ref: arquivo ausente → erro claro', () => {
  const dir = tmpDir();
  assert.throws(() => validateSchema(1, { $ref: './nope.json' }, { baseDir: dir }), /not found/);
});

test('file $ref: URLs/schemes absolutos rejeitados (fronteira SSRF)', () => {
  const dir = tmpDir();
  for (const ref of ['http://x.example/y.json', 'https://x.example/y.json', 'urn:x:y', 'C:\\abs\\y.json']) {
    assert.throws(() => validateSchema(1, { $ref: ref }, { baseDir: dir }), SchemaError, 'deveria rejeitar ' + ref);
  }
});

test('file $ref: traversal fora do base rejeitado', () => {
  const dir = tmpDir();
  assert.throws(() => validateSchema(1, { $ref: '../segredo.json' }, { baseDir: dir }), /escapes/);
  assert.throws(() => validateSchema(1, { $ref: './../../segredo.json' }, { baseDir: dir }), /escapes/);
});

test('file $ref: ciclo entre arquivos rejeitado (a→b→a)', () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify({ $ref: './b.json' }));
  fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify({ $ref: './a.json' }));
  assert.throws(() => validateSchema({}, { $ref: './a.json' }, { baseDir: dir }), /circular/);
});

test('file $ref: cap de tamanho (maxRefBytes)', () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'big.json'), JSON.stringify({ type: 'string', description: 'x'.repeat(500) }));
  assert.throws(() => validateSchema('a', { $ref: 'big.json' }, { baseDir: dir, maxRefBytes: 10 }), /too large/);
  // sem cap explícito, o default (1MB) não barra este arquivo pequeno
  assert.ok(validateSchema('a', { $ref: 'big.json' }, { baseDir: dir }).valid);
});

test('file $ref: schema inline sem baseDir → erro claro (não quebra silenciosamente)', () => {
  assert.throws(() => validateSchema(1, { $ref: './x.json' }), /requires a base directory/);
});

test('regressão: $ref mesmo documento ("#/$defs/...") inalterado', () => {
  const schema = {
    $defs: { pos: { type: 'integer', minimum: 1 } },
    type: 'object',
    properties: { n: { $ref: '#/$defs/pos' } },
  };
  assert.ok(validateSchema({ n: 5 }, schema).valid);
  assert.equal(validateSchema({ n: 0 }, schema).valid, false);
  // "#" puro em schema que É o próprio $ref = ciclo degenerado → erro claro (não stack overflow)
  assert.throws(() => validateSchema(3, { $ref: '#' }), /circular self-\$ref/);
});

test('regressão: $ref malformado continua com erro claro', () => {
  assert.throws(() => validateSchema(1, { $ref: '#/nao/existe' }), /unresolvable/);
  assert.throws(() => validateSchema(1, { $ref: '' }), SchemaError);
  // $ref não-string é ignorado (como keywords anotativas) — comportamento pré-existente, documentado
  assert.ok(validateSchema('x', { $ref: 42, type: 'string' }).valid);
});
