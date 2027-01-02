# SPEC-0011 C4: auto mode captures both readings' prompts at admission, without a book (2026-12-31)

This is local evidence for one bounded C4 unit of [#1367](https://github.com/unicef/adt-studio/issues/1367).
It was developed on top of the setup chat's no-book capture (#1548, at `2a4487bac`) and is now on
develop `5ab8393c9`, where #1548 has landed. The changed files are byte-identical on both bases.

SPEC-0011 says:
- "pre-book setup uses global + bundled roots; only an owned book contributes a book root";
- calls in flight keep the bytes they captured;
- "corrupt or unstable required inputs fail only the affected operation before provider calls".

Before this change, auto mode (`POST /api/setup-recommendation`) read both readings' prompts through
a live engine. Each prompt was resolved only when its reading started, after the PDF was profiled
and its pages drawn, and no captured record existed. This change captures both prompts once per
POST, at admission, through the shared producer. It uses legacy precedence only, D stays disabled,
and no AC is closed.

## What changed

- **Schema** (`packages/types/src/prompt-inputs.ts`): the setup task admits
  `"setup-recommender"` as well as `"setup-chat"`. This is the recommender's existing call-log
  identity (`SETUP_RECOMMENDER_LOG_STEP`), which both readings already log under. The no-book
  rules from #1548 apply unchanged:
  - a null book root is allowed only for a setup task;
  - it requires legacy precedence.
- **Route** (`apps/api/src/routes/setup-recommendation.ts`):
  - **Capture.** Right after the config is read, before the PDF is profiled and so before any
    provider call, the route captures `setup_recommender_questions` and
    `setup_recommender_page_labels` with `captureTaskPromptInput`:
    - task `SETUP_RECOMMENDER_LOG_STEP`;
    - the supplied prompts root alone, `book: null`;
    - legacy precedence;
    - the effective recommender model.
    The two names are the exact constants the readings render (`readings.ts` L33-34).
  - **Model source.** It is `own` when `ADT_SETUP_RECOMMENDER_MODEL` is set and `default` otherwise.
    This is the existing own/default meaning; the record does not say which channel set the model.
    Model selection itself is unchanged.
  - **Dispatch.** The single model keeps the same modelId, shared cache, rate limiter, log
    collection, credentials and log level. Its prompt engine is a thin object that implements the
    four `PromptEngine` methods.
    - Each call is delegated by exact name to that prompt's captured engine.
    - Any other name is refused.
    - It does no file access, lookup or fallback.
  - **Next POST.** Each POST captures again.
  - **One-reading fallback, preserved.** If one prompt can't be captured, its error is held and
    thrown when that reading starts, before its provider call. The other reading still answers, as
    before.
    - Both failing → the existing `502 ai-provider-failed`.
    - The message changes from "Prompt template not found: …" to "Prompt not found: …", as in #1548.
- **A malformed recommender model is refused earlier.** The capture request validates the
  effective model with the shared model-id rule (`QualifiedModelId`):
  - **Accepted, as before:**
    - a `provider:model` id;
    - an unprefixed id such as `gpt-6-luna`. It gets the legacy default provider, so the record
      holds `openai:gpt-6-luna`. The prompt lookup normalizes the same way, so both prompts still
      render.
  - **Refused:** only an id whose provider or model part fails that rule. Example: `bad model`
    (with a space).
  - **Before**, such an id passed admission. The PDF was profiled and its pages drawn, and the
    readings then failed at provider resolution: `400 invalid-model-id`, through the shared error
    handler.
  - **Now** it fails at admission, before the PDF is profiled, with `400 PROMPT_INPUT_INVALID`
    ("Invalid prompt input request: model.effective: invalid model id: …").
  - The status is unchanged; the code, the message and the point of failure change.
  - **Not covered:** a model that is well formed but unknown or unsupported. It still fails at
    provider resolution, as before.
- **Unchanged:**
  - the shared producer;
  - `prompt.ts`, the LLM client, the pipeline recommender;
  - storage.

## Tests

- **Producer** (`packages/llm/src/__tests__/prompt-inputs.test.ts`): the existing no-book cases
  now also admit `"setup-recommender"` without a book root and reject it with one.
- **Route** (`apps/api/src/routes/setup-recommendation-prompt-parity.test.ts`): the existing
  in-process Hono fixture uses a synthetic blank PDF and real profiling, page drawing,
  `recommendSetup` and both readings. It now records the real producer's captures and how many
  provider calls preceded each.
  - The existing case checks that both prompts are captured before the first provider call, with:
    - the recommender identity;
    - `no-book-root`;
    - `prompts-dir`;
    - a null projection;
    - source `own` for the environment model.
  - **New: capture at admission, recapture on the next POST.**
    1. POST 1: a newer global version of the page-labels prompt is saved during the first provider
       call. POST 1's capture holds the first version, and its page-labels call sends only the first
       bytes.
    2. POST 2, with no recommender model set, captures again before its calls. It gets the newer
       version, a different revision, the default model with source `default`, and sends only the
       new bytes.
  - **New: partial failure.** With the page-labels prompt missing, the POST still returns 200.
    - `readings.errors.labels` names the prompt.
    - Only the questions reading reaches the provider, and its prompt was captured before that call.
  - In every case, the books directory holds only the shared setup cache.

The provider is an offline stub. No paid provider, real PDF, real book or secret was used.

## Results

The first rows ran on the original base (`2a4487bac`). The last block ran on develop `5ab8393c9`.

| Check | Result |
|---|---|
| Baseline probe before any edit | 3 passed. #1548 rejects the recommender identity without a book. The same request under the chat identity captures the recommender prompt. A frozen engine for one reading cannot render the other's prompt. These are expected rejections, not runtime bugs. |
| Route fixture, with the change | 3 passed |
| Route fixture against the base route (temporary swap, restored and hash-checked) | 3 failed, all on the capture-record assertions. In the partial-failure case the 200 status, the `errors.labels` text and the single provider call already held on base, so the one-reading fallback is unchanged. |
| Producer tests | 22 passed |
| Strict compile (`strict`, `noEmit`; the 4 changed files) | exit 0 |
| `tsc --build` of types, llm, pipeline, agents and api | exit 0 |
| API regressions: recommendation parity, setup-recommendation, setup-chat parity, setup-chat | 4 files, 39 tests passed |
| Package regressions: llm prompt-inputs, agents render-strategy provenance, pipeline sectioning parity | 3 files, 33 tests passed |
| `git diff --check` | clean |
| **On develop `5ab8393c9`:** route fixture | 3 passed |
| **On develop `5ab8393c9`:** producer tests | 22 passed |
| **On develop `5ab8393c9`:** strict compile of the 4 changed files; `tsc --build` of api | exit 0 |
| **On develop `5ab8393c9`:** one-off route check (not kept as a test) with `ADT_SETUP_RECOMMENDER_MODEL="bad model"` | Changed route: 400 `PROMPT_INPUT_INVALID`, PDF not profiled. Base route: 400 `invalid-model-id`, after profiling. |
| **On develop `5ab8393c9`:** one-off producer check (not kept as a test, and not through the route) with the unprefixed `gpt-6-luna` | `captureTaskPromptInput` recorded `openai:gpt-6-luna` for both prompts, and each frozen engine rendered its prompt with the raw id. |

What was already true on base, and what is new:
- A reading's own retries were already stable on base: the LLM client renders once per call and
  its retries reuse that render.
- New here:
  - the capture records;
  - capture at admission, before the profile and any provider call;
  - recapture per POST.
- Against base, the recapture case stops at its first capture assertion. So whether the mid-POST
  edit would have reached POST 1 on base was not isolated, and it is not claimed.

## Residuals

- Captured records are built but not persisted or attached to the held recommendation.
- Not checked:
  - the inspectable call log's content, including the resolved prompt path it records;
  - the effective-content cache key;
  - a request through the API server's own `PROMPTS_DIR`/`CONFIG_PATH` derivation;
  - Studio or the desktop app;
  - a real provider;
  - Windows paths.
- Not done:
  - whole-run freezing;
  - namespace mode for setup;
  - D;
  - a record of which channel set the model.
- The full test suite and `pnpm typecheck` were not run.
- C4, C1–C6 and D remain open.
