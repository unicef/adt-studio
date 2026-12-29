# SPEC-0011 C2 — the Easy Read prompt editor reads and saves the prompt the task runs: evidence and residuals (2026-12-28)

Local evidence for one consumer-integrated C2 unit of [#1367](https://github.com/unicef/adt-studio/issues/1367).
It was initially stacked on the Easy Read prompt-input slice
([evidence](spec-0011-c-easy-read-prompt-inputs-2026-12-28.md)) at `c91ad386d`. That slice landed as
`91b5f891b`; this child is now reconciled onto develop `02aaf7b1d` and addresses that
slice's "Studio delivery (C2)" residual for the Easy Read settings editor only. No AC is closed;
the tests are AC-3/4/12 preparation.

## Defect reproduced before the change

The editor derived its prompt model from Easy Read's own model field alone. With only
`translation.model` set (and a different `default_model`), the field is empty, so the editor read
and saved the **base** prompt while every Easy Read run renders the **Translation-model variant**
(`easy_read` inherits Translation in `STEP_TASK_MODEL_TARGETS`). A mounted test of the real screen
against the real API showed the editor loading `BASE` while the task read returned
`TRANSLATION-VARIANT`. Save wrote the base. The task kept running the unchanged global variant, so
the user's saved edit was never executed. The same happened with only a default model set, after
clearing an own model (blank → inherit), and with an OpenAI pin the default provider does not apply.

## Change

- **API (read-only refinement of `GET /books/:label/prompts/:name?task=easy_read`).** The new
  optional `draftModel` (Easy Read's model field; empty means inherit) and `draftPrompt` (the
  prompt-name field; it must equal `:name`) are applied to the book's persisted overrides as the
  Easy Read settings Save writes them: a trimmed model, or none, and the prompt name. The result
  then goes through the existing `mergeBookConfig` (now exported, unchanged), inheritance,
  `withApplicableTaskModels` and `captureEasyReadPromptInput`. The parameters exist because no
  existing read can preview unsaved blank → inherit, an unsaved prompt name or a non-applicable
  pin; the client would otherwise need its own copy of inheritance and pin applicability. They add
  no precedence and no writes. Without them, the read is exactly as in #1501: `task` and `model`
  together still return 400, and a mismatched configured prompt still returns 400.
- **Studio.** `PromptViewer` gains an opt-in `task` prop, which only `EasyReadSettings` passes, so
  other consumers are unchanged. In task mode:
  - The editor reads `api.getTaskPrompt` and keys the query by the unsaved model field.
  - Drafts, Save, Versions and Reset target `input.model.promptModelId`, the model the task
    requests. They never use `modelId`, the candidate the text resolved from. A resolved base
    fallback therefore still saves to the requested variant.
  - The model placeholder shows the model that runs.
  - Task reads are invalidated by:
    - Save (`savePromptDraft`);
    - Reset;
    - selecting a version;
    - every book-config save (`useUpdateBookConfig`);
    - every global task-model save in Settings → Models (`useTaskModels`). It invalidates
      `["prompts"]`, as the default-model writer already did, because a book that inherits a
      global Translation or Easy Read pin resolves through it.
  - Easy Read Save clears the prompt draft only if it is still the draft that was sent, so typing
    during Save stays unsaved.
- The save order (prompt, then config), the legacy write, version and reset endpoints, and the
  legacy model-first precedence are unchanged. There is no D, namespace activation, revision or 428
  enforcement, and no new UI copy.

## Verification (node 22.23.2, pnpm 10.32.1, offline frozen install)

| Command | Result |
|---|---|
| `pnpm exec vitest run --project studio apps/studio/src/components/pipeline/stages/easy-read/EasyReadSettings.parity.test.tsx` | Fails before the change (editor `BASE` vs task `TRANSLATION-VARIANT`; Save targets the base). Round 1: 10/10. Round 2: 11/11; the new global task-model case failed 1/11 before its fix |
| `pnpm exec vitest run --project api apps/api/src/routes/easy-read-prompt-inputs.integration.test.ts` | 12/12: the 9 existing tests plus 3 draft-preview tests (round 1; no API change since) |
| Related Studio, round 1: easy-read and PromptViewer folders, use-book-config, use-stage-settings-bar, Storyboard/Extract settings, book settings, settings route, LanguageView save | 17 files, 217/217 |
| Related Studio, round 2: `ModelsSection`, `useBookModelSettings`, the easy-read and PromptViewer folders, use-book-config ×2 | 8 files, 66/66 |
| Related API: `prompts.test.ts`, the integration test above, `debug.test.ts` | 3 files, 92/92 (round 1) |
| Packages: pipeline `config.test.ts`, storage `book-prompt-writer.test.ts` | 2 files, 47/47 (round 1) |
| Ad hoc strict compile (`tsc -p`, temporary tsconfig extending the app's) of the mounted test plus the API tier it imports, and of the API integration test | Each exits 0 (round 2) |
| `pnpm tsc --build` | exit 0 (round 2) |
| `pnpm lint` | exit 0, with the same 2 warnings in unrelated Storyboard files (round 2) |

The mounted test is a test-only cross-tier bridge. The real `EasyReadSettings`, `PromptViewer`,
Studio API client and query hooks call `fetch`, which is answered by the real prompt, book-config
and debug Hono routes over a temporary books directory. The test replaces only Monaco (with a
textarea), the Lingui macros, the resizable split layout and the floating save bar UI. The screen's
own registered Save function is invoked. The global task-model case also mounts the real
`useTaskModels` hook against the real presets route. The test covers:

- Translation-only with a different default, including a resolved base fallback;
- default only;
- an own override and an unsaved own model;
- unsaved blank → inherit;
- an unsaved prompt name;
- a config save elsewhere;
- a global Translation change in Settings → Models (T1 → T2): leave the screen, return, and check
  the read, placeholder, Save PUT and executed input are all T2;
- the Versions list, Reset, typing during Save, and a failed config Save.

Each case compares what the editor reads and the Save target with what the API task read (the
producer the runs use) returns before and after Save. The API integration test also checks that a
draft preview equals the persisted read once Save's config is written, writes nothing, and matches
the stage run's provider transport.

Six round-1 mutations were each caught and then restored. Each mutation diff in the local evidence
is a full-file diff against HEAD and therefore includes the candidate; the mutated hunk is named in
its file name. Round 2 used a before-fix failure instead of a mutation: the new global task-model
case failed (1/11) before the `useTaskModels` invalidation was added, showing the remounted editor
still on T1 while the global config and the task read were already T2.

1. Removing the opt-in: all 10 tests fail.
2. Saving to the resolved candidate.
3. No task-read invalidation on a config save.
4. Clearing the draft unconditionally.
5. Reset without task-read invalidation.
6. The API keeping the own model when the field is blank: caught at both tiers.

Not run:

- the full suite;
- a browser or packaged-app check, since the bridge replaces it with real routes in-process;
- the version-selection ("Use as current") click path, whose invalidation is the same call as Reset;
- a strict compile of other test files beyond what `tsc --build` covers. The mounted test loads
  `jsdom` through a typed `createRequire` boundary that declares only the constructor shape it
  uses, so it adds no dependency, `any` or suppression.
- The mounted test imports API source and `apps/api/node_modules/@adt/storage/dist`. It needs
  built package dists: a stale pipeline dist reproduced the earlier `mergeBookConfig is not a
  function` failure.

## Residuals

- C2, still open:
  - Sectioning, with its shared reviewer and edit prompts;
  - the other stage editors;
  - Global Settings prompt editing;
  - model aliases.

  `PromptViewer` without `task` keeps its client-side model mapping.
- **Reset and Versions on a fallback book base edit (editor behavior changed by the retargeting).**
  - The state: a Translation-only or default-only book holds a book **base** edit (what the old
    editor wrote), and no variant exists for the requested model.
  - What the editor does now: it shows that base edit, which is what runs, and shows Reset because
    the source is `book`. Reset sends `DELETE ?model=<requested>`, so it is a visible no-op, and
    Versions lists the requested variant's history, not the displayed base edit's.
  - What the previous screen did: it targeted the base, so its Reset removed that edit.
  - Deleting a base edit shared by every model is a policy question (book "Use default"
    semantics). It is deferred to D/E and not expanded here.
- **Pre-existing behavior, unchanged (D/E):**
  - **Draft keying.** A prompt draft is keyed by model, not by prompt name. A draft typed for one
    prompt name carries to another name with the same requested model, and saves there. Draft
    ownership across editor contexts is E's.
  - **Out-of-band config change with a pending draft.** If the effective model changes elsewhere
    (another window or process) while a draft is pending, the draft stays dirty but is hidden. Save
    still writes it to the old requested variant, which the task no longer runs. The remedy is D's
    revision and 409 conflict contract, not part of this slice.
  - **Model switch.** A model switch with an unsaved draft still asks before discarding it. The
    target editor behavior is E's.
- The client-revision, 428 and 409 contract and every D item remain as in the parent residuals. No
  AC is closed.

## Develop reconciliation (2026-12-29)

The child patch from `55cf7db98` rebases unchanged onto develop `02aaf7b1d`
(range-diff equality). The parent squash carries the identical patch. Upstream
changes in the client types and spec index occupy unrelated hunks. No production
correction was needed.

Integrated checks pass: 11 mounted editor/client/Hono cases, 12 prompt-input API
cases, 67 related Studio tests (including the newly landed restore-draft case),
81 related API tests (including restore preservation), and 47 config/storage
tests. Explicit Studio/API test compilation, workspace typecheck and lint pass;
lint retains two unrelated warnings. These counts describe distinct scoped runs,
not a full-suite result. No mutation or browser campaign was repeated. Original
evidence and the residual boundaries above remain in force.
