// JSONCore — surgical text-level patch application for JSONC documents.
// Instead of re-serializing (which destroys comments and exotic formatting), each op
// splices the source text at the value/member span recorded by parseJsonc. Everything
// outside the edited span — comments, blank lines, key order, quoting — is preserved
// byte for byte.
//
// Span maintenance is INCREMENTAL: each splice shifts/re-keys the affected span
// entries, registers spans for inserted fragments, and mutates the value tree in
// place — no full re-parse per op. Any unexpected state (partial overlap, fragment
// that fails to parse) falls back to a full re-parse (the legacy strategy), so the
// output is always equivalent to the legacy engine — only the speed differs.
//
// Supported: add / remove / replace / move / copy / test (same RFC 6902 semantics as
// the value-level engine, including escape repair via resolveTarget). Root add/replace
// rewrites the whole document. Escape repair counts are reported like applyPatch.
//
// Contract: `text` must be BOM-stripped (loadJsonFile strips the BOM once before this
// engine; parseJsonc spans are relative to the stripped text). Same contract as legacy.

import {
  PatchError, validateOperations, parsePointer, buildPointer, resolveTarget, deepEqual, deepClone, escapeToken,
} from './patch.mjs';
import { parseJsonc } from './jsonc.mjs';

const isArrayIndex = (t) => typeof t === 'string' && /^(0|[1-9][0-9]*)$/.test(t);
const childAt = (c, t) => (Array.isArray(c) ? c[Number(t)] : c[t]);
const hasChild = (c, t) => (Array.isArray(c) ? isArrayIndex(t) && Number(t) < c.length : Object.prototype.hasOwnProperty.call(c, t));

// Indent of the line containing `pos` (leading whitespace run).
function lineIndentAt(text, pos) {
  const lineStart = text.lastIndexOf('\n', pos - 1) + 1;
  const m = /^[ \t]*/.exec(text.slice(lineStart));
  return m ? m[0] : '';
}

// Serialize `value` for insertion at column `baseIndent` with indent unit `unit`.
// Multi-line containers get every line after the first re-indented to baseIndent.
// `multiline=false` (single-line source document) forces compact JSON.
function formatValue(value, baseIndent, unit, multiline) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (!multiline) return JSON.stringify(value);
  const s = JSON.stringify(value, null, unit);
  if (!baseIndent) return s;
  return s.split('\n').map((l, i) => (i === 0 ? l : baseIndent + l)).join('\n');
}

// Round-trip an op value so the mutated tree equals what re-parsing the inserted text
// would produce (e.g. -0 → 0, NaN → null), preserving legacy parity exactly.
const normalize = (v) => {
  try { return JSON.parse(JSON.stringify(v)); } catch { return v; }
};

export function applySurgical(text, ops, parsed, { indent = '  ', trailingNewline = true } = {}) {
  validateOperations(ops);
  const unit = indent;
  const multiline = text.includes('\n');
  // deepClone once: the caller's parsed tree is never mutated (legacy invariant).
  let cur = { text, value: deepClone(parsed.value), spans: new Map(parsed.spans), memberSpans: new Map(parsed.memberSpans) };
  let repairs = 0;

  const reparse = (newText) => {
    const p = parseJsonc(newText);
    cur = { text: newText, value: p.value, spans: p.spans, memberSpans: p.memberSpans };
  };

  // ---- incremental machinery ----

  // Parse an inserted value fragment and register its spans at absolute positions.
  const registerFragment = (ptr, offset, fragmentText) => {
    let fp;
    try { fp = parseJsonc(fragmentText); } catch { return false; }
    for (const [rel, sp] of fp.spans) cur.spans.set(ptr + rel, { start: offset + sp.start, end: offset + sp.end });
    for (const [rel, sp] of fp.memberSpans) cur.memberSpans.set(ptr + rel, { start: offset + sp.start, end: offset + sp.end });
    return true;
  };

  // Shift/clean span entries around the edited region [cutStart, cutEnd) by delta.
  // allowInsideDelete (replace/remove): entries fully inside the region are the target
  // + descendants — removed. add kinds expect nothing inside the insertion region.
  const shiftMaps = (cutStart, cutEnd, delta, allowInsideDelete) => {
    let ok = true;
    const step = (map) => {
      if (!ok) return;
      const dels = [];
      const sets = [];
      for (const [key, sp] of map) {
        if (sp.end <= cutStart) continue; // entirely before the region
        if (sp.start >= cutEnd) { sets.push([key, { start: sp.start + delta, end: sp.end + delta }]); continue; } // entirely after
        if (sp.start < cutStart && sp.end >= cutEnd) { sets.push([key, { start: sp.start, end: sp.end + delta }]); continue; } // ancestor
        if (sp.start >= cutStart && sp.end <= cutEnd) {
          if (!allowInsideDelete) { ok = false; return; }
          dels.push(key);
          continue;
        }
        ok = false; // partial overlap — unexpected, fall back
        return;
      }
      for (const k of dels) map.delete(k);
      for (const [k, sp] of sets) map.set(k, sp);
    };
    step(cur.spans);
    step(cur.memberSpans);
    return ok;
  };

  // Rename array child pointers after a structural change at index idx.
  const rekeyArrayChildren = (parentPtr, idx, mode) => {
    const prefix = parentPtr + '/';
    const step = (map) => {
      const moves = [];
      for (const [key, sp] of map) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const slash = rest.indexOf('/');
        const tok = slash === -1 ? rest : rest.slice(0, slash);
        if (!isArrayIndex(tok)) continue;
        const j = Number(tok);
        const tail = rest.slice(tok.length);
        if (mode === 'remove') {
          if (j === idx) moves.push([key, null, sp]);
          else if (j > idx) moves.push([key, prefix + (j - 1) + tail, sp]);
        } else if (j >= idx) moves.push([key, prefix + (j + 1) + tail, sp]);
      }
      if (!moves.length) return;
      for (const [oldKey] of moves) map.delete(oldKey);
      for (const [, newKey, sp] of moves) if (newKey !== null) map.set(newKey, sp);
    };
    step(cur.spans);
    step(cur.memberSpans);
  };

  const commitSplice = (newText, cutStart, cutEnd, meta) => {
    if (meta.forceFull) { reparse(newText); return; }
    const delta = newText.length - cur.text.length;
    const allowInside = meta.kind === 'replace' || meta.kind === 'remove';
    if (!shiftMaps(cutStart, cutEnd, delta, allowInside)) { reparse(newText); return; }
    if (meta.rekey) rekeyArrayChildren(meta.rekey.ptr, meta.rekey.idx, meta.rekey.mode);
    if (meta.fragment && !registerFragment(meta.fragment.ptr, meta.fragment.offset, meta.fragment.text)) { reparse(newText); return; }
    if (meta.memberSpan) cur.memberSpans.set(meta.memberSpan.ptr, meta.memberSpan.span);
    cur.text = newText;
  };

  // ---- resolution + text edit sites ----

  const resolveSpan = (pointer, label, needLast) => {
    let tokens;
    try { tokens = parsePointer(pointer); }
    catch (e) { throw new PatchError(`${label}: ${e.message}`); }
    let r;
    try { r = resolveTarget(cur.value, tokens, { repair: true, needLast }); }
    catch (e) { throw new PatchError(`${label}: ${e.message}`); }
    if (r.repaired) repairs++;
    return { ...r, ptr: buildPointer(r.tokensUsed) };
  };

  const requireSpan = (ptr, label) => {
    const span = cur.spans.get(ptr);
    if (!span) throw new PatchError(`${label}: internal error — no source span for ${ptr}`);
    return span;
  };

  // Remove [start,end) covering a member/item, cleaning the adjacent comma.
  // Forward comma (standard layout): cut through it AND collapse the whitespace before
  // the member so no blank line is left. Backward comma (trailing-comma styles): cut
  // from that comma through the member end.
  const removeSpanWithComma = (start, end, meta) => {
    let cutStart = start;
    let cutEnd = end;
    let p = cutEnd;
    while (p < cur.text.length && /\s/.test(cur.text[p])) p++;
    if (cur.text[p] === ',') {
      cutEnd = p + 1;
      p = cutStart - 1;
      while (p >= 0 && /\s/.test(cur.text[p])) p--;
      cutStart = p + 1; // keep everything up to the previous sibling's last char (or '{'/'[')
    } else {
      p = cutStart - 1;
      while (p >= 0 && /\s/.test(cur.text[p])) p--;
      if (p >= 0 && cur.text[p] === ',') cutStart = p;
    }
    const newText = cur.text.slice(0, cutStart) + cur.text.slice(cutEnd);
    commitSplice(newText, cutStart, cutEnd, meta);
  };

  const addObjectMember = (parentPtr, parent, key, value, label) => {
    const parentSpan = requireSpan(parentPtr, label);
    const prefix = parentPtr + '/';
    // Last direct member BY POSITION (robust to map iteration order after incremental re-keys).
    let lastMember = null;
    for (const [ptr, m] of cur.memberSpans) {
      if (ptr.startsWith(prefix) && !ptr.slice(prefix.length).includes('/')) {
        if (!lastMember || m.end > lastMember.end) lastMember = m;
      }
    }
    const ptr = parentPtr + '/' + escapeToken(key);
    const val = normalize(value);
    parent[key] = val;
    if (!lastMember) {
      // empty object: insert after '{'. In the multiline case the original whitespace
      // between the braces already carries the newline before '}', so we only add the
      // leading newline + the member itself.
      const open = parentSpan.start;
      const close = parentSpan.end - 1;
      const between = cur.text.slice(open + 1, close);
      const outer = lineIndentAt(cur.text, close);
      const inner = outer + unit;
      const nl = /\n/.test(between);
      const valueText = nl ? formatValue(value, inner, unit, multiline) : formatValue(value, '', unit, multiline);
      const keyText = JSON.stringify(key) + ': ';
      const inserted = nl ? '\n' + inner + keyText + valueText : keyText + valueText;
      const newText = cur.text.slice(0, open + 1) + inserted + cur.text.slice(open + 1);
      const keyStart = open + 1 + (nl ? 1 + inner.length : 0);
      const valueStart = keyStart + keyText.length;
      commitSplice(newText, open + 1, open + 1, {
        kind: 'add-member',
        fragment: { ptr, offset: valueStart, text: valueText },
        memberSpan: { ptr, span: { start: keyStart, end: valueStart + valueText.length } },
      });
    } else {
      // non-empty: insert after the last member's value; drop an adjacent trailing comma
      let insPos = lastMember.end;
      let skip = 0;
      if (cur.text[insPos] === ',') skip = 1;
      const memberIndent = multiline ? lineIndentAt(cur.text, lastMember.start) : '';
      const sep = multiline ? ',\n' + memberIndent : ', ';
      const valueText = formatValue(value, memberIndent, unit, multiline);
      const keyText = JSON.stringify(key) + ': ';
      const inserted = sep + keyText + valueText;
      const newText = cur.text.slice(0, insPos) + inserted + cur.text.slice(insPos + skip);
      const keyStart = insPos + sep.length;
      const valueStart = keyStart + keyText.length;
      commitSplice(newText, insPos, insPos + skip, {
        kind: 'add-member',
        fragment: { ptr, offset: valueStart, text: valueText },
        memberSpan: { ptr, span: { start: keyStart, end: valueStart + valueText.length } },
      });
    }
  };

  const appendToArray = (parentPtr, parent, value, label) => {
    const parentSpan = requireSpan(parentPtr, label);
    const len = parent.length;
    const ptr = parentPtr + '/' + len; // index of the new item
    const val = normalize(value);
    parent.push(val);
    if (len === 0) {
      const open = parentSpan.start; // '['
      const close = parentSpan.end - 1; // ']'
      const between = cur.text.slice(open + 1, close);
      const outer = lineIndentAt(cur.text, close);
      const inner = outer + unit;
      const nl = /\n/.test(between);
      const valueText = nl ? formatValue(value, inner, unit, multiline) : formatValue(value, '', unit, multiline);
      const inserted = nl ? '\n' + inner + valueText : valueText;
      const newText = cur.text.slice(0, open + 1) + inserted + cur.text.slice(open + 1);
      const offset = open + 1 + (nl ? 1 + inner.length : 0);
      commitSplice(newText, open + 1, open + 1, { kind: 'add-item', fragment: { ptr, offset, text: valueText } });
      return;
    }
    const lastSpan = requireSpan(parentPtr + '/' + (len - 1), label);
    const itemIndent = multiline ? lineIndentAt(cur.text, lastSpan.start) : '';
    let insPos = lastSpan.end;
    let skip = 0;
    if (cur.text[insPos] === ',') skip = 1;
    const sep = multiline ? ',\n' + itemIndent : ', ';
    const valueText = formatValue(value, itemIndent, unit, multiline);
    const inserted = sep + valueText;
    const newText = cur.text.slice(0, insPos) + inserted + cur.text.slice(insPos + skip);
    const offset = insPos + sep.length;
    commitSplice(newText, insPos, insPos + skip, { kind: 'add-item', fragment: { ptr, offset, text: valueText } });
  };

  const doReplaceText = (target, value, label) => {
    const span = requireSpan(target.ptr, label);
    const base = lineIndentAt(cur.text, span.start);
    const inserted = formatValue(value, base, unit, multiline);
    const newText = cur.text.slice(0, span.start) + inserted + cur.text.slice(span.end);
    const { parent, last } = target;
    const val = normalize(value);
    if (Array.isArray(parent)) parent[Number(last)] = val;
    else parent[last] = val;
    commitSplice(newText, span.start, span.end, {
      kind: 'replace',
      fragment: { ptr: target.ptr, offset: span.start, text: inserted },
    });
  };

  const doRemoveText = (target, label) => {
    const { parent, last, tokensUsed, ptr } = target;
    if (Array.isArray(parent)) {
      const span = requireSpan(ptr, label);
      const idx = Number(last);
      parent.splice(idx, 1);
      const parentPtr = buildPointer(tokensUsed.slice(0, -1));
      removeSpanWithComma(span.start, span.end, { kind: 'remove', rekey: { ptr: parentPtr, idx, mode: 'remove' } });
      return;
    }
    const m = cur.memberSpans.get(ptr);
    if (!m) throw new PatchError(`${label}: internal error — no member span for ${ptr}`);
    delete parent[last];
    removeSpanWithComma(m.start, m.end, { kind: 'remove', rekey: null });
  };

  const doAddText = (target, value, label) => {
    const { parent, last, tokensUsed } = target;
    if (!Array.isArray(parent) && (parent === null || typeof parent !== 'object')) {
      throw new PatchError(`${label}: parent is neither an object nor an array`);
    }
    const parentPtr = buildPointer(tokensUsed.slice(0, -1));
    if (last === '-' && Array.isArray(parent)) { appendToArray(parentPtr, parent, value, label); return; }
    if (Array.isArray(parent)) {
      if (!isArrayIndex(last)) throw new PatchError(`${label}: array index must be a non-negative integer: ${last}`);
      const idx = Number(last);
      if (idx > parent.length) throw new PatchError(`${label}: array index out of range: ${idx} (length ${parent.length})`);
      if (idx === parent.length) { appendToArray(parentPtr, parent, value, label); return; }
      const itemSpan = requireSpan(parentPtr + '/' + idx, label);
      const itemIndent = multiline ? lineIndentAt(cur.text, itemSpan.start) : '';
      const sep = multiline ? ',\n' + itemIndent : ', ';
      const valueText = formatValue(value, itemIndent, unit, multiline);
      const inserted = valueText + sep;
      const newText = cur.text.slice(0, itemSpan.start) + inserted + cur.text.slice(itemSpan.start);
      const ptr = parentPtr + '/' + idx;
      const val = normalize(value);
      parent.splice(idx, 0, val);
      commitSplice(newText, itemSpan.start, itemSpan.start, {
        kind: 'add-item',
        rekey: { ptr: parentPtr, idx, mode: 'insert' },
        fragment: { ptr, offset: itemSpan.start, text: valueText },
      });
      return;
    }
    if (hasChild(parent, last)) {
      // RFC 6902: add on an existing object key replaces it
      doReplaceText(target, value, label);
      return;
    }
    addObjectMember(parentPtr, parent, last, value, label);
  };

  const itemIndent0 = (s) => s.start; // alias kept explicit for readability

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    const at = `op ${i}`;
    const rootTokens = (() => { try { return parsePointer(op.path); } catch { return null; } })();

    if (rootTokens && rootTokens.length === 0) {
      if (op.op === 'add' || op.op === 'replace') {
        let text = formatValue(op.value, '', unit, multiline);
        if (trailingNewline) text += '\n';
        reparse(text);
        continue;
      }
      throw new PatchError(`${at}: root-level ${op.op} is not supported (pointer "")`);
    }

    try {
      if (op.op === 'test') {
        const t = resolveSpan(op.path, `${at} test`, true);
        const actual = childAt(t.parent, t.last);
        if (!deepEqual(actual, op.value)) {
          throw new PatchError(`${at} test failed: got ${JSON.stringify(actual)} at ${op.path}, expected ${JSON.stringify(op.value)}`);
        }
        continue; // no state change
      }

      if (op.op === 'add' || op.op === 'replace') {
        const t = resolveSpan(op.path, op.op === 'add' ? at : `${at} replace`, op.op === 'add' ? false : true);
        if (op.op === 'replace' && !Array.isArray(t.parent) && !hasChild(t.parent, t.last)) {
          throw new PatchError(`${at} replace: path not found: ${op.path}`);
        }
        if (op.op === 'replace') { doReplaceText(t, op.value, `${at} replace`); continue; }
        doAddText(t, op.value, at);
        continue;
      }

      if (op.op === 'remove') {
        const t = resolveSpan(op.path, `${at} remove`, true);
        if (t.tokensUsed.length === 0) throw new PatchError(`${at} remove: cannot remove the root`);
        doRemoveText(t, `${at} remove`);
        continue;
      }

      if (op.op === 'copy' || op.op === 'move') {
        const src = resolveSpan(op.from, `${at} ${op.op} from`, true);
        if (src.tokensUsed.length === 0) throw new PatchError(`${at} ${op.op}: root "from" is not supported`);
        const value = deepClone(childAt(src.parent, src.last));
        const dst = resolveSpan(op.path, `${at} ${op.op} to`, false);
        if (dst.tokensUsed.length === 0) throw new PatchError(`${at} ${op.op}: root "path" is not supported`);
        doAddText(dst, value, `${at} ${op.op}`);
        if (op.op === 'move') {
          // re-resolve against the updated document, then remove the source
          const srcAfter = resolveSpan(op.from, `${at} move source`, true);
          doRemoveText(srcAfter, `${at} move source`);
        }
        continue;
      }

      throw new PatchError(`${at}: unreachable op (validated earlier)`);
    } catch (e) {
      if (e instanceof PatchError) throw e;
      throw new PatchError(`${at}: ${e.message}`);
    }
  }

  return { text: cur.text, value: cur.value, repairs };
}
