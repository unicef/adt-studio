# SPEC-0011 C: the Sectioning editor edits a configured custom main prompt (2026-12-31)

This is local evidence for one bounded editor surface of [#1367](https://github.com/unicef/adt-studio/issues/1367), on
develop `ee0eaa1ea`. It uses legacy model-first precedence only. D stays disabled, and no AC is closed.

SPEC-0011 AC-4 requires the editor's text to equal the text that runs for the effective task and default
models. AC-11 requires unsaved edits to be kept with what they were typed for. #1522 aligned the built-in
Sectioning main prompt and the shared reviewer, and it stated that a custom configured main prompt
(`page_sectioning.prompt`) kept the earlier hardcoded editor path.

Before this change, with a book configured as `page_sectioning: {prompt: page_sectioning_custom, model: openai:gpt-6-luna}`:
- The Sectioning stage runs `page_sectioning_custom` at Luna. `buildPageSectioningConfig` uses
  `page_sectioning.prompt ?? "page_sectioning"` (`packages/pipeline/src/page-sectioning.ts`), and the
  Sectioning admission receipt binds the same name.
- The Sectioning settings main editor read, versioned, reset and saved the built-in `page_sectioning`. An
  edit there was saved to a prompt the stage did not run.
- The existing task read already served the configured name: `GET /books/:label/prompts/page_sectioning_custom?task=page_sectioning`
  returns that prompt at the task's effective model (`taskPromptNames` in `apps/api/src/routes/prompts.ts`).

## What changed

Only `apps/studio/src/components/pipeline/stages/sectioning/SectioningSettings.tsx`. No API, client, runtime,
schema or producer change:

- **The main editor's prompt is the one the stage runs.** That is `page_sectioning.prompt` from the merged
  config when it is set, and the built-in `page_sectioning` only when nothing is configured. It is always read
  through the existing task read (`task=page_sectioning`). Preview, Versions, Reset and Save use that name and
  the model the task read returns: the task's own model, the default for an empty field, or an unsaved model
  choice.
- **Names the prompt routes reject are not requested.** The routes accept only `[a-zA-Z0-9_]+`. A configured
  name outside that rule (for example `page-sectioning`, or an empty string) is not requested. The editor
  shows its existing "Prompt template not found." state with no editor, and the stage cannot resolve such a
  name either. No route is built from such a name, and the built-in prompt is not shown in its place.
- **Unsaved main drafts stay with the prompt they were typed for.**
  - Drafts are held per prompt name. When the configured name changes, the previous prompt's draft is kept,
    and it is never shown under or written to the new prompt.
  - Drafts for two prompts are both kept. Save writes each one to its own prompt and model.
  - The viewer is remounted per prompt name. Its local draft therefore cannot carry over, even when the next
    prompt's read is already cached with identical text and model.
- **Save clears a draft only if it is still the one written.** After each successful write, that prompt's
  draft is removed only if it is unchanged since Save started. Text typed while Save is pending stays unsaved
  for the next Save. A failed write keeps its draft.
- **Unchanged:** the shared reviewer and its Save path, `html_edit_verify`, the "Discard unsaved prompt
  changes?" confirmation, and the built-in-name behaviour.

## Verification

Node 24.13.0, pnpm 10.32.1, from the repository root. The tests are mounted: the real `SectioningSettings`,
`PromptViewer`, Studio API client and query hooks send through `fetch` to the real Hono prompt, book-config
and debug routes over a temporary books directory. "Executed" is `buildPageSectioningConfig` plus the prompt
engine Sectioning creates over the book and prompts roots. No provider is called.

- In `apps/studio/src/components/pipeline/stages/sectioning/SectioningSettings.parity.test.tsx`, the #1522 case
  that pinned the old untasked `page_sectioning` read for a custom configuration is reversed. It now asserts
  that the configured prompt is shown as it runs, is read only through the task read, and that the reviewer
  still follows the task model.
- The new `apps/studio/src/components/pipeline/stages/sectioning/SectioningSettings.custom-main-parity.test.tsx` covers:

| Case | Checks |
|---|---|
| Own task model | Shown, saved and executed. Versions lists the task model's target, Reset deletes it and the executed text returns. The built-in prompt is untouched. |
| Empty task field | The default model's variant is shown, saved and executed. |
| Unsaved model choice | The chosen model's variant is previewed, saved and executed. |
| Configured prompt changes A→B | A's draft is kept. B is shown unedited. Save writes only A, and B runs unchanged. |
| A→B where B's read is already cached with the same text and model | B is shown unedited after the switch and after Save, with nothing left dirty. An edit under B saves only to B, and A keeps its own draft. |
| Drafts for A and B | Both are kept. Switching back to A shows A's draft, and Save writes A then B, each to its own prompt. |
| Typing during a pending Save | The newer text stays shown and unsaved, the first text runs, and the next Save writes the newer text. |
| Invalid configured names (`page-sectioning`, `""`) | No prompt request, no editor, "Prompt template not found.". The stage resolution also fails. |

Results:

- `pnpm exec vitest run apps/studio/src/components/pipeline/stages/sectioning/SectioningSettings.custom-main-parity.test.tsx apps/studio/src/components/pipeline/stages/sectioning/SectioningSettings.parity.test.tsx`:
  - With develop's `SectioningSettings.tsx`: 9 failed (the reversed case and the 8 new ones), and the 9
    existing built-in and reviewer cases passed.
  - With the change: 18/18 passed.
- **Each guarded line, removed on its own, fails only its own cases:**
  - clearing drafts without the identity check: the pending-Save case;
  - saving drafts to the currently configured name: the two A/B draft cases;
  - removing the name check: the invalid-name case;
  - removing the per-prompt remount: the cached same-text case, where B shows A's draft.
- An earlier version without the remount passed the other 17 cases. Its premise was that the loaded
  content passes through `undefined` on a prompt change. That holds only for an uncached read: with B's read
  cached and identical, A's unsaved text was shown under B, and one keystroke wrote it into B's book copy. The
  cached same-text case reproduces that and now guards it.
- **Focused regressions:** 19 files, 219/219 passed, exit 0. They cover the Sectioning, Easy Read and
  `PromptViewer` folders, `apps/api/src/routes/prompts.test.ts` and `apps/studio/src/api/client.test.ts`.
- **Builds and checks:**
  - `pnpm typecheck`: exit 0.
  - A strict no-emit check of both test files (temporary config) also compiles the component through their
    imports: exit 0.
  - `pnpm lint`: exit 0, with two existing warnings in unrelated Storyboard style-editor files.
- **Synthetic browser check.** The real API and Vite Studio ran over temporary books and prompts, with a
  synthetic `page_sectioning_custom` (base and Luna) and a book configured with that prompt and Luna.
  - The editor and the stage both showed the custom Luna text.
  - After a keyboard edit and Save, both showed the edit.
  - The requests were the task read of `page_sectioning_custom`, `PUT page_sectioning_custom?model=openai:gpt-6-luna`
    and the config Save.
  - This browser check covers one configured prompt. It does not switch the configured prompt; the switch
    cases are covered by the mounted tests only.

## Not verified or not in scope

- **The first read before the model field loads.** As for the built-in prompt since #1522, the first task read
  is sent with an empty draft model before the field adopts the saved model. The next read and Save use the
  loaded model.
- **A draft for a prompt that is no longer configured.** It still saves to that prompt's book copy, which runs
  only if that prompt is configured again. While such a draft is pending, the Sectioning tab shows unsaved
  changes even though the visible editor is clean.
- **Invalid names.** These reuse the generic "Prompt template not found." text. The name rule is a local copy
  of the routes' rule.
- **Out of scope:**
  - other Sectioning settings and the reviewer;
  - the whole C row and whole-Sectioning acceptance;
  - D precedence.
- **Not run:** a provider call, a full stage run, real books, the full suite, desktop and platform packaging.
