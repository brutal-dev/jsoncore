import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPatch, validateOperations, parsePointer, buildPointer, escapeToken,
  deepEqual, resolveTarget, PatchError,
} from '../core/patch.mjs';

const sample = () => ({
  server: { host: 'api', port: 8080 },
  tags: ['a', 'b'],
  cfg: { a: { x: 1 }, b: {} },
  '@ui/*': ['packages/ui/src/*'],
});

test('pointer escape round-trip (RFC 6901)', () => {
  assert.deepEqual(parsePointer('/a~0b/c~1d'), ['a~b', 'c/d']);
  assert.equal(buildPointer(['a~b', 'c/d']), '/a~0b/c~1d');
  assert.equal(escapeToken('plain'), 'plain');
  assert.equal(buildPointer([]), '');
  assert.deepEqual(parsePointer(''), []);
});

test('1.5.0 — non-RFC pointer rejection: bare "~" with actionable suggestion', () => {
  // til solto é rejeitado com a forma corrigida sugerida
  assert.throws(() => parsePointer('/a~b'), /invalid "~" escape/);
  assert.throws(() => parsePointer('/a~b/c'), /did you mean "\/a~0b\/c"/);
  assert.throws(() => parsePointer('/a~'), /invalid "~" escape/); // til final
  // escapes válidos intactos (decodificação RFC preservada)
  assert.deepEqual(parsePointer('/a~01b'), ['a~1b']); // "~01" decodifica para "~1"
  assert.deepEqual(parsePointer('/a~11b'), ['a/1b']); // "~1" + "1"
  // o pointer corrigido funciona ponta a ponta
  const doc = { 'a~b': 1 };
  const { result } = applyPatch(doc, [{ op: 'replace', path: '/a~0b', value: 2 }]);
  assert.equal(result['a~b'], 2);
  // til solto não cria mais chave literal silenciosa
  assert.throws(() => applyPatch(doc, [{ op: 'replace', path: '/a~b', value: 2 }]), PatchError);
});

test('1.5.0 — non-RFC pointer rejection: empty segments (double/trailing slash, "/")', () => {
  assert.throws(() => parsePointer('/'), /empty-string key/); // dica: raiz é ""
  assert.throws(() => parsePointer('/a//b'), /empty pointer segment/);
  assert.throws(() => parsePointer('/a/'), /empty pointer segment/);
  assert.deepEqual(parsePointer(''), []);      // raiz continua válida
  assert.deepEqual(parsePointer('/a/-'), ['a', '-']); // append continua válido
});

test('1.5.0 — dot-typo guard estendido ao último token', () => {
  const doc = { servers: [{ logging: { outputs: [1] } }] };
  // typo no ÚLTIMO token: sugestão (antes caía em "path not found" seco)
  assert.throws(
    () => applyPatch(doc, [{ op: 'add', path: '/servers/0/logging.outputs/-', value: 2 }]),
    /did you mean "\/servers\/0\/logging\/outputs\/-"/,
  );
  // typo intermediário mantém o comportamento 1.4.0 (mesmo formato de mensagem)
  assert.throws(
    () => applyPatch({ logging: { outputs: [1] } }, [{ op: 'add', path: '/logging.outputs/-', value: 2 }]),
    /did you mean "\/logging\/outputs\/-"/,
  );
  // chave pontuada legítima intacta (resolve → sem rejeição)
  const { result } = applyPatch({ 'a.b': 1 }, [{ op: 'replace', path: '/a.b', value: 2 }]);
  assert.equal(result['a.b'], 2);
  // sem sugestão falsa quando o split também não resolve: erro plainly
  assert.throws(
    () => applyPatch({ a: { b: 1 } }, [{ op: 'replace', path: '/a.x.y', value: 2 }]),
    /path not found/,
  );
});

test('1.5.0 — slash escape-repair e validateOperations não regredem', () => {
  // "/" sem escape em chave ainda recupera via repair (laxity por design)
  const doc = { 'ui/path': 1 };
  const { result, repairs } = applyPatch(doc, [{ op: 'replace', path: '/ui/path', value: 2 }]);
  assert.equal(result['ui/path'], 2);
  assert.ok(repairs >= 1);
  // chokepoint: validateOperations rejeita pointers não-RFC em path e from
  assert.throws(() => validateOperations([{ op: 'replace', path: '/a~b', value: 1 }]), /invalid "~" escape/);
  assert.throws(() => validateOperations([{ op: 'move', from: '/x~y', path: '/z' }]), /invalid "~" escape/);
  assert.throws(() => validateOperations([{ op: 'add', path: '/a//b', value: 1 }]), /empty pointer segment/);
});

test('1.6.0 — "%" RFC-consistente: literal "%25", decodificação single-pass, formas inválidas rejeitadas', () => {
  // round-trip de chave com "%" literal
  assert.equal(escapeToken('100%'), '100%25');
  assert.equal(buildPointer(['100%']), '/100%25');
  assert.deepEqual(parsePointer('/100%25'), ['100%']);
  // "%xx" decodifica (percent-decode: %2E = "."; decodificação single-pass)
  assert.deepEqual(parsePointer('/M%2Emeors'), ['M.meors']);
  // decodificação single-pass (sem re-decode): "%2541" → "%41" literal, NÃO "A"
  assert.deepEqual(parsePointer('/%2541'), ['%41']);
  // "%" solto/inválido rejeitado com sugestão
  assert.throws(() => parsePointer('/100%'), /invalid "%"/);
  assert.throws(() => parsePointer('/a%zz'), /did you mean "\/a%25zz"/);
  assert.throws(() => parsePointer('/a%2'), /invalid "%"/);
  // "%xx" válido não é rejeitado
  assert.doesNotThrow(() => parsePointer('/a%2Fb'));
  // ponta a ponta: chave "100%" endereçável via /100%25
  const { result } = applyPatch({ '100%': 1 }, [{ op: 'replace', path: '/100%25', value: 2 }]);
  assert.equal(result['100%'], 2);
  // "%" solto não cria mais chave literal silenciosa
  assert.throws(() => applyPatch({ 'a%b': 1 }, [{ op: 'replace', path: '/a%b', value: 2 }]), PatchError);
  // round-trip combinado "~" + "%"
  assert.equal(buildPointer(['~%']), '/~0%25');
  assert.deepEqual(parsePointer('/~0%25'), ['~%']);
  // validateOperations rejeita "%" inválido em path e from (chokepoint)
  assert.throws(() => validateOperations([{ op: 'replace', path: '/100%', value: 1 }]), /invalid "%"/);
  assert.throws(() => validateOperations([{ op: 'move', from: '/x%y', path: '/z' }]), /invalid "%"/);
});

test('replace / add / remove basics', () => {
  const doc = sample();
  const { result } = applyPatch(doc, [
    { op: 'replace', path: '/server/port', value: 9090 },
    { op: 'add', path: '/server/tls', value: true },
    { op: 'remove', path: '/tags/0' },
  ]);
  assert.equal(result.server.port, 9090);
  assert.equal(result.server.tls, true);
  assert.deepEqual(result.tags, ['b']);
});

test('add on existing object key replaces (RFC 6902) and undo restores old value', () => {
  const doc = sample();
  const { result, undo } = applyPatch(doc, [{ op: 'add', path: '/server/host', value: 'gw' }]);
  assert.equal(result.server.host, 'gw');
  const back = applyPatch(result, undo);
  assert.ok(deepEqual(back.result, doc));
});

test('array append with "-" and undo removes the appended item', () => {
  const doc = sample();
  const { result, undo } = applyPatch(doc, [{ op: 'add', path: '/tags/-', value: 'c' }]);
  assert.deepEqual(result.tags, ['a', 'b', 'c']);
  const back = applyPatch(result, undo);
  assert.ok(deepEqual(back.result, doc));
});

test('array insert at index shifts and undo re-inserts at same index', () => {
  const doc = sample();
  const { result, undo } = applyPatch(doc, [{ op: 'add', path: '/tags/1', value: 'x' }]);
  assert.deepEqual(result.tags, ['a', 'x', 'b']);
  const back = applyPatch(result, undo);
  assert.ok(deepEqual(back.result, doc));
});

test('move and undo round-trip', () => {
  const doc = sample();
  const { result, undo } = applyPatch(doc, [{ op: 'move', from: '/cfg/a/x', path: '/cfg/b/x' }]);
  assert.equal(result.cfg.b.x, 1);
  assert.equal('x' in result.cfg.a, false);
  const back = applyPatch(result, undo);
  assert.ok(deepEqual(back.result, doc));
});

test('copy leaves source and undo removes the copy', () => {
  const doc = sample();
  const { result, undo } = applyPatch(doc, [{ op: 'copy', from: '/cfg/a/x', path: '/cfg/b/x' }]);
  assert.equal(result.cfg.a.x, 1);
  assert.equal(result.cfg.b.x, 1);
  const back = applyPatch(result, undo);
  assert.ok(deepEqual(back.result, doc));
});

test('copy over existing key: undo restores the previous value', () => {
  const doc = { src: { v: 5 }, dst: { v: 9 } };
  const { result, undo } = applyPatch(doc, [{ op: 'copy', from: '/src/v', path: '/dst/v' }]);
  assert.equal(result.dst.v, 5);
  const back = applyPatch(result, undo);
  assert.ok(deepEqual(back.result, doc));
});

test('test op: passes when equal, throws with precise message when not', () => {
  const doc = sample();
  const { result } = applyPatch(doc, [
    { op: 'test', path: '/server/port', value: 8080 },
    { op: 'replace', path: '/server/port', value: 1 },
  ]);
  assert.equal(result.server.port, 1);
  assert.throws(
    () => applyPatch(doc, [{ op: 'test', path: '/server/port', value: 999 }]),
    (e) => e instanceof PatchError && /test failed: got 8080/.test(e.message),
  );
});

test('escape repair: unescaped "/" inside key applies via greedy merge', () => {
  const doc = { sharedCompilerOptions: { paths: { '@ui/*': ['packages/ui/src/*'] } } };
  // model emitted the pointer WITHOUT escaping "@" key's "/"
  const { result, repairs, undo } = applyPatch(doc, [
    { op: 'replace', path: '/sharedCompilerOptions/paths/@ui/*', value: ['packages/ui/dist/*'] },
  ]);
  assert.deepEqual(result.sharedCompilerOptions.paths['@ui/*'], ['packages/ui/dist/*']);
  assert.equal(repairs, 1);
  const back = applyPatch(result, undo);
  assert.ok(deepEqual(back.result, doc));
});

test('escape repair does not trigger when the pointer is already escaped', () => {
  const doc = { paths: { '@ui/*': ['a'] } };
  const { repairs } = applyPatch(doc, [{ op: 'replace', path: '/paths/@ui~1*', value: ['b'] }]);
  assert.equal(repairs, 0);
});

test('repair gives up (and throws) when no merge matches — precise original error', () => {
  const doc = { a: { b: 1 } };
  assert.throws(
    () => applyPatch(doc, [{ op: 'replace', path: '/a/z', value: 2 }]),
    (e) => e instanceof PatchError && /op 0 replace: path not found: z/.test(e.message),
  );
});

test('escape repair works for add too (needLast=false path)', () => {
  const doc = { paths: { '@ui/x': 1 } };
  const { result, repairs } = applyPatch(doc, [{ op: 'add', path: '/paths/@ui/y', value: 2 }]);
  assert.equal(result.paths['@ui/y'], 2);
  assert.equal(repairs, 1);
});

test('structural validation errors carry the op index', () => {
  assert.throws(() => validateOperations([{ op: 'wipe', path: '/a' }]), /op 0: unknown op/);
  assert.throws(() => validateOperations([{ op: 'replace', path: 'a' }]), /op 0: path must start with/);
  assert.throws(() => validateOperations([{ op: 'add', path: '/a' }]), /op 0: add requires "value"/);
  assert.throws(() => validateOperations([{ op: 'move', path: '/a' }]), /op 0: move requires "from"/);
  assert.throws(() => validateOperations('nope'), /operations must be an array/);
  assert.throws(() => validateOperations([{ op: 'replace', path: '/a', value: 1 }, { op: 'bogus', path: '/b' }]), /op 1: unknown op/);
});

test('apply errors: missing key, index out of range, bad array index', () => {
  const doc = sample();
  assert.throws(() => applyPatch(doc, [{ op: 'replace', path: '/server/nope', value: 1 }]), /op 0 replace: path not found/);
  assert.throws(() => applyPatch(doc, [{ op: 'replace', path: '/tags/9', value: 1 }]), /path not found/);
  assert.throws(() => applyPatch(doc, [{ op: 'add', path: '/tags/x', value: 1 }]), /array index must be/);
  assert.throws(() => applyPatch(doc, [{ op: 'remove', path: '/server/nope' }]), (e) => e instanceof PatchError && /path not found/.test(e.message));
});

test('all-or-nothing: a failing op leaves the original document untouched', () => {
  const doc = sample();
  const frozen = JSON.stringify(doc);
  assert.throws(() => applyPatch(doc, [
    { op: 'replace', path: '/server/port', value: 1 },
    { op: 'remove', path: '/nope/deep' },
  ]));
  assert.equal(JSON.stringify(doc), frozen);
});

test('root replace via empty pointer', () => {
  const doc = { a: 1 };
  const { result, undo } = applyPatch(doc, [{ op: 'replace', path: '', value: { b: 2 } }]);
  assert.deepEqual(result, { b: 2 });
  const back = applyPatch(result, undo);
  assert.ok(deepEqual(back.result, doc));
});

test('multi-op undo round-trip (compound patch)', () => {
  const doc = sample();
  const ops = [
    { op: 'replace', path: '/server/port', value: 9090 },
    { op: 'add', path: '/tags/-', value: 'c' },
    { op: 'remove', path: '/tags/0' },
    { op: 'move', from: '/cfg/a/x', path: '/cfg/b/x' },
    { op: 'copy', from: '/server/host', path: '/cfg/b/host' },
  ];
  const { result, undo } = applyPatch(doc, ops);
  const back = applyPatch(result, undo);
  assert.ok(deepEqual(back.result, doc), 'undo must restore the original document');
});

test('resolveTarget: exact hit reports no repair', () => {
  const doc = sample();
  const r = resolveTarget(doc, ['server', 'port'], {});
  assert.equal(r.repaired, false);
  assert.equal(r.last, 'port');
  assert.equal(r.parent.port, 8080);
});

// --- 1.4.0: pointer-typo guard (P3 gap) -------------------------------------------
// Dotted intermediate segment that does not resolve, but whose "."-split resolves to an
// existing path, is a likely "/"-for-"." typo: reject with an actionable suggestion instead
// of silently repairing into a bogus literal key.

test('pointer typo guard: "/logging.outputs/-" rejected with suggestion, not a literal key', () => {
  const doc = { logging: { outputs: ['x'] } };
  assert.throws(
    () => applyPatch(doc, [{ op: 'add', path: '/logging.outputs/-', value: 'audit' }]),
    (e) => e instanceof PatchError && /did you mean "\/logging\/outputs\/-"\?/.test(e.message),
  );
});

test('pointer typo guard: existing dotted key is unaffected', () => {
  const doc = { 'foo.bar': 1, other: 2 };
  const { result } = applyPatch(doc, [{ op: 'replace', path: '/foo.bar', value: 9 }]);
  assert.equal(result['foo.bar'], 9);
});

test('pointer typo guard: adding a new dotted key at root is unaffected', () => {
  const doc = { a: 1 };
  const { result } = applyPatch(doc, [{ op: 'add', path: '/new.key', value: 2 }]);
  assert.equal(result['new.key'], 2);
});

test('pointer typo guard: dotted segment whose split does not resolve is not false-rejected', () => {
  const doc = { a: { b: 1 } };
  assert.throws(
    () => applyPatch(doc, [{ op: 'replace', path: '/x.y/z', value: 1 }]),
    (e) => e instanceof PatchError && !/did you mean/.test(e.message),
  );
});

test('pointer typo guard: deeper nesting typo suggests the full corrected pointer', () => {
  const doc = { logging: { outputs: { entries: [] } } };
  assert.throws(
    () => applyPatch(doc, [{ op: 'add', path: '/logging.outputs.entries/-', value: 1 }]),
    (e) => e instanceof PatchError && /did you mean "\/logging\/outputs\/entries\/-"\?/.test(e.message),
  );
});
