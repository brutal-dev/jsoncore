# Changelog — JSONCore (OpenCode V2 plugin)

Format inspired by Keep a Changelog. Entries in English (translated from the original PT-BR log).

## [1.6.1] — 2026-12-19

**Promotion approved by the user (2026-12-19: "promova 161" — "promote 1.6.1")**. Validation: gate
**130/130** (engine byte-identical to 1.6.0); battery 161 **39/40** zero timeouts/corruptions/
regressions of the candidate (single failure P7 A rep1 diagnosed by run-dir = model variance on
the NON-modified arm + loose done probe — `../live161/RELATORIO-CANDIDATO-161.md`); canonical
weight **1.213 tok (−24 vs 1.6.0, below the 1.5.0 baseline of 1.216)** / real Basalt metric
**1.479 tok (−26)**.

Future candidate logged ("shorten the `json_patch` description if the +21 tok weight bothers" — §4
of report 160), user instruction 2026-12-19: "encurtar a description do json_patch vamos testar
em sandbox e ver o diferencial" ("shorten the json_patch description, let's test in sandbox and see
the differential"). Base = 1.6.0 (deployed on live). Change: **description only** (`server.js`) —
engine untouched (`core/patch.mjs` byte-identical to 1.6.0, `8FF2CE94`).

- **Shortened the `json_patch` description** (weight optimization, −96 chars): removed the op list
  `(add, remove, replace, move, copy, test)` (redundant — the schema's `items.op` enum already
  lists them); compressed the repair/rejection clause (the details of what is malformed live in
  the runtime error — which orients with a suggestion — and in the `path` schema — which teaches
  the escapes); micro-compressions ("target is unclear", "text preserved", "schema-violating
  patches"). **All operational facts preserved**: prefer over generic tools, `dry_run` default
  true, single-call efficiency, do not re-verify, byte-for-byte JSONC preservation, schema gate,
  write_policy, atomic backup + undo.
- **Measured differential**: canonical 1.6.0 = 4,948 chars ≈ 1,237 tok → 1.6.1 = **4,852 chars ≈
  1,213 tok** (−96 chars / −24 tok; **below** the 1.5.0 baseline of 1.216 tok, with 1.6.0's
  precision kept); real Basalt metric 1.6.0 = 1.505 → 1.6.1 = **1.479 tok** (−26; json_patch desc
  959 → 863 chars, 740 → 714 tok). Gate **130/130** (engine untouched).

## [1.6.0] — 2026-12-19

**Promotion approved by the user (2026-12-19: "confirmo a promoção de 160 no vivo" — "I confirm
the promotion of 1.6.0 on live") and deployed on live.** Validation: gate **130/130**;
legacy-vs-candidate differential **1.746/0**; real-path probe **41/41**
(`../live160/probe-nonrfc-160.mjs` — 1.4.0+1.5.0 regressions intact + new `%` surface); battery
160 **40/40** zero timeouts/corruptions/regressions (`../live160/RELATORIO-CANDIDATO-160.md`;
first battery with a different server.js between arms — description sync). Canonical weight
**1.237 tok (+21 vs 1.5.0)** / real Basalt metric **1.505 (+20)** — first promotion since 1.2.0
with a weight increase, explicitly logged.

Future candidate logged ("RFC-consistent rejection of `%` (requires decoding — larger contract
change)"), user instruction 2026-12-19: "siga com os candidatos futuros, excluindo o housekeeping
das sandboxes" ("proceed with the future candidates, excluding the sandbox housekeeping"). Base =
1.5.0 (deployed on live). Changes:

- **(engine, `core/patch.mjs`) `%` RFC-consistent** — RFC 6901 requires `%` followed by exactly
  two hex digits; literal `%` must be `%25`. `parsePointer` now: (a) rejects `%` in invalid form
  (`%zz`, `%2`, bare `%`) with actionable error + suggestion (`/100%` → `did you mean
  "/100%25"?`); (b) decodes `%xx` **single-pass** (RFC example: `/M%2Emeors` → `M.Meors`; `%2541`
  → literal `%41`, no re-decode). Decoding happens **after** `~0`/`~1` (1.4.0/1.5.0 semantics
  preserved byte for byte). `escapeToken`/`buildPointer` now encode `%` → `%25` (round-trip: key
  `100%` ↔ `/100%25`). Tradeoff logged: keys with literal `%` are only addressable via `%25`
  (RFC); **undo is unaffected** (text mode restores the original text verbatim — it does not
  re-pass pointers through `parsePointer`; ops-mode entries predate 1.1.0, a practically
  nonexistent case).
- **(prompt, `server.js`) `json_patch` description sync** — the description said "repairs
  pointers whose keys contain unescaped '/' or '~'"; since 1.5.0 a bare `~` is **rejected** (not
  repaired). New text: `repairs pointers whose keys contain unescaped "/" (a bare "~", empty
  segment or invalid "%" is rejected with a suggestion)`. The `path` schema now teaches
  `%` → `%25`. **Honest cost**: json_patch weight goes up (measured in the validation below);
  total plugin weight measured before/after.
- **+1 test** (gate total logged in validation). Not regressed: unescaped-`/` repair, legitimate
  dotted keys, root `""`, `/-`, `~01`/`~11`, dot-typo guard (1.4.0/1.5.0), 1.5.0 rejections
  (bare `~`, empty segment).

## [1.5.0] — 2026-12-19

**Promotion approved by the user (2026-12-19: "vamos promover 1.5.0, confirmação explícita" —
"let's promote 1.5.0, explicit confirmation") and deployed on live.** Validation: gate
**129/129**; legacy-vs-candidate differential **1.746/0**; real-path probe **28/28**
(`../live140/probe-nonrfc-150.mjs` — 13/13 regression of the 1.4.0 guard + 15 new checks);
battery 150 **40/40** zero timeouts/corruptions/regressions
(`../live150/RELATORIO-CANDIDATO-150.md`; single failure P4 B rep1 diagnosed by run-dir = previews
without apply + undo of empty stack + loose done probe; re-execution passed); weight **1.216 tok
(= 1.4.0)**. Future candidate logged: sync the `json_patch` description ("repairs ... '/' or
'~'") with the new rejection — requires a change in server.js (weight/battery re-measurement),
done separately.

Future candidate logged ("broad rejection of non-RFC pointers beyond the dot typo"), implemented
by direct user instruction (2026-12-19: "rejeição ampla de pointers não-RFC, implemente" —
"broad rejection of non-RFC pointers, implement"). Base = 1.4.0 (deployed on live). Changes in
`core/patch.mjs` (no change in `server.js` — the tools inherit the validation through the
`parsePointer` chokepoint):

- **Bare `~` rejection** — RFC 6901 only allows `~` inside the escapes `~0` (~) and `~1` (/).
  Pointers with a bare `~` (e.g. `/a~b`, `/a~`) are now rejected with an actionable error +
  suggestion of the corrected form (`did you mean "/a~0b"?`) instead of passing through as a
  silent literal. Valid escapes (`~01` → `~1`, `~11` → `/`) kept. Tradeoff logged: keys with
  literal `~` are only addressable via `~0` (RFC behavior).
- **Empty segment rejection** — `//` (double slash), `/a/` (trailing slash) and `/` (which would
  reference an empty-string key) are rejected with a clear message; `/` suggests `""` for the
  root. Tradeoff logged: empty-string keys are no longer addressable via pointer (pathological
  case, accepted — double-slash typo is a real class).
- **`%` OUT of scope (logged decision)** — the engine does not decode pct-encoding; rejecting
  bare `%` would false-positive on legitimate keys ("100%") and suggesting `%25` would break it
  (not decoded). RFC-consistent rejection of `%` would require implementing decoding (larger
  contract change, separate future candidate).
- **Pointer-typo guard extended to the last token** — the 1.4.0 loop stopped at `len-2`; a dot
  typo on the last token (e.g. `/servers/0/logging.outputs` with `logging/outputs` existing) fell
  into "path not found" without suggestion. Now it also suggests (`did you mean
  "/servers/0/logging/outputs/-"?`). Same narrow heuristic + same message format (compatible with
  the 13/13 probe of 1.4.0).
- **Not regressed (proven by tests)**: unescaped-`/` repair, legitimate dotted keys (resolve → no
  rejection), root `""`, append `/-`, `~01`/`~11` decoding, `validateOperations` rejecting
  non-RFC pointers in `path` and `from` (consistent chokepoint across all tools). +4 tests (gate
  total **129/129**).

## [1.4.0] — 2026-12-19

**Promotion approved by the user ("1(a) promover/finalizar o 1.4.0" — "1(a) promote/finish 1.4.0"
+ "deploy antes, comparação em seguida" — "deploy first, comparison right after", 2026-12-19) and
deployed on live.** Validation: gate **125/125**; battery 140 (40 runs,
`live140/RELATORIO-CANDIDATO-140.md`) zero timeouts/corruptions/regressions; deterministic probe
of the guard **13/13** (`live140/probe-guard.mjs`); P7 any-ok criterion validated
(`live140/validate-p7-criterion.mjs`). Weight **1.216 tok (= 1.3.0)**.

Implements the logged future candidates (user approval 2026-12-19: "implementar os candidatos
futuros no 1.4.0 e rodar novamente os testes" — "implement the future candidates in 1.4.0 and run
the tests again"):

- **Pointer-typo guard (gap P3)** — `core/patch.mjs/resolveTarget`: when an intermediate pointer
  segment contains `.` and does not resolve, but splitting on `.` resolves to an existing path, it
  is treated as a `/` typo → clear, actionable error (`did you mean "/logging/outputs/-"?`)
  instead of the repair silently merging the tokens into a root literal key (previous behavior,
  evidenced in P3 of batteries 110/120/130). Narrow heuristic: it only fires with a strong typo
  signal; legitimate keys with `.` (that resolve) and the `/` escape-repair (segments without
  `.`) are unaffected. +5 tests. **Engine behavior change** (intentional): the engine now diverges
  from 1.3.0 exactly in this case (dot typo), closing the silent-corruption gap.
- **`json_query` observability** — the audit log records `where` (predicate) and `fields`
  (projection) on success events **and** error events (the error one also now records `pointer`).
  Closes the P7 diagnostic gap (batteries 120/130: truncated predicate `"port"` required
  inference because the audit did not record the predicate). Verified live on battery 140 (log
  side effect, no unit test).

## [1.3.0] — 2026-12-19

**Live validation (battery 130, 40 runs, `live130/RELATORIO-CANDIDATO-130.md`)**: bypass
observable 2/2 + proactive guide 2/2 + local `$ref` 2/2 (real gate enforcement); regressions P0–P8
without candidate regression (divergences diagnosed = model variance/strict criterion); **weight =
1.2.0 (1.216 tok)** — hooks/$ref carry no tools weight; the guide is an opt-in cost. **Promotion
approved by the user ("Aprovada a stack 1.3.0", 2026-12-19) and deployed on live.**

**2.6.4** improvements (user approval 2026-12-18) on top of candidate 1.2.0. APIs verified **on
the real runtime** (live probe264: `session.hook`/`tool.hook`/`ctx.options` functional on OpenCode
2.6.4) + official docs (Context7):

- **Bypass observability** (`tool.hook("execute.after")`, default **ON** — zero prompt cost): a
  generic editing tool (`write`/`edit`/`patch`) acting on `.json`/`.jsonc` registers a `bypass`
  event in the audit log (observed tool, path, status, session). Opt-out: `options.bypass=false`
  or `JSONCORE_BYPASS=0`.
- **Proactive per-context guide** (`session.hook("context")`, default **OFF** — opt-in): injects a
  guide of the 5 tools + dry_run contract into `event.system` before dispatch. Cost: ~130–177
  tok/prompt. Opt-in: `options.guide=true` or `JSONCORE_GUIDE=1`. Addresses the "plugin is
  reactive" limitation (slice 2).
- **`ctx.options`**: plugin options via object form in `opencode.json`
  (`plugins: [{package, options}]`); `{}` when not configured (runtimes without options keep
  working — fail-safe).
- **Installation**: `install-jsoncore.ps1` verifies `opencode plugin list` post-install and warns
  when backup dirs inside `plugins/` are listed as plugins (discovery hygiene).
- Hook registrations are **fail-safe** (try/catch + `hook-register-failed` log); dispose on
  unload.
- **`$ref` across local files** (approved scope: "2.6.4 e $ref local"): `core/schema.mjs` resolves
  `$ref` from a file relative to the schema base dir (`schema_path`), with optional `#/...`
  pointer. Security boundaries: URLs/absolute schemes **rejected** (SSRF), traversal outside the
  base **rejected**, size cap (default 1 MB, `maxRefBytes`), **cycles across files rejected**
  (recursion within the same doc via `#/...` keeps working), per-execution cache, JSONC accepted
  on the referenced file. Inline schema without `baseDir` → clear error (does not break
  silently). New: `test/schemaref.test.mjs` (11 tests). Gate: 109 → 120.
- New: `core/hooks.mjs` (pure helpers) + `test/hooks.test.mjs` (7 tests). Gate: 102 → 109.

## [1.2.0] — candidate (not deployed separately — absorbed by 1.3.0)

Adopts improvements #1 and #4 (broad user approval, 2026-12-18) on top of base 1.1.0:

- **#1 — `json_query` (5th tool)**: read-only query over JSON arrays with predicate
  (`field op value`: `= != > >= < <=`), field projection (`fields`), `limit` (default 50, cap
  1000) and `total_matched`. Avoids reading large files entirely into context (gain measured in
  comparative round T4). Cost: ~+310 tok/request (tools weight 964 → ~1,274 tok).
- **#4 — `write_policy` (optional on `json_patch`)**: pre-write text normalization
  (`normalize_eol` crlf/lf, `trim_trailing_whitespace`, `ensure_final_newline`); deterministic
  order EOL → trim → final newline (trim→EOL order bug fixed in round 1). Undo still restores the
  ORIGINAL text verbatim (the policy does not enter the undo state). Cost: ~+101 tok of
  description.

Base 1.1.0 intact (#3 dry_run default, #5 contain opt-in); existing core byte-identical; new
modules `core/query.mjs` + `core/writepolicy.mjs` and tests `query` (5) + `writepolicy` (7)
originating from `jsoncore-improved` (102/102 at origin). Candidate gate: TBC.

## [1.1.0] — 2026-12-19

User-approved improvements verified **live** (battery A/B against the baseline, 26 runs, real model
`opencode run --standalone`):

- **#3 — `dry_run` default inverted (preview by default)**: `json_patch` previews without writing
  by default; applies with explicit `dry_run=false`. Approved contract change. Live: on apply
  tasks the model passed `dry_run=false` directly — **zero extra round-trips** (P1 4/4); on
  preview tasks it previewed naturally (P2 4/4).
- **#5 — contain (opt-in, default OFF)**: `JSONCORE_CONTAIN=1` confines every path to the
  workspace root and rejects escapes (`../`). Default **OFF** = zero regression; opt-in
  protection. Live: rejected the workspace escape on both reps (P6 4/4), parent file intact.

**No regressions**: undo (P4) and schema gate (P5) 4/4 identical to baseline; core files
byte-identical (SHA256); weight +12 tok (+1.3%, 4 tools kept).

## [1.0.0] — 2026-12-18

First stable version. **Live-validated** state: 90/90 unit tests running in the deployed directory
+ end-to-end battery of the 4 tools via real OpenCode (17 steps, 26/26 byte-checks, zero failures)
+ audit log confirming the calls.

### Contains (engine/plugin timeline)

- **Engine v3** — surgical editing baseline RFC 6902/6901 (pure JSON and JSONC).
- **Per-file undo stack** — `core/undo.mjs` (cap 10, legacy migration from single-object entries);
  `server.js` pushes/pops; the entry only leaves after the restore (`remaining` field in the
  response).
- **Dependency shim** — `Plugin.define` is an identity function (verified in the SDK); the plugin
  does not load the SDK tree. Deploy **115.4 MB → 120 KB**; cold import **598 → 5.2 ms**; supply
  chain **209 external packages → 0**.
- **Slice 1 — universal surgical routing** — every patch (pure JSON **and** JSONC) goes through
  the surgical engine (`applySurgical`, unconditional); save and undo always in text-mode. Pure
  JSON gains spans via `parseJsonc` (superset). Preserves CRLF, blank lines, comments and trailing
  commas **byte for byte**. The old `applyPatch`/`saveJsonFile` path survives only for undo of
  legacy entries (ops mode).
- **Slice 2 — conditional schema-guided generation** — `json_patch` includes `schema_constraints`
  in the response **only when there is a schema** (zero overhead without schema). Gate: a patch
  violating `schema`/`schema_path` is rejected before writing.

### Tools (4 registered)

`json_inspect`, `json_patch`, `json_undo`, `json_validate`.

### Compatibility

- Validated/tested on OpenCode SDK **2.6.1**; reloaded on **2.6.4** (the plugin does not depend on
  the SDK — shim — therefore it works across versions).
- Zero runtime dependencies (`dependencies: {}`).

## [0.1.0] — initial MVP

- Initial JSON-native tools (inspect/patch/undo) + validate; surgical engine.
