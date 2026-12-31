# SPEC-0011 C (#1367): editable-activity feedback prompt capture: verification

**Scope:** `POST /books/:label/pages/:pageId/sections/:sectionIndex/editable-activity/generate-feedback` in `apps/api/src/routes/editable-activities.ts`. This is the only consumer of `activity_feedback`.

**Out of scope, unchanged:** the quiz generation routes and stage (`quizzes.ts`, which still builds its own prompt engine), prompt resolution and capture, prompt-input schemas, and the editable-activity save, reset and presentation routes.

## Contract
SPEC-0011:
- One resolution algorithm for all prompts (L162).
- Capture once at admission (L168).
- A corrupt or unstable required input fails the affected operation before any provider call (L220, M11). C's outcome for that is `PromptInputUnavailableError`: 404 `missing` or 409 `unreadable`, code `PROMPT_INPUT_UNAVAILABLE`.

`activity_feedback` is an existing extra prompt of the `quiz_generation` task (`STEP_TASK_MODEL_TARGETS`), so the capture uses that task identity. No identity or schema is added.

## Behavior before this change
The route built a disk prompt engine over the book and prompts roots for each request.

Already correct before the change, and unchanged:
- A prompt version saved through the prompt routes was used.
- The unsaved draft was used, with the saved activity as fallback.
- The quiz model and effort were used.
- The response was a draft, and no activity version was written.
- The LLM client resolves and renders the prompt once, before its retry loop, so retries already shared one render.

Not correct:
- A selected prompt with a literal include that no root provides failed during rendering as a generic 500 (`RenderError: ENOENT`).
- A selected prompt that could not be read failed as a generic 500 (`EISDIR`).

In both cases the provider was not called. Only the outcome was untyped.

The route is synchronous, so the request is its own admission. This change makes no claim about a race between admission and execution.

## Change
- After the existing 400 (invalid draft) and 404 (no activity) checks, and after the config load, the route calls `captureTaskPromptInput`:
  - name `activity_feedback`, task `quiz_generation`;
  - legacy precedence;
  - roots: book `prompts/`, then the prompts root;
  - base prompt model: `base_prompt_model`, else the default.
- The effective model is the same expression as before: `quiz_generation.model`, else `default_model`, else the default model. Its source comes from `resolveTaskModel`.
- A capture request that is unresolved or reports a missing include throws `PromptInputUnavailableError(…, "missing")`. This is the same refusal other admitted callers use.
- Capture read failures surface as that capture's own `unreadable` error.
- The captured engine is passed to `createLLMModel`.
- Unchanged:
  - language selection, the draft and saved-activity choice, and step-id validation;
  - retries and timeout, model, effort and credentials;
  - the call log and cache directories, and the response shape.
- The request still writes no activity version. Like before, it appends the LLM call log and may write the LLM cache.

## Tests
`apps/api/src/routes/editable-activities-feedback-prompt-capture.integration.test.ts` uses:
- the real editable-activity, prompt and error-handler routes;
- the real `generateActivityFeedback` and the real LLM client;
- a mocked provider transport (`fetch`, an `ollama:` model);
- a synthetic book whose quiz model differs from its sectioning and default models.

| Case | before | this change |
|---|---|---|
| a book prompt saved through the prompt API is sent for the unsaved draft; the request runs on the quiz model; the activity version is unchanged | pass | pass |
| without a draft, the saved activity's steps are sent | pass | pass |
| a selected prompt with a literal include no root provides → 404 `PROMPT_INPUT_UNAVAILABLE` (`missing`, the include's name), with no provider call | fail (500) | pass |
| a selected prompt that cannot be read (a directory at the book's file) → 409 `PROMPT_INPUT_UNAVAILABLE` (`unreadable`), with no provider call | fail (500) | pass |

The existing `editable-activities-feedback-model.test.ts` (model and effort; it mocks the LLM client and the generator) and `editable-activities-reset.test.ts` pass unchanged.

## Commands and results
Run on `fix/1367-editable-feedback-capture` at develop `ee0eaa1ea`. The vitest runs use the root config's `api` project settings.

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile --offline` | exit 0 |
| `tsc --build packages/types packages/llm packages/pdf packages/storage packages/pipeline packages/agents` | exit 0 |
| feedback fixture, before this change (route unchanged) | exit 1: 2 failed, 2 passed |
| feedback fixture, this change | exit 0: 4/4 |
| `editable-activities-feedback-model.test.ts` | exit 0: 5/5 |
| `editable-activities-reset.test.ts` | exit 0: 4/4 |
| strict `tsc --noEmit` on `editable-activities.ts`, the feedback fixture and the model test | exit 0 |

A strict check that also included the unchanged `editable-activities-reset.test.ts` exited 2. All 3 errors are in that file, which this change does not touch, so it was left out of the strict file list.

**Not run:** a full suite, and CI.

## Limits
- A selected prompt with no installed template at all was not exercised here, and no claim is made about it.
- A dynamic include target (`{% include some_variable %}`) is not refused at admission. If the target does not resolve, rendering fails before any provider call. This case is not exercised.
- AC-12 provenance is not recorded for this consumer. The route returns a draft for review and stores nothing, so there is no generated version to attach a provenance record to. AC-12 remains incomplete here.
