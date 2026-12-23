// JSONCore 1.3.0 (candidato) — Melhorias 2.6.4: helpers puros para hooks de runtime.
// APIs verificadas no runtime OpenCode 2.6.4 via probe ao vivo (probe264) + docs oficiais:
//  - ctx.tool.hook("execute.after", cb): cb recebe { tool, status, result, error, input, sessionID, ... }
//  - ctx.session.hook("context", cb): cb recebe { system, messages, tools, options, ... };
//    event.system é array de parts { type: "text", text } e pode receber push (guia proativo).
//  - ctx.options: objeto congelado (read-only) das opções do plugin em opencode.json; {} quando não configurado.
// Tudo é fail-safe: a wiring em server.js envolve registros em try/catch; estes helpers são puros.
// Re-verificado em 2026-12-23 contra os docs do OpenCode 2.6.7: shapes de execute.after,
// session.hook('context') e ctx.options inalterados (sem breaking change em 2.6.5–2.6.7).

// Texto do guia proativo (opt-in — custo ~130–177 tok/prompt de contexto).
// Mantido enxuto e factual; cobre as 5 tools + o contrato dry_run default.
export const GUIDE_TEXT =
  'JSONCore is active for this session: for .json/.jsonc files prefer json_inspect (structural outline), ' +
  'json_patch (RFC 6902 edits; dry_run defaults to true — pass dry_run=false to apply; repairs pointer ' +
  'escapes; atomic write + backup + per-file undo), json_undo, json_validate (JSON Schema gate) and ' +
  'json_query (read-only predicate queries over arrays, e.g. where "port>8000", with field projection). ' +
  'Surgical edits preserve comments and formatting byte for byte — prefer json_* tools over generic ' +
  'read/write/edit for JSON files.';

// Tools genéricas de edição que indicam bypass do JSONCore quando atuam sobre JSON.
// (mesma lista que o próprio runtime observa em tool.hook("execute.after"); json_* fica de fora.)
const EDIT_TOOLS = new Set(['write', 'edit', 'patch']);
const JSON_PATH_RE = /\.(jsonc?)$/i;

// Detecta bypass: tool genérica de edição atuando sobre um caminho .json/.jsonc.
// Retorna { tool, path } ou null. Defensivo quanto ao shape do input (path/filePath/file).
export function bypassEventFor(toolName, input) {
  if (typeof toolName !== 'string' || !EDIT_TOOLS.has(toolName)) return null;
  let p = null;
  try {
    p = input && (input.path ?? input.filePath ?? input.file);
  } catch { /* input exótico: ignora */ }
  if (typeof p !== 'string' || !JSON_PATH_RE.test(p)) return null;
  return { tool: toolName, path: p };
}

// Resolve opções do plugin: ctx.options (forma de objeto em opencode.json) + fallback por env
// (precedente do contain). guide: default OFF (opt-in — custo por prompt). bypass: default ON
// (custo zero de prompt; opt-out). Estritos de propósito: nada "truthy" acidental.
export function resolveOptions(ctxOptions, env = {}) {
  const o = ctxOptions && typeof ctxOptions === 'object' ? ctxOptions : {};
  const e = env && typeof env === 'object' ? env : {};
  const guide = o.guide === true || e.JSONCORE_GUIDE === '1';
  const bypass = !(o.bypass === false || e.JSONCORE_BYPASS === '0');
  return { guide, bypass };
}
