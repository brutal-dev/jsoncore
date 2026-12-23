import test from 'node:test';
import assert from 'node:assert/strict';
import { parseJsonc, JsoncError } from '../core/jsonc.mjs';

test('parseJsonc: plain JSON parses identically to JSON.parse', () => {
  const text = '{"a": [1, 2, {"b": null}], "c": true, "d": -1.5e3}';
  assert.deepEqual(parseJsonc(text).value, JSON.parse(text));
});

test('parseJsonc: line and block comments between tokens are ignored', () => {
  const text = [
    '// leading comment',
    '{',
    '  // inside object',
    '  "a": 1, /* inline block */ "b": 2,',
    '  /* multi',
    '     line */',
    '  "c": [1, // trailing in array',
    '    2] /* after array */',
    '}',
    '// trailing comment',
  ].join('\n');
  assert.deepEqual(parseJsonc(text).value, { a: 1, b: 2, c: [1, 2] });
});

test('parseJsonc: trailing commas in objects and arrays', () => {
  assert.deepEqual(parseJsonc('{"a": 1, "b": 2,}').value, { a: 1, b: 2 });
  assert.deepEqual(parseJsonc('[1, 2, 3,]').value, [1, 2, 3]);
  assert.deepEqual(parseJsonc('{"x": {"y": [1,],},}').value, { x: { y: [1] } });
});

test('parseJsonc: BOM tolerated', () => {
  assert.deepEqual(parseJsonc('\uFEFF{"a": 1}').value, { a: 1 });
});

test('parseJsonc: spans map every value to its exact text range', () => {
  const text = '{\n  "name": "hi",\n  "count": 42,\n  "list": [1, 2]\n}';
  const { spans } = parseJsonc(text);
  assert.deepEqual(text.slice(spans.get('').start, spans.get('').end), text); // root span covers all
  const nameSpan = spans.get('/name');
  assert.equal(text.slice(nameSpan.start, nameSpan.end), '"hi"');
  const countSpan = spans.get('/count');
  assert.equal(text.slice(countSpan.start, countSpan.end), '42');
  const listSpan = spans.get('/list');
  assert.equal(text.slice(listSpan.start, listSpan.end), '[1, 2]');
  assert.equal(text.slice(spans.get('/list/0').start, spans.get('/list/0').end), '1');
  assert.equal(text.slice(spans.get('/list/1').start, spans.get('/list/1').end), '2');
});

test('parseJsonc: memberSpans cover key quote → value end', () => {
  const text = '{\n  "alpha": 1,\n  "beta": "x"\n}';
  const { memberSpans } = parseJsonc(text);
  const m = memberSpans.get('/alpha');
  assert.equal(text[m.start], '"');
  assert.equal(text.slice(m.start, m.start + 7), '"alpha"');
  assert.equal(text.slice(m.start, m.end), '"alpha": 1');
  assert.equal(memberSpans.has('/'), false); // root has no member span
});

test('parseJsonc: keys with "/" and "~" produce canonical RFC 6901 pointers', () => {
  const text = '{"a/b": 1, "c~d": 2}';
  const { spans } = parseJsonc(text);
  assert.equal(spans.get('/a~1b').start !== undefined, true);
  assert.equal(spans.get('/c~0d').start !== undefined, true);
});

test('parseJsonc: surrogate pair escapes combine into one code point', () => {
  assert.equal(parseJsonc('"\\ud83d\\ude00"').value, '\u{1F600}');
});

test('parseJsonc: errors carry line and column', () => {
  const cases = [
    ['{\n  "a": 1,\n  "b" 2\n}', /expected ":" after object key/, 3],
    ['{\n  "a": "unterminated\n}', /control character in string/, 2], // raw newline inside a string
    ['{"a": "abc', /unterminated string/, 1], // EOF before closing quote
    ['{"a": 1} // \n/* unterminated', /unterminated block comment/, 2],
    ['{"a": 1} trailing', /unexpected trailing content/, 1],
    ['{a: 1}', /unquoted keys are not supported/, 1],
    ["{'a': 1}", /single-quoted strings are not supported/, 1],
    ['{"a": "\\q"}', /invalid escape/, 1],
    ['{"a": 01}', /expected "," or "}"/, 1],
  ];
  for (const [text, re, line] of cases) {
    assert.throws(
      () => parseJsonc(text, 't.jsonc'),
      (e) => {
        assert.ok(e instanceof JsoncError, `expected JsoncError for ${JSON.stringify(text)}, got ${e}`);
        assert.match(e.message, re);
        assert.match(e.message, /t\.jsonc/);
        assert.equal(e.details.line, line);
        return true;
      },
    );
  }
});

test('parseJsonc: nested spans use escaped tokens for deep pointers', () => {
  const text = '{"outer": {"inner/key": [10]}}';
  const { spans } = parseJsonc(text);
  assert.equal(text.slice(spans.get('/outer/inner~1key/0').start, spans.get('/outer/inner~1key/0').end), '10');
});