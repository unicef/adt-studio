---
id: SPEC-0031
title: Keep an imported book's Easy Read, quiz context and localized feedback strings through export
status: in-review # draft | in-review | approved | in-progress | implemented | verified | superseded
owner: "@Eliezir" # exactly one human owner
approvers: [] # ≥1 maintainer; + product sign-off when user-facing scope changes
issues: ["#1054"]
prs: []
adr: ""
created: 2026-12-05
updated: 2026-12-05
---

## Problem (with evidence)

An imported ADT can lose text on its next export. Easy Read wording, the label above a
quiz question and localized feedback come back missing, in the source language, or as
the reader's built-in wording. Nothing in Studio says so.

**Found on the 5B pilot book** (#1054, from the #803 round trip). The ADT Agent repaired
the bundle, it was imported, and the re-export dropped Easy Read companions, quiz context
labels and localized activity feedback from the exported catalogs. A page could look
right in the source language and still have lost its alternative wording. The 5B bundle's
exact markup was not available for this spec (Open question 1).

**Reproduced on `develop` (`3fef21188`)** with a sandboxed copy of a two-language Studio
test book (English and `es-MX`, Easy Read on, three quizzes, 8 pages). Every step used
the real API: `POST /books/:label/prepare-export?format=adt`, `GET …/export-adt`,
`POST /books/import-adt`, then export again.

1. **An untouched Studio export round-trips with no loss.** 83 → 83 `texts.json` entries
   in both languages, no value changed, and the same holds for `speech_texts.json`,
   `audios.json` and `frozen.textFingerprints`. The loss doesn't come from Studio's own
   output.
2. **An edited export loses text.** Ten edits were scripted on that export, each in both
   languages where it applies. The first nine are changes the shipped agent guide
   (`assets/AGENTS.md.liquid`) allows. The last one breaks its rule "Do not edit compiled
   runtime files under `assets/`" (line 25) and is included only to show what happens.

| Edit made to the export | After import and export | Correct? |
|---|---|---|
| New paragraph `pg002_n0004` with its `es-MX` text and an Easy Read text | `es-MX` text and both Easy Read texts lost. The Spanish page shows English (screenshot `after-page2`) | **No** |
| Context label `qz001_ctx` added above a quiz question, both languages | Element removed from the quiz page, both entries lost (screenshot `after-quiz`) | **No** |
| Status line `qz002_fb` (`role="status"`, "If you are not sure, read page 6 again.") on a quiz page, both languages | Element and both entries lost | **No** |
| Easy Read for a quiz question, `qz001_que_easy_read`, both languages | Lost in both languages | Not kept by design (Non-goals), but lost silently |
| Feedback wording `multiple-choice-correct-answer` set per language in `texts.json` | Lost: the reader falls back to its built-in "Correct!" / "¡Correcto!" | **No** |
| `es-MX` quiz explanation `qz001_o2_exp` edited alone | Kept with the edit, its old audio dropped | Yes |
| Base text `pg003_n0002` changed, Easy Read left as exported | Easy Read and `es-MX` text dropped, to be made again | Yes |
| Base text `pg005_n0002` changed together with its English Easy Read | English Easy Read kept; untouched `es-MX` texts dropped | Yes |
| Element `pg008_n0003` deleted | Its Easy Read and audio dropped | Yes |
| Wording edited in `assets/interface_translations/es-MX/…json` (against the guide) | Overwritten by Studio's copy | Expected (Non-goals) |

That's 7 English and 11 `es-MX` entries gone from `texts.json`. Of those, 5 English and 6
`es-MX` should have been kept, or at least reported (`pg002_n0004` and its Easy Read,
`qz001_ctx`, `qz002_fb`, `qz001_que_easy_read`, `multiple-choice-correct-answer`). The
rest are the stale-content rules working as intended, and this spec keeps them.

**The causes, in code:**

- **C1 — text added after export loses every companion.** With the per-entry baseline
  (`frozen.textFingerprints`), a companion is kept only if its source text is unchanged
  since export (`importedSourceTextIsCurrent`,
  `apps/api/src/services/adt-import/speech.ts:82-92`) or the companion was itself edited
  (`importedTextWasEdited`, `speech.ts:100-109`). An id added after export has no
  baseline, so both answer no and its companions are dropped:
  `seed/seedImportedAdtProject.ts:122-129` (translations) and `seed/easy-read.ts:29-36`
  (Easy Read). An export *without* the baseline keeps them (`speech.ts:86`), so the same
  edit behaves in opposite ways depending on the export's age. Feedback written on an
  activity page as a new `data-id` element, in both languages, is lost in the second
  language the same way.
- **C2 — the currency check of a translated Easy Read uses the wrong id.** The
  translation filter (`seedImportedAdtProject.ts:123-128`) checks the baseline of the
  `<id>_easy_read` key itself, not of its base `<id>`. So the stored `es-MX` translation
  node keeps `pg003_n0002_easy_read` (base changed) and `pg008_n0003_easy_read` (base
  deleted), and drops `pg002_n0004_easy_read` (base added). Export hides the first two
  (`web.ts:905-906` filters by active ids), but they stay in storage.
- **C3 — quiz pages are rebuilt and only keep three kinds of text.** Quiz recovery reads
  the question, options and explanations (`packages/pipeline/src/adt-round-trip/quiz.ts:145-170`),
  the `Quiz` entity has no other text (`packages/types/src/quiz.ts:34`), and export
  writes each quiz page from Studio's template (`renderQuizHtml`,
  `packages/pipeline/src/packaging/web.ts:1992-2107`). Any other text on a quiz page is
  dropped from the page and from every catalog.
- **C4 — export writes only the catalog it rebuilds from storage.** `texts.json` comes
  from `buildTextCatalog` (`packages/pipeline/src/text-catalog.ts:332`, called at
  `web.ts:512`) over the stored pages, glossary and quizzes, plus the active Easy Read
  entries (`web.ts:541-545`). The import keeps other strings in its stored source catalog
  (`apps/api/src/services/adt-import/catalog.ts:154-169`), but export never reads it.
  Reader wording keys such as `multiple-choice-correct-answer`, which the reader takes
  from the content catalog before its own
  (`apps/adt-runtime/src/features/language/runtime/i18n.ts:340-343`), are lost there.
- **C5 — Easy Read exists only where Studio makes it.** The Easy Read entity has entries
  only for elements `getEasyReadElementEligibility` accepts
  (`packages/pipeline/src/easy-read.ts:112-125`): no headings, images, quiz text,
  glossary or activity items. An imported companion for any other element has nowhere
  to go.
- **C6 — the stored source catalog keeps companions and strings no entity owns.**
  `createRecoveredCatalog` keeps every `*_easy_read` id whatever its currency
  (`catalog.ts:161`), and every id it can't attribute to a page. In the reproduction,
  the stored catalog holds the stale `pg003_n0002_easy_read`, the deleted element's
  `pg008_n0003_easy_read`, `qz002_fb`, `qz001_que_easy_read` and
  `multiple-choice-correct-answer`. Export doesn't read it, but other code does
  (`packages/pipeline/src/output-sources.ts:37`, `catalog-reconciliation.ts:52`,
  `apps/api/src/services/adt-import/seed/speech.ts:69`).

**Not affected:** export already keeps `texts.json`, `speech_texts.json`, `audios.json`,
`frozen.textFingerprints` and the offline preloader's inlined copies in agreement (the
re-export's preloader matched its files exactly). The fix must keep it that way.

## Goals

- G1. A translation or Easy Read text written for content added after export survives
  import and export, in every language it was written in. This covers feedback written
  as page text in both languages.
- G2. A quiz's context label survives import and export in every language, can be edited
  in Studio, and its edits win.
- G3. Text the import cannot keep is listed by id in the import review, with the reason.
  Nothing is dropped silently.
- G4. Stale or deleted content never brings its companions back, in any stored node.
  Today's correct outcomes (the "Yes" rows above) stay as they are.
- G5. The exported catalogs, manifest fingerprints, audio maps and offline preloader
  stay consistent with each other.
- G6. Reader wording an imported book set per language survives export, **if** Open
  question 1 shows the 5B bundle relies on it (D4).

## Non-goals

- **Easy Read for quizzes, headings, images, glossary or activity items.** Studio
  doesn't make Easy Read for them (C5). Adding it is a Studio-wide feature for every
  book, not an import fix. Imported companions for them are listed as not kept (D3).
- **Arbitrary extra text on quiz pages.** A quiz keeps one context label (D2). A status
  line, a second paragraph or a hint on a quiz page is listed as not kept. Authors put
  such text on a content page, where D1 keeps it.
- **Edits to compiled reader files** (`assets/interface_translations/`, runtime bundles).
  The agent guide forbids them and export replaces them. They are neither kept nor
  listed: an older export's shipped wording differs from today's, so a comparison would
  report untouched books as edited.
- **Quiz design.** Borders, spacing and typography of a quiz belong to SPEC-0030
  (#1050). This spec only adds a text slot; see D2's coordination note.
- **Grading keys and translated answers** (`<sectionId>_ans_<key>`, `window.correctAnswers`)
  belong to #1049. This spec does not change how `_ans_` ids are kept.
- **Page framing and reader settings** (theme, navigation, icon size) belong to #1051.
- **Step-by-step activity feedback** (`StepFeedback`,
  `packages/types/src/editable-activity.ts:45-53`) has no catalog id and is not
  translated in Studio at all. Making it translatable is separate work.
- **Narration of kept text.** Kept strings arrive without audio, exactly like any new
  text. The Speech stage shows them as missing and makes them on its next run.
- **The fidelity suite.** That is SPEC-0029 (#1308). This spec supplies the content of
  its `#1054` fixture and turns those markers green (AC-17).

## Proposed design

### Options considered

| Option | Cost | Verdict |
|---|---|---|
| **A — Pass the stored source catalog through to export.** Export writes every stored source-catalog id and its translations. | ~40 lines, 1 file | Rejected. It brings back C6's stale and deleted companions, writes text for quiz elements that no longer exist (C3), and a stored copy could undo a Studio edit. Fails G4. |
| **B — Fix each cause where it happens.** One currency rule keyed on the base id (C1, C2, C6), a context-label field on the quiz (C3), a list of what can't be kept (C5), and reader wording only if 5B needs it (C4). | PRs 1–3: ~550–650 lines with tests, ~18 files, one optional schema field. PR 4 (D4, conditional): ~200 lines and one new node kind | **Chosen.** Every kept string has an owner entity, so versioning, Studio edits and staleness work as they already do. |
| **C — Keep the imported quiz and page HTML as-is.** | Overlaps SPEC-0030 and #1051 | Rejected. Brings back stale questions and answers, and its text never reaches the catalogs. |

The estimate for B comes from reading the code, not a prototype. Per PR: PR 1 ~200,
PR 2 ~180, PR 3 ~220, PR 4 ~200 lines, tests included.

### Decisions to ratify

- **D1 — One currency rule for every companion, keyed on the base id (C1, C2).** A
  companion is a translation of a source id, an Easy Read text `<id>_easy_read`, or a
  translation of that Easy Read text. Its **base** is the source text `<id>`, never the
  companion's own key. With `frozen.textFingerprints` in the export:
  - Base **unchanged** since export: the companion is kept.
  - Base **changed**: kept only if the companion itself was edited after export (today's
    rule).
  - Base **added** after export (no baseline entry): kept. It was written for this text,
    never for an older version.
  - Base **gone** from the recovered catalog: not kept.

  Without the baseline (older exports), behaviour is unchanged: every companion whose
  base is in the recovered catalog is kept (`speech.ts:86`). A test pins it (AC-6).

  One function implements the rule. Translations (`seedImportedAdtProject.ts`), Easy
  Read (`seed/easy-read.ts`), the stored source catalog (D5) and the import preview's
  Easy Read count (`recoverableEasyReadIds`, `apps/api/src/services/adt-import/easy-read.ts:5`,
  used at `preview.ts:194-227`) all call it, so none of them can disagree.
- **D2 — A quiz has an optional context label (C3).**
  - `Quiz` gains `context: z.string().optional()`. Its catalog id is `<quizId>_ctx`, a new
    reserved suffix next to the question and answer keys described in
    `docs/QUIZ_IDENTITY.md`.
  - **Recovery** takes the label only from an element with exactly
    `data-id="<quizId>_ctx"` inside the quiz section, outside every answer, with no
    `role="status"`, `role="alert"` or `aria-live`. Its texts are read under that same id,
    so nothing is renamed, and its translations follow D1. Any other text on the quiz
    page, including a live region before the question, is listed under D3 as
    `quiz-extra-text`.
  - The agent guide (`assets/AGENTS.md.liquid`) and the repair request gain one line:
    a quiz may carry one context label, with `data-id="<quizId>_ctx"`, above its question.
  - **Export.** `renderQuizHtml` writes `<p class="quiz-context" data-id="<quizId>_ctx">`
    in the quiz header before the question, only when `context` is set.
    `buildQuizEntries` (`text-catalog.ts:303`) emits the entry (group `quizzes`, role
    `context`), so translation, speech and staleness handle it like the question.
  - **Studio.** The Quizzes stage shows the label above the question and edits it as one
    optional text field. Clearing it removes the element and its entries on the next
    export. A Studio edit saves a new quiz version, so it wins over the import.
    Regenerating a quiz with AI replaces it without a label, like any other quiz text.
  - **SPEC-0030 coordination.** SPEC-0030's D4 rule 1 ("no text outside the slots")
    would refuse a quiz design containing a label, and its Non-goals leave the label to
    this spec. This spec asks SPEC-0030 to add `[data-id="<quizId>_ctx"]` as an optional
    slot (Open question 2).
- **D3 — What can't be kept is listed, not dropped silently (C5, G3).**
  `POST /books/preview-import` gains `notKept: Array<{ id, languages, reason }>`.
  - A string is listed when the archive's `texts.json` has text for it in some language
    and, after import, **no Studio entity owns it**, and it isn't a companion dropped as
    stale or deleted (G4, D1). Stale and deleted companions are the intended outcome and
    the review already says what is regenerated.
  - `reason` is `easy-read-not-supported` (Easy Read for an element Studio makes none
    for), `quiz-extra-text` (quiz-page text other than the question, answers,
    explanations and the D2 label), or `not-in-book` (any other key, including reader
    wording while D4 isn't in place).
  - `_ans_` ids are never listed here; #1049 owns them.
  - The import review shows one non-blocking "Not kept" notice with the count and an
    expandable list of ids grouped by reason. It never blocks the import.
  - The import stores the same list in its revision record
    (`.adt-imports/<revision>/import.json`), so it can be inspected after import
    (principle 4).
- **D4 — Reader wording, conditional on Open question 1 (C4, G6).** Implemented only if
  the 5B bundle carries localized feedback as reader wording keys in `texts.json`.
  Otherwise those keys stay on D3's list and this decision is dropped by amendment.
  - **What counts.** A key in a language's `texts.json` that is a key of Studio's shipped
    interface catalog (`assets/adt/interface_translations/en/…json`) and whose value
    differs from Studio's shipped value for that language, resolved with the same
    language fallback as export (`es-MX` → `es`, `web.ts:1228-1231`). Only `texts.json` is
    read (Non-goals).
  - **Stored.** One `reader-text-overrides` node per language (item id = language),
    `{ entries: Array<{ key, text }>, source: { revisionId } }`, defined in `@adt/types`.
    It is authored content: stage runs, invalidation and projection replays never clear
    it (invariant 11 gains it).
  - **Exported.** Added to that language's `texts.json` after the catalog entries, so
    fingerprints and the offline preloader include them (G5). They never replace a
    catalog id. They are not recorded as translation or Easy Read output in the manifest
    bookkeeping (`web.ts:935`). A key that has left Studio's interface set is not
    exported, and the Language stage marks it as no longer used.
  - **Studio.** The import review shows "Reader wording kept: N strings in L languages".
    The Language stage lists them read-only with a "Use Studio's wording" action, which
    saves an empty version; restoring the earlier version brings them back.
- **D5 — Stored nodes only hold current companions (C2, C6).** At import, the stored
  source catalog and each stored translation node keep a companion only if D1 keeps it.
  The stored source catalog also drops the ids D3 lists. Ids the catalog keeps for
  legacy books (unattributed ids that aren't companions or listed by D3) and `_ans_` ids
  are unchanged.
- **D6 — Studio's current content wins.** A Studio edit of a base text marks its kept
  translations and Easy Read for update, exactly like a companion recovered today. A
  Studio edit of the label or wording saves a new version that later imports and
  replays don't replace.
- **D7 — Existing imported books.** `ADT_IMPORT_PROJECTION_VERSION` goes from 6 to 7
  (`apps/api/src/services/adt-import/projection.ts:43`). At startup,
  `upgradeImportedAdtProjects` replays an imported book from its stored source archive
  only if it is unchanged since its last projection (`projection.ts:166-178`). For that
  replay to add the kept strings, `seedImportedEasyRead` must stop returning early when
  an `easy-read` node exists (`seed/easy-read.ts:25`) **if** that node is still the
  projected version. It then writes a new version. A node the user changed is left
  alone, as today. A book changed since its projection isn't replayed; re-importing its
  archive recovers the strings.

## Impact map

- **Packages and files (expected):**
  - `apps/api/src/services/adt-import/`: `speech.ts` (the D1 rule), `easy-read.ts`,
    `seed/seedImportedAdtProject.ts`, `seed/easy-read.ts`, `catalog.ts`, `quiz.ts`,
    `preview.ts` (`notKept`), `project-import.ts` (revision record), `projection.ts` (version 7),
    `repair-guide.ts` (label line), and their tests. PR 4 adds `reader-wording.ts`.
  - `packages/pipeline/src/`: `adt-round-trip/quiz.ts` (label recovery),
    `text-catalog.ts` (`<quizId>_ctx`), `packaging/web.ts` (quiz header; PR 4: wording
    into `texts.json`).
  - `packages/types/src/`: `quiz.ts` (`context`), the ADT import preview type
    (`notKept`); PR 4: `reader-text-overrides.ts`.
  - `apps/studio/`: the import review notice, the Quizzes stage field, the `.po`
    catalogs for all five locales; PR 4: the Language stage list.
  - Docs: `docs/QUIZ_IDENTITY.md` (`_ctx`), `assets/AGENTS.md.liquid` (label line); PR 4:
    `docs/ARCHITECTURE.md#book-directory-structure` and `docs/INVARIANTS.md` row 11.
- **Invariants:**
  - Entity versioning: every kept string lives in a versioned node, and every change
    appends a version (including D7's Easy Read write).
  - Stable identifiers: `<quizId>_ctx` is a new reserved suffix. No id is renamed.
  - Staleness: unchanged. Kept strings follow SPEC-0001 like other recovered output.
  - Layer rule: no change; Studio reads everything through the API.
- **Schema / migration:** `Quiz.context` is optional, so old data parses. PR 4 adds one
  node kind. No data migration beyond D7's replay.
- **Concurrent work:**
  - **SPEC-0030 (#1050)** — needs the `_ctx` slot (Open question 2). Both edit
    `renderQuizHtml` and `adt-round-trip/quiz.ts`; whichever lands second rebases.
  - **#1049** — touches `adt-round-trip/quiz.ts` and `_ans_` ids. This spec leaves `_ans_`
    alone and only adds a function to `quiz.ts`.
  - **#1051** — reader settings and page shell. D4 is wording, not settings.
  - **SPEC-0029 (#1308)** — its "Reading page with an Easy Read companion and localized
    feedback" fixture must use the shapes in this spec's test fixture, or its `it.fails`
    may already pass today (an unchanged Easy Read round-trips; reproduction step 1).
    Open question 3.
  - **SPEC-0026 (#1244)** — also adds an import-review notice; both use the review's
    existing non-blocking style.

## Acceptance criteria

- [ ] AC-1: A source text added after export, with its translation, keeps that
      translation after import and export (`es-MX` `pg002_n0004` in the reproduction).
- [ ] AC-2: The Easy Read text of a source text added after export, and its translation,
      are kept after import and export.
- [ ] AC-3: Easy Read wording whose base text is unchanged since export survives import
      and export in every language. Regression pin.
- [ ] AC-4: When a base text changed after export and a companion didn't, that companion
      is not recovered in any language and is absent from the stored source catalog and
      every stored translation node.
- [ ] AC-5: A deleted element's companions and audio are not recovered and are absent
      from every stored node.
- [ ] AC-6: An export without `frozen.textFingerprints` still keeps every companion whose
      base is in the recovered catalog. Regression pin.
- [ ] AC-7: A base text edited together with its Easy Read keeps that Easy Read. The same
      Easy Read's translation, not edited, is not recovered.
- [ ] AC-8: The import preview's Easy Read counts match what the import stores.
- [ ] AC-9: A quiz context label with `data-id="<quizId>_ctx"` survives import and
      export: the exported quiz page shows it above the question, and `texts.json` has
      `<quizId>_ctx` in every language the archive had it in.
- [ ] AC-10: A label translation whose English label changed after export, and which was
      not edited, is not recovered.
- [ ] AC-11: A live region or any other extra text on a quiz page is never taken as the
      label; it is listed as `quiz-extra-text`.
- [ ] AC-12: Editing the label in Studio exports the edit and marks its translations for
      update. Clearing it removes the element and every `<quizId>_ctx` entry from the
      next export.
- [ ] AC-13: Every string D3 covers appears in the preview's `notKept` with its id,
      languages and reason, in the import review, and in the revision's `import.json`.
      Stale and deleted companions and `_ans_` ids don't appear.
- [ ] AC-14: In every export, every `texts.json` key has an entry in
      `frozen.textFingerprints` for that language, the offline preloader's inlined
      `texts.json` equals the file, every `*_easy_read` key's base key is in the same
      `texts.json`, and no `audios.json` or `speech_texts.json` key is missing from
      `texts.json` (authored element audio excepted).
- [ ] AC-15: An untouched Studio export, imported and exported again, has the same
      `texts.json` in every language, key for key and value for value.
- [ ] AC-16: An imported book unchanged since its projection gains the kept strings,
      including Easy Read, at startup after the projection bump, as new versions. A book
      changed since then is not replayed.
- [ ] AC-17: SPEC-0029's `#1054` expected failures pass, and their `it.fails` markers are
      removed.
- [ ] AC-18: Every new Studio string is translated in `en`, `pt-BR`, `es`, `fr` and `sq`.
- [ ] AC-19 (D4 only): Reader wording set per language in `texts.json` survives import
      and export in that language and never replaces a catalog id's text. "Use Studio's
      wording" removes it from the next export; restoring the earlier version brings it
      back.

## Test plan

The reproduction's edits become one generated fixture,
`makeBundleWithAddedCatalogStrings()` in `apps/api/src/services/adt-import/__tests__/fixtures.ts`:
a two-language export built by code (invented text, the existing one-pixel PNG), with
`frozen.textFingerprints` pinned before the edits by `exportedThenEdited`. No archive is
checked in. The same fixture shapes are offered to SPEC-0029 (Open question 3).

| AC | Level | Test file | Test title |
|----|-------|-----------|------------|
| AC-1 | API integration | `apps/api/src/services/adt-import/__tests__/reexport.integration.test.ts` | `AC-1: keeps the translation of text added after export` |
| AC-2 | API integration | `reexport.integration.test.ts` | `AC-2: keeps the Easy Read of text added after export and its translation` |
| AC-3 | API integration | `reexport.integration.test.ts` | `AC-3: keeps Easy Read whose base text is unchanged` |
| AC-4 | unit + API integration | `__tests__/catalog.test.ts`, `__tests__/seed.test.ts` | `AC-4: does not recover or store a companion of changed text` |
| AC-5 | unit | `__tests__/seed.test.ts` | `AC-5: does not recover or store companions of a deleted element` |
| AC-6 | unit | `__tests__/seed.test.ts` | `AC-6: keeps companions in an export without per-entry fingerprints` |
| AC-7 | API integration | `reexport.integration.test.ts` | `AC-7: keeps Easy Read edited with its base text, not its stale translation` |
| AC-8 | unit | `__tests__/feature-recovery.test.ts` | `AC-8: preview Easy Read counts match the import` |
| AC-9 | unit + API integration | `packages/pipeline/src/adt-round-trip/quiz.test.ts` (new), `reexport.integration.test.ts` | `AC-9: keeps a quiz context label in every language` |
| AC-10 | unit | `quiz.test.ts` (new) | `AC-10: does not recover a stale label translation` |
| AC-11 | unit | `quiz.test.ts` (new) | `AC-11: never takes a live region or extra text as the label` |
| AC-12 | API route | `apps/api/src/routes/quizzes.test.ts` | `AC-12: exports an edited or cleared quiz context label` |
| AC-13 | unit + component | `__tests__/catalog-strings.test.ts` (new), `apps/studio/src/components/import/ImportReview/ImportReview.not-kept.test.tsx` (new) | `AC-13: lists strings the import does not keep` |
| AC-14 | API integration | `reexport.integration.test.ts` | `AC-14: keeps catalogs, fingerprints, audio maps and preloader consistent` |
| AC-15 | API integration | `reexport.integration.test.ts` | `AC-15: an untouched export round-trips with the same texts` |
| AC-16 | unit | `__tests__/projection-resume.test.ts` | `AC-16: replays an unchanged imported book after the projection bump` |
| AC-17 | fidelity (Chromium) | SPEC-0029's suite | the `#1054` probes, markers removed |
| AC-18 | CI | `i18n` job | — |
| AC-19 | unit + API integration | `packages/pipeline/src/packaging/web.reader-wording.test.ts` (new), `reexport.integration.test.ts` | `AC-19: keeps reader wording per language without replacing catalog text` |

## Rollout

Up to four PRs, each revertable on its own, in this order. PR 1 ships value alone.

1. **One currency rule, clean stored nodes, replay** (D1, D5, D7): AC-1–AC-8,
   AC-14–AC-16. API only, no UI.
2. **Not-kept list** (D3): AC-13, AC-18 for its strings. Preview type, import review
   notice, revision record.
3. **Quiz context label** (D2): AC-9–AC-12. Types, recovery, packager, catalog, Quizzes
   stage, agent guide line. Coordinated with SPEC-0030 (Open question 2).
4. **Reader wording** (D4), only if Open question 1 calls for it: AC-19.

AC-17 closes with the last PR its probes depend on. Reverting a PR leaves stored nodes in
place. An older build ignores `Quiz.context` and `reader-text-overrides`, so their
strings drop out of the export again, as today, and nothing else breaks. Reverting PR 1
after D7's replay leaves the replayed versions in history; they remain valid data.

## Open questions

1. **What markup does the 5B repaired bundle use?** Blocking for D4 only. Owner:
   @Eliezir, before approval of this spec. Check the 5B bundle's quiz pages, activity
   feedback and `texts.json` keys against D1, D2 and D4. Default: D4 is dropped by
   amendment and reader wording keys stay on D3's list; D1–D3 proceed.
2. **SPEC-0030 slot for the label.** Owner: @Eliezir (owns both specs), by 2026-12-10.
   Default: SPEC-0030 adds `[data-id="<quizId>_ctx"]` as an optional slot in its D2 and
   exempts it from its D4 rule 1.
3. **SPEC-0029's `#1054` fixture.** Owner: SPEC-0029's author, by 2026-12-12. Default:
   the fixture adds a paragraph after export with its translation and Easy Read, and a
   quiz context label, matching `makeBundleWithAddedCatalogStrings()`.
4. **Quiz-page status lines.** The agent guide tells agents to put feedback in a
   `role="status"` element (`assets/AGENTS.md.liquid:69`). Should a quiz keep one such
   line, as it keeps a label? Owner: Elias (product), by 2026-12-12. Default: no. It is
   listed under D3, and the guide gains "on a quiz page, use the explanations; put other
   feedback on a content page".
5. **Easy Read for quiz questions.** The reader already swaps Easy Read into a quiz
   question when the catalog has one. Should Studio make Easy Read for quizzes? Owner:
   Elias (product), by 2026-12-12. Default: not in this spec (Non-goals); a separate
   issue if wanted.

## Review record

An independent agent reviewed the first draft against the issue, the code and the
reproduction data (2026-12-05). Each finding and what was done:

| # | Finding | Outcome |
|---|---|---|
| 1 | D2's "one element before the question" rule would take the `role="status"` line `qz002_fb` as qz002's label | **Fixed.** Only `data-id="<quizId>_ctx"`, never a live region (D2, AC-11) |
| 2 | No stale rule for the label's translations | **Fixed.** Follows D1 (AC-10) |
| 3 | Replay can't add Easy Read: `seedImportedEasyRead` returns early when a node exists | **Fixed.** D7 writes a new version when the node is still the projected one (AC-16) |
| 4 | Stale and deleted companions are also in the stored translation node; the check uses the companion's own id | **Fixed.** New cause C2; D1 keys on the base id; D5 covers translation nodes (AC-4, AC-5) |
| 5 | Reading `assets/interface_translations` goes against the guide and misreads older exports | **Fixed.** D4 reads `texts.json` only; that edit is a non-goal and the Problem says it breaks the guide |
| 6 | "Feedback" rests on invented markup; the guide's `role="status"` rule meets D2's refusal | **Fixed.** Open question 1 is blocking for D4, D4 is conditional, Open question 4 records the status-line choice, and C1 now names feedback as page text |
| 7 | "Non-catalog key" undefined; skipping a retired key is a silent drop; manifest bookkeeping; D4 heavy | **Fixed** (D3 defines "no entity owns it"; D4 says where overrides go and marks retired keys). The weight concern is handled by making D4 conditional |
| 8 | Wrong anchors (`seed/easy-read.ts`, `text-catalog.ts`, `renderQuizHtml`, `projection.ts`, SPEC-0030 rule number) | **Fixed** |
| 9 | Preview Easy Read count is a third copy of the rule; impact map lists `presentation.ts` and misses `easy-read.ts` | **Fixed** (D1, AC-8, impact map) |
| 10 | AC-14 (now AC-17) may already pass; missing ACs for the revision record and for exports without fingerprints | **Fixed** (Open question 3, AC-13, AC-6) |
| 11 | Wrong-loss counts inconsistent | **Fixed.** 5 English and 6 `es-MX`, with the ids listed |
| 12 | Say AI regeneration drops the label | **Fixed** (D2) |
