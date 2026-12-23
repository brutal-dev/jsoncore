<p align="center"><img src="assets/banner.png" alt="jsoncore" width="560"></p>

<h1 align="center">Surgical JSON Editing for AI Agents</h1>

<p align="center">
  <a href="#structure"><img src="https://img.shields.io/badge/JavaScript-zero%20deps-f7df1e" alt="JavaScript: zero deps"></a>
  <a href="#references--specifications-en--pt"><img src="https://img.shields.io/badge/RFC_6902-JSONC-007ec6" alt="RFC 6902 / JSONC"></a>
  <a href="#security"><img src="https://img.shields.io/badge/Atomic_Writes-safe-brightgreen" alt="Atomic writes: safe"></a>
  <a href="#case-study"><img src="https://img.shields.io/badge/Differential_Parity-1%2C746%2F0-4c1" alt="Differential parity: 1,746/0"></a>
  <a href="https://opencode.ai"><img src="https://img.shields.io/badge/OpenCode-Plugin-111827" alt="OpenCode plugin"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT"></a>
</p>

<p align="center"><strong>A zero-dependency, byte-exact RFC 6902 patching engine that eliminates file corruption,<br>reduces output tokens by 79–84% (up to 96.8% on XL files), and runs in ~105 KB.</strong></p>

| **99.5%** success rate | **0** file corruptions | **−78.7% to −84.0%** output tokens | **100%** byte-exact JSONC | **~105 KB / 0** external deps |
|---|---|---|---|---|
| vs ~95% baseline (n=576 paired) | ~1,240 executions · atomic writes + fail-safe | −89.1% large / −96.8% XL | preserves comments, spacing & key order | cold start: 598 ms → 5.2 ms |

**Contents** — [Case study](#case-study) · [Measured results](#measured-results--comparison-table) · [Papers](#papers) · [Tools](#tools) · [Ideal use case](#ideal-use-case) · [Installation](#installation) · [Runtime hooks](#runtime-hooks-264-improvements) · [Security](#security) · [Known limitations](#known-limitations) · [Testing](#testing) · [Structure](#structure) · [License](#license)

## Case study

**Why this project.** The decision to create jsoncore was based on the benefits of using
**schemas and `.json` files with speculative decoding (DFlash 2)**: structured, schema-gated
JSON output is exactly what DFlash 2 drafts best — predictable structured content is where
this technology pays off most. jsoncore was idealized to produce precisely that output:
surgical JSON operations (RFC 6902) validated against schemas, instead of whole-file rewrites,
extracting the maximum benefit from the inference engine.

### The problem

Full-file rewrite wastes tokens, breaks JSONC comments, and risks corrupting configs on
truncated generations. The traditional method — the agent reads the whole file and rewrites it
entirely on every change — has five measured costs:

- **Token cost** — the file content enters the conversation on every read and rewrite
  (~4,800 prompt / ~1,600 output tok per edit in the measured baseline).
- **Formatting errors** — regenerating rewrites even what was right; JSONC formatting
  fidelity dropped to 0.00 on large files (the surgical engine preserves 1.00, byte for byte).
- **Corruption on failure** — if generation stops midway, the file can be overwritten
  halfway. The risk that hurts most: one corrupted config can cost more than all the token
  savings in the world.
- **No way back** — the traditional method keeps no history; there is no natural undo.
- **Attention waste** — the model must "look at" the whole file to change one line.

### Architecture & safety guarantees

- **RFC 6902 surgical operations** — the agent never touches the file text directly; a
  dedicated engine applies each operation at the exact point, preserving everything else byte
  for byte (JSONC comments, blank lines, key order).
- **`dry_run: true` by default** — preview without writing; applying requires explicit intent.
- **Schema gate** — a patch that violates the schema is rejected before writing (measured shape
  deviation 0.0 under schema vs 1.0 without).
- **Verbatim undo stack** — up to 10 reversible edits per file, restored byte-identically.
- **Safe rejection of malformed JSON Pointers** (RFC 6901) — actionable error + suggestion,
  file intact; no silent corruption.
- **Atomic writes** — tmp + fsync + rename + one-generation backup; every edit passes a
  permission check before touching disk.
- **The file never enters the conversation** — after the edit the agent receives only a short
  summary of what was done: the context-economy lever.

### Verification methodology — 5 gates

1. **Unit tests** — 130 passing (every engine piece in isolation, normal + edge cases).
2. **Differential parity + fuzzing** — 1,746 cases against a validated reference engine
   (byte-identical output, values, and errors): **zero divergences**.
3. **Paired head-to-head campaign** — n=576 (192 tasks × 3 rounds), ~1,240 executions total;
   conclusions drawn from per-task paired deltas (absolute means lie).
4. **Isolated probes** — single-variable measurements: prompt weight (1,213 tok canonical),
   dependencies (209 → 0 packages), generation-speed attribution.
5. **Inference regime batteries + DFlash 2 A/B** — 1,196 requests (schema × thinking × task
   types) + a 150-request `spec=8` vs `spec=0` A/B test.

### Honest trade-offs & layer separation

- **Fixed prompt cost** — conversations that never use the engine pay **+1,213 tok/req**
  (canonical; 1,479 real Basalt). Break-even: one average file edit (~5 requests).
- **DFlash 2 gains are orthogonal to the plugin** — decode speed belongs to the
  engine/hardware layer (NVIDIA technology adopted by Basalt; the plugin does not invoke it).
  jsoncore's merit is not generating the file — tokens, fidelity, safety. The two multiply;
  they don't compete.
- **DFlash 2 numbers come from two batteries** — the content contrast (2.0× throughput, 67%
  acceptance) and the spec A/B (~3.4–3.7×, 94–99% acceptance) measure different questions;
  reconciled in the papers (different payloads/windows, no conflict).
- **Non-determinism** — even at temp 0, absolute metrics oscillate between rounds; only
  paired per-task deltas are trusted.
- **Single-shot ≠ full agent loop** — the regime batteries are mostly single-call; the
  multi-turn loop with verification is only partially tested.

## Measured results — comparison table

The numbers come from controlled measurements: paired heavy campaign (1.6.1 base, reps-3, h2h
non-schema n=576 = 192 tasks × 3 rounds), 130 unit tests, differential parity (1,746 cases,
zero divergences). Full details in the papers (section below); the Portuguese version of this
table lives in the [PT comparison paper](docs/papers/pt/comparativo-baseline-vs-jsoncore.pdf).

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

> [!NOTE]
> **Break-even:** a single average file edit pays the fixed cost (~5 requests). Provenance and
> the two readings of the completion reduction (−78.7% inclusive / −84.0% stable) are detailed
> in the papers.

### Early validation (pre-MVP, in this environment)

- 52 tasks on small docs: **100%** valid on first attempt against local Basalt (Qwen4-35B-A3B,
  temp 0), decode ~229 tok/s; strict `json_schema` with no measurable cost.
- 30 tasks on large docs (86–242 lines) + indirect/composed instructions: **96.7%** on first
  attempt (100% after 1 retry); the single failure = pointer escape (`@ui/*`), exactly the mode
  `json_patch` repairs.

## Papers

Scannable summaries live in this README (metrics strip, case study, comparison table above);
the full documents:

| Read | Document | Links |
|---|---|---|
| **Quick Read** — Executive Comparison Sheet | **Baseline vs jsoncore — comparison table** (measured comparison · December 2026 · jsoncore 1.6.1 base) | [EN (Markdown)](docs/papers/en/baseline-vs-jsoncore-comparison.md) · [EN (PDF)](docs/papers/en/baseline-vs-jsoncore-comparison.pdf) · [PT (PDF)](docs/papers/pt/comparativo-baseline-vs-jsoncore.pdf) · [PT (HTML source)](docs/papers/pt/comparativo-baseline-vs-jsoncore.html) |
| **Full Paper** — v2.0 (transparent) | **Editing Without Rewriting: Empirical Verification of Surgical JSON Editing** — problem, stack, approach, decisions, methodology, comparative tests, results | [EN (Markdown)](docs/papers/en/editing-without-rewriting-v2.0.md) · [EN (PDF)](docs/papers/en/editing-without-rewriting-v2.0.pdf) · [PT (PDF)](docs/papers/pt/editar-sem-reescrever-v2.0.pdf) · [PT (HTML source)](docs/papers/pt/editar-sem-reescrever-v2.0.html) |

## Tools

Five tools, built on a native engine: `Plugin.define` is an identity function (verified on
SDK 2.6.1; the plugin does not load the SDK tree).

| Tool | What it does |
|---|---|
| `json_inspect` | Structural outline of the file (keys/types/length, depth 2) or subtree at a JSON pointer.<br>Replaces reading the whole file into context. |
| `json_patch` | Applies RFC 6902 operations (`add/remove/replace/move/copy/test`) in order, validating each op with a precise per-index error.<br>**Pointer handling:** repairs unescaped `/` (keys like `@ui/*`); rejects bare `~`, empty segment, and invalid `%` with a suggestion (RFC 6901; since 1.5.0/1.6.0 — literal `%` = `%25`; `%xx` with two hex digits is decoded).<br>**Safety:** atomic write + `.jsoncore.bak` backup, registers undo; `dry_run` defaults to `true` (preview — `dry_run: false` applies).<br>**JSONC:** comments/trailing commas are edited surgically in the text — everything outside the edited span is preserved byte for byte.<br>**Optional:** `schema`/`schema_path` (a schema-violating patch is rejected before writing); `write_policy` (eol/whitespace normalization — undo still restores the original verbatim). |
| `json_undo` | Reverts the most recent `json_patch` for the file (per-file stack — successive undos go in reverse order of the patches).<br>Pure JSON reapplies the registered inverse operations; JSONC restores the original text verbatim. |
| `json_validate` | Validates a file (or subtree at a pointer) against an inline or file JSON Schema.<br>Read-only; reports each violation with a JSON pointer (cap 20). |
| `json_query` | **Read-only** query over JSON arrays: predicate (`field op value`: `= != > >= < <=`), field projection (`fields`), `limit` (default 50, cap 1000), and `total_matched`.<br>Avoids reading large files entirely into context. |

## Ideal use case

Where jsoncore delivers the most value:

- **Large or critical JSON files** (configs, manifests, data catalogs) — `json_inspect` gives
  the structural outline and `json_query` filters arrays by predicate, so the agent never reads
  the whole file into context.
- **Files with comments (JSONC)** — `opencode.json`, `tsconfig.json`, and the like: editing is
  surgical in the text and comments/trailing commas survive byte for byte.
- **Writes that demand guarantees** — schema gate, atomic write + one-generation backup,
  per-file undo, and audit log: every edit is validated, reversible, and auditable.
- **Measured results**: 99.5% success vs ≈95% baseline with zero file corruptions and
  79–84% fewer output tokens; early validation: 100% of edits valid on first attempt on small
  documents, 96.7% on large ones (100% after 1 retry).

> [!TIP]
> When it is **not** the best tool: small, simple JSON (the generic `edit` tool does the job at
> the same cost) and files that are not JSON/JSONC.

## Installation

Requirements: **OpenCode V2** (validated on SDK 2.6.1 and 2.6.4; plugin API surface re-verified
against the 2.6.7 docs — no breaking changes in 2.6.5–2.6.7) and **Node.js** (only for running
the tests; the plugin has zero runtime dependencies).

**Windows (PowerShell)**

```powershell
git clone https://github.com/brutal-dev/jsoncore.git $env:TEMP\jsoncore
Copy-Item $env:TEMP\jsoncore "$env:USERPROFILE\.config\opencode\plugins\jsoncore" -Recurse
```

**Linux/macOS**

```sh
git clone https://github.com/brutal-dev/jsoncore.git /tmp/jsoncore
mkdir -p ~/.config/opencode/plugins
cp -r /tmp/jsoncore ~/.config/opencode/plugins/jsoncore
```

OpenCode V2 global auto-discovery loads the plugin from `~/.config/opencode/plugins/jsoncore/`
— no `opencode.json` entry required. Verify with `opencode plugin list` (or restart OpenCode).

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

Verified on the OpenCode **2.6.4** runtime (live probe + official docs); API surface re-verified
against the **2.6.7** docs (2026-12-23) — no breaking changes in 2.6.5–2.6.7. Fail-safe
registration: runtime without the hook → logs `hook-register-failed` and continues.

- **Bypass observability** (default **ON**, zero prompt cost) — a generic editing tool
  (`write`/`edit`/`patch`) acting on `.json`/`.jsonc` registers a `bypass` event in the audit
  log. Opt-out: `options.bypass=false` or `JSONCORE_BYPASS=0`.
- **Proactive per-context guide** (default **OFF**, opt-in) — injects a guide of the 5 tools +
  `dry_run` contract into the system prompt before dispatch (`session.hook("context")`). Cost:
  ~130–177 tok/prompt. Opt-in: `options.guide=true` or `JSONCORE_GUIDE=1`.
- **Options** (`ctx.options`) — object form in `opencode.json`
  (`{"plugins": [{"package": "<path>", "options": {...}}]}`); `{}` when not configured
  (auto-discovery keeps working without options).

## Security

- **Permission-gated** — writes only after `ctx.permission.assert` (action `edit`, resource =
  file path); OpenCode's existing permission rules apply, denials propagate as `Tool.Error`.
- **All-or-nothing** — the patch applies on a clone; the file is written only if ALL ops pass.
- **Schema gate** — with `schema`/`schema_path`, the result is validated against the JSON Schema
  before any write; a violation rejects the whole patch (error per violation with pointer), no
  backup or undo registered.
- **Atomic write** — tmp + fsync + rename, plus a one-generation backup before each write.
- **Audit log** — JSONL at `~/.jsoncore/plugin-log.jsonl` (every tool call, with ok/error/ms).
- **Contain (opt-in)** — with `JSONCORE_CONTAIN=1`, every path is confined to the session
  directory; paths escaping the root are rejected. Default **OFF** (zero regression).

## Known limitations

- **Formatting** — indentation/trailing newline are preserved; in **JSONC** (comments `//` and
  `/* */`, trailing commas) editing is surgical in the text and comments/blank lines outside the
  edited span survive byte for byte. Caveats:
  - an orphan comment may remain when removing the member it described;
  - removing the last member may leave a trailing comma (valid in JSONC);
  - JSON5 features (single quotes, unquoted keys) are rejected with a clear error.
- **Relative pointer** — relative paths are resolved best-effort against the session directory
  (fallback: cwd); prefer absolute paths.
- **Undo** — per-file stack (key `undo:<absPath>` in the plugin storage, max depth 10 — older
  entries are discarded first); JSONC restores the written text, pure JSON reapply the
  inversions; `json_undo` pops the most recent entry (field `remaining` in the response
  indicates how many are left); successive undos go in reverse order of the patches. Legacy
  entries (single object, pre-stack) are migrated automatically.
- **Escape repairs** — deterministic heuristic (trailing absorption first); the `repairs` field
  in the response indicates how many ops were repaired — review when > 0. Since 1.5.0:
  - a bare `~` (RFC 6901 only allows `~0`/`~1`) and empty segments (`//`, `/a/`, `/`) are
    rejected with an actionable error + suggestion;
  - the repair covers unescaped `/` (e.g. `/ui/path` → key `ui/path`);
  - the dot-typo guard (`.` is not a JSON-Pointer separator) suggests the correct path —
    including in the last token.

  Tradeoffs: empty-string keys are not addressable via pointer; `%` is validated and decoded
  (RFC 6901) — literal `%` must be `%25`; `%xx` (two hex digits) is decoded single-pass (since
  1.6.0).
- **Schema (draft 2020-12 subset)** — supports type (unions), const, enum,
  properties/required/additionalProperties, items, anyOf/allOf/oneOf/not, `$ref` local
  same-document (`#/...`, `#`) **and across local files** (relative to the schema base dir via
  `schema_path`; boundaries: no URLs/absolute paths — SSRF; no traversal outside the base; cap
  1 MB per file; cycles across files rejected), string/number constraints,
  unevaluatedProperties. **Does not support**: remote `$ref` and tuple `items` (clear error when
  used); siblings of `$ref` are not evaluated.

## Testing

```sh
npm test   # node --test test/
```

130 tests across `patch` · `store` · `inspect` · `schema` · `schemaref` · `jsonc` · `surgical`
· `undo` · `query` · `writepolicy` · `hooks`.

Coverage: RFC 6901 round-trip; 6 ops; undo round-trip (incl. composite); all-or-nothing; escape
repair (replace and add); parse scanner with exact line/column (independent of the runtime's
message format); format detection; atomic write + backup; schema validator (keywords, branches,
local `$ref`, error cap) **including the real Basalt schema** (`basalt_config.schema.json` ×
`basalt_config.json`); JSONC parser (comments, trailing commas, spans, errors with line/column);
surgical editing (byte-for-byte preservation, comma cleanup, multiline/single-line layout,
move/copy).

## Structure

```
server.js           OpenCode V2 plugin (Plugin.define; tools; permission; storage; log; hooks 2.6.4)
core/patch.mjs      RFC 6901/6902: validation, apply, escape repair, inverses (undo)
core/store.mjs      strict parse + JSONC fallback, format, atomic write (value and text)
core/inspect.mjs    structural outline for json_inspect
core/schema.mjs     JSON Schema validator (draft 2020-12 subset), zero dependencies
core/jsonc.mjs      comment-aware parser with source spans (pointer → text range)
core/surgical.mjs   surgical text editing: preserves comments/formatting outside the span
core/undo.mjs       per-file undo stack (cap 10, legacy migration)
core/query.mjs      read-only predicate query (json_query)
core/writepolicy.mjs pre-write text normalization (normalize_eol/trim/final-newline)
core/hooks.mjs      pure helpers for hooks 2.6.4 (bypass, guide, options)
test/               130 tests (node --test)
docs/papers/        papers — PT originals (PDF + editable HTML source) and EN translations (Markdown)
```

## References — specifications (EN · PT)

The jsoncore engine is built on these specifications. The RFCs have no official Portuguese
translation; the PT-BR links are verified reference explanations.

| Document | English | Português |
|---|---|---|
| RFC 6901 — JSON Pointer (value addressing) | [datatracker.ietf.org/doc/html/rfc6901](https://datatracker.ietf.org/doc/html/rfc6901) | [promovaweb.com/glossario/ponteiro-json](https://promovaweb.com/glossario/ponteiro-json) |
| RFC 6902 — JSON Patch (the 6 operations) | [datatracker.ietf.org/doc/html/rfc6902](https://datatracker.ietf.org/doc/html/rfc6902) | [learn.microsoft.com/pt-br — JsonPatch na API Web](https://learn.microsoft.com/pt-br/aspnet/core/web-api/jsonpatch) |
| RFC 8259 / ECMA-404 — JSON (the data interchange format) | [datatracker.ietf.org/doc/html/rfc8259](https://datatracker.ietf.org/doc/html/rfc8259) | [json.org/json-pt.html](https://www.json.org/json-pt.html) |
| JSON Schema draft 2020-12 (validation) | [json-schema.org/draft/2020-12](https://json-schema.org/draft/2020-12) | [lets00.github.io — validando arquivos JSON com JSON Schema](https://lets00.github.io/validando-arquivos-json-atraves-do-json-schema) |

## License

MIT — see [LICENSE](LICENSE).
