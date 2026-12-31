# SPEC-0011 C (#1367): image edit prompt capture: verification

**Scope:** the `ai_image_edit` consumer, i.e. `POST /books/:label/images/ai-generate` with a `referenceImageId`, in `apps/api/src/routes/pages.ts`.

**Builds on:** the "Generate new" capture change (#1557, landed on develop as `ee0eaa1ea`; verified in `spec-0011-c-ai-image-generation-capture-2026-12-31.md`). This change generalizes that change's route helper and admitted-prompt parameter from one prompt name to the request's selected image prompt. It reuses `renderText({ trimSource: true })` from that change; there is no new engine code.

**Out of scope, unchanged:** image translation, segmentation, prompt resolution and capture, prompt-input schemas, and Rendering publication.

## Contract
SPEC-0011:
- One resolution algorithm for all image prompts.
- Capture once at admission.
- In-flight work keeps the captured bytes; new admissions observe app and manual-file edits.
- A corrupt or unstable required input fails before any provider call (L162, L168, L220 M11).

## Defect before this change
An image edit read `<book>/prompts/ai_image_edit.liquid`, else `<prompts>/ai_image_edit.liquid`, with `fs.readFileSync` inside the executor, that is, inside the queued task after admission. Then it rendered `trim(source)`. As a result:
- Prompt versions saved through the prompt routes (`.versions/ai_image_edit/<version>` plus `.current`, as the Studio editor saves) never reached the provider.
- There was no model-variant lookup.
- A manual file edit made after admission reached the already admitted task.
- A missing include, or an unreadable prompt, was accepted. In the queued path the request returned 200.

## Change
- **One prompt name.** `imagePromptName(referenceImageId)` selects `ai_image_edit` for an edit and `ai_image_generation` otherwise, as before.
- **Admission.** The route handler captures that prompt with the same `capturePromptSources` call and outcomes that "Generate new" already used.
  - Resolution: the image model's variant across the book root, then the prompts root; otherwise the base prompt across the book root, then the prompts root. In each root, a saved version (`.current`) comes before the file.
  - The capture runs after the existing reference-image check, so a missing reference image is still 404 first.
- **Outcomes:**
  - No template installed, or an empty selected file: the user's prompt is sent as written (unchanged).
  - A literal include that no root provides: `PromptInputUnavailableError` (missing, 404) before any provider call.
  - A capture read failure: `PromptInputUnavailableError` (unreadable, 409) before any provider call.
  - A dynamic include target (`{% include some_variable %}`) is not refused at admission. A target that does not resolve fails when the task renders. That is still before any provider call, but after the request was accepted. This case is not exercised.
- **Execution.** Both modes render the captured prompt through `renderAdmittedImagePrompt` (formerly the generation-only helper), with `trimSource: true`. That is develop's trim-then-parse. The edit path's disk read and its separate `renderLiquidTemplate` call are removed.
  - Unchanged: the reference and style image bytes, target dimensions, edit-mode provider parameters (no size or aspect ratio), model and config selection, the image cache, call logs, storage, and the section-target guards.
- **Rendering difference.** The captured engine also provides the prompt roots for includes and the `{% chat %}`/`{% image %}` tags. Develop's edit renderer had neither, so templates using them did not render there.

## Tests
`apps/api/src/routes/ai-image-edit-prompt-capture.test.ts` exercises the actual page routes, prompt routes and error handler. The image provider transport (`fetch`) is mocked offline. "Queued" means the route's TaskService admission boundary, using a stub TaskService that records the submitted executor and runs it later. The real TaskService queue is not exercised. "Sync" means no TaskService.

| Case | before | this change |
|---|---|---|
| queued: a book edit prompt saved through the prompt API is sent; reference and style image bytes are sent as stored; no aspect ratio | fail (shipped template sent) | pass |
| queued: a save between admission and execution: the admitted task keeps V1, the next admission sends V2 | fail | pass |
| queued: a manual book file changed after admission: the admitted task keeps V1, the next admission sends V2 | fail (V2 sent in flight) | pass |
| sync: a global edit prompt saved through the prompt API is sent; a later save reaches the next request | fail | pass |
| queued and sync: a selected edit prompt with a missing include → 404 before any provider call, nothing queued | fail (accepted) | pass |
| unreadable edit prompt file → 409 before any provider call | fail (accepted, 200) | pass |
| no installed edit template → user's prompt sent as written | pass | pass |
| empty and whitespace-only edit template → previous behaviour | pass | pass |
| sent text equals `render(trim(source))`: shipped edit template; BOM before a leading whitespace-control tag; literal `-%}` at the end (user prompt with edge whitespace, style set) | pass | pass |
| generation control: "Generate new" unaffected by a saved edit prompt | pass | pass |

The generation fixture from #1557 is unchanged and still passes (18/18). That includes its whitespace counterexamples and its edit-mode control, which now runs through the captured path with the same expected bytes.

## Commands and results
Originally run with this change stacked on #1557's pre-merge commit `6e94854b9`. After #1557 landed, the change was rebased onto develop `ee0eaa1ea` without conflicts; its patch is byte-identical. The packages were rebuilt and the affected checks rerun at that base; the results matched. The vitest runs use the root config's `api` project settings.

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile --offline` | exit 0 (before the rebase; the rebase delta changes no manifest or lockfile) |
| `tsc --build packages/types packages/llm packages/pdf packages/storage packages/pipeline packages/agents` | exit 0 |
| edit fixture, before this change (`pages.ts` at `6e94854b9`; run before the rebase) | exit 1: 7 failed, 6 passed |
| edit fixture, this change | exit 0: 13/13 |
| generation fixture (#1557) | exit 0: 18/18 |
| `pages.test.ts -t ai-generate` | exit 0: 16 passed (138 skipped by filter) |
| `pages.test.ts -t "source edits into a size\|referenceImageId\|Reference image not found\|nonexistent"` | exit 0: 11 passed (143 skipped by filter) |
| `legacy-ai-edit.test.ts` | exit 0: 8/8 |
| `storyboard-targeted-operation.test.ts -t "server image edit"` | exit 0: 1 passed (82 skipped by filter) |
| strict `tsc --noEmit` on `pages.ts` and both image prompt fixtures | exit 0 |

**Not run:** a full suite, and CI. The "before" fixture run was not repeated on `ee0eaa1ea`. Between `6e94854b9` and `ee0eaa1ea`, develop adds #1553, #1554, #1556 and #1558 plus #1557's own squash, which has the same content as `6e94854b9`. The tree difference between the two bases touches none of the three files in this change.

## Not complete: AC-12 provenance
This change makes the image edit route consume the same captured effective input as the other consumers. It does **not** produce or store the AC-12 provenance record for this consumer.

The prompt-input request schema (`PromptInputTask`) has no image identity, and both prompt-input producers validate against it. Recording provenance for image generation and edit depends on a separate change that makes the schema accept that identity. AC-12 therefore remains incomplete for this consumer.
