# SPEC-0011 C: custom Visual Review prompt in Storyboard Settings (2026-12-31)

Scope: the SPEC-0011 AC-4 editor/execution parity of the read-only Visual Review prompt viewer when `visual_review_prompt` names a custom prompt family, and the preservation of that setting on an unrelated Storyboard Settings Save. This note does not close AC-4 or slice C.

## Problem

`visual_review_prompt` is `z.string().optional()`. Storyboard admission and the renderer review with the configured name at the reviewer model:
- `storyboard-captured-inputs.ts` and `web-rendering.ts`;
- `appConfig.visual_review_prompt ?? <strategy>.visual_refinement.prompt ?? default`;
- the model from `resolveVisualReviewModelId`.

The `visual_review` task read (`GET /books/:label/prompts/:name?task=visual_review`) already serves a configured name.

Storyboard Settings coerced every value other than `visual_review_flexible` to `visual_review`. As a result:

1. The viewer showed the built-in strict prompt, and its Versions and Reset targeted that prompt, while the review used the custom prompt.
2. `shouldWrite` writes a key the book config already has, so Saving any unrelated Storyboard setting (for example Max Iterations) replaced a book's custom name with `visual_review`. This silently changed the prompt the review runs with.

## Change (Studio only)

In `StoryboardSettings.tsx`, the Visual Review prompt state holds the configured name as a string, and is `null` until the config is applied.
- An unset value is still `visual_review`.
- The viewer reads the configured family, so Versions and Reset target that family at the reviewer model.
- Save writes the state only when it is dirty or book-owned, and never while it is `null`. A custom name is written back unchanged.
- An explicit Strict or Flexible choice still sets that built-in prompt.
- The viewer requests only a loaded name matching the API prompt-name rule `^[a-zA-Z0-9_]+$`.
  - Any other value, including an empty string, gets the viewer's existing "Prompt template not found." state.
  - No request URL is built from such a value, and the value is kept on Save.
- The radio keeps its existing presentation: Flexible when the value is exactly `visual_review_flexible`, otherwise Strict. It can therefore show Strict while the viewer and Save use a custom prompt. No radio option, label, picker or selection behavior changes.
- The viewer stays read-only with the model picker hidden.

No API, pipeline, schema, runtime, prompt-precedence or translation-string change.

## Verification

All test commands were run from the repository root after `pnpm install --offline --frozen-lockfile` and `pnpm build`.

**New fixture:** `StoryboardSettings.visual-review-custom-parity.test.tsx`.
- It mounts the real Storyboard Settings, PromptViewer, Studio client and query hooks against the real Hono routes over a temporary books directory.
- "Executed" is Storyboard admission: the review request from `storyboardInputRequests` and the text rendered by the captured Storyboard prompt engine. No provider is called.
- 7 cases:
  - C1: a book custom name is shown at the reviewer variant, and the radio keeps its existing Strict presentation.
  - C2: a Max Iterations-only Save keeps the book custom name and the admitted review text.
  - C3: a global custom name is shown, and an unrelated Save does not copy it into the book.
  - C4: Versions and Reset target the custom family at the reviewer model.
  - C5: Flexible, then Strict, previews and saves the built-in prompt.
  - C6: `bad-name` and `""` send no task read and are kept on Save; the radio still shows Strict.

**Before and after**

| Run | Result |
|---|---|
| Fixture against the parent's `StoryboardSettings.tsx` | 7 of 7 fail; the existing Visual Review parity file still passes 5 of 5 |
| Fixture with the change | 12 of 12 pass (including the existing Visual Review parity file), within the 6-file run below |

**Save overwrite on the parent, reproduced by a one-off mounted probe** (not part of the change):
- The book had `visual_review_prompt: house_review`.
- After a Max Iterations-only Save, the book config contained `visual_review_prompt: visual_review`.
- Admission requested `visual_review` and `visual_review_flexible` instead of `house_review`.

**Mutations**, each reverted after its run:

| Mutation | Failing cases |
|---|---|
| Save coerces the name | C2 and both C6 |
| The viewer reads the built-in name | C1–C5 |
| The name guard is removed | both C6 |

**Affected suites:** 6 files, 62 tests pass.
- Both Visual Review parity files, Rendering parity and prospective Storyboard Settings.
- The Storyboard-boundary and prospective settings-bar hooks.

**Static checks**
- The Studio `tsc`, and a strict no-emit compile of the new test file with `src/vite-env.d.ts`: exit 0.
- ESLint on the changed component: exit 0 (test files are ignored by the configuration).
- `git diff --check`: clean.

**Synthetic browser check**
- Setup: the API and Vite Studio over a temporary books, prompts and config root with the shipped config, and one book with `visual_review_prompt: house_review` plus a synthetic `house_review` base and Sol variant.
- Before Save: the page showed the `house_review` Sol variant with the Strict option checked (existing presentation), and read `house_review?task=visual_review&draftPrompt=house_review`.
- After changing Max Iterations to 5 and saving:
  - the book config held `visual_review_prompt: house_review` and `visual_review_max_iterations: 5`;
  - admission still reviewed with `house_review` at Sol.

## Limits

- **Not covered:** strategy-level `visual_refinement.prompt` without a top-level value; the instructed strict→flexible swap at render time; editing the Visual Review prompt.
- **Not decided:** how the radio should represent a custom value. It still shows Strict, as before this change, while a custom prompt is configured. As before, the already-checked Strict option raises no selection change (not exercised here); the fixture exercises Flexible and then Strict, which selects the built-in prompt.
- **Load window:** while the configuration loads, the viewer shows its "not found" state instead of reading the built-in prompt first.
- **Edit before load:** an edit made before the configuration is applied no longer writes a built-in name over a book-owned value. No fixture exercises that timing.
- **Not run:** a provider call, a full Storyboard run or real-book validation.
