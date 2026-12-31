# SPEC-0011 C: editable Visual Review prompt in Storyboard Settings, pre-D (2026-12-31)

Scope: the SPEC-0011 `:227` named regression for Visual Review, before slice D. In a new book on the default model, with the hidden reviewer picker:

1. displayed text;
2. edit and Save;
3. the review transport sends the saved text;
4. the existing Reset;
5. the transport sends the shipped reviewer-model text.

An applicable global prompt case is run separately.

This builds on the custom Visual Review prompt preservation change (`spec-0011-c-visual-review-custom-prompt-2026-12-31.md`). It does not add the D "Use default" control or inherit selection. It does not close AC-4 or slice C.

## Problem

The Storyboard Settings Visual Review prompt editor was read-only. The review runs with the selected review prompt family at the reviewer model, so a book could not change the text the reviewer is sent from this editor, although `:227` requires the edit/Save → transport step.

## Change (Studio only)

`StoryboardSettings.tsx`:
- **Editor:** it is editable and titled "Visual Review Prompt", translated in all six locales. The model picker stays hidden.
- **Drafts:**
  - Each unsaved edit is kept in local state keyed by the prompt family it was made in. The draft itself carries the reviewer-model variant reported by the existing `visual_review` task read.
  - PromptViewer's existing hidden-picker behavior moves the draft of the shown family to the reviewer model the task read now requests.
  - The existing Storyboard Settings Save sends every pending review draft in `storyboardSettingsDraft.prompts`. The API already validates and writes those as book prompt overrides in the existing writer scope.
  - Drafts mark the Visual Review tab dirty. They are cleared only by an acknowledged Save of exactly the captured draft; a failed Save, or typing during a Save, keeps them.
- **Family changes:**
  - A Strict/Flexible change does not move or drop an existing draft. The draft is saved to the family it was made in.
  - The edit alone does not change `visual_review_prompt`.
  - The radio presentation and the custom-family preservation from the parent change are unchanged.
- **Reset and Versions:** unchanged. They target the shown family at the reviewer model.

No API, pipeline, schema, runtime or prompt-precedence change. Legacy (pre-D) model-first precedence applies.

## Verification

All test commands were run from the repository root after `pnpm install --offline --frozen-lockfile` and `pnpm build`.

**New fixture:** `StoryboardSettings.visual-review-editable-parity.test.tsx`.
- It mounts the real Storyboard Settings, PromptViewer, Studio client and query hooks against the real Hono routes over a temporary books directory.
- Setup: default model Luna and `visual_review.model` Sol.
- "Executed" is Storyboard admission: the review request from `storyboardInputRequests` and the text rendered by the captured Storyboard prompt engine. No provider is called.
- Cases:
  - E1: displayed `STRICT-SOL` (no model field) → edit → Save. The Save request carries `{ name: visual_review, modelId: Sol }`, and transport sends the edit. Then Reset (`DELETE … model=Sol`) → transport sends the shipped `STRICT-SOL`.
  - E2: with a global Sol prompt, the book edit is sent and Reset returns transport to the global text.
  - E3: a draft survives a Flexible choice and a tab switch, and is saved to its original family alongside the Flexible choice.
  - E4: a failed Save keeps the draft. Typing during a Save keeps the newer text, and the next Save sends it.
  - E5: a configured custom family is edited at the reviewer model. The radio still shows Strict, and the configured name is kept.

**Before and after**

| Run | Result |
|---|---|
| Fixture against the parent's `StoryboardSettings.tsx` | 5 of 5 fail at the first "Save is pending" check after typing. The existing Visual Review parity files pass. |
| Fixture with the change | 17 of 17 pass with both existing Visual Review parity files |

**Probe on the parent** (one-off, not part of the change):
- The editor was read-only.
- An unrelated Save sent `storyboardSettingsDraft.prompts: []`.
- The book had no Sol review override, and admission still sent the shipped text.

**Existing fixtures updated:** the two Visual Review parity files had asserted a read-only editor. That one assertion is changed to editable (and removed from the custom-family file), and their header comments are updated. Their other cases are unchanged.

**Guard checks**, each reverted after its run:

| Change | Failing case |
|---|---|
| Saving drafts under the currently shown family | E3 |
| Not clearing drafts on an acknowledged Save | E1 |

**Focused suites:** 16 files, 247 tests pass.
- Storyboard Settings: three Visual Review files, rendering parity, prospective, landing confirmation, availability.
- Easy Read and Sectioning parity.
- Settings-bar confirmation, prospective and Storyboard-boundary hooks.
- Book-config receipt, Settings route, client, and API `prompts.test.ts`.

**Static checks and i18n**
- `pnpm typecheck` and `pnpm lint`: exit 0 (2 warnings in unrelated files).
- Strict no-emit compile of each Visual Review test file with `src/vite-env.d.ts`: exit 0.
- `pnpm --filter @adt/studio extract`: 0 missing in every locale.
- `pnpm --filter @adt/studio compile` and the Studio build: exit 0.
- `git diff --check`: clean.

**Synthetic browser check**
- Setup: the API and Vite Studio over a temporary root with the shipped config (default model set to Luna), and synthetic `visual_review` base, Sol and Luna files.
- The page showed `STRICT-SOL` with no model field and the editable title.
- After typing and before Save, admission still sent `STRICT-SOL`.
- After Save:
  - the request carried the editor text for `visual_review` at Sol;
  - the editor showed it;
  - admission sent `STRICT-EDIT (browser edit)`.
- Reset sent `DELETE … model=openai:gpt-6.1-sol`. The editor and admission returned to `STRICT-SOL`.
- The editor's automatic bracket closing appended a stray `%}%}` after the typed text. The saved content equals the editor text; the extra characters fall outside the chat block.

## Limits

- **Pre-D only:** there is no "Use default" control, inherit selection or cross-model activation, and `:226` is not covered.
- **Drafts for a family not shown:** they keep the reviewer variant captured when they were made. They are not moved if the reviewer model changes before Save.
- **Not covered:** strategy-level `visual_refinement.prompt` and the instructed strict→flexible swap at render time.
- **Not run:** a provider call, a full Storyboard run or real-book validation.
