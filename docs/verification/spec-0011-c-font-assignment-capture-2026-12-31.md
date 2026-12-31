# SPEC-0011 C (#1367): font analysis prompt capture: verification

**Scope:** the `font_assignment` consumer, i.e. `POST /books/:label/fonts/analyze`, in `apps/api/src/routes/fonts.ts`. The pure `generateFontAssignment` in `packages/pipeline` is unchanged.

**Out of scope, unchanged:** font upload, Google font import, role pinning, `POST /fonts/apply` (including its generated-record drop and its no-op/no-write behaviour), font serving, prompt resolution and capture, and prompt-input schemas.

## Contract
SPEC-0011:
- Capture relevant templates and includes once at run admission.
- Admitted runs keep their snapshot; new admissions observe app, CLI and manual-file edits.
- The selected model is the effective model the task runs with.
- Corrupt or unstable required inputs fail only the affected operation, before any provider call (L76, L162, L168, L220 M11).

## Defect before this change
The route submitted `analyze(safeLabel, credentials)` as its TaskService task. That task loaded the book configuration, built the assignment configuration (prompt name, model, retries, temperature) and created a live `createPromptEngine` over the book and prompts roots, **at execution, not at admission**. As a result:
- A prompt saved through the prompt API, or a manual file edit, made after admission reached the already admitted analysis.
- A configuration change after admission (task model, custom prompt name) also reached it.
- A missing or unreadable `font_assignment` prompt was accepted: the queued request returned 200 and the task failed later.

## Change
**`admitAnalysis(label)`** runs in the route handler, before the task is submitted or the synchronous call. It does three things:
- loads the configuration once;
- builds the assignment configuration once;
- captures the selected prompt through the shared producer, `captureTaskPromptInput`, as the other step-task routes (glossary term, image segmentation) do. The request is:
  - `task: "font_assignment"`, the existing `STEP_TASK_MODEL_TARGETS` identity;
  - the configured prompt name (`font_assignment.prompt`, else `font_assignment`);
  - the effective model (`font_assignment.model`, else `default_model`) with its source from `resolveTaskModel`;
  - `base_prompt_model`, else the default;
  - the book and prompts roots;
  - legacy model-first precedence: the model's variant across the roots before the base, and a saved version (`.current`) before the file within a root.

**`analyze`** receives the admitted configuration, assignment configuration and captured engine. The following are unchanged and still run in the task:
- validation: no fonts → 400, no pages → 400;
- page sampling, metadata and summary reads;
- the LLM client options (reasoning effort, rate limit, cache, call log, retries);
- the output write (`font-assignment` node), `roleLockedByUser` handling, and registry versioning;
- LLM caching: the cache key is computed over the rendered messages, so it now reflects the admitted prompt bytes. Reading the source, the cache code is untouched; no dedicated cache test was added.

**Known limit (pre-existing, unchanged).** Read from source, not reproduced: `analyze` reads the font registry when the task starts and writes it after the LLM call, so a role pin made during that call can be overwritten.

**Failure outcomes** (admission failures: before the task is queued and before any provider call; `analyze` never runs, so there is no analysis output, font registry or LLM-log write):
- **Missing selected prompt:** `PromptInputUnavailableError` (missing, 404).
- **Unreadable selected prompt:** `PromptInputUnavailableError` (unreadable, 409).
- **Literal include that no root provides:** `PromptInputUnavailableError` (missing, 404), naming the include.
  - The shared producer records this in its capture and does not throw. The route refuses it from that capture, as the agent render tool (`packages/agents/src/tools/render-section.ts`) and the CLI Sectioning run admission (`packages/pipeline/src/pipeline-dag.ts`) do.
- **Dynamic include (not an admission failure):** a target that does not resolve is not refused at admission. It fails when the task renders, still before any provider call. This case is not exercised.

**Validation order.** Configuration and prompt failures are now reported at admission, which changes what some requests see first:
- A book with no fonts or no pages but a broken prompt now gets the prompt error before the task's own 400.
- A configuration load error now fails the request rather than the queued task.
- On the queued path, admission now runs before the book-existence and recovery checks that `TaskService.submitTask` performs; previously config and prompt reads happened inside the task. A prompt error therefore now precedes those checks.
- An admission failure never runs `analyze`, so it writes no analysis output, font registry or LLM log. The configuration load at admission can still perform the existing Sectioning transition recovery write (finishing a published transition in the database and config, or unlinking its journal). So this is not a claim that nothing at all is written.

## Tests
`apps/api/src/routes/font-assignment-prompt-capture.integration.test.ts` uses the actual font routes, prompt routes, error handler and LLM client.
- **Book:** synthetic; one page, and a two-font registry with one font role-locked.
- **Provider:** a stubbed `fetch` with an `ollama:` model, so there is no key, no paid call and no Google font network.
- **"Queued":** the route's TaskService admission boundary, using a stub TaskService that stores the submitted executor and runs it later. The real TaskService queue is not exercised.

| Case | before | this change |
|---|---|---|
| queued: book prompt saved after admission: the admitted analysis sends V1, the next admission V2 | fail (V2 sent in flight) | pass |
| queued: manual book file changed after admission: V1, then V2 | fail | pass |
| queued: task model and custom prompt are those at admission; a configuration change reaches the next admission | fail (execution-time configuration) | pass |
| queued: the model's variant is selected before the base across the book and prompts roots | pass | pass |
| sync: saved prompt sent; locked role kept, unlocked role assigned, assignment written, registry version returned | pass | pass |
| queued and sync: missing literal include → 404 at admission, nothing queued, no provider call, no output write | fail (queued 200, sync 500) | pass |
| no installed `font_assignment` → 404 at admission, nothing queued, no provider call | fail (accepted) | pass |
| unreadable `font_assignment` → 409 at admission, nothing queued, no provider call | fail (accepted) | pass |

## Commands and results
All on develop `70845410b`. The vitest runs use the root config's `api` project settings.

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile --offline` | exit 0 |
| `tsc --build packages/types packages/llm packages/pdf packages/storage packages/pipeline packages/agents` | exit 0 |
| fixture, before this change (`fonts.ts` at `70845410b`) | exit 1: 7 failed, 2 passed |
| fixture, earlier candidate without the include refusal | exit 1: 2 failed (the two missing-include cases), 7 passed |
| fixture, this change | exit 0: 9/9 |
| `fonts.test.ts` (font routes, including `fonts/apply`) | exit 0: 24/24 |
| `task-models.test.ts` (font_assignment model resolution; run on the earlier candidate, whose change to this resolution is identical) | exit 0: 13/13 |
| strict `tsc --noEmit` on `fonts.ts`, the fixture and `fonts.test.ts` | exit 0 |

**History of the missing-include expectation.**
1. An earlier candidate did not refuse missing literal includes, and the two cases were briefly weakened to expect a failure at render.
2. Those cases were then restored to the admission expectation shown above.
3. The restored cases failed against that candidate (queued 200, sync 500) and pass with the refusal.

**Not run:** a full suite, and CI.

## Not complete: AC-12 provenance
This change makes font analysis consume a captured effective input settled at its admission. It does not add a provenance destination for the `font-assignment` output; no schema is changed. Typed provenance for this output remains separate work.
