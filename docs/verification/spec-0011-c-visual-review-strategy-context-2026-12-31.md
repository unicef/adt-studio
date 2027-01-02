# SPEC-0011 C: Visual Review prompt per render strategy in Storyboard Settings, pre-D (2026-12-31)

Scope: the SPEC-0011 `:227` named regression for Visual Review when render strategies review with different prompts. With the top-level `visual_review_prompt` unset, each Storyboard render strategy reviews with its own `visual_refinement.prompt`, else the built-in `visual_review`. The existing Visual Review prompt editor now lets you choose the strategy whose review it shows, and covers:

1. displayed text;
2. edit and Save;
3. the reviewed sections send the saved text;
4. the existing Reset;
5. the shipped text is sent again.

This builds on the editable Visual Review prompt change (`spec-0011-c-visual-review-editable-transport-2026-12-31.md`). It adds no settings screen, model picker, "Use default" control or inherit selection. It does not close AC-4 or slice C.

## Problem

The editor read only the top-level review family (`visual_review_prompt`, else `visual_review`). With a strategy mapped to a section type (for example `section_render_strategies: { quiz: quiz_llm }`, where `quiz_llm` has `visual_refinement.prompt: review_quiz`), Storyboard admission reviews quiz sections with `review_quiz`. The editor could neither show nor edit that text, and a Save of the shown prompt left the quiz review unchanged.

## Change

### API (`apps/api/src/routes/prompts.ts`)

The existing `visual_review` task read (`GET /books/:label/prompts/:name?task=visual_review`) accepts an optional `reviewContext`. Its value is a `section_render_strategies` section type, or empty for the default strategy.

With `reviewContext`:
- **Resolution:** the context is resolved by the render strategy resolver that Storyboard admission uses (`buildRenderStrategyResolver`). The top-level `visual_review_prompt` still wins, as it does at runtime.
- **What is accepted:** the read name must be the review prompt that context runs, or the user-directed `visual_review_flexible` when that prompt is the built-in strict one.
- **What is rejected with 400:**
  - an unknown section type;
  - a context with no review (review disabled, a non-LLM strategy, or a fixed-layout book);
  - a name the context does not run;
  - `reviewContext` on any task other than `visual_review`.
- **`draftPrompt`:** it is ignored, so a prompt name cannot stand in for the context.
- **`draftDefaultStrategy`** (optional, only with `reviewContext`): the Settings' unsaved default render strategy. It is applied to the book's overrides as Storyboard Settings Save writes `default_render_strategy`; an empty value removes the book's own default, so the global default applies. The read then resolves the context against that configuration. A value that is not a `render_strategies` key gets a 400 ("Unknown render strategy"), and so does the field without `reviewContext`.
- **Unchanged:** `draftModel` handling, the capture (reviewer model, legacy model-first lookup) and the response.

Without `reviewContext`, the read is unchanged. The render-strategy task read is unchanged too.

### Studio

- **`client.ts`:** `getTaskPrompt` takes an optional `reviewContext` and, with it, an optional `draftDefaultStrategy`. When a context is given, it is sent instead of the automatic `draftPrompt`.
- **`task-prompt-query.ts`:** the query key includes the context, and then the draft default strategy, only when given. Other callers' keys and the task-read invalidation are unchanged.
- **`PromptViewer`:** optional `reviewContext` and `draftDefaultStrategy` props are passed to that read.
- **`StoryboardSettings.tsx`** (Visual Review tab):
  - **Strategy list:** the review strategies are derived from the merged config: the default strategy and each mapped section type's strategy, with review enabled and an LLM or activity render type, and not on a fixed-layout book or with `storyboard_effort: relaxed` (which runs no visual review, as the resolver's effort rule applies). There is **one entry per review prompt family**, labelled with every strategy that shares it, so a shared prompt is one physical prompt, draft and history.
  - **Unsaved default strategy:** when the General tab's Default Render Strategy has been changed and not saved, the list uses that strategy as the default, normalized exactly as Save writes it, and each context read sends it as `draftDefaultStrategy`. Otherwise nothing new is sent.
  - **When the list is used:** only when no top-level prompt is stored or chosen, effort is not `relaxed`, and some strategy reviews with a family other than the top-level read's. Otherwise the editor reads exactly as before.
  - **The picker:** with more than one entry, a "Render Strategy" select (the existing select pattern and labels) appears above the editor.
    - The default strategy's entry is preselected when its review is enabled. Otherwise nothing is preselected and no prompt is read until you choose an entry.
    - With a single entry, that entry is read without a picker.
    - The choice is view state only. It never writes `visual_review_prompt` or strategy config.
  - **Strict/Flexible radio:** unchanged. A choice in it sets the top-level prompt as before, which overrides every strategy and removes the picker.
  - **Drafts:** they remain keyed by prompt family in the existing map. They survive strategy switches and a default strategy change: a draft stays with the prompt family and reviewer variant it was made in, and the existing Save sends all of them. Reset and Versions target the shown family at the reviewer model; the model picker stays hidden.

No pipeline, schema, producer, runtime or prompt-precedence change, and no new locale strings ("Render Strategy" and "Select strategy..." already exist in all six locales).

## Verification

All test commands were run from the repository root after `pnpm install --offline --frozen-lockfile` and `pnpm build`.

**New fixture:** `StoryboardSettings.visual-review-strategy-parity.test.tsx`.
- It mounts the real Storyboard Settings, PromptViewer, Studio client and query hooks against the real Hono routes over a temporary books directory.
- Setup: the default `llm` strategy reviews with the built-in prompt, and `quiz_llm`, mapped to `quiz`, reviews with `review_quiz`. The reviewer model is Sol.
- "Executed" is Storyboard admission: the review request from `storyboardInputRequests` and the text rendered by the captured Storyboard prompt engine. No provider is called.
- Cases:
  - **S1:** the default entry is shown first. Choosing the quiz strategy reads `review_quiz?task=visual_review&reviewContext=quiz` and shows `QUIZ-SOL`, which is what quiz sections send. Editing and saving writes `{ review_quiz, Sol }`; quiz sections then send the edit while the default review is unchanged, and no `visual_review_prompt` is written. Reset returns the transport to `QUIZ-SOL`.
  - **S2:** drafts made in two strategies survive switching between them, and one Save writes both.
  - **S3:** two strategies sharing `review_quiz` are one entry, and one Save writes one prompt.
  - **S4:** a stored top-level `visual_review_flexible` overrides every strategy: no picker, the editor shows and admission sends only that prompt, and no read carries a context. Choosing Flexible in the radio removes the picker and uses the existing top-level read.
  - **S5:** with the default review disabled and two strategy families, nothing is preselected and nothing is read until a strategy is chosen.
  - **S7:** with `storyboard_effort: relaxed`, admission requests no review prompt. There is no picker, no "Prompt template not found." state, and the editor keeps the existing top-level read (`visual_review?task=visual_review&draftPrompt=visual_review`), as before this change.
  - **S8:** an edit of the default review (`visual_review`) is made first. Then the General tab's default is changed to `quiz_llm`, unsaved. The Visual Review editor then reads `review_quiz?task=visual_review&reviewContext=&draftDefaultStrategy=quiz_llm` and shows `QUIZ-SOL`, with no picker, because both contexts would now review with `review_quiz`. The edit is typed and Saved once.
    - The Save writes `{review_quiz, Sol, edit}` and `{visual_review, Sol, earlier edit}`. The earlier draft is not moved to the new family.
    - The book default becomes `quiz_llm`, and no `visual_review_prompt` is written.
    - Admission then requests only `review_quiz` and sends the edit.
    - The `visual_review` book override holds the earlier edit.
  - **S6:** API reads. These return 200: the declared context's names, and the empty context's strict and flexible names. These return 400: a wrong name for a context, the default context with a quiz name even with `draftPrompt`, a review-disabled context, an unknown section type, and `reviewContext` on `easy_read`. With `draftDefaultStrategy=quiz_llm` and the empty context, `review_quiz` gives 200 and `visual_review` gives 400. An empty `draftDefaultStrategy` gives 200 for `visual_review` (the global default). An unknown strategy gives 400, and so does the field without a context. Without a context, the existing read is unchanged: a quiz name gives 400, and gives 200 with `draftPrompt`.

**Before and after**

| Run | Result |
|---|---|
| Fixture S1–S6 against the parent's code | 6 of 6 fail: there is no strategy picker, and the API rejects context reads |
| S7 against the change before the effort rule was mirrored | fails: the picker was shown and every context read was rejected, leaving no editor |
| S8, and S6 with its `draftDefaultStrategy` reads, against the change before the unsaved default was applied | both fail. S8 still shows the saved default's `visual_review` family, and the context read with a draft default gets a 400 |
| Fixture with the change | 8 of 8 pass |

**Guard check**, reverted after its run:

| Change | Failing case |
|---|---|
| Ignoring a stored or chosen top-level prompt in the Studio | S4 |

**Focused suites:** 10 files, 144 tests pass (before S7). After the effort-rule correction, the four Visual Review files pass: 24 tests. After the unsaved-default change: the four Visual Review files pass 25 tests; Rendering parity, prospective, Easy Read and Sectioning parity, the Easy Read prompt-input integration and API `prompts.test.ts` pass 121 tests (6 files).
- The four Visual Review files, Rendering parity and prospective Storyboard Settings.
- Easy Read and Sectioning parity, the Easy Read prompt-input integration, and API `prompts.test.ts`.

An intermediate run caught a pre-load read with an empty context in an existing Visual Review case. The strategy list is now used only after the config has loaded.

**Static checks and i18n**
- `pnpm typecheck` and `pnpm lint`: exit 0 (2 warnings in unrelated files).
- Strict no-emit compile of the new test file with `src/vite-env.d.ts`: exit 0.
- `pnpm --filter @adt/studio extract` (twice, before S7; the later changes add no string): 0 missing, no catalog change.
- `pnpm --filter @adt/studio compile` and the Studio build: exit 0.
- `git diff --check`: clean.

**Synthetic browser check** (run before the effort-rule correction; that correction affects only relaxed-effort books, which S7 covers)
- Setup: the API and Vite Studio over a temporary root with the shipped config. The default strategy is set to `llm`, plus a `quiz_llm` strategy (review prompt `review_quiz`) mapped to `quiz`, and synthetic `review_quiz` base and Sol files.
- The page showed the default strategy's `visual_review`. The picker's default entry lists the strategies that share that prompt (the default and the activity strategies).
- Choosing "Quiz llm" read `reviewContext=quiz` and showed `QUIZ-SOL`, which is what admission sends.
- Before Save, admission still sent `QUIZ-SOL`.
- After Save:
  - the editor showed the edit;
  - admission sent `QUIZ-EDIT (browser edit)` for quiz sections;
  - the default review was unchanged;
  - the book config had no `visual_review_prompt`.
- Reset sent `DELETE …/review_quiz?model=openai:gpt-6.1-sol`. The editor and admission returned to `QUIZ-SOL`.
- The editor's automatic bracket closing appended a stray `%}%}` after the typed text, as in the parent check.

**Synthetic browser check, unsaved default strategy** (same setup, after the unsaved-default change)
- On the General tab, the Default Render Strategy was changed from "AI Generated" to "Quiz llm" and not saved. The Visual Review link was then opened in the same session.
- The editor read `review_quiz?task=visual_review&reviewContext=&draftDefaultStrategy=quiz_llm` and showed `QUIZ-SOL`. The picker was still shown, because the activity strategies review with `visual_review`.
- After an edit and one Save:
  - the request carried `default_render_strategy: quiz_llm` and the edit;
  - the book default is `quiz_llm`, with no `visual_review_prompt`;
  - admission sends `QUIZ-EDIT (browser edit)` for `review_quiz`, which now reviews the default and quiz sections;
  - the editor shows the edit, read with `reviewContext=` and no draft default.
- Reset was not repeated in this run; the previous check covers it.

## Limits

- **Pre-D only:** there is no "Use default" control, inherit selection or cross-model activation, and `:226` is not covered.
- **Other unsaved inputs:** only the default render strategy is applied as an unsaved input. Section mappings and `generate_activities` cannot be edited in Storyboard Settings, and `storyboard_effort` is saved from the Storyboard landing page. A saved but invalid default that a Save would normalize, without the field being changed, is not previewed. If no default strategy can be chosen at all, an empty draft removes the book's default and the API resolves the global default, which the Studio list does not; the Settings controls cannot produce that case.
- **Relaxed effort:** the editor shows the existing top-level read, although no review runs at that effort, as before this change.
- **Label length:** an entry's label lists every strategy sharing its prompt, so with the shipped config the default entry names all activity strategies.
- **Not covered:** the instructed strict→flexible swap at render time.
- **Not run:** a provider call, a full Storyboard run or real-book validation. "Executed" is the captured Storyboard prompt engine at admission.
- **No formal claim:** this is not a claim that AC-4 or slice C is closed.
