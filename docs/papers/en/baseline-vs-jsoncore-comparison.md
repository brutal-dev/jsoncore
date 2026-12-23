# Baseline vs JSONCore — comparison table

Surgical editing of JSON files by AI agents — measured comparison

Personal use · December 2026 · jsoncore 1.6.1 base

> Original (PT-BR): [PDF](../pt/comparativo-baseline-vs-jsoncore.pdf) · [editable source (HTML)](../pt/comparativo-baseline-vs-jsoncore.html)
> Companion document: [Editing without rewriting — technical report v2.0](editing-without-rewriting-v2.0.md)

This document compares general JSON editing use — the agent reads the whole file and rewrites it
entirely on every change (the "baseline") — with jsoncore (surgical editing: the agent emits
small operations and a dedicated engine applies them at the exact point in the text). The
numbers come from controlled measurements (paired heavy campaign, unit tests, differential
parity). The inference stack (Basalt / DFlash 2 / Blackwell) is described at the end, clearly
separated — it belongs to the engine/hardware, not to jsoncore.

## Comparison table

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

**Provenance:** the heavy numbers come from the canonical campaign of the current base 1.6.1
(3 paired rounds, reps-3; h2h non-schema n=576 = 192 tasks × 3); the engine's normal path
remains unchanged (differential parity 1,746/0). The completion reduction has two readings:
−78.7% inclusive and −84.0% stable (excludes a single generation-degeneration case — safe
failure, file intact). The prompt saving is highly variable between rounds (band 4.3–18.4%).
**Break-even:** a single average file edit pays the fixed cost (~5 requests).

## Inference stack (Basalt / DFlash 2 / Blackwell) — context and measured synergy

**Important:** this section describes the stack jsoncore runs on — resources of Basalt (the
inference engine) and of the hardware (GPU). The facts below come from Basalt's own doc
(changelogs 0.1.0 / 0.3.3 / 0.4.0 + the Qwen4-35B-A3B model file) and from measurements made
directly on this stack (RTX 5060 Ti — Blackwell architecture, Basalt 0.8.0, Qwen4-35B-A3B STQ
pack, December 2026).

jsoncore is a pure-JavaScript tool plugin (zero dependencies), in the tool/agent layer inside
OpenCode. It does not touch inference or GPU.

The model is served by Basalt. Basalt's doc describes Qwen4-35B-A3B as "runs on one Blackwell
GPU" — Blackwell is NVIDIA's GPU architecture (hardware layer); the machine of these tests is an
RTX 5060 Ti (Blackwell).

DFlash 2 is NVIDIA's speculative decoding technology (open-source block-diffusion drafter,
checkpoints published on Hugging Face), adopted by the Basalt engine — the Qwen4-35B-A3B pack
brings the
DFlash 2 drafter (“RadixArk”) and the embedded MTP drafter. It is lossless: the doc (0.4.0) says
that "greedy output with drafting is bitwise plain greedy" — the output is bit-for-bit identical
to normal decoding; it only improves speed, not quality/validity. Verified active by default in
this configuration (without any flag): the metrics show `spec=8`, and startup loads the draft
head (dflash2: 40,282 tokens listed + 1,024 lines of context); on a single GPU with a pack that
has the MTP and DFlash 2 sections, Basalt's default is `dmtp` (MTP drafts the first token and
the DFlash 2 block drafts the rest). Every request is drafted.

The gain is larger on structured content — measured, not just documented: Basalt's draft policy
is adaptive (doc 0.3.3: "structured output runs windows of 6 and prose keeps windows of 1 to
3"; the DFlash 2 block is 8 lines, with adaptive widening — 0.4.0). Measured on this stack
(temp 0, thinking off, single round): JSON via schema: 254.3 tok/s, acceptance 67%, draft length
3.9 vs open prose: 126.0 tok/s, acceptance 39%, length 1.7 → **2.0× throughput and +28pp
acceptance**. With thinking on, JSON: 207.3 tok/s, acceptance 63%, length 3.0.
- **Reconciliation note (DFlash 2 — which batteries produced which numbers):** this section
  measured the **content-type** contrast (single round, temp 0, thinking off): JSON via schema
  254.3 tok/s / acceptance 67% / dl 3.9 vs open prose 126.0 tok/s / 39% / dl 1.7 → 2.0×. The
  technical report (“Editing without rewriting”, §6.3) reports the **spec=8 vs spec=0** A/B (150
  requests, same tasks, jsoncore regime = schema + thinking off): ~106 tok/s plain vs ~359–396
  tok/s with DFlash 2 (~3.4–3.7×), acceptance 94–99% / dl 6.5–7.6. **Different batteries**
  isolating different contrasts (structured content vs prose; spec on vs off) — they do not
  conflict: both confirm that structured content yields more to adaptive drafting (longer draft
  windows in the mechanical regime: 6.5–7.6 vs 3.9 tokens).

Grammar + speculative coexist — empirically proven here: the grammar (GBNF + JSON schema + tool
calls) is applied by default on every verify window (doc 0.1.0). Live test: a schema with
`additionalProperties: false` blocked a field requested by a contradictory instruction (forced
mask), and a forced random enum value appeared in the output. There is no "conflict with
json_schema in speculative mode" of other backends. jsoncore's file-validity guarantee remains
in its own layer (RFC 6902 validation + schema gate + atomic write + safe failure with file
intact), independent of the inference grammar.

**Synergy with jsoncore (the design rationale):** jsoncore was conceived for structured JSON
communication with the model (tool calls / surgical operations) — exactly the regime in which
adaptive drafting pays off most. The complementarity is multiplicative: jsoncore reduces the
tokens the model needs to generate (−79–84% completion; the surgical engine preserves the rest
byte for byte), and DFlash 2 accelerates the structural tokens that are still generated (2.0×
measured). Stated once, as architecture: DFlash 2 is a Basalt feature (orthogonal layer — the
plugin does not invoke it), and jsoncore's own gain (not generating the file) is of a different
nature; the two multiply, they do not compete.

**Operational note (JSON via schema in the API):** an initial round measured JSON truncation
with default reasoning (the thinking budget consuming `max_tokens`); in the later batteries
(n≥10 per cell) Basalt reserved automatic answer-room and the JSON came out complete in 100%
with thinking on. For mechanical schema calls, `reasoning_effort: "none"` remains the fastest
measured regime (no thinking tokens) — see the regime guide below.

**Verdict:** the idea that jsoncore was designed to extract DFlash 2's potential in JSON
communication is sustained by the measurements on this stack: structured content is exactly
where drafting pays off most (2.0× throughput; acceptance 67% vs 39%), and the schema grammar is
reinforced without conflicting with speculative decoding. That is why the comparison table does
not bring DFlash 2/Blackwell as differentiators: both arms use the same inference stack; what
the comparison isolates is the editing method (rewrite everything vs surgery).

## Measured inference regime — use-case guide

Measured in 4 batteries in the sandbox (1,196 requests in total: panorama 8 regimes × 25 seeds;
effort 96; agent-loop T5 200; T5-hard 200), stack RTX 5060 Ti + Basalt 0.8.0 + Qwen4-35B-A3B STQ
pack, DFlash 2 active, temp 0. Regimes = schema {on, off} × thinking {none, low, high, max}.

When thinking pays off (crossing all batteries):

| Use case (jsoncore) | Thinking needed? | Measured evidence |
|---|---|---|
| Mechanical ops from an explicit instruction (`json_patch` derived from a clear instruction) | No — off is better | T4: 1.0 with off (faster: 0.65 s, 328 tok/s); degrades with effort (0.76–0.92) |
| Planned single-step edit (locate field + op + 1-step arithmetic) | No | T5: 1.0 in all 8 regimes; off faster (0.65 s) |
| Single-category aggregation / simple conditional / double fields | No | T5-hard (SUM/AGG/COND/DOUBLE_ALL): 1.0 even with off |
| Multi-category aggregation (summing 6–9 items in 2 categories) | Yes | T3: 0.8 off → 1.0 on (low suffices) |
| Path location under dependency (read a → write nested b → remove a) | Yes (partial) | T5-hard COPY_REMOVE: 0.6 off → 0.8 on; off misses the container prefix in the JSON-Pointer (`/b` instead of `/cfg/b`) |

**Shape and speed guarantee:** the schema guarantees zero deviation in structured extraction
(T2: 0.0 with schema vs 1.0 without — 25/25 deviations without schema), does not slow decode
(~280–330 tok/s with and without schema), and Basalt reserves automatic answer-room (complete
JSON with thinking on). Effort scales the thinking (`r_tok` none 0 → low ~30 → high ~60 → max
~80); low is the lowest-dilution point of DFlash 2 when there is reasoning.

**Practical recommendation for jsoncore:** mechanical schema calls (deriving ops from a clear
instruction, single-step edit) → `effort: none` (1.0 measured, fastest, shape guaranteed).
Tasks with chained reasoning (multi-category aggregation, dependencies with nested paths) →
`effort: low` as the sweet-spot; high/max only add marginal gain in location under dependency.
The `json_patch` schema should keep `value` permissive (finding: typing `value` as `string`
corrupts numeric output under grammar — real jsoncore already treats it as any JSON).

**Caveats:** n=25–250 per cell; non-determinism even at temp 0 (1 point diverged from the
re-check); single-call (the model plans + emits in one call — it is not a multi-turn loop with
verification); the COPY_REMOVE signal is directional (n=5/type). Artifacts: `bateria-jsoncore/`
(generators, raw results and reports of the 4 batteries).

---

Personal use — not disclosed. Editable source (HTML) archived with the project artifacts.
