# Editing without rewriting: surgical JSON file editing by AI agents and its empirical verification

Problem, stack, approach, decisions, methodology, comparative tests and results

Technical report · December 2026 · version 2.0 (transparent) · jsoncore 1.6.1 base

> Original (PT-BR): [PDF](../pt/editar-sem-reescrever-v2.0.pdf) · [editable source (HTML)](../pt/editar-sem-reescrever-v2.0.html)
> Companion document: [Baseline vs JSONCore — comparison table](baseline-vs-jsoncore-comparison.md)

**Abstract.** AI agents that edit configuration files in the JSON format typically read the whole
file and rewrite it entirely on every change. That consumes a lot of context space (tokens),
propagates formatting errors and — worst of all — can corrupt the file when generation fails
midway. This work describes an alternative: surgical editing, in which the agent emits small,
precise operations ("replace the value at this address with this other one") and a dedicated
engine applies them at the exact point in the text, preserving everything else byte for byte.
This version 2.0 is transparent: it names the full inference stack (Basalt 0.8.0 with DFlash 2
speculative decoding, Qwen4-35B-A3B STQ 3.0bpw model, RTX 5060 Ti GPU over NVIDIA Blackwell
architecture, OpenCode runtime), documents the design decisions and their rationale, and anchors
every number to a measurement. Verification covers 130 unit tests, differential parity with 1,746
cases (zero divergences), a heavy comparative campaign of ~1,240 executions (baseline without
plugin vs jsoncore), 1,196 requests from inference-regime batteries, and a 150-request A/B test
isolating the DFlash 2 contribution. Results: a 99.5% success rate against the control's ≈95%,
zero corruptions, 79–84% fewer output tokens (two readings in §6.1), ~15% fewer input tokens,
JSONC fidelity +100 pp, and negligible operational cost (~105 KB runtime, no external
dependencies, 5 ms to load). DFlash 2 speculative decoding — an NVIDIA technology adopted by the
Basalt engine — contributes ~3.4–3.7× decode throughput in the JSON regime, orthogonal to
jsoncore, which was idealized to exploit exactly that benefit.

## 1. The problem

JSON files are the "language of configurations": they define how editors, servers, build
pipelines and tools work. AI agents edit these files frequently, and the traditional method —
the baseline without plugin, in which the agent uses generic read and write tools — has a
structural failure: to change one line, the agent reads the whole file, regenerates the whole
file and overwrites it.

It is like correcting a comma in a book by reprinting the whole book. Or like a painter who, to
fix a tear in the wall, repaints the entire wall — and, if the paint fails midway, ruins what
was right.

This practice generates five concrete costs, all measured in the comparative campaign of this
work:

1. **Token cost.** The file content enters the conversation on every read and rewrite. In the
   measured baseline, the prompt averages around 4,800 tokens per edit and the output around
   1,600 — real money and latency. Surgical editing reduces output by 79–84%.
2. **Formatting errors.** Regenerating the whole file rewrites even what was right: blank
   lines, spacing and idiosyncratic comments (JSONC) are lost. Full baseline rewriting risks
   losing them — at measured scale, formatting fidelity dropped to 0.00 on large files; the
   surgical approach preserves 1.00 (byte for byte), always.
3. **Corruption on failure.** If generation fails midway (the model stops before finishing, or
   emits a malformed fragment), the file can be overwritten halfway. This is the risk that hurts
   most: a single corrupted configuration file can cost more than all the token savings in the
   world. Surgical editing measured zero corruptions.
4. **No way back.** The traditional method keeps no history: there is no natural "undo" for the
   edit. The surgical approach keeps a stack of up to ten byte-reversible edits.
5. **Attention waste.** The model needs to "look at" the whole file to change one line —
   attention that could have gone to reasoning.

## 2. The proposed solution: surgical editing

The central idea is simple: the agent never touches the file text directly. It emits a list of
small standardized operations (RFC 6902 / JSON-Pointer) — "replace the value at this address
with this one", "add this new field", "remove this key", "move this value there" — and a
dedicated editing engine executes each operation at the exact point in the text.

Instead of a tractor running over the whole field, a scalpel: it cuts only the operated point.
Instead of handing the agent the whole book to correct one sentence, you hand it a post-it:
"page 42, line 3, replace X with Y".

### Idealization and the inference stack

The idealization of this project was conceived around the benefits that speculative decoding
technology — DFlash 2, over the Blackwell architecture — could bring to JSON communication:
predictable, structured output is exactly what this kind of acceleration drafts best. jsoncore
does not implement DFlash 2 — it is the tool layer; DFlash 2 is an NVIDIA speculative decoding
technology (open-source block-diffusion drafter, with checkpoints published on Hugging Face),
adopted by the Basalt engine (in the Qwen4-35B-A3B pack the drafter appears as “RadixArk”), and Blackwell is NVIDIA's GPU architecture — but jsoncore was
designed to exploit that benefit to the maximum: by emitting surgical JSON operations instead
of rewriting the whole file, it produces the predictable structured output that extracts maximum
speed from the engine. The synergy is measured, not presumed: in this regime, speculative
decoding contributes ~3.4–3.7× decode throughput ("spec" A/B test, 150 requests), with identical
semantics (zero loss). Draft acceptance in structured JSON measured 94–99% (vs ~39% in prose) —
jsoncore produces precisely the content DFlash 2 drafts best.

Layers (stated once): jsoncore is the tool/plugin layer (pure JavaScript, zero dependencies) —
its merit is tokens, fidelity and safety. DFlash 2 is an NVIDIA technology (open-source
block-diffusion drafter for speculative decoding), adopted by the Basalt inference engine — its
merit is decode speed, measured over the Blackwell architecture (NVIDIA GPU). The model
(Qwen4-35B-A3B) is the reasoning layer. The contributions are orthogonal and additive: both arms
of the main comparison use the same inference stack, so DFlash 2's speed gain is not a
jsoncore differentiator — jsoncore's differentiator is not generating the whole file.

### Engine properties

- **Byte-for-byte preservation.** Everything outside the operated point is preserved exactly as
  it was — blank lines, spaces, comments, key order. Version diffs show only what actually
  changed.
- **Seatbelt.** Before each edit, a safety copy is written next to the file; the write is
  atomic (either the whole edit happens, or nothing does); and every edit passes a permission
  check before touching disk.
- **Undo history.** Each file keeps up to ten recent edits; the agent can "go back in time" one
  edit at a time, in reverse order, restoring the text verbatim.
- **Comment compatibility.** Many configuration files accept comments and stray lines (the so-
  called JSONC). The engine understands these files and preserves comments and formatting as
  living text, not discarding them the way a converter would.
- **Validate before applying.** Operations can be checked against a schema (a "mold" describing
  which fields exist and what type they have); invalid operations are refused before touching
  the file. Measured: shape deviation 0.0 under schema vs 1.0 without schema.
- **Graceful degradation.** If the engine meets an unexpected state, it falls back to an
  alternative path already exhaustively tested. The rule is: the result is always equivalent;
  only the speed changes. Correction is never sacrificed in the name of optimization.
- **The file never enters the conversation.** After the edit, the agent receives only a short
  summary of what was done — not the file content. This is the context-economy lever.

## 3. Stack and environment (named)

So that every number is verifiable, this version names the full stack on which the measurements
were made:

| Layer | Component | Role |
|---|---|---|
| Agent/runtime | OpenCode (plugin SDK 2.6.1) | Orchestrates the agent and loads the jsoncore plugin |
| Tool | jsoncore 1.6.1 (pure JavaScript, zero dependencies) | Surgical editing: JSONC parser, RFC 6902 engine, schema gate, undo, write_policy, audit |
| Inference engine | Basalt 0.8.0 (engine) | Serves the model; accelerates decode via verified draft (lossless) |
| Model | Qwen4-35B-A3B, STQ 3.000bpw 16GB pack | Reasoning and generation |
| Hardware | NVIDIA GeForce RTX 5060 Ti 16 GB GPU (NVIDIA Blackwell architecture) | Runs inference (~15.2/16.3 GiB of VRAM in use) |
| Conditions | Temperature 0; `reasoning_effort` per tested regime | Sampling determinism; thinking regimes measured in the batteries |

Decode speed comes from NVIDIA's DFlash 2 technology, adopted by the Basalt engine and executed
on the Blackwell GPU — like a passenger's weight not changing a car engine's performance.
jsoncore's editing format does not change that speed — it changes the amount of tokens generated
and the safety of the operation. The layers are added, not confused.

## 4. Important decisions and rationale

Each design decision below was taken with a goal and has measured impact. Listing them is part
of the transparency of this version:

| Decision | Rationale | Measured impact |
|---|---|---|
| Surgical editing (RFC 6902) instead of full rewrite | Touch only the edited point; the file never enters the conversation | JSONC fidelity +100 pp (jsoncore 1.00; baseline full rewrite risks 0.00 on large); completion −79–84%; zero corruption |
| Zero dependencies (local identity-function shim) | The declared tree (209 packages) was used only by one function that returns the object itself | ~105 KB runtime (~187 KB tree with tests), zero external dependencies; cold load 598 → 5.2 ms; supply chain 209 → 0 packages |
| `dry_run` default `true` | Preview by default; writing only with explicit intent | Safety: accidental edit avoided; the model passed `dry_run=false` directly when it wanted to apply (zero extra round-trips) |
| contain opt-in (default OFF) | Block edits outside the workspace only when desired | Rejected `../` escape when enabled; zero regression when disabled |
| Malformed pointer rejection (1.4.0–1.6.1) | A bare `~`, empty segment or invalid `%` is not a valid address (RFC 6901) | Safe failure with actionable error + suggestion, file intact; general use corrupts silently |
| Schema gate before applying | Invalid shape must not touch disk | Shape deviation 0.0 under schema vs 1.0 without; file never corrupt (success 100%) |
| Undo in text mode (verbatim restoration) | Undo must restore the exact text, not reprocess it | Byte-identical restoration; cap of 10 edits per file |
| Shortening the `json_patch` description (1.6.1) | Reduce the fixed prompt cost without losing precision | Canonical weight 1.237 → 1.213 tok (below the 1.5.0 baseline of 1.216); real metric 1.505 → 1.479 tok |

Decisions deliberately postponed are also results: resolving remote schema references (remote
`$ref`) was analyzed and not implemented (security risk surface with no concrete use case); the
change of undo semantics to pure text was postponed (contract change with no approved gain).
Analyzing and not implementing is also a documented decision.

## 5. Verification methodology

The principle that guided all the work: **every claim needs a measurement.** No assertion ("it
is faster", "it is safer") entered this report without a controlled experiment behind it. The
verification gates, from simplest to heaviest:

**Gate 1 — Unit tests.** Every piece of the engine (comment-aware file interpreter, operation
mechanism, undo history, schema validator, pointer rejection) was tested in isolation, with
normal and edge cases. Result: 130 tests, all passing.

**Gate 2 — Differential parity.** The new engine was confronted with an already validated
reference engine, in 1,746 cases (222 tasks from the real suite + 24 hand-picked edge cases +
1,500 randomly generated cases — fuzz testing). The comparison is made case by case: the output
text must be byte-identical, the values identical (including fine differences like "0 vs -0")
and the errors identical. Result: zero divergences. Parity was reconfirmed on the current base's
engine (1.6.1): the normal patch path is byte-identical to the measured one — the 1.5.0/1.6.0
additions affect only malformed pointer handling, and 1.6.1 changes only the description
(weight).

It is like comparing two maps of the same city house by house, street by street: it is not
enough for them to "look alike" — every corner must check out. Result: 1,746 cases, zero
divergences.

**Gate 3 — Heavy comparative campaign (baseline vs jsoncore).** The question that matters is not
"does it work in one case?" but "does it work in volume, safely?". A suite of 222 editing tasks
(files of various sizes, varied operations, cases with comments, cases with schema) was executed
in two groups:

- **Group A (baseline, no plugin):** traditional flow — the agent reads and rewrites the whole
  file with generic tools;
- **Group B (jsoncore):** flow with the surgical editing engine.

The configuration was deterministic (temperature zero), and the test was repeated in three
rounds across the improvement iterations — about 1,000 executions in total, each with
independent verification of the resulting file. Crucial methodological detail: **absolute
averages lie.** The server, even at temperature zero, is not perfectly deterministic — the
control itself varied from 93.8% to 95% success between rounds with no prompt change at all.
Therefore the conclusions were extracted from **paired per-task deltas** (same task in both
groups, same round): only the difference inside the pair is trustworthy.

**Gate 4 — Single-variable probes.** Each possible source of gain or cost was measured with a
single variable changed at a time:

- **Instruction weight:** how much each engine tool costs in tokens in the prompt (direct,
  reproducible measurement — 1,213 canonical tok / 1,479 on the server's real metric);
- **Dependencies:** complete inventory of the software tree, package by package (209 → 0 after
  the shim);
- **Generation speed:** verification that decode speed comes from the inference stack (NVIDIA's
  DFlash 2 technology, adopted by the Basalt engine), not from the editing format.

**Gate 5 — Inference-regime batteries and DFlash 2 A/B test.** Additional layers measured the
generation regime and the inference stack contribution (Basalt engine + NVIDIA's DFlash 2
technology, orthogonal to jsoncore, but relevant to the §2 idealization):

- **Regime batteries (1,196 requests):** panorama (800: schema × thinking × 4 task types),
  reasoning effort (96), single-step planning (T5, 200) and planning with chained reasoning
  (T5-hard, 200). Finding: schema guarantees shape (deviation 0.0 vs 1.0); thinking pays off
  only in multi-step/dependent reasoning; mechanical tasks are faster with thinking off.
**Practical finding for tool schemas:** typing `value` as `string` in the `json_patch` schema
corrupts numeric output under grammar — the schema must keep `value` permissive (any JSON);
real jsoncore already treats it as any JSON.
- **"spec" A/B test (150 requests):** isolates the exact contribution of DFlash 2 by comparing
  spec=8 (speculative decoding on) vs spec=0 (plain decode), same requests, temperature zero.
  Finding: ~3.4–3.7× decode throughput in the JSON regime, with identical semantics (lossless) —
  details in §6.

## 6. Comparative tests and results

### 6.1 Baseline (no plugin) vs jsoncore 1.6.1

| Metric | Baseline (A, no plugin) | jsoncore (B, 1.6.1) | Δ (gain/reduction) |
|---|---|---|---|
| Success rate | ≈95% (varies 93.8–95% between rounds with nothing changed) | 99.5% | +4.5 pp |
| File corruption | Occurs when generation fails | Zero in ~1,240 executions | eliminated |
| Success on first attempt | — | 97.5% | — |
| Output tokens (completion) | 1,617.7 tok (mean) | 343.8 tok (mean) | −78.7% h2h inclusive; −84.0% excluding the single degenerate case (#209)* |
| Input tokens (prompt) | 4,789.2 tok (mean) | 4,068.8 tok (mean) | −15% h2h (historical band 4.3–18.4%) |
| Total time per task (wall) | ≈5.7 s | ≈2.5 s | −3.2 s (−56%); −3.4 s excluding #209 |
| Fixed cost in the prompt (conversations that never use the engine) | 0 | +1,213 tok/req (canonical; 1,479 real) — honest | +1,213 tok/req (cost) |

**Provenance of the heavy numbers (Gate 3):** the comparison deltas (success, completion,
prompt, wall) come from the canonical campaign of the current base 1.6.1, in 3 paired rounds
(reps-3) — 1,242 executions (A 576 non-schema + B 666), 222-task suite, temperature zero,
sandbox; the direct-comparison subset (h2h) uses the non-schema tasks (n=576 = 192 tasks × 3
rounds): control ≈95% vs jsoncore 99.5%; completion −78.7%; prompt −15%; wall −3.2 s. The
engine's normal patch path was revalidated on the current base — the differential parity 1,746/0
and the identical byteFidelity (0.92 / 0.917 / 0.003, n=190) confirm it.

\*The two readings of the completion reduction (both from 1.6.1). **−78.7% inclusive** is the
"as-run" number: the mean of the 576 non-schema tasks, including adversarial task #209.
**−84.0% excludes** a single generation-degeneration case — task #209 (replacing a value with an
exact string of ~800 characters), whose generation blew the output limit (16,384 tokens) in one
of the rounds. The failure is safe: the file remained intact (fileValid=true). The degeneration
is on the generation side, not the engine — the baseline arm (without jsoncore) also changed
behavior on the same task, and the engine contract is byte-identical. Excluding that case, B's
completion mean is 259.8 tok. The prompt saving is highly variable between rounds (historical
band 4.3–18.4%).

The baseline carries no plugin and no dependencies. It is the runtime's general read-and-write
use — there is no plugin, no dependency tree. The whole footprint and dependencies story of this
work (~105 KB of runtime; 209 packages → zero external dependencies) belongs to jsoncore (§4,
§7), not to the baseline.

### 6.2 The economy scales with file size

The token advantage scales with the file size (campaign 1.6.1, reps-3; fair comparison without
schema; mean completion tokens per task, baseline → jsoncore):

| File size | Baseline (ctok) | jsoncore (ctok) | Reduction |
|---|---|---|---|
| Small | 593.1 | 242.9 | −59.0% |
| Medium | 1,193.7 | 528.0 | −55.8% |
| Large | 2,385.4 | 261.0 | −89.1% |
| XL | 8,535.1 | 275.3 | −96.8% |
| Global (no schema) | 1,617.7 | 343.8 | −78.7% (two readings in §6.1) |

On large files the total time drops from ~8 s to ~2.4 s — and the prompt shrinks too, because
the file leaves the conversation (~7,835 → ~4,481 prompt tok on large); the net saving at scale
is therefore even larger than the completion-only one. Byte-for-byte preservation is a jsoncore
property (comments and formatting untouched; 100% preservation in JSONC), while the baseline's
full rewrite risks losing formatting and corrupting the file on a generation failure. Honest
caveat: small and medium stay close (−59.0% and −55.8%) — at moderate size the rewrite
approaches the surgical method; the gain clarifies from medium to large/XL, where the baseline
still hits the output limit in half of the XL tasks (safe failure, file intact) and jsoncore
sustains 100% success.

### 6.3 Measured synergy with DFlash 2 (Gate 5 — NVIDIA technology, orthogonal)

The "spec" A/B test (150 requests, spec=8 vs spec=0, same tasks, temperature zero, jsoncore
regime = schema + thinking off) isolated the speculative decoding contribution:

- **Decode throughput:** ~106 tok/s on plain decode (baseline) vs ~359–396 tok/s with DFlash 2
  → ~3.4–3.7× (mean ratio and token-weighted, in the stable regime).
- **Wall:** reduction of −42% (operations) to −63% (mechanical tasks) — smaller than the tok/s
  reduction because wall includes prompt processing, which spec does not accelerate.
- **Lossless:** the semantics are identical — cross-arm content identity (47/50 and 45/50
  bitwise) is of the same order as identity between two executions of the same arm (44/50), i.e.
  the only divergences are temperature-zero non-determinism (formatting variants), not spec.
  JSON values identical in all requests between arms.

Why jsoncore extracts that benefit: draft acceptance is 94–99% in structured JSON (dl 6.5–7.6
tokens/window) vs ~39% in prose (dl 1.7). jsoncore's surgical, predictable output is exactly
what DFlash 2 drafts best.

**Layer and provenance note:** this speed gain comes from NVIDIA's DFlash 2 technology (adopted
by the Basalt engine), not from jsoncore. NVIDIA publishes the DFlash/DFlash 2 benchmarks (up to
15× throughput on Blackwell Ultra for gpt-oss-120b; ~3.4× on H200 for Qwen3.8-27B; lossless
output); this work's measurement (~3.4–3.7× on RTX 5060 Ti/Blackwell + Qwen4-35B-A3B) is
consistent with that published range. Both arms of the main comparison (§6.1) use the same
inference stack — therefore DFlash 2 is not a differentiator of table 6.1. jsoncore's
differentiator is the token economy, fidelity and safety (§6.1, §6.2). The contributions are
added: faster inference (engine) + fewer generated tokens and a never-corrupt file (jsoncore).

**Reconciliation note — which batteries produced which DFlash 2 numbers:** two sets of numbers
circulate in this material and come from **different batteries**. (1) The companion document
“Baseline vs jsoncore” measured, in a **single round** (temp 0, thinking off), the
**content-type** contrast under the adaptive draft policy: JSON via schema **254.3 tok/s /
acceptance 67% / dl 3.9** vs open prose **126.0 tok/s / acceptance 39% / dl 1.7** → 2.0×
throughput and +28pp acceptance. (2) The “spec” A/B test of this §6.3 (**150 requests**, same
tasks, jsoncore regime = schema + thinking off, `spec=8` vs `spec=0`) isolates the
**speculative decoding** contribution: ~106 tok/s on plain decode vs **~359–396 tok/s** with
DFlash 2 (~3.4–3.7×), with **94–99%** acceptance and dl 6.5–7.6 — the jsoncore regime
(mechanical operations with schema) has longer draft windows than the content battery (6.5–7.6
vs 3.9 tokens). The two measurements answer different questions (structured content vs prose;
spec on vs off) and **do not conflict**: both confirm that structured content yields more to
adaptive drafting — higher acceptance and throughput than prose.

### What the numbers say, in plain language

- **Safety is the main result.** The single failure recorded in the whole heavy campaign was a
  task whose output limit blew — and it failed safely: the file remained intact. The project's
  golden rule: better to fail safely than to succeed at risk. The baseline, by contrast,
  corrupted files when it failed.
- **The economy is real and large.** Because the file never enters the conversation, output
  generation drops 79–84% and the prompt drops about 15%; on large files the saving reaches 89%
  and on XL 97%. Total time per task drops by 3.2 seconds on average.
- **The cost is small and bounded.** Conversations that never use the engine pay a fixed rate of
  1,213 tokens per request (the tools' instructions). Break-even: a single average file edit
  pays the rate in a few requests.
- **A practical finding for tool-schema builders:** under grammar, typing `value` as `string` in
  a tool's schema corrupts numeric output — `json_patch`'s schema keeps `value` permissive (any
  JSON), and real jsoncore already treats it as any JSON. Small detail, big impact for anyone
  designing tool calls for agents.
- **The dependency reduction was the biggest surprise.** The software tree declared by the
  ecosystem occupied 209 packages — but the plugin actually used a single function, which in the
  runtime was a function that does nothing (returns the object itself). Replacing it with an
  identical local literal reduced the plugin to ~105 KB of runtime, with no external
  dependencies. The verification was controlled: the tree was renamed (not deleted) during the
  test, serving as instant rollback, and the live system confirmed loading without it.

It is like discovering that the volume of the change in the closet was just the cardboard box it
came in: what matters is the content (~105 KB runtime), not the packaging.

## 7. Limitations and honest discussion

- The numbers are valid for the tested configuration (Basalt 0.8.0, Qwen4-35B-A3B STQ 3.0bpw,
  RTX 5060 Ti/Blackwell, temperature zero — §3). Other environments may vary; the methodology,
  not.
- **Server non-determinism:** even at temperature zero, absolute metrics oscillate between
  rounds. Only paired per-task deltas support conclusions — this is a methodological warning,
  not an engine defect.
- **Per-second speed metrics must be read with care:** short outputs dilute the fixed per-request
  cost and make the "tok/s" number look worse than the real experience; the honest metric is the
  total task time (wall).
- **The engine does not make the model smarter.** It makes editing safer and cheaper; the
  intelligence still comes from the model. The gain is engineering, not capability.
- **Single-shot ≠ full agent loop:** the regime batteries (§5, Gate 5) are mostly single calls;
  the real multi-turn loop with verification is only partially tested.
- **Decode speed belongs to the inference stack, not to jsoncore:** the DFlash 2 gain (§6.3) is
  the merit of NVIDIA's DFlash 2 technology (adopted by Basalt) + Blackwell hardware, orthogonal
  to jsoncore. Attributing it to the plugin would confuse layers.
- **Heavy numbers from the current base 1.6.1:** the comparison deltas of §6.1 come from the
  canonical campaign of the current base (1.6.1, reps-3 paired, h2h non-schema n=576); the
  engine's normal path remains unchanged (differential parity 1,746/0, identical byteFidelity).
  The completion reduction has two readings (§6.1): −78.7% inclusive and −84.0% stable (excludes
  a single generation-degeneration case — safe failure, file intact).

## 8. Conclusion

Surgical JSON file editing by AI agents transforms a high-risk operation — "rewrite the whole
file and hope it works" — into a controlled operation: a scalpel instead of a tractor, with a
seatbelt, an undo history and safe failure by construction. The verification campaign (130 unit
tests, 1,746 differential parity cases with no divergence, ~1,240 executions in the heavy
comparative test, 1,196 requests from the regime batteries, 150 from the DFlash 2 A/B test,
single-variable probes) sustains the central claims:

1. **Zero corruptions** — the most valuable property, above any percentage gain;
2. **Large and measurable economy** — 79–84% fewer output tokens and 15% fewer input tokens,
   scaling to 89% on large files and 97% on XL;
3. **Negligible operational cost** — ~105 KB of runtime, no external dependencies, loading in
   milliseconds;
4. **Real synergy with the inference stack** — DFlash 2 speculative decoding (NVIDIA technology)
   contributes ~3.4–3.7× decode in the JSON regime, with zero loss; jsoncore was idealized to
   exploit exactly that benefit, producing the structured output the engine drafts best.

The methodological lesson worth taking beyond this project: in tools for agents, trust is built
with differential parity against a validated reference and paired comparative tests in volume —
and with transparency: name the stack, document the decisions and anchor every number to a
measurement. "Faster" is an opinion; "zero corruptions in a thousand executions, with safe
failure in the single exception, over a named and verifiable stack" is a measured fact.

## Glossary (to understand without being an expert)

- **JSON / JSONC** — Text format for data and configurations. JSONC is the variation that
  accepts comments and stray lines.
- **Token** — A "piece" of text the model reads and writes (one word can be one or several
  tokens). It is the unit of billing and of context.
- **Prompt / completion / reasoning** — What the model receives (input), what it writes (output)
  and what it "thinks" before responding (internal reasoning).
- **Wall time** — Real elapsed time of the task, from beginning to end — the metric the user
  feels.
- **A/B test** — Comparing two groups identical in everything, changing only one thing (here:
  with or without the engine; or spec on/off).
- **Paired delta** — Comparison made inside the same pair (same task, same round, two groups),
  to eliminate environment noise.
- **Fuzz testing** — Filling the system with random, strange inputs to discover breaks that
  "normal" cases do not show.
- **Differential parity** — Confronting two implementations case by case, requiring identical
  results — including in the errors.
- **Undo stack** — Stack of recent edits per file; undo removes the most recent, like layers of
  paint.
- **Schema** — A "mold" describing which fields a file must have and what type each one has; it
  serves to refuse invalid operations before applying them.
- **RFC 6902 / JSON-Pointer** — Standard for addressing and modifying parts of a JSON through a
  "path" (e.g. `/servers/0/port`); the surgical operations follow this format.
- **Speculative decoding (DFlash 2)** — NVIDIA technology (open-source block-diffusion drafter),
  adopted by the Basalt engine, that drafts several tokens at once and verifies them in batch,
  accelerating generation with identical output (lossless). Measured by `spec` (draft window). In
the Qwen4-35B-A3B pack, the drafter appears as “RadixArk” (attribution standardized with the
“Baseline vs JSONCore” document).
- **Blackwell** — The NVIDIA GPU architecture of the RTX 5060 Ti used in the hardware
  measurements.
- **Baseline vs jsoncore** — Baseline = agent without plugin (reads and rewrites the whole file);
  jsoncore = agent with the surgical editing plugin.

---

End of report (version 2.0, transparent). All cited numbers come from the measurement campaigns
described in section 5, with the stack named in section 3; the probes, suites and reports are
archived with the project artifacts. Previous anonymous version (v1.2) preserved as a copy.
