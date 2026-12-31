# SPEC-0011 C (#1367): style guide generation prompt capture: verification

**Scope:** the `styleguide_generation` consumer, i.e. `POST /books/:label/generate-styleguide` in `apps/api/src/routes/pages.ts`. It is synchronous; there is no TaskService. The pure `generateStyleguide` in `packages/pipeline` is unchanged.

**Out of scope, unchanged:** style guide storage and writing (`writeStyleguideFiles`), other style guide routes, image routes, prompt resolution and capture, and prompt-input schemas.

## Contract
SPEC-0011:
- One resolution algorithm.
- Capture relevant templates and includes once at admission.
- The selected model is the effective task model.
- Required inputs that cannot be read fail only the affected operation, before any provider call (L76, L162, L168, L220 M11).

The existing admitted callers (for example the agent render tool and the CLI Sectioning admission) report such inputs with the typed `PromptInputUnavailableError`.

## What develop already does (not claimed as a defect)
The route validates the request, the book and the pages. It then snapshots the page images, book fonts and typography, loads the configuration once, and renders the prompt through a live `createPromptEngine` over the book and prompts roots.
- **Saved versions:** prompt versions saved through the prompt routes are already resolved (a control test passes before and after this change).
- **Retries:** the LLM client renders the prompt once per `generateObject` call, before its retry loop, and retries reuse those messages. So there is no retry-time re-read to fix.

## Defect before this change
A required prompt that could not be read was not reported with the typed contract. The live engine threw an untyped error, which the API returned as a generic 500, still before any provider call:
- a missing `styleguide_generation` prompt (`Prompt template not found`);
- a literal include that no root provides (a template render error);
- an unreadable prompt file (a read error).

## Change
The live engine is replaced by a capture made after the existing validation and snapshot, and after the single configuration load. It uses the shared producer `captureTaskPromptInput`, as the other step-task routes do. The request is:
- `task: "styleguide_generation"`, the existing `STEP_TASK_MODEL_TARGETS` identity;
- the configured prompt name (`styleguide_generation.prompt`, else `styleguide_generation`);
- the effective model (`styleguide_generation.model`, else `default_model`) with its source from `resolveTaskModel`;
- `base_prompt_model`, else the default;
- the book and prompts roots;
- legacy model-first precedence.

The capture's known missing closure is refused before the provider, as in `packages/agents/src/tools/render-section.ts` and `packages/pipeline/src/pipeline-dag.ts`.

**Failure outcomes** (admission failures, before any provider call and before any style guide write):
- **Missing selected prompt:** `PromptInputUnavailableError` (missing, 404).
- **Missing literal include:** `PromptInputUnavailableError` (missing, 404), naming the include.
- **Unreadable selected prompt:** `PromptInputUnavailableError` (unreadable, 409).
- **Dynamic include (not an admission failure):** a dynamic include target is resolved when the prompt renders. This case is not exercised.

**Unchanged:** the configuration values (prompt name, model, retries, temperature, reasoning effort), the page images, fonts and typography passed in, the LLM cache (keyed over the rendered messages), the response shape, and the style guide write.

## Tests
`apps/api/src/routes/styleguide-prompt-capture.integration.test.ts` uses the actual page routes, prompt routes, error handler and LLM client.
- **Book:** synthetic, one page.
- **Provider:** a stubbed `fetch` with an `ollama:` model, so there is no key and no paid call.

| Case | before | this change |
|---|---|---|
| control: a book prompt saved through the prompt API is sent with the configured task model; the guide files are written | pass | pass |
| no installed `styleguide_generation` → 404, no provider call, no guide write | fail (500) | pass |
| missing literal include → 404 naming it, no provider call, no guide write | fail (500) | pass |
| unreadable prompt → 409, no provider call, no guide write | fail (500) | pass |

**Not proven by a test: that the captured bytes are frozen.** The route has no await between the capture and the render that a test could use without inventing timing. That the captured engine renders only its captured bytes is a property of the shared producer and is covered by its own tests.

## Commands and results
All on develop `7b0d65ffc`. The vitest runs use the root config's `api` project settings.

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile --offline` | exit 0 |
| `tsc --build packages/types packages/llm packages/pdf packages/storage packages/pipeline packages/agents` | exit 0 |
| fixture, before this change (`pages.ts` at `7b0d65ffc`) | exit 1: 3 failed (500 instead of 404/404/409), 1 passed |
| fixture, this change | exit 0: 4/4 |
| `task-models.test.ts` | exit 0: 13/13 |
| strict `tsc --noEmit` on `pages.ts` and the fixture | exit 0 |

**Not run:** a full suite, and CI.

## Limits
- **Overwrite race (pre-existing, read from source, not reproduced):** the generated guide is written under a fixed per-book name, so two concurrent generations write the same files and the later one wins.
- **AC-12:** no provenance destination for the generated guide; no schema change.
