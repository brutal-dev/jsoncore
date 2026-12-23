// JSONCore MVP — OpenCode V2 plugin: JSON-native editing tools.
// json_inspect / json_patch / json_undo / json_validate / json_query — validated RFC 6902 patches on JSON files,
// pointer-escape repair, atomic writes with backup, per-file undo stack, JSONL audit log,
// optional JSON Schema validation (draft 2020-12 subset) on patch and standalone.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyPatch, validateOperations, parsePointer, valueAt } from './core/patch.mjs';
import { applySurgical } from './core/surgical.mjs';
import { parseJsonc } from './core/jsonc.mjs';
import { loadJsonFile, saveJsonFile, saveTextFile } from './core/store.mjs';
import { outline } from './core/inspect.mjs';
import { validateSchema, SchemaError } from './core/schema.mjs';
import { normalizeStack, pushUndo, popUndo } from './core/undo.mjs';
import { queryArray } from './core/query.mjs';
import { applyWritePolicy } from './core/writepolicy.mjs';
import { resolveOptions, bypassEventFor, GUIDE_TEXT } from './core/hooks.mjs';

const LOG_DIR = process.env.JSONCORE_LOG_DIR || path.join(os.homedir(), '.jsoncore');

function logEvent(entry) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(path.join(LOG_DIR, 'plugin-log.jsonl'), JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
  } catch {
    /* the audit log must never break a tool call */
  }
}

function errorPayload(err) {
  const details = err && err.details && Object.keys(err.details).length ? err.details : null;
  return JSON.stringify({ error: (err && err.name) || 'Error', message: (err && err.message) || String(err), details });
}

// Fatia 2 (geração guiada condicional): quando o modelo referencia um esquema
// (schema_path/inline), superficies um resumo compacto das restrições no response —
// o conhecimento das restrições fica disponível no contexto para retries e edições
// subsequentes no mesmo arquivo. Condional: só quando um esquema é usado (overhead
// zero quando não há esquema). O plugin é reativo — não injeta o esquema antes da
// geração; as violações já são descritivas (valor > máximo etc.), então este resumo
// complementa (visão holística das restrições), não substitui. Reversível: uma linha.
function schemaConstraintsSummary(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return null;
  const out = {};
  if (Array.isArray(schema.required) && schema.required.length) out.required = schema.required;
  if (schema.additionalProperties === false) out.additionalProperties = false;
  const props = schema.properties;
  if (props && typeof props === 'object' && !Array.isArray(props)) {
    for (const [key, sub] of Object.entries(props)) {
      if (!sub || typeof sub !== 'object' || Array.isArray(sub)) continue;
      const c = {};
      if (sub.type !== undefined) c.type = sub.type;
      if (Array.isArray(sub.enum)) c.enum = sub.enum;
      if (typeof sub.minimum === 'number') c.minimum = sub.minimum;
      if (typeof sub.maximum === 'number') c.maximum = sub.maximum;
      if (typeof sub.pattern === 'string') c.pattern = sub.pattern;
      if (typeof sub.maxLength === 'number') c.maxLength = sub.maxLength;
      if (typeof sub.maxItems === 'number') c.maxItems = sub.maxItems;
      if (Object.keys(c).length) out[key] = c;
    }
  }
  return Object.keys(out).length ? out : null;
}

const VALUE_SCHEMA = { anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }, { type: 'null' }, { type: 'array' }, { type: 'object' }] };

// Resolve a JSON Schema from tool input: schema_path file wins over inline schema.
// baseDir = diretório do schema_path (fronteira para $ref de arquivos locais; null em inline).
function loadSchema(input) {
  if (input && typeof input.schema_path === 'string' && input.schema_path !== '') {
    const abs = path.resolve(input.schema_path);
    return { source: input.schema_path, schema: JSON.parse(fs.readFileSync(abs, 'utf8')), baseDir: path.dirname(abs) };
  }
  if (input && input.schema && typeof input.schema === 'object' && !Array.isArray(input.schema)) {
    return { source: 'inline', schema: input.schema, baseDir: null };
  }
  return null;
}

// Plugin.define é função-identidade em runtime (@opencode/plugin 2.6.1, dist/promise/plugin.js
// e dist/effect/plugin.js: `export function define(plugin) { return plugin; }`). O literal
// abaixo é exatamente o que o define devolvia — mesmo shape consumido pelo OpenCode ({id, setup}).
// O shim elimina a árvore de 209 pacotes / 115 MB e ~600 ms de import a frio, sem mudança de
// comportamento. Verificado na versão 2.6.1; se um futuro SDK tornar o define não-identidade,
// re-adicionar a dependência é o caminho (contrato do loader já é este objeto).
// Re-verificado em 2026-12-23 contra os docs oficiais do runtime 2.6.7 (build/plugins/server):
// o loader continua consumindo o default export {id, setup} — sem breaking change em 2.6.5–2.6.7.
export default {
  id: 'jsoncore',
  async setup(ctx) {
    logEvent({ plugin: 'jsoncore', event: 'setup', version: (ctx.app && ctx.app.version) || null });

    // Relative paths: best-effort resolution against the session directory.
    // Melhoria #5 (aprovada 2026-12-18): JSONCORE_CONTAIN=1 confina todo path ao
    // workspace root (diretório da sessão, else cwd): escapes ../ e paths absolutos
    // fora do root são rejeitados (semântica patchloom --contain). Default OFF —
    // comportamento atual intacto. Decisão ON/OFF pendente.
    const CONTAIN = process.env.JSONCORE_CONTAIN === '1';
    const resolvePath = async (context, p) => {
      if (typeof p !== 'string' || p === '') throw new Error('path must be a non-empty string');
      let abs;
      if (path.isAbsolute(p)) {
        abs = p;
      } else {
        try {
          const s = await ctx.session.get({ sessionID: context.sessionID });
          if (s && s.directory) abs = path.resolve(s.directory, p);
          else abs = path.resolve(p);
        } catch { /* fall back to process cwd */ abs = path.resolve(p); }
      }
      if (CONTAIN) {
        let root;
        try {
          const s = await ctx.session.get({ sessionID: context.sessionID });
          root = s && s.directory ? path.resolve(s.directory) : process.cwd();
        } catch { root = process.cwd(); }
        const rel = path.relative(root, abs);
        if (rel.startsWith('..') || path.isAbsolute(rel)) {
          throw new Error(`path escapes the workspace root (${root}) — contain mode rejected it`);
        }
      }
      return abs;
    };

    await ctx.tool.transform((editor) => {
      editor.add({
        name: 'json_inspect',
        description:
          'Structural outline of a JSON file (keys, types, array lengths, depth 2) or the subtree ' +
          'at a JSON pointer (RFC 6901). Prefer this over reading a whole large JSON file into context.',
        input: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path to the JSON file' },
            node: { type: 'string', description: 'Pointer to a subtree; omit for the full outline' },
            max_bytes: { type: 'number', description: 'Truncation cap for the subtree dump' },
          },
          required: ['path'],
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const t0 = Date.now();
          let filePath = null;
          try {
            filePath = await resolvePath(context, input.path);
            const loaded = loadJsonFile(filePath);
            if (input.node && input.node !== '') {
              const subtree = valueAt(loaded.value, input.node, { repair: false, needLast: false });
              const text = JSON.stringify(subtree, null, 2);
              const cap = typeof input.max_bytes === 'number' && input.max_bytes > 0 ? input.max_bytes : 200000;
              const truncated = text.length > cap;
              logEvent({ tool: 'json_inspect', session: context.sessionID, path: filePath, node: input.node, ok: true, ms: Date.now() - t0 });
              return { content: JSON.stringify({ file: filePath, bytes: loaded.bytes, node: input.node, truncated, subtree: truncated ? text.slice(0, cap) : subtree }, null, 1) };
            }
            logEvent({ tool: 'json_inspect', session: context.sessionID, path: filePath, ok: true, ms: Date.now() - t0 });
            return { content: JSON.stringify({ file: filePath, bytes: loaded.bytes, outline: outline(loaded.value, 2) }, null, 1) };
          } catch (e) {
            logEvent({ tool: 'json_inspect', session: context.sessionID, path: filePath, ok: false, error: String(e && e.message), ms: Date.now() - t0 });
            return { content: errorPayload(e) };
          }
        },
      });

      editor.add({
        name: 'json_patch',
        description:
          'Edit a JSON file with RFC 6902 operations inside ' +
          '{"operations": [...]}. Validates every op with precise errors; repairs pointers with unescaped "/" in keys (malformed pointers are rejected with a suggestion); writes ' +
          'atomically with a .jsoncore.bak backup and records the ' +
          'inverse for json_undo. Prefer this over generic write/edit tools for ANY change to .json files. ' +
          'dry_run defaults to true: previews without writing; set dry_run=false to apply. Efficiency: apply ' +
          'the edit with a single json_patch call; ' +
          'inspect only when the target is unclear; never re-inspect or verify after a successful ' +
          'patch — the result is atomic and validated. JSONC (comments, trailing commas) is edited surgically: ' +
          'untouched text preserved byte for byte. Optional "schema"/"schema_path" rejects schema-violating patches. ' +
          'Optional "write_policy" normalizes eol/whitespace before writing.',
        input: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path to the JSON file' },
            operations: {
              type: 'array',
              description: 'RFC 6902 operations, applied in order',
              items: {
                type: 'object',
                properties: {
                  op: { type: 'string', enum: ['add', 'remove', 'replace', 'move', 'copy', 'test'] },
                  path: { type: 'string', description: 'JSON pointer; keys with "/" escape as "~1", "~" as "~0", "%" as "%25"; "-" appends to arrays' },
                  from: { type: 'string', description: 'Source pointer for move/copy' },
                  value: VALUE_SCHEMA,
                },
                required: ['op', 'path'],
              },
            },
            dry_run: { type: 'boolean', description: 'Preview without writing (default true); set false to apply' },
            schema: { type: 'object', description: 'Inline JSON Schema the result must satisfy' },
            schema_path: { type: 'string', description: 'Path to a JSON Schema file (wins over inline schema)' },
            write_policy: {
              type: 'object',
              description: 'Optional write normalization for this patch',
              properties: {
                normalize_eol: { type: 'string', enum: ['crlf', 'lf'], description: 'Rewrite line endings' },
                trim_trailing_whitespace: { type: 'boolean', description: 'Trim trailing whitespace on edited lines' },
                ensure_final_newline: { type: 'boolean', description: 'Add final newline if missing' },
              },
              additionalProperties: false,
            },
          },
          required: ['path', 'operations'],
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const t0 = Date.now();
          let filePath = null;
          let loaded = null;
          let surgical = null;   // text-level result (surgical engine — JSONC e JSON puro)
          let schemaUsed = null;
          try {
            filePath = await resolvePath(context, input.path);
            validateOperations(input.operations);
            schemaUsed = loadSchema(input);
            loaded = loadJsonFile(filePath);
            // Todo patch passa pelo engine cirúrgico (JSONC E JSON puro): preserva os bytes
            // fora do span editado (CRLF, objetos/arrays inline, linhas em branco). O
            // parseStrict de loadJsonFile não computa spans para JSON puro; o parseJsonc
            // (superset de JSON) produz value+spans que o surgical consome. A equivalência de
            // valor vs. o caminho de valor foi provada pelo differential (saída byte-idêntica).
            const parsed = loaded.jsonc ? loaded : parseJsonc(loaded.text, filePath);
            surgical = applySurgical(loaded.text, input.operations, parsed, {
              indent: loaded.format.indent,
              trailingNewline: loaded.format.trailingNewline,
            });
            const finalValue = surgical.value;
            if (schemaUsed) {
              const check = validateSchema(finalValue, schemaUsed.schema, { baseDir: schemaUsed.baseDir });
              if (!check.valid) {
                throw new SchemaError(
                  `patch result violates the schema (${check.errors.length} violation(s)); nothing was written`,
                  { schema_source: schemaUsed.source, violations: check.errors },
                );
              }
            }
          } catch (e) {
            logEvent({ tool: 'json_patch', session: context.sessionID, path: filePath, ok: false, phase: 'validate/apply', error: String(e && e.message), ms: Date.now() - t0 });
            return { content: errorPayload(e) };
          }
          const repairs = surgical.repairs;
          const base = { file: filePath, operations: input.operations.length, repairs, bytes_before: loaded.bytes, mode: 'surgical' };
          if (schemaUsed) {
            base.schema_checked = schemaUsed.source;
            const cs = schemaConstraintsSummary(schemaUsed.schema);
            if (cs) base.schema_constraints = cs; // fatia 2: restrições disponíveis no contexto
          }
          // Melhoria #3 (mudança de contrato — aprovada pelo usuário 2026-12-18):
          // dry_run default TRUE. Só escreve com dry_run=false explícito.
          // Melhoria #4 (aprovada 2026-12-18): preview também reflete a write_policy.
          const dryRun = input.dry_run !== false;
          if (dryRun) {
            const preview = applyWritePolicy(surgical.text, input.write_policy);
            logEvent({ tool: 'json_patch', session: context.sessionID, path: filePath, ok: true, dry_run: true, write_policy: preview.applied, ms: Date.now() - t0 });
            return { content: JSON.stringify({ ...base, dry_run: true, write_policy: preview.applied, result: surgical.value }, null, 1) };
          }
          // Permission gate — denials must propagate (Tool.Error), never be converted to content.
          // Logged (and rethrown) so the audit trail records denials too.
          try {
            await ctx.permission.assert({
              sessionID: context.sessionID,
              agent: context.agent,
              source: { type: 'tool', messageID: context.messageID, id: context.id },
              action: 'edit',
              resources: [filePath],
              save: [filePath],
            });
          } catch (e) {
            logEvent({ tool: 'json_patch', session: context.sessionID, path: filePath, ok: false, phase: 'permission', error: String(e && e.message), ms: Date.now() - t0 });
            throw e;
          }
          // Melhoria #4 (aprovada 2026-12-18): write_policy normaliza o texto antes da escrita. O undo
          // continua restaurando o texto ORIGINAL verbatim (pré-policy) — a política
          // não entra no estado de undo (restaurar = desfazer tudo, inclusive normalização).
          const policy = applyWritePolicy(surgical.text, input.write_policy);
          const saved = saveTextFile(filePath, policy.text);
          // Patch cirúrgico (JSONC e JSON puro): o undo restaura o texto original verbatim
          // (edições cirúrgicas não têm representação em ops inversas). Entradas legadas em
          // modo 'ops' (pré-fatia) ainda são suportadas pelo json_undo.
          const undoEntry = { mode: 'text', text: loaded.text, ts: Date.now(), file: filePath };
          let undoRecorded = true;
          try {
            const undoKey = `undo:${filePath}`;
            const prev = normalizeStack(await ctx.storage.get(undoKey));
            await ctx.storage.set(undoKey, pushUndo(prev, undoEntry));
          } catch {
            undoRecorded = false; // the write succeeded; undo recording is best-effort
          }
          logEvent({ tool: 'json_patch', session: context.sessionID, path: filePath, ok: true, ops: input.operations.length, repairs, backup: saved.backup, undoRecorded, ms: Date.now() - t0 });
          return { content: JSON.stringify({ ...base, applied: true, backup: saved.backup, undo: undoRecorded, write_policy: policy.applied, bytes_after: saved.bytes }, null, 1) };
        },
      });

      editor.add({
        name: 'json_undo',
        description:
          'Undo the most recent json_patch on a JSON/JSONC file (per-file undo stack — repeated undos ' +
          'walk back through the patch history). Restores the pre-patch state verbatim (the original ' +
          'text, byte for byte). Creates a .jsoncore.bak backup first.',
        input: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path to the JSON file that was patched' },
          },
          required: ['path'],
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const t0 = Date.now();
          let filePath = null;
          try {
            filePath = await resolvePath(context, input.path);
            const undoKey = `undo:${filePath}`;
            let stack = [];
            try { stack = normalizeStack(await ctx.storage.get(undoKey)); } catch { stack = []; }
            const popped = popUndo(stack);
            if (!popped || !popped.entry || (popped.entry.mode !== 'text' && !Array.isArray(popped.entry.ops))) {
              logEvent({ tool: 'json_undo', session: context.sessionID, path: filePath, ok: false, error: 'no undo history', ms: Date.now() - t0 });
              return { content: JSON.stringify({ error: 'NoUndoHistory', message: `No recorded patch to undo for ${filePath}` }) };
            }
            const { entry } = popped;
            // The popped entry is only committed out of the stack AFTER the restore succeeds —
            // a denied permission or failed write leaves the history intact.
            const commitRest = async () => {
              if (popped.stack.length) await ctx.storage.set(undoKey, popped.stack);
              else await ctx.storage.remove(undoKey);
            };
            // Surgical (JSONC) patches: restore the recorded original text verbatim.
            // No parse of the current file needed — undo works even if it got corrupted since.
            if (entry.mode === 'text') {
              try {
                await ctx.permission.assert({
                  sessionID: context.sessionID,
                  agent: context.agent,
                  source: { type: 'tool', messageID: context.messageID, id: context.id },
                  action: 'edit',
                  resources: [filePath],
                  save: [filePath],
                });
              } catch (e) {
                logEvent({ tool: 'json_undo', session: context.sessionID, path: filePath, ok: false, phase: 'permission', error: String(e && e.message), ms: Date.now() - t0 });
                throw e;
              }
              const saved = saveTextFile(filePath, entry.text);
              await commitRest();
              logEvent({ tool: 'json_undo', session: context.sessionID, path: filePath, ok: true, mode: 'text', patchedAt: entry.ts, remaining: popped.stack.length, ms: Date.now() - t0 });
              return { content: JSON.stringify({ file: filePath, undone: 'text-restore', restored_to_state_of: entry.ts, backup: saved.backup, remaining: popped.stack.length }, null, 1) };
            }
            // Entradas legadas (modo 'ops', criadas antes da fatia surgical): reaplica as ops
            // inversas gravadas. Patches novos são sempre modo 'text' (restauração verbatim).
            const loaded = loadJsonFile(filePath);
            const { result } = applyPatch(loaded.value, entry.ops);
            try {
              await ctx.permission.assert({
                sessionID: context.sessionID,
                agent: context.agent,
                source: { type: 'tool', messageID: context.messageID, id: context.id },
                action: 'edit',
                resources: [filePath],
                save: [filePath],
              });
            } catch (e) {
              logEvent({ tool: 'json_undo', session: context.sessionID, path: filePath, ok: false, phase: 'permission', error: String(e && e.message), ms: Date.now() - t0 });
              throw e;
            }
            const saved = saveJsonFile(filePath, result, { format: loaded.format });
            await commitRest();
            logEvent({ tool: 'json_undo', session: context.sessionID, path: filePath, ok: true, ops: entry.ops.length, patchedAt: entry.ts, remaining: popped.stack.length, ms: Date.now() - t0 });
            return { content: JSON.stringify({ file: filePath, undone: entry.ops.length, restored_to_state_of: entry.ts, backup: saved.backup, remaining: popped.stack.length }, null, 1) };
          } catch (e) {
            logEvent({ tool: 'json_undo', session: context.sessionID, path: filePath, ok: false, error: String(e && e.message), ms: Date.now() - t0 });
            return { content: errorPayload(e) };
          }
        },
      });

      editor.add({
        name: 'json_validate',
        description:
          'Validate a JSON file (or subtree at a pointer) against a JSON Schema (inline "schema" or ' +
          '"schema_path" file). Read-only; reports every violation with its JSON pointer, capped at 20. ' +
          'Draft 2020-12 subset: type (unions, integer/number), const, enum, properties/required/' +
          'additionalProperties, items, min/maxItems, minLength/maxLength, pattern, min/max/exclusive, ' +
          'multipleOf, anyOf/allOf/oneOf/not, local "#/..." $ref, unevaluatedProperties. Not supported ' +
          '(clear error): remote $ref, tuple items.',
        input: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path to the JSON file' },
            node: { type: 'string', description: 'Pointer to validate a subtree instead of the whole document' },
            schema: { type: 'object', description: 'Inline JSON Schema' },
            schema_path: { type: 'string', description: 'Path to a JSON Schema file (wins over inline schema)' },
          },
          required: ['path'],
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const t0 = Date.now();
          let filePath = null;
          try {
            filePath = await resolvePath(context, input.path);
            const schemaUsed = loadSchema(input);
            if (!schemaUsed) {
              throw new Error('either "schema" or "schema_path" is required');
            }
            const loaded = loadJsonFile(filePath);
            let target = loaded.value;
            if (input.node && input.node !== '') {
              target = valueAt(loaded.value, input.node, { repair: false, needLast: false });
            }
            const check = validateSchema(target, schemaUsed.schema, { baseDir: schemaUsed.baseDir });
            logEvent({ tool: 'json_validate', session: context.sessionID, path: filePath, node: input.node, schema: schemaUsed.source, valid: check.valid, violations: check.errors.length, ms: Date.now() - t0 });
            return { content: JSON.stringify({ file: filePath, node: input.node || null, schema_source: schemaUsed.source, valid: check.valid, violations: check.errors }, null, 1) };
          } catch (e) {
            logEvent({ tool: 'json_validate', session: context.sessionID, path: filePath, ok: false, error: String(e && e.message), ms: Date.now() - t0 });
            return { content: errorPayload(e) };
          }
        },
      });
      // Melhoria #1 (aprovada pelo usuário 2026-12-18): json_query — consulta read-only com predicado sobre arrays.
      // Inspirado no doc_query do patchloom; gramática mínima (campo op valor).
      editor.add({
        name: 'json_query',
        description:
          'Read-only query over a JSON array: filter items by simple predicates (field=value, ' +
          'field>number, field!=value) and project fields. Avoids reading whole large files into context.',
        input: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path to the JSON file' },
            pointer: { type: 'string', description: 'Pointer to the array to query (RFC 6901)' },
            where: { type: 'string', description: 'Predicate like "name=foo" or "port>8000"; omit to return all items' },
            fields: { type: 'string', description: 'Comma-separated fields to project; omit for full items' },
            limit: { type: 'number', description: 'Max items returned (default 50)' },
          },
          required: ['path', 'pointer'],
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const t0 = Date.now();
          let filePath = null;
          try {
            filePath = await resolvePath(context, input.path);
            const loaded = loadJsonFile(filePath);
            const out = queryArray(loaded.value, input);
            logEvent({ tool: 'json_query', session: context.sessionID, path: filePath, pointer: input.pointer, where: input.where, fields: input.fields, ok: true, returned: out.returned, truncated: out.truncated, ms: Date.now() - t0 });
            return { content: JSON.stringify({ file: filePath, pointer: input.pointer, total_matched: out.total, returned: out.returned, truncated: out.truncated, items: out.items }, null, 1) };
          } catch (e) {
            logEvent({ tool: 'json_query', session: context.sessionID, path: filePath, pointer: input.pointer, where: input.where, fields: input.fields, ok: false, error: String(e && e.message), ms: Date.now() - t0 });
            return { content: errorPayload(e) };
          }
        },
      });
    });

    // Melhorias 2.6.4 (aprovadas pelo usuário 2026-12-18; APIs verificadas no runtime 2.6.4 via
    // probe ao vivo — probe264 — e docs oficiais): observabilidade de bypass (tool.hook
    // execute.after), guia proativo por contexto (session.hook context — opt-in, custo por prompt)
    // e opções via ctx.options (forma de objeto em opencode.json; {} quando não configurado).
    // Registros são fail-safe: runtime sem o hook → loga e segue (o plugin nunca quebra por isso).
    // Re-verificado em 2026-12-23 (docs do runtime 2.6.7): ToolHooks execute.before/after,
    // session.hook('context') com event.system e ctx.options seguem o mesmo shape — sem
    // breaking change em 2.6.5–2.6.7; suite 130/130 verde (Node).
    const opts = resolveOptions(ctx.options, process.env);
    const registrations = [];
    if (opts.bypass) {
      try {
        const reg = await ctx.tool.hook('execute.after', (event) => {
          try {
            const b = bypassEventFor(event.tool, event.input);
            if (b) logEvent({ tool: 'bypass', observedTool: b.tool, path: b.path, status: event.status, session: event.sessionID });
          } catch { /* observação nunca quebra o fluxo do runtime */ }
        });
        if (reg && typeof reg.dispose === 'function') registrations.push(reg);
      } catch (e) {
        logEvent({ plugin: 'jsoncore', event: 'hook-register-failed', hook: 'tool.hook(execute.after)', error: String(e && e.message) });
      }
    }
    if (opts.guide) {
      try {
        const reg = await ctx.session.hook('context', (event) => {
          try {
            if (Array.isArray(event.system)) {
              event.system.push({ type: 'text', text: GUIDE_TEXT });
              logEvent({ plugin: 'jsoncore', event: 'guide-injected', session: event.sessionID }); // observabilidade da injeção
            }
          } catch { /* inject nunca quebra o dispatch */ }
        });
        if (reg && typeof reg.dispose === 'function') registrations.push(reg);
      } catch (e) {
        logEvent({ plugin: 'jsoncore', event: 'hook-register-failed', hook: 'session.hook(context)', error: String(e && e.message) });
      }
    }

    return () => {
      for (const r of registrations) { try { r.dispose(); } catch { /* best-effort */ } }
      return logEvent({ plugin: 'jsoncore', event: 'unload' });
    };
  },
};
