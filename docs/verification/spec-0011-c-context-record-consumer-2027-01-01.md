# SPEC-0011 AC-12: Storyboard records for the static and hard-default sections of a context capture

## Change

`packages/pipeline/src/storyboard-protected-publication.ts`, `withAdmittedPromptInputs`, context-capture branch only:
- A section **with** a prepared evaluation records that evaluation, unchanged. If the producer refuses it, the section stays unrecorded; there is no fallback to the static path.
- A section **without** a prepared evaluation now calls `deriveAdmittedPromptInput` on the same factory capture, with the section's unchanged name, task identity, model and roots.
  - The producer records it only if it positively verifies that this request was admitted without a render-time include.
  - A dynamic request without an evaluation is refused and stays unrecorded.
  - No context digest is computed or guessed, nothing is re-evaluated and nothing is read.
- Only `PromptInputRequestError` is treated as "no record". Any other error, including `PromptInputUnavailableError`, fails the publication closed, as before.
- The hard-default render uses the existing `resolveRenderStrategyIdentity` result (task `web-rendering`, default model source) through the unchanged evaluated branch. The publisher constructs no identity.

No schema change: `WebRenderingOutput.sections[].promptInputs.render` already accepts `CapturedPromptInput | CapturedEvaluatedPromptInput`. Generated-target scoping, retained-owner absence, content equality, manual edits, source checks, consent and history are unchanged.

## Base
This change sits on an unmerged convergence tree, not on `develop`:
- the published Storyboard prompt-record changes (later origins, consumed phases, activity regeneration, evaluated initial records, the CLI arm, and the hard-default identity from #1587) on top of `develop`;
- the producer change that lets a context capture derive a static request's record and an evaluated hard-default record.

Publishing it requires a target tree that contains both the evaluated-initial consumer and the #1587 hard-default identity.

## Verification
The caller is the actual API Storyboard stage (route, service, runner, writer, admission, context preparation, renderer, guarded publication, debug versions reader). Only the provider transport and the screenshot are replaced. Fixture: `apps/api/src/services/storyboard-evaluated-initial-provenance.test.ts`.

**Before the expectation update.** The unchanged fixture against the changed publisher gave 2 failed and 2 passed. Each of the two former "stays unrecorded" cases now received a record.

**After, 4/4:**
- **Two dynamic sections, edited during the provider call.** The sections render with different includes, and each records its own evaluation of the admitted v1 bytes. Unchanged.
- **Static section in the same capture.** It now stores the capture's static record:
  - `static_render`, task `render_strategies.plain`, with the admitted sha256 and selection;
  - `closureDigest` equal to the capture digest of the evaluated record beside it;
  - no `kind` and no context fields.
- **Hard-default render with a dynamic include.** It now stores a `prompt-evaluated` record: task `web-rendering`, default model source, the include the section's own context read.
- **Activity strategy.** The evaluated initial record plus the consumed answer phase, unchanged.

Every stored version parses under `WebRenderingOutput`. The static record's `legacyBookObservations` are `absent`: this book has no prompt edits, and the static view reads the book root from the execution capture.

**Neighbouring suites, unchanged, pass:**
- publication 56, settled phases 3, evaluated input 4, context-capture records 4, prompt-input suites 47;
- stage 3, consumed phase 4, section rerender 4, hard-default 4, targeted reuse 44, page rerender 7, unprune 5, CLI 3, activity regeneration 2.

The build, the strict compile of the publisher and the fixture, and `pnpm typecheck` pass.

## Not covered
- Later origins and the CLI with a context capture: the same helper and preparation, not executed here.
- A dynamic request whose evaluation is missing: refused by the producer (producer tests), not reachable through this fixture.
- A single prompts root and source overrides: no publishing caller supplies them; existing guards apply.
- Semantic freshness: records are input identity only.
- AC-12 as a whole is not closed.
