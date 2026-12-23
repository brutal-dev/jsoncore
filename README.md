# JSONCore — OpenCode plugin

[![Version](https://img.shields.io/github/v/release/brutal-dev/jsoncore?display_name=tag&label=version)](https://github.com/brutal-dev/jsoncore/releases)
[![Tests](https://img.shields.io/badge/tests-130%20passing-brightgreen)](#testing)
[![Dependencies](https://img.shields.io/badge/dependencies-zero-success)](#structure)
[![Runtime](https://img.shields.io/badge/runtime-%7E105%20KB-blue)](#measured-results--comparison-table)
[![RFC 6902](https://img.shields.io/badge/RFC-6902-orange)](#references--specifications-en--pt)
[![OpenCode](https://img.shields.io/badge/OpenCode-2.6.x-111827)](https://opencode.ai)

JSON-native editing for OpenCode V2: five tools that make every agent edit of `.json` files
validated, reversible, and auditable — with a built-in RFC 6902 engine (zero runtime
dependencies — `Plugin.define` is an identity function, verified on SDK 2.6.1; the plugin does
not load the SDK tree).

## Tools

| Tool | What it does |
|---|---|
| `json_inspect` | Structural outline of the file (keys/types/length, depth 2) or subtree at a JSON pointer. Replaces reading the whole file into context. |
| `json_patch` | Applies RFC 6902 operations (`add/remove/replace/move/copy/test`) in order: validates each op with a precise per-index error, **repairs pointers with unescaped `/`** (keys like `@ui/*`; since 1.5.0/1.6.0, a bare `~`, empty segment, and invalid `%` are **rejected with a suggestion** — RFC 6901; literal `%` = `%25`, `%xx` with two hex digits is decoded), atomic write + `.jsoncore.bak` backup, registers undo. **`dry_run` defaults to `true`** — preview without writing; `dry_run: false` applies. **JSONC (comments/trailing commas) is edited surgically in the text** — everything outside the edited span is preserved byte for byte. Optional: `schema`/`schema_path` — a patch that violates the schema is **rejected before writing**. Optional: `write_policy` — normalizes eol/whitespace before writing (`normalize_eol`, `trim_trailing_whitespace`, `ensure_final_newline`); undo still restores the original text verbatim. |
| `json_undo` | Reverts the most recent `json_patch` for the file (per-file stack — successive undos go back in reverse order of the patches): patches on pure JSON reapply the registered inverse operations; surgical patches on JSONC restore the original text verbatim. |
| `json_validate` | Validates a file (or subtree at a pointer) against an inline or file JSON Schema; read-only, reports each violation with a JSON pointer (cap 20). |
| `json_query` | **Read-only** query over JSON arrays: predicate (`field op value`: `= != > >= < <=`), field projection (`fields`), `limit` (default 50, cap 1000), and `total_matched`. Avoids reading large files entirely into context. |

## Ideal use case

Where JSONCore delivers the most value:

- **Large or critical JSON files** (configs, manifests, data catalogs): `json_inspect` gives the
  structural outline and `json_query` filters arrays by predicate — the agent does not need to
  read the whole file into context.
- **Files with comments (JSONC)** — `opencode.json`, `tsconfig.json`, and the like: editing is
  surgical in the text and comments/trailing commas survive byte for byte.
- **Writes that demand guarantees**: schema gate (a patch that violates the schema is rejected
  before writing), atomic write + one-generation backup, per-file undo, and audit log — every
  edit is validated, reversible, and auditable.
- **Measured results** (section below): 99.5% success vs ≈95% baseline with zero file
  corruptions, 79–84% fewer output tokens; early validation: 100% of edits valid on first
  attempt on small documents, 96.7% on large ones (100% after 1 retry).

When it is **not** the best tool: small, simple JSON (the generic `edit` tool does the job at
the same cost) and files that are not JSON/JSONC.

## Measured results — comparison table

The numbers come from controlled measurements: paired heavy campaign (1.6.1 base, reps-3, h2h
non-schema n=576 = 192 tasks × 3 rounds), 130 unit tests, differential parity (1,746 cases,
zero divergences). Full details in the papers
([Português](#português) · [English](#english), below).

### Tabela comparativa (Português)

**Baseline (uso geral) vs jsoncore** — edição cirúrgica de arquivos JSON por agentes de IA —
comparação medida. Uso pessoal · dezembro de 2026 · base jsoncore 1.6.1.

| Métrica | Baseline (uso geral) | jsoncore | Δ jsoncore (ganho/redução) |
|---|---|---|---|
| Taxa de sucesso (campanha pesada 1.6.1, h2h pareado n=576) | ≈95% | 99,5% | +4,5 pp |
| Corrupção de arquivo | Risco na falha de geração (reescreve tudo, sem atomicidade) | Zero — escrita atômica + falha segura (arquivo intacto) | eliminada (risco → zero) |
| Tokens de saída (completion, h2h n=576) | 1.617,7 tok (média) | 343,8 tok (média) | −78,7% h2h inclusivo; −84,0% estável (excl. caso degenerado) |
| Tokens de entrada (prompt, h2h n=576) | 4.789,2 tok (média) | 4.068,8 tok (média) | −15% h2h (banda histórica 4,3–18,4%) |
| Tempo por tarefa (wall) | 5,7 s | 2,5 s | −56% (−3,2 s) |
| Fidelidade byte a byte (JSONC) | Reescreve/paráfraseia tudo | 100% do texto intocado preservado | +100 pp (preservação total) |
| Desfazer (undo) | Nenhum | Histórico por arquivo (cap 10) | novo (nenhum → histórico) |
| Pointers malformados | Corrupção silenciosa | Rejeição + sugestão acionável + arquivo intacto | eliminada (corrupção → rejeição segura) |
| Observabilidade | Nenhuma | `json_query` (where/fields), `write_policy`, auditoria de bypass, guia | nova (nenhuma → completa) |
| Custo fixo de prompt (conversas que não usam o motor) | 0 | +1.213 tok/requisição (canônico; 1.479 real Basalt) — honesto | +1.213 tok/req (custo) |
| Footprint do plugin | nenhuma dependência (sem plugin) | ~105 KB runtime, zero dependências externas | zero dependências |

**A economia escala com o tamanho do arquivo** (completion tokens médios por tarefa, baseline →
jsoncore; comparação justa sem schema):

| Tamanho do arquivo | Baseline (ctok) | jsoncore (ctok) | Redução |
|---|---|---|---|
| Pequeno | 593,1 | 242,9 | −59,0% |
| Médio | 1.193,7 | 528,0 | −55,8% |
| Grande | 2.385,4 | 261,0 | −89,1% |
| XL | 8.535,1 | 275,3 | −96,8% |
| Global (sem schema) | 1.617,7 | 343,8 | −78,7% |

Ponto de equilíbrio: uma única edição média de arquivo paga o custo fixo (~5 requisições).

### Comparison table (English)

**Baseline (general use) vs jsoncore** — surgical editing of JSON files by AI agents — measured
comparison. Personal use · December 2026 · jsoncore 1.6.1 base.

| Metric | Baseline (general use) | jsoncore | Δ jsoncore (gain/reduction) |
|---|---|---|---|
| Success rate (heavy campaign 1.6.1, paired h2h n=576) | ≈95% | 99.5% | +4.5 pp |
| File corruption | Risk on generation failure (rewrites everything, no atomicity) | Zero — atomic write + safe failure (file intact) | eliminated (risk → zero) |
| Output tokens (completion, h2h n=576) | 1,617.7 tok (mean) | 343.8 tok (mean) | −78.7% h2h inclusive; −84.0% stable (excl. degenerate case) |
| Input tokens (prompt, h2h n=576) | 4,789.2 tok (mean) | 4,068.8 tok (mean) | −15% h2h (historical band 4.3–18.4%) |
| Time per task (wall) | 5.7 s | 2.5 s | −56% (−3.2 s) |
| Byte-for-byte fidelity (JSONC) | Rewrites/paraphrases everything | 100% of untouched text preserved | +100 pp (total preservation) |
| Undo | None | Per-file history (cap 10) | new (none → history) |
| Malformed pointers | Silent corruption | Rejection + actionable suggestion + file intact | eliminated (corruption → safe rejection) |
| Observability | None | `json_query` (where/fields), `write_policy`, bypass audit, guide | new (none → complete) |
| Fixed prompt cost (conversations that never use the engine) | 0 | +1,213 tok/request (canonical; 1,479 real Basalt) — honest | +1,213 tok/req (cost) |
| Plugin footprint | no dependencies (no plugin) | ~105 KB runtime, zero external dependencies | zero dependencies |

**The economy scales with file size** (mean completion tokens per task, baseline → jsoncore;
fair comparison without schema):

| File size | Baseline (ctok) | jsoncore (ctok) | Reduction |
|---|---|---|---|
| Small | 593.1 | 242.9 | −59.0% |
| Medium | 1,193.7 | 528.0 | −55.8% |
| Large | 2,385.4 | 261.0 | −89.1% |
| XL | 8,535.1 | 275.3 | −96.8% |
| Global (no schema) | 1,617.7 | 343.8 | −78.7% |

Break-even: a single average file edit pays the fixed cost (~5 requests).

### Early validation (pre-MVP, in this environment)

- 52 tasks on small docs: **100%** valid on first attempt against local Basalt (Qwen4-35B-A3B,
  temp 0), decode ~229 tok/s; strict `json_schema` with no measurable cost.
- 30 tasks on large docs (86–242 lines) + indirect/composed instructions: **96.7%** on first
  attempt (100% after 1 retry); the single failure = pointer escape (`@ui/*`), exactly the mode
  `json_patch` repairs.

## Installation

Requirements: OpenCode V2 (validated on SDK 2.6.1 and 2.6.4) and Node.js (only for running the
tests; the plugin has zero runtime dependencies).

```powershell
# Windows (PowerShell)
git clone https://github.com/brutal-dev/jsoncore.git $env:TEMP\jsoncore
Copy-Item $env:TEMP\jsoncore "$env:USERPROFILE\.config\opencode\plugins\jsoncore" -Recurse
```

```sh
# Linux/macOS
git clone https://github.com/brutal-dev/jsoncore.git /tmp/jsoncore
mkdir -p ~/.config/opencode/plugins
cp -r /tmp/jsoncore ~/.config/opencode/plugins/jsoncore
```

OpenCode V2 global auto-discovery loads the plugin from
`~/.config/opencode/plugins/jsoncore/` — no `opencode.json` entry required.
Verify with `opencode plugin list` (or restart OpenCode).

### Options (optional)

Via `opencode.json` — object form:

```json
{ "plugins": [{ "package": "~/.config/opencode/plugins/jsoncore", "options": { "guide": true } }] }
```

or via environment variables:

| Variable/option | Default | Effect |
|---|---|---|
| `JSONCORE_GUIDE=1` / `options.guide=true` | OFF | Proactive guide of the 5 tools + `dry_run` contract in the system prompt (~130–177 tok/prompt) |
| `JSONCORE_BYPASS=0` / `options.bypass=false` | ON | Turns off bypass observability in the audit log |
| `JSONCORE_CONTAIN=1` | OFF | Confines all paths to the session directory (rejects escapes) |

## Runtime hooks (2.6.4 improvements)

Verified on the OpenCode **2.6.4** runtime (live probe + official docs). Fail-safe registration:
runtime without the hook → logs `hook-register-failed` and continues.

- **Bypass observability** (default **ON**, zero prompt cost): a generic editing tool
  (`write`/`edit`/`patch`) acting on `.json`/`.jsonc` registers a `bypass` event in the audit
  log. Opt-out: `options.bypass=false` or `JSONCORE_BYPASS=0`.
- **Proactive per-context guide** (default **OFF** — opt-in): injects a guide of the 5 tools +
  `dry_run` contract into the system prompt before dispatch (`session.hook("context")`). Cost:
  ~130–177 tok/prompt. Opt-in: `options.guide=true` or `JSONCORE_GUIDE=1`.
- **Options** (`ctx.options`): object form in `opencode.json` —
  `{"plugins": [{"package": "<path>", "options": {"guide": true}}]}`; `{}` when not configured
  (auto-discovery keeps working without options).

## Security

- Writes only after `ctx.permission.assert` (action `edit`, resource = file path) → OpenCode's
  existing permission rules apply; denials propagate as `Tool.Error`.
- All-or-nothing: the patch applies on a clone; the file is written only if ALL ops pass.
- **Schema**: with `schema`/`schema_path`, the result is validated against the JSON Schema
  before any write — a violation rejects the whole patch (error per violation with pointer), no
  backup or undo registered.
- Atomic write (tmp + fsync + rename) + one-generation backup before each write.
- JSONL audit log at `~/.jsoncore/plugin-log.jsonl` (every tool call, with ok/error/ms).
- **Contain (opt-in)**: with `JSONCORE_CONTAIN=1`, every path is confined to the session
  directory; paths escaping the root are rejected. Default **OFF** (zero regression).

## Known limitations

- **Formatting**: indentation/trailing newline are preserved; in **JSONC** (comments `//` and
  `/* */`, trailing commas) editing is surgical in the text and comments/blank lines outside the
  edited span survive byte for byte. Caveats: an orphan comment may remain when removing the
  member it described; removing the last member may leave a trailing comma (valid in JSONC);
  JSON5 features (single quotes, unquoted keys) are rejected with a clear error.
- **Relative pointer**: relative paths are resolved best-effort against the session directory
  (fallback: cwd); prefer absolute paths.
- **Undo**: per-file stack (key `undo:<absPath>` in the plugin storage, max depth 10 — older
  entries are discarded first); JSONC restores the written text, pure JSON reapply the
  inversions; `json_undo` pops the most recent entry (field `remaining` in the response indicates
  how many are left); successive undos go back in reverse order of the patches. Legacy entries
  (single object, pre-stack) are migrated automatically.
- **Escape repairs**: deterministic heuristic (trailing absorption first); the `repairs` field
  in the response indicates how many ops were repaired — review when > 0. **Since 1.5.0**: a
  bare `~` (RFC 6901 only allows `~0`/`~1`) and empty segment (`//`, `/a/`, `/`) are rejected
  with an actionable error + suggestion; the repair covers unescaped `/` (e.g. `/ui/path` → key
  `ui/path`). Dot-typo guard (`.` is not a JSON-Pointer separator) suggests the correct path —
  including in the last token. Tradeoffs: empty-string keys are not addressable via pointer;
  `%` is validated and decoded (RFC 6901): literal `%` must be `%25`; `%xx` (two hex digits) is
  decoded single-pass (since 1.6.0).
- **Schema (draft 2020-12 subset)**: supports type (unions), const, enum,
  properties/required/additionalProperties, items, anyOf/allOf/oneOf/not, `$ref` local
  same-document (`#/...`, `#`) **and across local files** (relative to the schema base dir via
  `schema_path`; boundaries: no URLs/absolute paths — SSRF; no traversal outside the base; cap
  1 MB per file; cycles across files rejected), string/number constraints,
  unevaluatedProperties. **Does not support**: remote `$ref` and tuple `items` (clear error when
  used); siblings of `$ref` are not evaluated.

## Testing

```sh
npm test   # node --test test/  (130 tests: patch/store/inspect/schema/schemaref/jsonc/surgical/undo/query/writepolicy/hooks)
```

Coverage: RFC 6901 round-trip, 6 ops, undo round-trip (incl. composite), all-or-nothing, escape
repair (replace and add), parse scanner with exact line/column (independent of the runtime's
message format), format detection, atomic write + backup, schema validator (keywords, branches,
local `$ref`, error cap) **including the real Basalt schema** (`basalt_config.schema.json` ×
`basalt_config.json`), JSONC parser (comments, trailing commas, spans, errors with line/column)
and surgical editing (byte-for-byte preservation, comma cleanup, multiline/single-line layout,
move/copy).

## Structure

```
server.js          OpenCode V2 plugin (Plugin.define; tools; permission; storage; log; hooks 2.6.4)
core/patch.mjs     RFC 6901/6902: validation, apply, escape repair, inverses (undo)
core/store.mjs     strict parse + JSONC fallback, format, atomic write (value and text)
core/inspect.mjs   structural outline for json_inspect
core/schema.mjs    JSON Schema validator (draft 2020-12 subset), zero dependencies
core/jsonc.mjs     comment-aware parser with source spans (pointer → text range)
core/surgical.mjs  surgical text editing: preserves comments/formatting outside the span
core/undo.mjs      per-file undo stack (cap 10, legacy migration)
core/query.mjs     read-only predicate query (json_query)
core/writepolicy.mjs pre-write text normalization (normalize_eol/trim/final-newline)
core/hooks.mjs     pure helpers for hooks 2.6.4 (bypass, guide, options)
test/              130 tests (node --test)
docs/papers/       papers — PT originals (PDF + editable HTML source) and EN translations (Markdown)
```

## Papers

### Português

- **[Editar sem reescrever: edição cirúrgica de arquivos JSON por agentes de IA e sua
  verificação empírica](docs/papers/pt/editar-sem-reescrever-v2.0.pdf)** — technical report v2.0
  (transparent) · [editable source (HTML)](docs/papers/pt/editar-sem-reescrever-v2.0.html)
- **[Baseline vs jsoncore — tabela comparativa](docs/papers/pt/comparativo-baseline-vs-jsoncore.pdf)** —
  measured comparison · [editable source (HTML)](docs/papers/pt/comparativo-baseline-vs-jsoncore.html)

### English

- **[Editing without rewriting: surgical JSON file editing by AI agents and its empirical
  verification](docs/papers/en/editing-without-rewriting-v2.0.md)** — technical report v2.0
  (transparent)
- **[Baseline vs JSONCore — comparison table](docs/papers/en/baseline-vs-jsoncore-comparison.md)** —
  measured comparison

## References — specifications (EN · PT)

The JSONCore engine is built on these specifications. The RFCs have no official Portuguese
translation; the PT-BR links are verified reference explanations.

| Document | English | Português |
|---|---|---|
| RFC 6901 — JSON Pointer (value addressing) | [datatracker.ietf.org/doc/html/rfc6901](https://datatracker.ietf.org/doc/html/rfc6901) | [promovaweb.com/glossario/ponteiro-json](https://promovaweb.com/glossario/ponteiro-json) |
| RFC 6902 — JSON Patch (the 6 operations) | [datatracker.ietf.org/doc/html/rfc6902](https://datatracker.ietf.org/doc/html/rfc6902) | [learn.microsoft.com/pt-br — JsonPatch na API Web](https://learn.microsoft.com/pt-br/aspnet/core/web-api/jsonpatch) |
| RFC 8259 / ECMA-404 — JSON (the data interchange format) | [datatracker.ietf.org/doc/html/rfc8259](https://datatracker.ietf.org/doc/html/rfc8259) | [json.org/json-pt.html](https://www.json.org/json-pt.html) |
| JSON Schema draft 2020-12 (validation) | [json-schema.org/draft/2020-12](https://json-schema.org/draft/2020-12) | [lets00.github.io — validando arquivos JSON com JSON Schema](https://lets00.github.io/validando-arquivos-json-atraves-do-json-schema) |
