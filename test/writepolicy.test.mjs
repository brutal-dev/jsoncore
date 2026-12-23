// Testes sandbox (melhoria #4): writepolicy.mjs — normalização pré-escrita.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyWritePolicy, WritePolicyError } from '../core/writepolicy.mjs';

test('policy nula é no-op', () => {
  const r = applyWritePolicy('conteúdo\n', null);
  assert.equal(r.text, 'conteúdo\n');
  assert.equal(r.applied, null);
});

test('trim_trailing_whitespace', () => {
  const r = applyWritePolicy('a   \nb\t\n  c  ', { trim_trailing_whitespace: true });
  assert.equal(r.text, 'a\nb\n  c');
  assert.deepEqual(r.applied, ['trim_trailing_whitespace']);
});

test('normalize_eol crlf e lf', () => {
  const crlf = applyWritePolicy('a\nb\nc', { normalize_eol: 'crlf' });
  assert.equal(crlf.text, 'a\r\nb\r\nc');
  const lf = applyWritePolicy('a\r\nb\r\nc', { normalize_eol: 'lf' });
  assert.equal(lf.text, 'a\nb\nc');
});

test('ensure_final_newline só age quando falta', () => {
  assert.equal(applyWritePolicy('a\n', { ensure_final_newline: true }).text, 'a\n');
  assert.equal(applyWritePolicy('a', { ensure_final_newline: true }).text, 'a\n');
});

test('combinadas + ordem determinística (eol → trim → final)', () => {
  const r = applyWritePolicy('a  \nb', { trim_trailing_whitespace: true, normalize_eol: 'crlf', ensure_final_newline: true });
  assert.equal(r.text, 'a\r\nb\r\n');
  assert.deepEqual(r.applied, ['normalize_eol=crlf', 'trim_trailing_whitespace', 'ensure_final_newline']);
});

test('valores inválidos lançam WritePolicyError', () => {
  assert.throws(() => applyWritePolicy('x', { normalize_eol: 'tab' }), WritePolicyError);
  assert.throws(() => applyWritePolicy('x', { trim_trailing_whitespace: 'yes' }), WritePolicyError);
});

test('regressão: trim funciona em texto CRLF (bug da ordem original)', () => {
  // No implementation original o trim rodava antes da normalização de EOL e as linhas
  // CRLF terminavam em \r — [ \t]+$ nunca casava e o trim era no-op silencioso.
  const r = applyWritePolicy('a   \r\nb\t\r\n', { trim_trailing_whitespace: true, normalize_eol: 'lf' });
  assert.equal(r.text, 'a\nb\n');
  assert.deepEqual(r.applied, ['normalize_eol=lf', 'trim_trailing_whitespace']);
});
