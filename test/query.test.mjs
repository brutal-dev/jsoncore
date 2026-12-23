// Testes sandbox (melhoria #1): query.mjs — predicado + projeção + limites.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePredicate, matchItem, queryArray, QueryError } from '../core/query.mjs';

test('parsePredicate: operadores básicos', () => {
  assert.deepEqual(parsePredicate('name=foo'), { field: 'name', op: '=', value: 'foo' });
  assert.deepEqual(parsePredicate('port>8000'), { field: 'port', op: '>', value: 8000 });
  assert.deepEqual(parsePredicate('env!=prod'), { field: 'env', op: '!=', value: 'prod' });
  assert.deepEqual(parsePredicate('port>=1024'), { field: 'port', op: '>=', value: 1024 });
  assert.equal(parsePredicate(''), null);
  assert.equal(parsePredicate(undefined), null);
});

test('parsePredicate: literais e erros', () => {
  assert.deepEqual(parsePredicate('debug=true'), { field: 'debug', op: '=', value: true });
  assert.deepEqual(parsePredicate('owner=null'), { field: 'owner', op: '=', value: null });
  assert.throws(() => parsePredicate('sem-operador'), QueryError);
  assert.throws(() => parsePredicate('=foo'), QueryError); // campo vazio
});

test('matchItem: igualdade e incomparáveis fail-closed', () => {
  const pred = parsePredicate('port>8000');
  assert.equal(matchItem({ port: 9090 }, pred), true);
  assert.equal(matchItem({ port: 7070 }, pred), false); // 7070 não é > 8000
  assert.equal(matchItem({ port: '9090' }, pred), false); // string vs número: fail-closed
  assert.equal(matchItem({ other: 1 }, pred), false); // campo ausente
  assert.equal(matchItem('scalar', pred), false); // não-objeto
});

test('queryArray: filtro + projeção + limite', () => {
  const value = {
    servers: [
      { name: 'a', port: 8080, env: 'prod' },
      { name: 'b', port: 9090, env: 'prod' },
      { name: 'c', port: 7070, env: 'dev' },
    ],
  };
  const all = queryArray(value, { pointer: '/servers' });
  assert.equal(all.total, 3);
  assert.equal(all.returned, 3);
  assert.equal(all.truncated, false);

  const filtered = queryArray(value, { pointer: '/servers', where: 'port>8000', fields: 'name' });
  assert.equal(filtered.total, 2);
  assert.deepEqual(filtered.items, [{ name: 'a' }, { name: 'b' }]);

  const limited = queryArray(value, { pointer: '/servers', limit: 2 });
  assert.equal(limited.returned, 2);
  assert.equal(limited.truncated, true);
});

test('queryArray: erros com mensagem precisa', () => {
  const value = { obj: { a: 1 } };
  assert.throws(() => queryArray(value, { pointer: '/obj' }), /not an array/);
  assert.throws(() => queryArray(value, { pointer: '/nao-existe' }), QueryError);
  assert.throws(() => queryArray(value, {}), /pointer is required/);
});
