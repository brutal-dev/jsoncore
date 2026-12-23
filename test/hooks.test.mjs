import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveOptions, bypassEventFor, GUIDE_TEXT } from '../core/hooks.mjs';

test('resolveOptions: defaults — guide OFF (opt-in), bypass ON (custo zero de prompt)', () => {
  const o = resolveOptions({}, {});
  assert.equal(o.guide, false);
  assert.equal(o.bypass, true);
});

test('resolveOptions: null/undefined-safe (ctx.options ausente em runtimes antigos)', () => {
  const o = resolveOptions(undefined, undefined);
  assert.equal(o.guide, false);
  assert.equal(o.bypass, true);
});

test('resolveOptions: guide opt-in via options (strict true) ou env JSONCORE_GUIDE=1', () => {
  assert.equal(resolveOptions({ guide: true }, {}).guide, true);
  assert.equal(resolveOptions({}, { JSONCORE_GUIDE: '1' }).guide, true);
  assert.equal(resolveOptions({ guide: 'yes' }, {}).guide, false); // só strict true
  assert.equal(resolveOptions({ guide: 1 }, {}).guide, false);
});

test('resolveOptions: bypass opt-out via options (false) ou env JSONCORE_BYPASS=0', () => {
  assert.equal(resolveOptions({ bypass: false }, {}).bypass, false);
  assert.equal(resolveOptions({}, { JSONCORE_BYPASS: '0' }).bypass, false);
  assert.equal(resolveOptions({}, {}).bypass, true);
  assert.equal(resolveOptions({ bypass: 'no' }, {}).bypass, true); // só strict false desliga
});

test('bypassEventFor: write/edit/patch sobre .json/.jsonc são bypass', () => {
  assert.deepEqual(bypassEventFor('write', { path: 'a/b.json' }), { tool: 'write', path: 'a/b.json' });
  assert.equal(bypassEventFor('edit', { filePath: 'x.jsonc' }).path, 'x.jsonc');
  assert.equal(bypassEventFor('patch', { file: 'y.JSON' }).tool, 'patch'); // case-insensitive
});

test('bypassEventFor: ignora não-editores, tools json_*, caminhos não-JSON e input vazio', () => {
  assert.equal(bypassEventFor('read', { path: 'a.json' }), null);
  assert.equal(bypassEventFor('bash', { path: 'a.json' }), null);
  assert.equal(bypassEventFor('json_patch', { path: 'a.json' }), null); // jsoncore não é bypass
  assert.equal(bypassEventFor('write', { path: 'a.md' }), null);
  assert.equal(bypassEventFor('write', {}), null);
  assert.equal(bypassEventFor(undefined, null), null);
  assert.equal(bypassEventFor('write', { path: 42 }), null);
});

test('GUIDE_TEXT: cobre as 5 tools e o contrato dry_run default', () => {
  for (const t of ['json_inspect', 'json_patch', 'json_undo', 'json_validate', 'json_query', 'dry_run', 'jsonc']) {
    assert.ok(GUIDE_TEXT.includes(t), 'faltando menção a ' + t);
  }
  assert.ok(GUIDE_TEXT.length > 100 && GUIDE_TEXT.length < 800); // enxuto
});
