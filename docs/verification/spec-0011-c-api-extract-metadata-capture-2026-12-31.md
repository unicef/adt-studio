# SPEC-0011 C (#1367): API Extract metadata prompt capture: verification

**Scope:** the metadata step of the API Extract stage (`runExtractStep` in `apps/api/src/services/stage-runner.ts`).

**Out of scope, unchanged:**
- the other Extract steps: book summary, outline and the image passes. They keep the shared disk prompt engine.
- PDF extraction and the Extract retry, replace and resume rules (SPEC-0003).
- `buildMetadataConfig` and `extractMetadata`.
- prompt resolution and capture, prompt-input schemas, and the CLI pipeline.

## Contract
SPEC-0011 requires:
- one resolution algorithm, including stage runs (L162);
- capture once at admission (L168);
- a corrupt or unstable required input fails only the affected operation, before any provider call (L220, M11).

C reports that failure as `PromptInputUnavailableError`, with code `PROMPT_INPUT_UNAVAILABLE`.

The capture uses:
- the existing `metadata` task identity;
- its prompt name (`metadata.prompt`, otherwise `metadata_extraction`);
- its model (`metadata.model`, then `default_model`, then the built-in default).

No identity or schema is added.

## Behavior before this change
The stage built one disk prompt engine over the book and prompts roots, and the metadata model used it.

Already correct, and unchanged:
- A book prompt saved through the prompt routes was sent.
- The request ran on `metadata.model`.
- The LLM client resolves and renders the prompt once, before its retry loop, so retries already share one render.

This change makes no claim about a race between admission and execution.

Not correct: a selected prompt with a literal include that no root provides failed during rendering as a generic `RenderError` (ENOENT). The metadata step was recorded in error with that message. The provider was not called and the stored metadata did not change. Only the outcome was untyped.

## Change
Inside the pending metadata branch, after the step's `step-start`:
- The prompt is captured with `captureTaskPromptInput`, using legacy precedence.
- A capture request that is unresolved, or that reports a missing include, throws `PromptInputUnavailableError(…, "missing")`. This is the same refusal other admitted callers use.
- The metadata model is created there, from the captured engine.

Unchanged:
- the model, reasoning effort, cache directory, rate limiter, call log, credentials and signal;
- the step's lifecycle and its stored result.

A resume whose metadata step is already settled skips this branch, so it never reads or refuses the metadata prompt.

The stage is background work. A refusal does not produce an HTTP status: the stage run rejects with the typed error, and the runner records it as the metadata step's error, as it records any step failure.

## Tests
`apps/api/src/services/extract-metadata-prompt-capture.integration.test.ts` covers three cases. It uses:
- the real stage runner, run as an Extract resume on two synthetic stored pages;
- the real prompt routes, the real `extractMetadata` and the real LLM client;
- a mocked provider transport (`fetch`, an `ollama:` model).

The fixture has no `book_summary` template, so every run stops at the step after metadata. The cases cover the metadata step only, not a full Extract run.

| Case | before | this change |
|---|---|---|
| Control: a book prompt saved through the prompt API is sent once on the metadata model. The result is stored and the metadata step is done; the run then stops at book summary. | pass | pass |
| A saved prompt with a literal include that no root provides: the run rejects with `PromptInputUnavailableError` (`missing`, the include's name), and the metadata step's error is `Prompt not found: metadata_missing_part`. No provider call; stored metadata unchanged. | fail (`RenderError`) | pass |
| A resume with the metadata step settled and the same broken prompt saved: no capture or refusal, no provider call, metadata unchanged and still done; the run stops at book summary. | pass | pass |

`extract-resume.test.ts`, `extract-retry.test.ts` and `extract-replace.test.ts` mock `createLLMModel`, so their stub never rendered a prompt, and their prompts root had no `metadata_extraction` template. Capture at admission now reads that template. Each fixture now writes a one-line `metadata_extraction.liquid` into its temp prompts root. No assertion changed.

## Commands and results
The vitest runs use the root config's `api` project settings.

The table below was run on `fix/1367-api-metadata-capture` at develop `c52793502`. The change was then rebased onto develop `76bca00e0`. That base adds only the font analysis capture (`apps/api/src/routes/fonts.ts`, its test and its doc). It changes no package, lockfile or file this change touches, and the rebased patch is byte-identical.

On `76bca00e0`:

| Command | Result |
|---|---|
| the test above | exit 0: 3/3 |
| strict `tsc --noEmit` on `stage-runner.ts` and the new test | exit 0 |

The Extract resume, retry and replace results below come from `c52793502` and were not rerun on `76bca00e0`.

On `c52793502`:

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile --offline` | exit 0 |
| `tsc --build packages/types packages/llm packages/pdf packages/storage packages/pipeline packages/agents` | exit 0 |
| first probe of the refusal case, stage runner unchanged | exit 1: `RenderError`, not `PromptInputUnavailableError` |
| the test above, stage runner unchanged | exit 1: 1 failed (refusal), 2 passed |
| the test above, this change | exit 0: 3/3 |
| `extract-resume.test.ts`, this change, before the fixture template | exit 1: `Prompt not found: metadata_extraction` in setup |
| `extract-resume.test.ts`, with the fixture template | exit 0: 20/20 |
| `extract-retry.test.ts` and `extract-replace.test.ts`, before the fixture template | exit 1: 18 failed, `Prompt not found: metadata_extraction` |
| `extract-retry.test.ts` and `extract-replace.test.ts`, with the fixture template | exit 0: 48/48 |
| strict `tsc --noEmit` on `stage-runner.ts` and the new test | exit 0 |
| the same, also with the three Extract fixtures | exit 2: one error at `extract-resume.test.ts` (`createPageRoutes(…, undefined, …)`); the unchanged base fixtures report the same error |

**Not run:** a full suite, and CI.

## Limits
- Only the literal missing-include case is demonstrated.
- The following are not exercised, and no claim is made about them:
  - an unreadable selected prompt;
  - a missing top-level prompt;
  - a dynamic include target (`{% include some_variable %}`), which is not refused at admission.
- The refused run's stored metadata is checked. No broader claim is made about other book files. The step status still changes on a refusal, and a successful run appends the LLM call log and may write the LLM cache.
- AC-12 provenance is not recorded for this consumer, so AC-12 remains incomplete here.
