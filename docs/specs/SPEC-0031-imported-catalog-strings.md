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
updated: 2026-12-06
---

## Problem (with evidence)

An imported ADT can lose text on its next export. Easy Read wording, the label above a
quiz question and localized feedback come back missing, in the source language, or as
the reader's built-in wording. Nothing in Studio says so.

**Found on the 5B pilot book** (#1054, from the #803 round trip). The ADT Agent repaired
the bundle, it was imported, and the re-export dropped Easy Read companions, quiz context
labels and localized activity feedback from the exported catalogs. A page could look
right in the source language and still have lost its alternative wording. The 5B bundle
was not available for this spec, so the reproduction below uses invented markup of the
same kinds.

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
| New paragraph `pg002_n0004` with its `es-MX` text and an Easy Read text | `es-MX` text and both Easy Read texts lost. The Spanish page shows English (shots `page2-text-*`) | **No** |
| Context label `qz001_ctx` added above a quiz question, both languages | Element removed from the quiz page, both entries lost (shots `quiz-header-*`) | **No** |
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

**Also visible in the shots, out of scope:** page 2's text area goes from cream to white
and the quiz header from light blue to navy. Both come from Studio's page shell and quiz
template: the `#content` wrapper's inline `background-color` and layout classes, and the
quiz theme, are generated by Studio and not kept by the import. That is page framing
(#1051, SPEC-0032) and quiz design (#1050, SPEC-0030), not catalog text.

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

### How the issue's criteria are met

| #1054 criterion | Met by this spec? |
|---|---|
| Active context labels and feedback remain localized in both languages | **Partly.** Quiz context labels: yes (D2). Feedback written as page text, including activity pages: yes (D1). Feedback written as a status line on a quiz page: **no**, it is listed as not kept (Open question 2's default). Feedback set as reader wording (`multiple-choice-correct-answer` and similar keys): **no**, listed as not kept and moved to a follow-up issue (D4) |
| Easy Read wording survives when its base text is unchanged | Yes, for every element Studio makes Easy Read for (D1). Easy Read for quiz text, headings and images is listed as not kept (D3) |
| Changed or deleted content does not recover stale companions | Yes, in every stored node (D1, D5) |
| Exported catalogs, manifest bookkeeping and offline payloads remain consistent | Yes (AC-14) |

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
- **Reader wording** (feedback such as "Correct!" set per language through reader
  interface keys in `texts.json`). Moved to a follow-up issue (D4). Until then such keys
  are listed as not kept.
- **The fidelity suite.** That is SPEC-0029 (#1308). This spec supplies the content of
  its `#1054` fixture and turns those markers green (AC-17).

## Proposed design

### Options considered

| Option | Cost | Verdict |
|---|---|---|
| **A — Pass the stored source catalog through to export.** Export writes every stored source-catalog id and its translations. | ~40 lines, 1 file | Rejected. It brings back C6's stale and deleted companions, writes text for quiz elements that no longer exist (C3), and a stored copy could undo a Studio edit. Fails G4. |
| **B — Fix each cause where it happens.** One currency rule keyed on the base id (C1, C2, C6), a context-label field on the quiz (C3), and a list of what can't be kept (C4, C5). | ~550–650 lines with tests, ~18 files, one optional schema field, 3 PRs | **Chosen.** Every kept string has an owner entity, so versioning, Studio edits and staleness work as they already do. |
| **C — Keep the imported quiz and page HTML as-is.** | Overlaps SPEC-0030 and #1051 | Rejected. Brings back stale questions and answers, and its text never reaches the catalogs. |

The estimate for B came from reading the code; the implementation branch
(`fix/1054-easy-read-strings`) is the check on it.

### Decisions to ratify

- **D1 — One currency rule for every companion, keyed on its base (C1, C2).** A
  companion is a translation of a source id, an Easy Read text `<id>_easy_read`, or a
  translation of that Easy Read text. Its **base** is the text it was made from: the same
  id in the source language for a translation, and the source text `<id>` for an Easy
  Read text. So a translated Easy Read's base is the source Easy Read, whose own base is
  `<id>`: a companion is current only if its base is current too. With
  `frozen.textFingerprints` in the export:
  - Base **unchanged** since export: the companion is kept.
  - Base **changed**: kept only if the companion itself was edited or added after export.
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
  - **Split with SPEC-0030 (#1050).** This spec owns the label itself: the `context`
    field, its `<quizId>_ctx` catalog text, and rendering it in `renderQuizHtml`.
    SPEC-0030 owns the design around it: it adds an optional `context` slot to its slot
    list and checks, so a kept quiz design can style the label. Where SPEC-0030 renders a
    kept design, it fills that slot from the same field.
- **D3 — What can't be kept is listed, not dropped silently (C4, C5, G3).**
  `POST /books/preview-import` gains `notKept: Array<{ id, languages, reason }>`.
  - **One function decides ownership.** `planImportedCatalogStrings` (new,
    `apps/api/src/services/adt-import/catalog-strings.ts`) takes the bundle and returns
    the D1 rule, the cleaned source catalog (D5) and `notKept`. The preview and the
    import both call it; neither keeps its own copy of the "no Studio entity owns it"
    logic, so the list the preview shows is the list the import stores (AC-20).
  - A string is listed when the archive's `texts.json` has text for it in some language
    and, after import, **no Studio entity owns it**, and it isn't a companion dropped as
    stale or deleted (G4, D1). Stale and deleted companions are the intended outcome and
    the review already says what is regenerated.
  - `reason` is `easy-read-not-supported` (Easy Read for an element Studio makes none
    for), `quiz-extra-text` (quiz-page text other than the question, answers,
    explanations and the D2 label), or `not-in-book` (any other key, including reader
    wording; see D4).
  - `_ans_` ids are never listed here; #1049 owns them.
  - The import review shows one non-blocking "Not kept" notice with the count and an
    expandable list of ids grouped by reason. It never blocks the import.
  - The import stores the same list in its revision record
    (`.adt-imports/<revision>/import.json`), so it can be inspected after import
    (principle 4).
- **D4 — Reader wording moves to a follow-up issue.** Keys such as
  `multiple-choice-correct-answer` that an imported `texts.json` sets per language are
  listed as not kept (`not-in-book`) and are not exported. Keeping them needs a new
  stored entity and a check against the 5B bundle, which isn't available. The follow-up
  issue is drafted in this spec's report and not filed yet.
- **D5 — Stored nodes only hold current companions (C2, C6).** At import, the stored
  source catalog and each stored translation node keep a companion only if D1 keeps it.
  The stored source catalog also drops the ids D3 lists. `_ans_` ids are unchanged.
- **D6 — Studio's current content wins.** A Studio edit of a base text marks its kept
  translations and Easy Read for update, exactly like a companion recovered today. A
  Studio edit of the label saves a new version that later imports and
  replays don't replace.
- **D7 — Existing imported books.** `ADT_IMPORT_PROJECTION_VERSION` goes from 6 to 7
  (`apps/api/src/services/adt-import/projection.ts:43`). At startup,
  `upgradeImportedAdtProjects` replays an imported book from its stored source archive
  only if its storyboard is unchanged since its last projection
  (`projection.ts:166-178`). The replay doesn't rewrite the nodes this spec changes
  (source catalog, translations, Easy Read, quizzes) today. On this replay each of them
  is rewritten, as a new version, **only if its latest version is still the one the
  import wrote** (version 1). A node the user or a pipeline run has changed is left
  alone. A book whose storyboard changed isn't replayed; re-importing its archive
  recovers the strings.

## Impact map

- **Packages and files (expected):**
  - `apps/api/src/services/adt-import/`: `speech.ts` (the D1 rule), `easy-read.ts`,
    `seed/seedImportedAdtProject.ts`, `seed/easy-read.ts`, `catalog.ts`, `quiz.ts`,
    `preview.ts` (`notKept`), `project-import.ts` (revision record), `projection.ts` (version 7),
    `repair-guide.ts` (label line), new `catalog-strings.ts`, and their tests.
  - `packages/pipeline/src/`: `adt-round-trip/quiz.ts` (label recovery),
    `text-catalog.ts` (`<quizId>_ctx`), `packaging/web.ts` (quiz header).
  - `packages/types/src/`: `quiz.ts` (`context`), the ADT import preview type
    (`notKept`).
  - `apps/studio/`: the import review notice, the Quizzes stage field, the `.po`
    catalogs for all five locales.
  - Docs: `docs/QUIZ_IDENTITY.md` (`_ctx`), `assets/AGENTS.md.liquid` (label line).
- **Invariants:**
  - Entity versioning: every kept string lives in a versioned node, and every change
    appends a version (including D7's Easy Read write).
  - Stable identifiers: `<quizId>_ctx` is a new reserved suffix. No id is renamed.
  - Staleness: unchanged. Kept strings follow SPEC-0001 like other recovered output.
  - Layer rule: no change; Studio reads everything through the API.
- **Schema / migration:** `Quiz.context` is optional, so old data parses. No data
  migration beyond D7's replay.
- **Concurrent work:**
  - **SPEC-0030 (#1050)** — adds the optional `context` slot (D2). Both edit
    `renderQuizHtml` and `adt-round-trip/quiz.ts`; whichever lands second rebases.
  - **#1049 (SPEC-0034)** — touches `adt-round-trip/quiz.ts` and `_ans_` ids. This spec leaves `_ans_`
    alone and only adds a function to `quiz.ts`.
  - **SPEC-0032 (#1051)** — reader settings and page shell, including the background
    change visible in the shots.
  - **SPEC-0029 (#1308)** — its "Reading page with an Easy Read companion and localized
    feedback" fixture must use the shapes in this spec's test fixture, or its `it.fails`
    may already pass today (an unchanged Easy Read round-trips; reproduction step 1).
    Open question 1.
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
- [ ] AC-19: Reader wording keys in an imported `texts.json` are listed as `not-in-book`
      and are not in the export.
- [ ] AC-20: The preview's `notKept` list equals the list the import stores in
      `import.json` for the same archive, entry for entry.

## Test plan

The reproduction's edits become one generated fixture,
`makeBundleWithAddedCatalogStrings()` in `apps/api/src/services/adt-import/__tests__/fixtures.ts`:
a two-language export built by code (invented text, the existing one-pixel PNG), with
`frozen.textFingerprints` pinned before the edits by `exportedThenEdited`. No archive is
checked in. The same fixture shapes are offered to SPEC-0029 (Open question 1).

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
| AC-19 | unit | `__tests__/catalog-strings.test.ts` (new) | `AC-19: lists reader wording keys as not kept` |
| AC-20 | API integration | `__tests__/catalog-strings.test.ts` (new) | `AC-20: the preview's not-kept list equals the import's record` |

## Rollout

Three PRs, each revertable on its own, in this order. PR 1 ships value alone.

1. **One currency rule, clean stored nodes, replay** (D1, D5, D7): AC-1–AC-8,
   AC-14–AC-16. API only, no UI.
2. **Not-kept list** (D3, D4): AC-13, AC-18 for its strings, AC-19, AC-20. Preview type, import review
   notice, revision record.
3. **Quiz context label** (D2): AC-9–AC-12. Types, recovery, packager, catalog, Quizzes
   stage, agent guide line. Coordinated with SPEC-0030 (D2).

AC-17 closes with the last PR its probes depend on. Reverting a PR leaves stored nodes in
place. An older build ignores `Quiz.context`, so the label drops out of the export again, as today, and nothing else breaks. Reverting PR 1
after D7's replay leaves the replayed versions in history; they remain valid data.

## Open questions

None blocks approval. Each has an owner, a date and a default.

1. **SPEC-0029's `#1054` fixture.** Owner: SPEC-0029's author, by 2026-12-12. Default:
   the fixture adds a paragraph after export with its translation and Easy Read, and a
   quiz context label, matching `makeBundleWithAddedCatalogStrings()`.
2. **Quiz-page status lines.** The agent guide tells agents to put feedback in a
   `role="status"` element (`assets/AGENTS.md.liquid:69`). Should a quiz keep one such
   line, as it keeps a label? Owner: Elias (product), by 2026-12-12. **Default: no. A
   status line on a quiz page is dropped from the export and listed as not kept**, and
   the guide gains "on a quiz page, use the explanations; put other feedback on a
   content page". This is one reason the issue's first criterion is only partly met.
3. **Easy Read for quiz questions.** The reader already swaps Easy Read into a quiz
   question when the catalog has one. Should Studio make Easy Read for quizzes? Owner:
   Elias (product), by 2026-12-12. Default: not in this spec (Non-goals); a separate
   issue if wanted.

## Review record

An independent agent reviewed the first draft against the issue, the code and the
reproduction data (2026-12-05). Each finding and what was done:
Rows 5–7 and 10 refer to the first draft's D4 and open questions; the batch review
below moved D4 out and renumbered the open questions.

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

### Batch review (2026-12-06)

A second, independent review of the amended draft returned "needs changes".

| Finding | Outcome |
|---|---|
| Should-fix, D4 / old Open question 1: a blocking question can't stay in an approved spec, and the 5B bundle isn't available | **Fixed.** D4 moved to a follow-up issue (drafted in the report, not filed). The spec now says the issue's first criterion is only partly met, and Open question 2 says its default drops quiz-page status lines |
| Should-fix, D2: who owns the label slot | **Fixed.** This spec owns the field, the catalog text and `renderQuizHtml`; SPEC-0030 adds the optional `context` slot to its slot list and checks |
| Should-fix, D3: the preview must not keep its own copy of the ownership logic | **Fixed.** One function, `planImportedCatalogStrings`, used by both; AC-20 pins that the preview's list equals `import.json` |
| Nit: shot names and page 2's background | **Fixed.** Shot names match the files; the background change is explained as page-shell framing (#1051) |
| Spec number | **Kept as is.** SPEC-0031, matching the batch renumbering |
