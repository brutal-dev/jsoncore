// JSONCore MVP — RFC 6901 pointers + RFC 6902 patch engine.
// Pure JS, zero dependencies. Structural validation, sequential apply with precise
// per-op errors, pointer-escape repair (unescaped "/" inside keys), non-RFC pointer
// rejection (1.5.0: bare "~" + empty segments; 1.6.0: invalid "%" + pct-decode), inverse (undo) generation.
// All-or-nothing: the patch applies to a clone; the caller writes only on full success.

export class PatchError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'PatchError';
    this.details = details;
  }
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function deepClone(x) {
  return JSON.parse(JSON.stringify(x));
}

export function deepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return a === b;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) { if (!(k in b) || !deepEqual(a[k], b[k])) return false; }
  return true;
}

export function escapeToken(token) {
  // RFC 6901: escape "%" first (literal "%" → "%25"), then "~", then "/"
  return String(token).replace(/%/g, '%25').replace(/~/g, '~0').replace(/\//g, '~1');
}

export function buildPointer(tokens) {
  if (!tokens || tokens.length === 0) return '';
  return '/' + tokens.map(escapeToken).join('/');
}

export function parsePointer(pointer) {
  if (typeof pointer !== 'string') throw new PatchError('pointer must be a string');
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) throw new PatchError(`pointer must start with "/": ${pointer}`);
  if (pointer === '/') throw new PatchError('pointer "/" refers to an empty-string key — use "" (empty pointer) for the document root');
  const raw = pointer.slice(1).split('/');
  // 1.5.0/1.6.0 — ampla rejeição de pointers não-RFC (registrado como candidato futuro; aprovação do
  // usuário 2026-12-19: "rejeição ampla de pointers não-RFC, implemente" + "siga com os candidatos
  // futuros"). Classes, todas com erro acionável (sugestão) em vez de literal silencioso:
  // (1) "~" solto — RFC 6901 só permite "~" dentro dos escapes "~0" (~) e "~1" (/);
  // (2) "%" inválido — RFC 6901 exige "%" seguido de exatamente dois dígitos hex; "%" literal deve
  //     ser "%25" (1.6.0: rejeição RFC-consistente; decodificação "%xx" single-pass APÓS ~0/~1,
  //     preservando a semântica ~ existente byte a byte);
  // (3) segmento vazio (//" duplicado ou "/" final) — RFC-válido (chave de string vazia), mas
  //     quase sempre typo; tradeoff registrado: chaves de string vazia deixam de ser endereçáveis
  //     (caso patológico, aceito).
  for (let i = 0; i < raw.length; i++) {
    const seg = raw[i];
    if (/~(?![01])/.test(seg)) {
      const fixedRaw = raw.map((s) => s.replace(/~(?![01])/g, '~0'));
      throw new PatchError(`invalid "~" escape in segment "${seg}" of "${pointer}": RFC 6901 allows only "~0" (for "~") and "~1" (for "/") — did you mean "/${fixedRaw.join('/')}"?`);
    }
    if (/%(?![0-9a-fA-F]{2})/.test(seg)) {
      const fixedRaw = raw.map((s) => s.replace(/%(?![0-9a-fA-F]{2})/g, '%25'));
      throw new PatchError(`invalid "%" in segment "${seg}" of "${pointer}": RFC 6901 requires "%" followed by exactly two hex digits — a literal "%" must be encoded as "%25" — did you mean "/${fixedRaw.join('/')}"?`);
    }
    if (seg === '') {
      throw new PatchError(`empty pointer segment in "${pointer}" (double "/" or trailing "/"): RFC 6901 would read it as an empty-string key — remove the extra "/" if not intended`);
    }
  }
  // decode: ~1/~0 first (semantics 1.4.0/1.5.0 intacta), then pct single-pass (no re-decode:
  // "%2541" → "%41" literal, NÃO "A")
  return raw.map((t) => t.replace(/~1/g, '/').replace(/~0/g, '~').replace(/%([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
}

const VALID_OPS = new Set(['add', 'remove', 'replace', 'move', 'copy', 'test']);

export function validateOperations(ops) {
  if (!Array.isArray(ops)) throw new PatchError('operations must be an array');
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    const at = `op ${i}`;
    if (!isPlainObject(op)) throw new PatchError(`${at}: not an object`);
    if (!VALID_OPS.has(op.op)) throw new PatchError(`${at}: unknown op ${JSON.stringify(op.op)} (allowed: add, remove, replace, move, copy, test)`);
    if (typeof op.path !== 'string') throw new PatchError(`${at}: path must be a string`);
    if (op.path !== '' && !op.path.startsWith('/')) throw new PatchError(`${at}: path must start with "/": ${op.path}`);
    if ((op.op === 'move' || op.op === 'copy') && typeof op.from !== 'string') throw new PatchError(`${at}: ${op.op} requires "from"`);
    if ((op.op === 'add' || op.op === 'replace' || op.op === 'test') && !('value' in op)) throw new PatchError(`${at}: ${op.op} requires "value"`);
    try {
      parsePointer(op.path);
      if (typeof op.from === 'string' && op.from !== '') parsePointer(op.from);
    } catch (e) {
      throw new PatchError(`${at}: ${e.message}`);
    }
  }
}

function isArrayIndex(token) {
  return typeof token === 'string' && /^(0|[1-9][0-9]*)$/.test(token);
}

function childExists(container, token) {
  if (Array.isArray(container)) return isArrayIndex(token) && Number(token) < container.length;
  if (isPlainObject(container)) return Object.prototype.hasOwnProperty.call(container, token);
  return false;
}

function childAt(container, token) {
  return Array.isArray(container) ? container[Number(token)] : container[token];
}

// Resolve parent path + last token. On exact failure, retry with deterministic merge
// candidates (recovers keys containing "/" that the model emitted unescaped, e.g.
// "/paths/@ui/*" for the key "@ui/*"). needLast=true (replace/remove/test/move-source):
// the last token must already exist; needLast=false (add/move-target): walk success is enough.
export function resolveTarget(root, tokens, { repair = true, needLast = true } = {}) {
  if (tokens.length === 0) return { parent: root, last: undefined, tokensUsed: [], repaired: false };
  const walk = (tk) => {
    let cur = root;
    for (let k = 0; k < tk.length - 1; k++) {
      if (!childExists(cur, tk[k])) throw new PatchError(`path not found: ${tk[k]}`);
      cur = childAt(cur, tk[k]);
    }
    return { parent: cur, last: tk[tk.length - 1], tokensUsed: tk };
  };
  const valid = (r) => !needLast || childExists(r.parent, r.last);
  let walkError = null;
  let r = null;
  try { r = walk(tokens); } catch (e) { walkError = e; }
  if (r && valid(r)) return { ...r, repaired: false };
  // 1.4.0/1.5.0 — pointer-typo guard (P3 gap): when a segment contains "." and does not resolve,
  // but splitting it on "." yields an existing path, it is almost certainly a typo where "/" was
  // replaced by "." (e.g. "/logging.outputs/-"). Raise a clear, actionable error instead of letting
  // repair merge the tokens into a bogus literal root key. 1.5.0 extends coverage to the LAST token
  // (the 1.4.0 loop stopped at len-2, so "/servers/0/logging.outputs" fell through to a plain
  // "path not found" without suggestion). Narrow heuristic unchanged: fires only on a strong typo
  // signal; legitimate keys containing "." (which resolve) and slash escape-repair (segments
  // without ".") are unaffected. failIndex = last token index that failed to resolve.
  const dotTypoSuggestion = (failIndex) => {
    for (let k = 0; k <= failIndex; k++) {
      const seg = tokens[k];
      if (typeof seg !== 'string' || seg.indexOf('.') === -1) continue;
      let cur = root, reachOk = true;
      for (let j = 0; j < k; j++) {
        if (!childExists(cur, tokens[j])) { reachOk = false; break; }
        cur = childAt(cur, tokens[j]);
      }
      if (!reachOk || childExists(cur, seg)) continue;
      const parts = seg.split('.');
      let c2 = cur, splitOk = true;
      for (let j = 0; j < parts.length - 1; j++) {
        if (!childExists(c2, parts[j])) { splitOk = false; break; }
        c2 = childAt(c2, parts[j]);
      }
      if (splitOk && childExists(c2, parts[parts.length - 1])) {
        const suggested = buildPointer([...tokens.slice(0, k), ...parts, ...tokens.slice(k + 1)]);
        return `"${seg}" — "." is not a JSON-Pointer separator (RFC 6901 uses "/"); did you mean "${suggested}"?`;
      }
    }
    return null;
  };
  if (!walkError) {
    // walk succeeded but the last token is missing (needLast): genuine error, merging cannot fix it
    const sug = dotTypoSuggestion(tokens.length - 1);
    if (sug) throw new PatchError(`path not found: ${sug}`);
    throw new PatchError(`path not found: ${tokens[tokens.length - 1]}`);
  }
  const sugMid = dotTypoSuggestion(tokens.length - 2);
  if (sugMid) throw new PatchError(`path not found: ${sugMid}`);
  if (!repair || tokens.length < 2) throw walkError;
  // candidates: (1) trailing absorb, smallest key absorb first (i descending);
  // (2) when needLast, remaining pairs, longer span first
  const candidates = [];
  for (let i = tokens.length - 2; i >= 0; i--) candidates.push([i, tokens.length - 1]);
  if (needLast) {
    for (let span = tokens.length; span >= 3; span--) {
      for (let i = 0; i + span <= tokens.length; i++) {
        const j = i + span - 1;
        if (j === tokens.length - 1) continue;
        candidates.push([i, j]);
      }
    }
  }
  for (const [i, j] of candidates) {
    const merged = [...tokens.slice(0, i), tokens.slice(i, j + 1).join('/'), ...tokens.slice(j + 1)];
    try {
      const cand = walk(merged);
      if (valid(cand)) return { ...cand, repaired: true, mergedFrom: [i, j] };
    } catch { /* next candidate */ }
  }
  throw walkError;
}

// Value at a pointer (resolves parents; root pointer returns the whole document).
export function valueAt(root, pointer, options = {}) {
  const r = resolveTarget(root, parsePointer(pointer), options);
  if (r.tokensUsed.length === 0) return r.parent;
  return childAt(r.parent, r.last);
}

// Apply a patch sequentially to a clone of `doc`. Returns { result, undo, repairs }.
// `undo` is the inverse operation list (apply in order to restore the original document).
export function applyPatch(doc, ops, options = {}) {
  const { repair = true } = options;
  validateOperations(ops);
  let d = deepClone(doc);
  const undo = [];
  let repairs = 0;

  const resolve = (pointer, opLabel, needLast = true) => {
    let tokens;
    try { tokens = parsePointer(pointer); }
    catch (e) { throw new PatchError(`${opLabel}: ${e.message}`); }
    try {
      const r = resolveTarget(d, tokens, { repair, needLast });
      if (r.repaired) repairs++;
      return r;
    } catch (e) {
      throw new PatchError(`${opLabel}: ${e.message}`);
    }
  };

  // RFC 6902 add: object key create-or-replace; array insert at index or append with "-".
  // record=false when called internally by move (which pushes its own composite inverse).
  const doAdd = (target, value, opLabel, record = true) => {
    const { parent, last, tokensUsed } = target;
    let inverse = null;
    if (last === '-' && Array.isArray(parent)) {
      const idx = parent.length;
      parent.push(value);
      inverse = { op: 'remove', path: buildPointer([...tokensUsed.slice(0, -1), String(idx)]) };
    } else if (Array.isArray(parent)) {
      if (!isArrayIndex(last)) throw new PatchError(`${opLabel}: array index must be a non-negative integer: ${last}`);
      const idx = Number(last);
      if (idx < 0 || idx > parent.length) throw new PatchError(`${opLabel}: array index out of range: ${idx} (length ${parent.length})`);
      parent.splice(idx, 0, value);
      inverse = { op: 'remove', path: buildPointer([...tokensUsed.slice(0, -1), last]) };
    } else if (isPlainObject(parent)) {
      const existed = Object.prototype.hasOwnProperty.call(parent, last);
      const old = existed ? deepClone(parent[last]) : undefined;
      parent[last] = value;
      inverse = existed ? { op: 'replace', path: buildPointer(tokensUsed), value: old } : { op: 'remove', path: buildPointer(tokensUsed) };
    } else {
      throw new PatchError(`${opLabel}: parent is neither an object nor an array`);
    }
    if (record) undo.push(inverse);
  };

  const doRemove = (target, opLabel) => {
    const { parent, last, tokensUsed } = target;
    if (!childExists(parent, last)) throw new PatchError(`${opLabel}: path not found: ${buildPointer(tokensUsed)}`);
    const old = deepClone(childAt(parent, last));
    if (Array.isArray(parent)) {
      const idx = Number(last);
      parent.splice(idx, 1);
      undo.push({ op: 'add', path: buildPointer([...tokensUsed.slice(0, -1), last]), value: old });
    } else {
      delete parent[last];
      undo.push({ op: 'add', path: buildPointer(tokensUsed), value: old });
    }
  };

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    const at = `op ${i}`;

    // root-level ops (pointer "")
    const rootTokens = (() => { try { return parsePointer(op.path); } catch { return null; } })();
    if (rootTokens && rootTokens.length === 0) {
      if (op.op === 'add' || op.op === 'replace') {
        undo.push({ op: 'replace', path: '', value: deepClone(d) });
        d = op.value;
        continue;
      }
      throw new PatchError(`${at}: root-level ${op.op} is not supported (pointer "")`);
    }

    try {
      if (op.op === 'test') {
        const t = resolve(op.path, `${at} test`);
        if (!childExists(t.parent, t.last)) throw new PatchError(`${at} test: path not found: ${op.path}`);
        const actual = childAt(t.parent, t.last);
        if (!deepEqual(actual, op.value)) {
          throw new PatchError(`${at} test failed: got ${JSON.stringify(actual)} at ${op.path}, expected ${JSON.stringify(op.value)}`);
        }
        continue; // no undo needed
      }

      if (op.op === 'add' || op.op === 'replace') {
        const t = resolve(op.path, op.op === 'add' ? at : `${at} replace`, op.op === 'add' ? false : true);
        if (op.op === 'add') {
          if (childExists(t.parent, t.last) && !Array.isArray(t.parent)) {
            // RFC 6902: add on an existing object key replaces it
            const old = deepClone(t.parent[t.last]);
            t.parent[t.last] = op.value;
            undo.push({ op: 'replace', path: buildPointer(t.tokensUsed), value: old });
          } else {
            doAdd(t, op.value, at);
          }
          continue;
        }
        if (!childExists(t.parent, t.last)) throw new PatchError(`${at} replace: path not found: ${op.path}`);
        const old = deepClone(childAt(t.parent, t.last));
        if (Array.isArray(t.parent)) t.parent[Number(t.last)] = op.value;
        else t.parent[t.last] = op.value;
        undo.push({ op: 'replace', path: buildPointer(t.tokensUsed), value: old });
        continue;
      }

      if (op.op === 'remove') {
        const t = resolve(op.path, `${at} remove`, true);
        doRemove(t, at);
        continue;
      }

      if (op.op === 'move') {
        if (typeof op.from !== 'string') throw new PatchError(`${at} move: requires "from"`);
        const src = resolve(op.from, `${at} move from`);
        if (src.tokensUsed.length === 0) throw new PatchError(`${at} move: root "from" is not supported`);
        if (!childExists(src.parent, src.last)) throw new PatchError(`${at} move: from path not found: ${op.from}`);
        const value = deepClone(childAt(src.parent, src.last));
        const dst = resolve(op.path, `${at} move to`, false);
        if (dst.tokensUsed.length === 0) throw new PatchError(`${at} move: root "path" is not supported`);
        // add at destination (RFC semantics), then remove source
        doAdd(dst, value, `${at} move`, false);
        const srcAfter = resolveTarget(d, parsePointer(op.from), { repair });
        if (childExists(srcAfter.parent, srcAfter.last)) {
          if (Array.isArray(srcAfter.parent)) srcAfter.parent.splice(Number(srcAfter.last), 1);
          else delete srcAfter.parent[srcAfter.last];
        }
        undo.push({ op: 'move', from: buildPointer(dst.tokensUsed), path: buildPointer(src.tokensUsed) });
        continue;
      }

      if (op.op === 'copy') {
        if (typeof op.from !== 'string') throw new PatchError(`${at} copy: requires "from"`);
        const src = resolve(op.from, `${at} copy from`);
        if (src.tokensUsed.length === 0) throw new PatchError(`${at} copy: root "from" is not supported`);
        if (!childExists(src.parent, src.last)) throw new PatchError(`${at} copy: from path not found: ${op.from}`);
        const value = deepClone(childAt(src.parent, src.last));
        const dst = resolve(op.path, `${at} copy to`, false);
        if (dst.tokensUsed.length === 0) throw new PatchError(`${at} copy: root "path" is not supported`);
        doAdd(dst, value, `${at} copy`);
        continue; // doAdd already pushed the correct inverse (remove, or replace-restore if key existed)
      }

      throw new PatchError(`${at}: unreachable op (validated earlier)`);
    } catch (e) {
      if (e instanceof PatchError) throw e;
      throw new PatchError(`${at}: ${e.message}`);
    }
  }

  // inverse operations must be applied in REVERSE order to restore the original document
  return { result: d, undo: undo.reverse(), repairs };
}
