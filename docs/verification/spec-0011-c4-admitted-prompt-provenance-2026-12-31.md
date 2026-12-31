# SPEC-0011 C4: a prompt-input record from an already-admitted static capture (2026-12-31)

This is local evidence for one bounded C4 unit of [#1367](https://github.com/unicef/adt-studio/issues/1367),
on develop `7d0dfe445`. It adds a shared producer interface only. It has no consumer, closes no AC,
and D stays disabled.

An operation such as a Storyboard rerender admits ONE static capture
(`capturePromptSources`) for all of its prompts, then renders from that capture.
Until now, the only way to get a `CapturedPromptInput` record was `captureTaskPromptInput`, which
captures again from disk. Its record could therefore describe bytes other than those the admitted
engine renders: a source edited after admission changes the record but not what is rendered.

## What changed

`packages/llm/src/prompt-inputs.ts` adds
`deriveAdmittedPromptInput(captured, { name, task, model: { effective, source }, roots: { book, prompts } })`.
It returns the existing `CapturedPromptInput` record for one executed request of the admitted capture.
- **Input.** It takes the capture, not paths to read, and does no filesystem access. It reuses the
  producer's private `resolved` (capture-only resolution), the legacy-file selection and
  `evidenceFromExecution`. There is no second resolver, no re-read and no comparison policy.
- **Validation.** The request is validated by the existing `CaptureTaskPromptInputRequest`, with the
  capture's own base prompt model and legacy precedence. Its book/no-book and task rules are
  unchanged.
- **Refused, not fabricated:**
  - a capture that is not a factory-issued static prompt capture: a context capture
    (`CapturedPromptContexts`), a template capture, a copy, or `null`. No engine or guard is changed;
  - stated root roles that differ from the capture's roots or family roots. For example, a capture
    over the book root alone cannot be given a prompts-dir role;
  - a name/model pair the capture did not admit;
  - an admitted request with a render-time (dynamic) include. The static capture does not
    describe what such a prompt renders (its operation renders from a context capture), so it is
    "not derivable from a static capture". Context captures were already refused;
  - a selection served by a prospective source override (a settings draft, not a saved source).
- **Missing.** A request that was admitted but did not resolve is `PROMPT_INPUT_UNAVAILABLE` /
  `missing`, as in the producer.
- **Record.** It follows the producer's legacy record:
  - legacy precedence;
  - namespace `not-observed` with a book, `no-book-root` without one;
  - book evidence read back from the admitted lookup, `not-observed` without a book;
  - projection `null`, shipped base `unknown`.

### Hash semantics

- `content.sha256` is the selected bytes.
- `content.closureDigest`, and the revision's closure term, bind the WHOLE admitted capture
  (`captured.digest`, every request it admitted). That closure is stronger than the per-request one
  `captureTaskPromptInput` records, and two records derived from one admission share it.
- Because the digest covers the other admitted prompts too, a record's revision changes when any
  of them changes. It identifies the operation's admission; it is not a per-prompt consent or
  replacement identity.
- For an admission of only that request, the derived record deep-equals the producer's.

### Supported contract

One admitted, non-dynamic (name, canonical model) request of a factory-issued versioned static
capture. The capture's roots and family roots must be exactly `[book, prompts]`, or `[prompts]`
without a book; the selection must come from a saved source; and the operation renders it through
`createPromptEngine(captured)` on that same capture. The existing static API admission shape
(`[<book>/prompts, <prompts dir>]`, default family roots) matches. A book-only admission (no
prompts dir) is refused; this is a bounded unsupported case, not a blocker for the existing
consumers, which always supply a prompts dir.
- No protection digest is read, referenced or reinterpreted.

The record construction (revision recipe and schema parse) and the legacy-file selection moved into
two private helpers shared with `captureTaskPromptInput`. Its 22 existing tests pass unchanged.
`packages/llm/src/index.ts` exports the function and its options type.

## Verification

Node 22.23.2, pnpm 10.32.1, run from the repository root.

| Check | Result |
|---|---|
| Baseline, before the change: probe of the interface gap | 1/1 passed: no export derives a record; `captureTaskPromptInput` reads the disk after admission and its record takes a post-admission edit, while the admitted engine renders the admitted bytes. The probe was not kept. |
| Baseline, before the dynamic refusal: probe deriving from a real capture with `{% include chosen %}` | 1/1 passed: the request is `dynamic: true` and a record was derived. The probe was not kept. |
| `pnpm exec vitest run packages/llm/src/__tests__/prompt-inputs.test.ts` | 30/30 passed (22 existing, 8 new) |
| `pnpm exec vitest run packages/llm/src/__tests__/prompt packages/llm/src/__tests__/legacy-family` | 10 files, 258/258 passed (before the dynamic refusal; not repeated after it) |
| `pnpm exec tsc --build packages/types packages/llm` and `packages/pipeline` | exit 0 |
| Strict `tsc --noEmit` over `prompt-inputs.ts` and its test (temporary config) | exit 0 |
| Mutations (each reverted, file byte-identical): drop the override refusal; drop the family-roots check; replace the closure digest; drop the dynamic refusal | each turned exactly one derivation test red |

The new tests show:
- **No reads after admission.** Every `fs` entry point the readers use is trapped to throw, and
  derivation makes zero calls to them, also after the whole temp tree is deleted.
- **Edits cannot leak in.** Editing, adding and deleting sources after admission leaves the record
  equal to the one taken before.
- **Exact binding:**
  - source id, tier, resolved name, model, model source and `promptModelId`;
  - book model-edit/base evidence for a book variant and for the base model;
  - a non-admitted model or name is refused.
- **No-book parity** with the producer, and a no-book derivation for a non-setup task is refused.
- **Every refusal listed above**, including a real render-time include, refused with zero `fs` calls.

## Not verified or not in scope

- **No consumer uses the function yet.** Attaching the record to an actual Storyboard/API rerender
  is separate integration work; no Storyboard, API, storage, CLI or types file is changed here.
- **Not run:** the full suite, desktop, books, and paid providers.
