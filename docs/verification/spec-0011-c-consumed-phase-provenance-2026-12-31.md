# SPEC-0011 C (#1367): consumed late prompt phase records: verification

**Scope:** the producer side only.
- `packages/llm/src/prompt.ts`: a module-private issued/consumed registry for the late phase evaluator's evidence, and a package-internal read-only bridge.
- `packages/llm/src/prompt-inputs.ts`: `derivePromptPhaseInput`.
- `packages/types/src/prompt-inputs.ts`: `CapturedPromptPhaseInput`.
- Focused tests in `packages/llm/src/__tests__/consumed-phase-input.test.ts`.

**Out of scope, unchanged:**
- Storyboard's phase session (`storyboard-prompt-phases.ts`), which must retain consumed evidence.
- The publisher that attaches records.
- Web rendering and its identities.
- The initial render's static record and its publication gate.
- Namespace capture, freshness, consent and selection.

**Dependency:** stacked on #1564. It is a producer prerequisite for the Storyboard consumer change and is not useful alone.

## Before
The late evaluator's `prepare` returned frozen `prompt-phase-v1` evidence: scope, raw per-file `sha256`/`bytes`, `resolved`, `modelId`, `contextDigest`, and the capture's `digest`/`kind`/`complete`. However:
- **No issuance registry:** a structural copy of the evidence was indistinguishable from the original.
- **No consumption marker:** `consume` could be called zero or many times and marked nothing.
- **Missing issuer facts:** the evidence carried neither the capture's roots and root identities, nor its base prompt model, nor the resolver's logical name of the selected entry.

## Change
- **Registry.** `prepare` registers its evidence object in a module-private `WeakMap`, together with the issuing evaluator's roots, family roots, root identities, base prompt model and resolved name. These are facts the evaluator already held.
  - `consume` marks the entry consumed only after it has matched the exact prepared identity and copied the messages.
  - Nothing else can register, mark or read an entry.
  - `prepare`, `consume`, rendering, guards, options and disposal are otherwise unchanged.
- **Bridge.** `consumedPromptPhaseEvidence(value)` returns the evidence and issuer facts only for issued and consumed evidence, and null otherwise. It is not exported from the package index or the internal entry point. It grants no rendering authority. Disposal does not revoke it, because the facts are hashes only.
- **Producer.** `derivePromptPhaseInput(evidence, { scope, task, model, roots })` derives a record with no filesystem access.
  - **Scope:** must equal the evidence's scope.
  - **Task:**
    - answer: a `render_strategies.<name>` task;
    - review: `visual_review`.

    Both are validated, together with the model source and roots, by the same request schema every record uses.
  - **Roots:** must equal the issuing capture's roots and family roots, `[book prompts, prompts]`.
  - **Model:** the effective model must map to the variant the phase looked up.
- **Record** (`CapturedPromptPhaseInput`): a schema distinct from `CapturedPromptInput`, with revision namespace `pp1-`. It carries:
  - the phase, name, task and model;
  - a legacy-file selection: tier, `sourceId`, resolved name, version;
  - the entry's raw `sha256`;
  - each dependency file the Liquid body read, with its `sha256` and `bytes`;
  - `contextDigest`, `phaseDigest`, and the capture's digest, kind and completeness.

  None of these is semantic freshness or a consent, staleness or protection key. Consumption is not execution evidence: only the publishing consumer may attach a record.

## Refused (record only; execution is never refused)
- Evidence that is a structural copy, or prepared but never consumed.
- An initial-phase scope, or a scope that differs from the evidence.
- A wrong phase task, or a task or model source the request schema rejects.
- Swapped or different roots, or no book root.
- A model whose variant differs from the one looked up.
- A non-`rendered` outcome.
- Any lookup served by a prospective source override, present or not.
- A target outside the capture's roots.
- A selected entry or dependency without raw read facts.

## Verification
| Check | Result |
|---|---|
| First probe of the actual late evaluator (synthetic answer with a model variant and a render-time include; review from a selected book version) | Confirmed the fields above and the missing registry, consumption marker and issuer facts. |
| New test before the change | 6 of 7 failed and 1 passed. 4 failed on the missing API (`derivePromptPhaseInput is not a function`). 2 failed earlier, on a message part shape assertion that is a test fixture error and precedes the API call, so they did not reach the missing API. The 1 that passed checks evaluator semantics only. The fixture assertion was then corrected; the corrected test was not re-run before the change. |
| `tsc --build packages/types packages/llm` | exit 0 |
| `tsc --build packages/pipeline` (the consumer compiles unchanged) | exit 0 |
| New test | 7/7 passed |
| New test with `prompt-late-phase`, `prompt-phase`, `prompt-inputs` and `storyboard-prompt-phases` tests | 5 files, 125 tests passed |
| Strict no-emit typecheck of the new test | exit 0 |
| Built-module check | The bridge is absent from the index and the internal entry point; a forged object is refused; a `pi1-` revision is rejected. |

The tests cover:
- the record for a consumed answer phase (a variant entry plus a render-time include) and a consumed review phase (a selected book version);
- after disposal and disk edits, re-deriving makes zero filesystem calls and keeps the consumed bytes' hashes;
- every refusal above;
- an override-served phase still renders and consumes, but has no record;
- `consume` and disposal behave as before.

## Not verified
- The Storyboard session retaining consumed evidence, and the publisher attaching records: these are consumer work.
- The full test suite.
