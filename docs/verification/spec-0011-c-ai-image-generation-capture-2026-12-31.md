# SPEC-0011 C (#1367): "Generate new" image prompt capture: verification

**Scope:**
- The `ai_image_generation` consumer, meaning `POST /books/:label/images/ai-generate` without a reference image, in `apps/api/src/routes/pages.ts`.
- One optional `renderText` option in `packages/llm/src/prompt.ts` that the route uses.

**Out of scope, unchanged:** image edit (`ai_image_edit`), image translation, segmentation, prompt resolution and capture, prompt-input schemas, and Rendering publication.

## Contract
SPEC-0011:
- One resolution algorithm for all image prompts.
- Capture once at admission.
- In-flight work keeps the captured bytes, and new admissions observe app and manual-file edits.
- A corrupt or unstable required input fails only the affected operation, before any provider call (L162, L168, L220 M11).

## Defect on develop
The route read `<book>/prompts/ai_image_generation.liquid`, else `<prompts>/ai_image_generation.liquid`, with `fs.readFileSync`, and it did so inside the queued task. That caused three problems:
- **Saved versions ignored.** The prompt routes save as `.versions/<name>/<version>` plus `.current`; Studio's editor saves this prompt that way, under the base name. Those versions never reached the provider.
- **No model variant lookup.**
- **In-flight leak.** A manual file edit made after admission reached the already admitted task.

## Change
- **Admission (route handler, before the task is submitted or run synchronously).** For "Generate new" only, the route calls `capturePromptSources([book prompts, prompts root], { requests: [{ name: "ai_image_generation", modelId: <image generation model> }], basePromptModelId })`.
  - This is the shared resolver, used the way image translation renders its prompt. It looks for the image model's variant across the book root, then the prompts root. Only if neither has one does it look for the base prompt across the book root, then the prompts root. In each root, a saved version (selected by `.current`) comes before the plain file. So a global model variant, if one existed, would outrank a book edit of the base prompt. No image-generation variant ships.
  - Model configuration is unchanged: `default_image_generation_model`, else the built-in default.
- **Outcomes:**
  - *No template installed, or an empty selected file:* existing behaviour; the user's prompt is sent as written.
  - *Selected template with a literal include no root provides:* `PromptInputUnavailableError` (missing, 404) before any provider call.
  - *Capture read failure:* `PromptInputUnavailableError` (unreadable, 409) before any provider call. The handler now rethrows this error to the existing error-handler mapping.
  - *Dynamic include target* (`{% include some_variable %}`): this is not refused at admission. The capture widens to the selected namespace, and a target that does not resolve fails when the task renders. That is still before any provider call, but after the request was accepted (queued: inside the task; sync: as an error response). Not exercised.
- **Execution.** The task renders from `createPromptEngine(captured)`, never from disk. Section-target guards, image storage and publication are unchanged.

## Rendering: the previous trim, then parse
Develop rendered `trim(selected source)`. The route now does the same through the captured engine with a new optional `renderText` option:

```ts
engine.renderText("ai_image_generation", context, { modelId, trimSource: true })
```

- **`trimSource: true`.** Trims only the selected template's own source before it is parsed. Included files are rendered as stored, and rendered variables (the user's prompt, style) are never trimmed.
- **Default (absent or `false`).** Unchanged for every other caller.
- **Scope of the option.** It is typed as a `renderText`-only option (`PromptTextRenderOptions extends PromptRenderOptions`). Resolution, `renderPrompt`, `fingerprint`, context-bound engines and captures do not read it, so model and request identity, capture contents and digests are unchanged.
- **Difference from develop's renderer.** The parse and the trim are the same. The engine additionally has the prompt roots for includes and the `{% chat %}`/`{% image %}` tags; develop's renderer had neither, so templates using them did not render there.

**Superseded approach.** An earlier candidate trimmed the rendered output's edges instead. Through the route it produced different bytes than develop for a BOM before a leading whitespace-control tag, and for literal `-%}`/`-}}` text at the end of the file. Those cases are now fixture rows: they fail against that candidate and pass with `trimSource`.

## Tests
`apps/api/src/routes/ai-image-generation-prompt-capture.test.ts` exercises the actual page routes, prompt routes and error handler. It covers both the queued TaskService boundary and the synchronous path (no TaskService). The image provider transport (`fetch`) is mocked; there are no network calls.

| Case | develop | output-trim candidate | this change |
|---|---|---|---|
| queued: book prompt saved through the prompt API is sent | fail (shipped template sent) | pass | pass |
| queued: save between admission and execution: admitted keeps V1, next admission sends V2 | fail | pass | pass |
| queued: manual book file edited after admission: admitted keeps V1, next admission sends V2 | fail (V2 sent in flight) | pass | pass |
| control: manual book file present throughout is sent | pass | pass | pass |
| sync: global prompt saved through the prompt API is sent; a later save reaches the next request | fail | pass | pass |
| queued and sync: selected prompt with a missing include → 404 before any provider call, nothing queued | fail (accepted) | pass | pass |
| unreadable prompt file → 409 before any provider call | fail (accepted) | pass | pass |
| no installed template → user's prompt sent as written | pass | pass | pass |
| empty and whitespace-only template → previous behaviour | pass | pass | pass |
| sent text equals `render(trim(source))`: shipped template, variable at the end, template edge whitespace, whitespace-control tags (user prompt with edge whitespace) | pass | pass | pass |
| sent text equals `render(trim(source))`: BOM before a leading whitespace-control tag; literal `-%}` at the end; literal `-}}` at the end | pass | **fail** (3) | pass |
| edit-mode control: image edit unaffected by a saved generation prompt | pass | pass | pass |

Engine tests are in `packages/llm/src/__tests__/prompt-capture.test.ts`, "renderText trimSource":
- **First test.** Without the option, and with `false`, a captured render equals the disk engine's. With `trimSource`, only the selected source's edges are trimmed: a captured include keeps its whitespace, and so does a variable. The capture's digest and source entries are unchanged after rendering. An edit to the selected version and to the include after capture does not reach the captured engine.
- **Second group.** For each of the three edge templates above, `trimSource` output equals `renderLiquidTemplate(source.trim())`.

All four fail against develop's `prompt.ts`.

## Commands and results
| Command | Result |
|---|---|
| route fixture, develop `pages.ts` | exit 1: 7 failed, 11 passed |
| route fixture whitespace rows, output-trim candidate | exit 1: 3 failed (the three edge templates), 5 passed |
| route fixture, this change | exit 0: 18/18 |
| `prompt-capture.test.ts -t trimSource`, develop `prompt.ts` | exit 1: 4 failed |
| llm prompt suites (`packages/llm/src/__tests__/prompt*.test.ts`, 9 files) | exit 0: 244/244 |
| `pages.test.ts -t ai-generate` | exit 0: 16 passed (138 skipped by filter) |
| `legacy-ai-edit.test.ts` | exit 0: 8/8 |
| `tsc --build packages/llm`, then `packages/pipeline packages/agents` | exit 0 |
| strict `tsc --noEmit` on `pages.ts` and the route fixture | exit 0 |

These runs were made on develop `75d874f3f`. The change was then rebased onto develop `ffac7869c` (#1551, #1552). The rebase had no conflicts and none of the five changed files differ.

That base changes `prompt-inputs.ts`, the agents and pipeline packages, and the fonts route, but not `prompt.ts` or `pages.ts`, and nothing in it calls `renderText`. The focused checks were rerun on the rebased tree after rebuilding the changed packages:

| Command (rebased onto `ffac7869c`) | Result |
|---|---|
| `tsc --build packages/types packages/llm packages/pipeline packages/agents` | exit 0 |
| route fixture | exit 0: 18/18 |
| `pages.test.ts -t ai-generate` | exit 0: 16 passed (138 skipped by filter) |
| `legacy-ai-edit.test.ts` | exit 0: 8/8 |
| strict `tsc --noEmit` on `pages.ts` and the route fixture | exit 0 |

The llm prompt suites (244) were not rerun on the new base. That base changes neither `prompt.ts` nor `prompt-capture.test.ts`. The base's own `prompt-inputs` tests are part of the base, not of this change. A full suite was not run.

## Not complete: AC-12 provenance
This change makes the image generation route consume the same captured effective input as the other consumers. It does **not** produce or store the AC-12 provenance record (source, selection, shipped-or-unknown) for this consumer, so AC-12 remains incomplete for it.

The prompt-input request schema does not accept an `ai_image_generation` task identity: `PromptInputTask` admits step tasks, render strategies and setup tasks only. Both producers validate against that schema: capture by task, and derivation from an admitted capture. Recording provenance for this consumer therefore depends on a separate change that makes the schema accept an image-generation identity and its model source.
