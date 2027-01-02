# #1368: managed book Sectioning prompt family (review-only verification, 2027-01-01; updated 2027-01-02)

Bounded evidence for [#1368](https://github.com/unicef/adt-studio/issues/1368).

This change is live code, not a dormant one. Once merged and run, the book `page_sectioning` family moves from legacy precedence to a managed family: its reads carry a revision, its writes require one, and the first managed write or Sectioning admission on a book publishes an immutable family state under `<book>/prompts/.prompt-store/`. Publishing the change as a draft for review does not authorize that activation, does not certify a release, and does not close #1368. The gates that must pass before activation or merge are listed at the end.

- **Base:** `develop` at `e5c64eca4`, merged into this branch. The change was first prepared on `develop` `a2fd1c1f7` and then merged with `2a2f55f81` and `604102314`; evidence recorded on those sources keeps its label below.
- **Scope:** the book `page_sectioning` prompt family only. Every other prompt name, a custom Sectioning prompt name included, keeps its existing legacy handler.

## Why one change

The family has several readers and writers that have to agree on one revision and one history:
- the prompt store and book writer (`@adt/llm`, `@adt/storage`);
- the shared wire schemas (`@adt/types`);
- the prompt-input capture used by Sectioning runs, the CLI and the replacement receipt;
- the Sectioning stage admission and consent;
- the API routes;
- the Studio editor and its Versions panel.

If any one of them moved on its own, a real reader or writer would still use the old precedence or the old response shape. So the change lands as one unit rather than as separate helpers.

## Size and review plan

Size against `develop` `e5c64eca4`:

| Category | Files | Added | Removed |
|---|---:|---:|---:|
| Runtime, schema and package manifest | 24 | 4,501 | 113 |
| Tests | 17 | 4,069 | 46 |
| Translation catalogs (6 locales) | 6 | 642 | 0 |
| Documentation (this note) | 1 | 253 | 0 |
| Total | 48 | 9,465 | 159 |

This exceeds the approximate PR-size guideline. The change can be reviewed in three coherent cuts, each with its owning tests:

1. **Immutable materialization and history.**
   - Sources: `@adt/types` prompt storage, history membership and wire schemas; `@adt/storage` book prompt family and book writer; `@adt/llm` prompt store.
   - It is a self-contained state and transaction contract, and can be reviewed first.
   - Landed on its own it could stay dormant. It would then deliver no family transition and would need a later, coupled activation.
2. **Captured selection, revision and consent.**
   - Sources: `@adt/llm` prompt-input capture and prompt reader; `@adt/pipeline` Sectioning prompt view, DAG wiring and replacement signature; the capture tests.
   - It depends on the first cut's state and revision contract.
3. **API and compatible Studio flow.**
   - Sources: the API family service, prompt routes and Sectioning stage admission; the Studio client, editor, Versions panel and Sectioning settings; the catalogs; the mounted route and Studio tests.
   - This is one observable transition and should not be activated in parts. Revision enforcement without compatible clients makes existing writes fail. Compatible clients without the read, outcome and inventory contract cannot recover correctly.

A stacked decomposition with a dormant foundation is technically possible, but it needs an agreed activation boundary. It does not by itself deliver the complete consumer #1368 asks for. Nothing was cut, disabled or weakened to make this diff smaller.

This draft therefore needs one of two explicit decisions before it becomes ready for merge: acceptance of this complete-consumer review plan as a size exception, or the coherent stacked decomposition maintainers want instead. An ordinary approval is not read as a size exception.

## Behavior

### Reads never write

- Plain, task, Versions, inventory and status reads, and the replacement receipt, never create or initialize anything under the book's `prompts/` directory and never publish a family state.
- Family reads resolve the book configuration through the same loader as the Sectioning stage. Like every existing reader of book configuration, that loader first completes or rolls back an interrupted Sectioning mode transition when its journal is present (the SPEC-0003 configuration journal). That recovery can remove affected step runs, write the Sectioning lifecycle file and remove the journal. It never rewrites `config.yaml`. So a family read is not free of every book write; it is free of prompt writes.
- A book with no `prompts/` directory reads as legacy with no legacy locations.
- The directory is created only by the book writer, under its lease, on the first managed publication.
- A link, a non-directory, or an unreadable or read-only path is never treated as absent.

### Revision

- Every read returns an opaque `revision` and `family` metadata from one coherent observation. A second read must agree, else the read fails and no revision is issued.
- The revision binds:
  - the committed selection;
  - the observed legacy evidence (flat files, model folders and `.versions` directories);
  - the model's inherited content.
- The task read (`?task=page_sectioning`) uses the same canonical model context as a `?model=` read or write.

### Base prompt model

- Every operation on the managed family resolves the base prompt model from the book's merged configuration: `base_prompt_model` of the book's `config.yaml` over the global one, else the built-in default. This is the value the Sectioning stage admits and captures with, and the one Studio derives.
- It applies to the plain, task and Versions reads, Save, Use default, Restore, the restore inventory and preview, and a write's later read. One base is read per operation; the task read uses the configuration it already loaded.
- A `?model=` equal to that base, or no model, names the base; any other model is a model variant. So in a book whose base differs from the global one, a write on the global base model is a model variant, exactly as the stage runs it.
- Every other prompt name, a custom Sectioning prompt name included, and the global prompt routes keep the global base as before.
- An invalid book configuration answers 409 `BOOK_CONFIG_INVALID` with no fallback to the global base. On a write this happens before any write is attempted, so nothing is published. The body has no family outcome envelope, because no request context exists without a base, so Studio treats it conservatively as an unknown outcome.

### First publication and history

- The first managed Save, Restore or Use default of a legacy family, or the first Sectioning admission, publishes one immutable family state.
- That publication retains every observed legacy copy, including empty files and files of other models.
- Later Save, Restore and Use default create new selections. No version is overwritten, and Use default is non-destructive.

### Preconditions

Every write presents `expectedRevision`.

| Condition | Response |
|---|---|
| Missing revision | 428 |
| Stale revision | 409 `PROMPT_CONFLICT` |
| Legacy files changed since the family was recorded | 409 `PROMPT_LEGACY_DIVERGED` with the write's own `differingKeys` |
| The explicit acceptance no longer applies (the outside edit was reverted, or the chosen legacy file is gone) | 409 `PROMPT_CONFLICT`, asking for a reload |

In every one of these cases nothing is published.

### Receipt and later read

- A successful write answers `publication`, the write's own outcome:
  - `published`, whose receipt is built from the store's committed state and the admitted request;
  - `noop`, with the unchanged state under the presented revision.
- Both carry the same call's re-observation of the legacy files in `postCommit`.
- A later read travels beside the receipt and is never the receipt. When that read fails, its content, `revision` and `family` are all absent.
- Errors answer `details.publication` (`refused` or `unknown`), plus `details.current` only when a separate read succeeded.
- An unknown outcome is never reported as saved or as not saved.

### Restore

- Restore targets are server-issued identities from a typed inventory: a retained version id, or a legacy file by location, variant or folder, and name. Equal file names in different locations are distinct targets.
- A preview binds a target's bytes to one revision. An unavailable preview carries no revision.
- A legacy target requires explicit acceptance, is mapped again inside the writer gate, and is refused when gone. It never falls back to a file with the same name.

### Sectioning admission and consent

- A run captures the family selection once.
- A legacy family's first admission attempts its migration once. If that attempt is refused before publication, the run keeps the read-only legacy capture.
- A diverged family is refused before any provider call.
- A migration that keeps the same choice and bytes keeps an existing replacement consent. A managed change invalidates it.

### Studio

- The editor keeps the draft and its original revision on every conflict, refusal, unknown or not-settled outcome.
- It stops unsent sibling writes and offers explicit review and retry.
- A result whose `postCommit` is not `matched` is never acknowledged as an ordinary success; this holds for both `published` and `noop`.
- Accepting an outside change is bound to the reviewed operation, revision, and draft or target.

## Endpoints (`page_sectioning` only)

| Method | Path | Body |
|---|---|---|
| GET | `/books/:label/prompts/page_sectioning[?model=]`, or `?task=page_sectioning` | — |
| GET | `/books/:label/prompts/page_sectioning/versions[?model=]` | — (display list) |
| GET | `/books/:label/prompts/page_sectioning/restore-inventory[?model=]` | — |
| POST | `/books/:label/prompts/page_sectioning/restore-preview[?model=]` | `PromptFamilyRestoreTarget` |
| PUT | `/books/:label/prompts/page_sectioning[?model=]` | `PromptFamilySaveRequest` |
| DELETE | `/books/:label/prompts/page_sectioning[?model=]` | `PromptFamilyResetRequest` |
| PUT | `/books/:label/prompts/page_sectioning/versions/:versionId/current` and `/versions/legacy/current` | `PromptFamilyRestoreRequest` |

The request and response schemas are in `packages/types/src/prompt-family-wire.ts`. The server parses every body it emits with them before sending.

## Compatibility limits with older builds

- An older build keeps reading and writing the legacy files and does not see managed saves. Its later edit causes a scoped Sectioning conflict until an explicit Save, Restore or Use default resolves it. Other work stays available.
- An older build does not take the writer lease. A write it makes between the final check and publication is not excluded. The publication stays committed, and the same call reports it (`postCommit` `diverged` or `failed`), so it is never shown as settled.
- Detection covers the recorded legacy locations only. A file added to a pointerless versions directory that leaves the recorded last name in place, and outside A→B→A edits, are not claimed as detected.

## Continuous integration corrections

The first draft's CI run failed for three causes, all in tests or comments. No production behavior changed to fix them.

- **Stage-runner fixture gap.** Sectioning admission refuses a run whose activated `page_sectioning` prompt is not installed (`PROMPT_INPUT_UNAVAILABLE`, reason `missing`). Two fixture setups in `apps/api/src/services/stage-runner.test.ts` did not install that prompt, so 5 cases failed. The fixtures now install it. A new case removes it and expects the refusal before any page is sectioned.
- **Writer-boundary scan.** The boundary test in `packages/storage/src/__tests__/book-prompt-writer.test.ts` matches module names in the raw source text, comments included. Two header comments named restricted modules by file name. They now describe the modules without naming the files; the edits are comment-only. Two control assertions pin the scan: an allowed import is not flagged, and an import of the book prompt family service is.
- **Studio client mocks.** `SectioningSettings` now loads the prompt-write classifier, whose error class extends `ApiError`. Two hook fixtures mocked `@/api/client` with only `api`, so both suites failed to load. Each mock now takes the real `ApiError` from the original module; the mocked `api` object is unchanged.

## Verification

On the current sources (`develop` `e5c64eca4` merged):

| Check | Scope | Result |
|---|---|---|
| Strict typecheck and packages build | `tsc --build` (the `pnpm typecheck` command) | exit 0 |
| Family API | the family API file | 28/28 |
| Prompt routes and custom model registrations | `prompts`, `prompt-model-registrations`, `prompt-writer-mount`, `server` | 83/83 |
| Settings storage and API, registrations included | `prompt-model-registrations` (storage) and the settings suites of `packages/storage` and `apps/api` | 161/161 |
| Packages | `book-family-capture`, `prompt-family-wire`, `book-prompt-family` | 70/70 |
| Studio | `SectioningSettings` suites, prompt viewer, `PromptModelActionsDialog`, `ModelsSection` and the two hook fixtures | 137/137 |
| Custom model registrations with the managed family | one temporary API test, not committed | 2/2 |
| Studio lint | `pnpm lint` | exit 0, 2 warnings in files this change does not touch |
| Catalogs | `extract`, then `compile --strict` | exit 0, no new messages, none missing |

- **Merge.** This `develop` merge brought in custom prompt model registrations saved in the Settings storage of the books folder. Eight files conflicted: the import lines of the prompt routes and of the Studio API client, and one pair of neighboring messages in each of the six catalogs. Both sides are kept. The model check in the prompt routes now takes the books folder, so the family's six calls pass it; no other line of this change differs.
- **Custom model registrations.** In the temporary test, a model registered through the saved list could save and read its managed Sectioning prompt. An ID that maps to the same prompt folder was refused with 400. When the older list in the prompts folder could not be read and nothing was saved yet, the family's read, Save and Use default answered 409. The refused requests added no file to the book.
- **Not run on the current sources:** the full suite, the stage runner, `sectioning-existing-book`, the CLI suites, the prompt store, book writer and remaining schema suites, Docker, Electron, Windows and a released build.

On the sources before it (`develop` `604102314` merged), not re-run unless listed above:

| Check | Scope | Result |
|---|---|---|
| Strict typecheck and packages build | `tsc --build` (the `pnpm typecheck` command) | exit 0 |
| Family API and Sectioning admission | the family API file, the prompt route suite and the stage runner | 144/144 |
| Settings choices in the API | `durable-task-choices`, `render-strategy-choices`, `speech-config-durable` | 25/25 |
| Speech callers | `scoped-speech.integration`, `core-tts-preparation-admission` | 9/9 |
| CLI | `cli-sectioning-prompt-parity`, `cli-stranded-prompt-lock` | 11/11 |
| Studio | `SectioningSettings` parity and prompt-revision, `promptDraftSave`, `SpeechChoiceEditors.parity`, `ModelsSection` | 71/71 |
| Settings model choice with the managed family | one temporary API test, not committed | 1/1 |
| Studio lint | `pnpm lint` | exit 0, 2 warnings in files this change does not touch |
| Catalogs | `extract --clean`, then `compile --strict` | exit 0, no new messages |

- **Merge.** That `develop` merge brought in the Settings model, task, strategy and Speech choices that persist across updates. Nine files were changed on both sides: the stage runner, the pipeline wiring, the Studio API client and the six catalogs. The only conflict was two neighboring groups of type imports in the Studio API client; both are kept. The catalogs keep both sides' messages, with no empty translation.
- **Settings model choice.** The temporary test chose a `page_sectioning` model in Settings. The family read, Save, the replacement signature, Sectioning admission and a run with the offline provider fixture all used it, and `config.yaml` was unchanged. Resetting the choice returned to the shipped model and kept the saved prompt edit.
- **Not run on those sources:** the full suite, `sectioning-existing-book`, the package suites for the prompt store, book writer and schemas, the two hook fixtures, Docker, Electron, Windows and a released build.

On the earlier sources (`develop` `2a2f55f81` merged; the CI corrections included), not re-run unless listed above:

| Check | Scope | Result |
|---|---|---|
| Packages build | `tsc --build` of `types`, `llm`, `storage`, `pipeline`, `pdf` | exit 0 |
| Strict typecheck | `pnpm typecheck` | exit 0 |
| Stage runner | `apps/api/src/services/stage-runner.test.ts` | 60/60 (5 failed and 54 passed before the fixture correction) |
| Writer boundary | `packages/storage/src/__tests__/book-prompt-writer.test.ts` | 35/35 (1 failed and 34 passed before the comment correction) |
| Family API and Sectioning | the family API file (28), the prompt route suite (56), the stage runner (60), `sectioning-existing-book.test.ts` (83) | 227/227 |
| Book configuration and settings | `durable-model-choices`, `global-config-compatibility`, `storyboard-settings-basis`, `storyboard-settings-client.bridge` and `prompt-writer-mount` API suites | 62/62 |
| Package contracts | the writer boundary (35) and `packages/pipeline` configuration (13) | 48/48 |
| Studio Sectioning client | the prompt-revision suite (22), the write-outcome classifier (5), and the two hook fixtures `use-book-config.receipt` (13) and `use-stage-settings-bar.confirmation` (29) | 69/69, the two hook fixtures 42/42 |
| Studio settings | `ModelsSection.test.tsx` | 24/24 |

That earlier `develop` merge overlapped this change in the prompt routes, the Studio API client and the `@adt/types` index, which merged without conflict. The prompt routes take the merged base's required books-root argument to the configuration loaders; the family's book-level base resolution is unchanged. The six catalogs each kept both sides' new messages.

The evidence below was recorded on the first draft's sources and keeps its original labels.

On the final production sources (the base prompt model correction included):

| Check | Command or scope | Result |
|---|---|---|
| Book-level base case, before the correction | the new case of `apps/api/src/services/sectioning-prompt-family.routes.test.ts`, alone | fails at the task read: `requestedModelId` `null`, while the read's own capture reports the task model |
| Book-level base case, after the correction | the same case, alone | 1 passed |
| Family API file (28 cases) and the prompt route suite | `npx vitest run --project api apps/api/src/services/sectioning-prompt-family.routes.test.ts apps/api/src/routes/prompts.test.ts` | 84/84 |
| Other suites that use the family routes | `apps/api/src/prompt-writer-mount.test.ts`, `apps/api/src/routes/storyboard-settings-client.bridge.test.ts`, `apps/api/src/routes/global-config-compatibility.test.ts` | 45/45 |
| Strict typecheck | `pnpm typecheck` | exit 0 |
| Studio prompt-revision suite (22 cases) and the write-outcome classifier unit (5 cases) | `npx vitest run --project studio …/sectioning/SectioningSettings.prompt-revision.test.tsx …/PromptViewer/promptDraftSave.test.ts` | 27/27 |
| Strict typecheck of those two test files | `tsc` over the two files | exit 0 |
| Sensitivity of those tests | the classifier mutated to settle a malformed answer as a no-op | 2 failed (the mounted unknown-outcome case and the classifier's malformed case), 25 passed; the classifier was restored unchanged |

The book-level base case proves the admission seam, not a provider run. It runs with a book base that differs from the global one, on the actual routes:
- The task and plain reads of the task model agree on context and revision, and with the capture's own model; a read with no model uses the book base.
- The Save receipt is bound to the request exactly as sent, and the retained version holds the saved bytes and saved model.
- Inventory, preview, Use default and Restore carry the same context.
- After Save, Use default and Restore, the Sectioning stage's own admission call (`admitSectioningPrompts` with `loadBookConfig`, the same arguments as the stage runner) serves exactly the selected bytes for the task model.
- Another prompt name keeps the global base.

An actual Sectioning run with the offline provider fixture is covered by the same file under the default configuration only.

Before the base prompt model correction (not re-run on the final sources):

| Revision | Scope | Result |
|---|---|---|
| Combined with `develop` `a2fd1c1f7`, after the comment-only edits | the family API file (27 cases then) | 27/27 |
| Combined with `develop` `a2fd1c1f7` | the family API file, Storyboard source sync acceptance and Storyboard source review | 42/42 |
| Combined with `develop` `a2fd1c1f7` | `SectioningSettings.prompt-revision.test.tsx` (20 cases then) and `SectioningSettings.parity.test.tsx` | 30/30 |
| Before the `develop` merge | 7 package files (book family, book writer, prompt store, and the 4 prompt schema files) | 153/153 |
| Client sources with an earlier server | the client recovery, affected and server or storage sets | 20/20, 89/89 and 66/66; strict typecheck exit 0 |

- **Comment-only edits.** Part of the earlier evidence was run before a comment-only edit of changed API, package and test sources and before the family API test file took its current name. For every edited file the TypeScript 5.9 transpile with comments removed is byte-identical before and after, and so is its parsed token sequence.
- **Browser run.** A browser run of 17 assertions was made against an earlier server revision. The client's production code is unchanged since then; the server has since changed by the conflict-code and task-read corrections and by the base prompt model correction. The API and Studio tests above cover those changes, but the browser run was not repeated on the final sources.
- **One unexplained timeout.** An earlier 371-case package run had one failure: a 5-second timeout in a CLI test that runs the full pipeline with Sectioning configured (`pipeline-dag-rendered-prompts.test.ts`). That file passed alone (48 cases). The same command on the earlier base also timed out, but only 9 of its 14 files exist there, so the load did not match. **The cause is unknown.** It is not claimed fixed, and no timeout was raised.
- **Not run on the first draft's final sources:** the 153-case package set, the full suite, lint, i18n, Docker, Electron and a released build.

## Before activation or merge

These are separate from code review and from the size decision above, and all are outstanding:
- actual mixed-version proof for the conditionally approved preserved-legacy evidence/scoped-conflict compatibility mechanism;
- acceptance against a released older binary;
- the packaged Windows check.
