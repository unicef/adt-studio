---
id: SPEC-0002
title: Manual-edit preservation for translation, quizzes, sectioning and TOC
status: approved
owner: "@ksokolovic"
approvers: ["@elasticsounds"]
issues: ["#736", "#144", "#1204"]
prs: ["#880"]
amendments: [{ issue: "#1204", status: draft, approvers: [] }]
adr: ""
created: 2026-09-21
updated: 2026-12-02
---

<!-- Drafted by an agent from #736, #144, SPEC-0001 and the codebase on 2026-09-21
     (develop at 7a8896528). Initially a proposal for owner review. Every original
     path:line anchor was opened and checked against that baseline.
     Revised 2026-09-28 for review areas 1–4: aligned with the revised SPEC-0001, Terms added,
     protection unit defined per entity, structural cases and source removal specified,
     keep / accept / replace actions defined per entity, save conflict policy, translation
     batching corrected, CLI path bounded, tests made end-to-end. -->

## Current scope checkpoint — 2026-12-02

The original contract remains **approved**, with its D1–D6 deferrals and release
qualifications. PR [#880](https://github.com/unicef/adt-studio/pull/880) merged on
2026-11-02; [#884](https://github.com/unicef/adt-studio/pull/884) merged on
2026-11-23. The pending-review/merge-order statements below are historical
requirements, not the current PR state or evidence that their order was followed.
SPEC-0003's approved ordinary Sectioning and publication rules now apply.

The [Storyboard amendment](#storyboard-rerun-amendment--draft-2026-12-02) is a
**draft proposal**, separately tracked in front matter and INDEX. The original
approver list does not approve it. It proposes the #144 residual now owned by
[#1204](https://github.com/unicef/adt-studio/issues/1204); no application behavior
or acceptance completion is delivered by this documentation change.

## Approval and follow-up — 2026-11-01

### SPEC-0003 amendment — independent approval pending

The owner-authorized SPEC-0003 contract refines ordinary Sectioning: retain **all**
existing pages, including AI-authored and empty records, and generate only missing
pages. Replacing any existing Sectioning requires explicit named version/receipt
consent and a scoped version-preserving Storyboard reset. This amends AC-8 below
and qualifies AC-15 for Sectioning; it does not broaden replacement in other
stages or change the six accepted deferrals. Prior SPEC-0002 approval does not
approve this amendment. Non-author human review remains required on SPEC-0003.

### Prior approval record

@elasticsounds explicitly approved this specification and the implementation in
PR #880 for merging within the agreed scope after the re-review of
`410fa436325807dab4384fe2604cd4a99192c2f4`. This records owner/product approval;
the same account authored the PR, so it does not supply the independent
non-author human approval required by the repository. Green CI on the merge
candidate and the existing **#884-before-#880** merge order remain required.

The reviewed implementation has no new blocking finding from that focused
re-review. F1–F4 are corrected in the exercised paths. The six previously accepted
deferrals and ratified legacy limits remain; approval does not mark them fixed or
certify a release. The [final evidence matrix](../verification/spec-0002-final-review-2026-11-02.md)
retains the private-book, platform and release boundaries, including the open
Mac launch and SCORM findings. Original acceptance checkboxes remain unchanged;
`approved` is not `implemented` or `verified`.

The owner authorized the following work for later, without making it an
additional condition for this approval:

| Follow-up | Issue |
|---|---|
| D1: same-page net-clean draft after Sectioning Revert | [#1039](https://github.com/unicef/adt-studio/issues/1039) |
| D2: quiz deletion bypasses an unresolved Save conflict | [#1040](https://github.com/unicef/adt-studio/issues/1040) |
| D3: saved-empty protected TOC Run silently skips | [#1041](https://github.com/unicef/adt-studio/issues/1041) |
| D4: identical AI-edit page-sectioning versions | [#1042](https://github.com/unicef/adt-studio/issues/1042) |
| D5: stale Save-error banner after Discard | [#1043](https://github.com/unicef/adt-studio/issues/1043) |
| D6: untranslated adjacent-page error | [#1044](https://github.com/unicef/adt-studio/issues/1044) |
| Optional preservation-scope and run-outcome explanations | [#1045](https://github.com/unicef/adt-studio/issues/1045) |
| Optional comparison of competing conflict values | [#1046](https://github.com/unicef/adt-studio/issues/1046) |
| Optional consolidation of guarded-editor session handling | [#1047](https://github.com/unicef/adt-studio/issues/1047) |
| Optional committed browser preservation regression suite | [#1048](https://github.com/unicef/adt-studio/issues/1048) |
| Selected-page/section regeneration, already tracked separately | [#619](https://github.com/unicef/adt-studio/issues/619) |

Earlier dated statements that approval or publication was pending describe their
historical checkpoints; this section supersedes their approval status without
changing their test results or limitations.

## Terms

- **Provenance** — who authored the *current content* of an entry. `"ai"` when a pipeline step wrote it, `"manual"` when a person saved it through an editor, absent when it was written before the field existed. Provenance decides whether an ordinary rerun may replace the entry. It says nothing about what the entry was made from.
- **Lineage** — what an entry was derived from: the shared data ID that links a translation, caption, easy-read entry or audio file to its source text or image, plus SPEC-0001's input signature, which records the exact inputs, prompt and settings used. Lineage decides whether an entry is up to date.
- Together: lineage says "this is out of date"; provenance says "replace it quietly, or keep it and ask". The codebase already uses "provenance" in both senses (`packages/types/src/image-captioning.ts:14` for authorship, `packages/types/src/reading-order.ts:9` for source identity); this spec uses it only in the first.

## Problem (with evidence)

> The diagnosis and code anchors in this section describe the original baseline,
> not the current stacked implementation. See the dated corrections and evidence
> for `a10d3fa0` plus this PR.

Three entity types keep a user's hand edits across a rerun of their stage; four do not. The seven share one storage model — every write is a new `node_data` version (`packages/storage/src/book-storage.ts:348`) — so the difference is entirely in whether the step reads the prior version back and merges.

### What "preserved" looks like today (the reference implementation)

- **Glossary.** `GlossaryItem.source: "ai" | "manual"` (`packages/types/src/glossary.ts:5`) plus `pruned` for AI terms the user removed (line 10). `mergeGeneratedGlossaryWithManualItems` (`packages/pipeline/src/glossary.ts:74`) keeps every manual item and drops regenerated matches of pruned ones; `regenerateGlossaryPreservingEdits` (line 352) reads the prior node (line 355) and merges (line 361); the step calls it at `apps/api/src/services/stage-runner.ts:2218`. The `"manual"` stamp is set by the client (`apps/studio/src/components/pipeline/stages/glossary/GlossaryView.tsx:282`, `AddGlossaryDialog.tsx:243`).
- **Captions.** `source: "ai" | "manual"` on `packages/types/src/image-captioning.ts:18`, documented at lines 14–15 as "preserved wholesale when captioning is re-run". `runCaptionsStep` reads the prior page node (`stage-runner.ts:2116`) and returns the prior entry when `prior?.source === "manual"` (line 2123). Stamp set by the client (`PageCaptions.tsx:144`, `:161`); badge at `CaptionCard.tsx:38` / `:110` ("Edited manually").
- **Speech.** `SpeechFileEntry.provider` is a free string (`packages/types/src/speech.ts:312`); the upload route writes `provider: "manual"` (`apps/api/src/routes/tts.ts:683`) and `canReuseSpeechEntry` (`stage-runner.ts:656`, check at line 682) reuses such entries on rerun.
- **TTS normalisation** (not in the issue lists, but a fourth working example): `CoreTtsGenerationMode` includes `"manual"` (`packages/types/src/core-tts.ts:12`); the merge keeps manual entries (`packages/pipeline/src/core-tts.ts:213`); badge at `CoreTtsSpeechEditor.tsx:29`.

### The four entity types with no provenance and a wholesale overwrite

| Entity | Schema (no provenance field) | User-edit path | What the step does on rerun |
|---|---|---|---|
| Translation | `TextCatalogEntry = { id, text }` — `packages/types/src/text-catalog.ts:3–6` | `PUT /books/:label/text-catalog-translation/:language` (`apps/api/src/routes/text-catalog.ts:151`) writes a new version of the whole language document (line 175); body schema is `{ id, text }` (line 26); Studio sends the full entry list (`LanguageView.tsx:761`) | `runTranslateStep` never reads the prior translation node: it translates every entry (`stage-runner.ts:2546`, `:2606`) and writes one new version per language (line 2634) |
| Quizzes | `Quiz` has a stable `quizId` (`packages/types/src/quiz.ts:26`, `:35`) and no provenance | `PUT /books/:label/quizzes` (`apps/api/src/routes/quizzes.ts:122`) → `saveQuizOutput(…, "edit")` (line 137), which keeps ids | `runQuizzesStep` → `saveQuizOutput(…, "replace")` (`stage-runner.ts:1918`), which strips every id (`packages/pipeline/src/quiz-ids.ts:91`) and writes a new version (line 105). `docs/QUIZ_IDENTITY.md`: "Generate-one replacement and full-stage regeneration create new quizzes with fresh IDs." |
| Sectioning | `PageSectioningSection` has `sectionId`, `isPruned`, no provenance (`packages/types/src/page-sectioning.ts:162`) | `PUT …/pages/:pageId/sectioning` (`apps/api/src/routes/pages.ts:1518`) and the structural ops — ai-edit (`:1989`), clone (`:2179`), split (`:2297`), merge (`:2484`), cross-page merge (`:2651`), delete (`:2813`) — all end in `saveStoryboardNode` (line 682) → `putNodeData` (line 690) | `runSectioningStep` writes each page straight from the model result (`stage-runner.ts:1479`, `:1491`, translated variant `:1508`) without reading the prior page node |
| TOC | `TocEntry = { id, title, sectionId, href, chapterId, level }` (`packages/types/src/toc.ts:3–10`) | `PUT /books/:label/toc` (`apps/api/src/routes/toc.ts:71`) → `putNodeData` (line 90); the editor lets the user insert entries and change title/level (`TocView.tsx:285`, save at `:189`) | `runTocStep` → `generateToc` (`stage-runner.ts:2309`; `packages/pipeline/src/toc-generation.ts:155`) → `putNodeData` (line 2315). The only prior-node read in `toc-generation.ts` is `web-rendering` (line 87) |

Easy-read is named in #736's title but is not in the companion's list of four. The published SPEC-0001 prerequisite now provides its guarded save, server-owned authorship and preservation; further ownership/coverage remains tracked by #736 (see Scope decisions and follow-up).

### The pre-run clear makes even the "preserved" three conditional

`makeBeforeRun` (`apps/api/src/routes/stages.ts:164`) runs before every stage run started through the API (`:268`, `:288`) and deletes every version of the nodes returned by `getStageRerunClearNodes` (line 192 → `clearNodesByType`, line 194; `DELETE FROM node_data` / `node_current` at `packages/storage/src/book-storage.ts:85–86`). The only exemptions are `STAGES_PRESERVING_OWN_OUTPUT = ["glossary", "quizzes"]` (`packages/types/src/pipeline-effects.ts:217`) plus `core-tts-catalog` (line 238) and `tts` (line 257) when their stage is inside the run range.

Evaluated on `develop` at 7a8896528 with the built `@adt/types` (Studio's "Re-run" sends `fromStage === toStage`, e.g. `CaptionsLandingPage.tsx:77`):

| Rerun | Nodes deleted before the step runs |
|---|---|
| captions → captions | `image-captioning`, `text-catalog-translation`, `tts`, … |
| translate → translate | `text-catalog-translation`, `tts`, … |
| toc → toc | `toc-generation`, `text-catalog-translation`, `tts`, … |
| sectioning → sectioning | `page-sectioning`, `glossary`, `image-captioning`, `toc-generation`, `text-catalog-translation`, `tts`, … (`quiz-generation` is invalidated, not erased — `book-storage.ts:81`) |

So the caption merge at `stage-runner.ts:2116–2123` runs after its input has been deleted whenever the rerun comes through the route. The test that proves caption preservation (`apps/api/src/services/stage-runner.test.ts:640`) calls the runner directly and never exercises `makeBeforeRun`. The caption merge (48015cc1c, 2026-05-31) predates the exemption list (c78338086, 2026-07-07), which was added for the glossary. `packages/types/src/__tests__/pipeline-effects.test.ts:40–42` asserts the glossary exemption; no equivalent assertion exists for captions, translate, toc or sectioning. SPEC-0001 owns this clear (its slice 1, *Preservation foundation*, makes it non-destructive); it is recorded here because it decides whether anything this spec adds is reachable from the UI.

### What the user sees

- No "edited" indicator exists for translation, quizzes, sectioning or TOC; `source === "manual"` is read only in the glossary, captions and TTS-normalisation views (`GlossaryView.tsx:691–693`, `CaptionCard.tsx:38`, `CoreTtsSpeechEditor.tsx:29`).
- The rerun confirmation (`LandingPageShell.tsx:78–81`, `CascadeResetDialog.tsx:32`) lists the downstream stages that will be reset; it never mentions the rerun stage's own hand edits.
- Copy promises otherwise: "experimenting is safe — nothing is ever overwritten" (`BookView.tsx:755`); "Every edit and re-run is saved as a new version, so you can always roll back" (`EasyReadLandingPage.tsx:95`). After a clear, the version picker (`VersionPicker.tsx:162`; restore route `pages.ts:1683`) has no versions to offer.

### Scale

Mathematics STD 5 has about 8,850 catalog entries per language (#733). One corrected translation among them is regenerated over by the next translate run, and the correction was never a model output, so it is not in the cache (#736: "A hand-corrected caption or translation was never an LLM output, so it is not in the cache. The delete removes it and the subsequent re-run regenerates the model's version over the top."). #144's status update (2026-08-04) lists the remaining work as translation, quiz, sectioning, TOC and the storyboard full rerun, and adds: "Also missing: 'edits will be replaced/lost' warnings for sectioning, quiz, translation, and TOC".

## Goals

- A hand-edited translation entry, quiz or page's sectioning survives a rerun of its own stage, and a hand-edited TOC is never replaced without an explicit confirmation; once SPEC-0001 slice 1 lands, all four survive any upstream rerun too.
- Manual entries are excluded from the model request on rerun, so a rerun after a correction is cheaper as well as safe.
- Each of the four views shows which entries are manual, using the badge the captions view already has.
- One shared helper and one shared test shape, so the next entity type costs less than this one.

## Non-goals

Binding.

- No independent freshness subsystem or redefinition of SPEC-0001’s input signatures, Out of sync / Needs review / Warnings / Missing labels or scoped generation. This PR extends the existing shared preparation and publication mechanisms to retain the authored units SPEC-0001 explicitly leaves to it (see the dependency correction below).
- No new panels or routes. Each of the four views gains the "Edited manually" indicator; existing rerun confirmations explain preservation and offer explicit replacement. The owner-requested Sectioning **Revert manual edits** shortcut uses the existing confirmation component and version-restore API, without adding a history browser. The Warning on a preserved entry whose lineage changed, and the keep / edit / replace actions that resolve it, come from SPEC-0001 section 6, not from here.
- No per-page or per-section regenerate in this version. The product direction is that a user can go to one page or one section and regenerate just that, including a page they edited by hand; it arrives with page-scoped runs (#619) as a follow-up, for every stage at once rather than for sectioning alone. Until then a single manual page can return to its last saved `ai` version using **Revert manual edits** on that page, after which it is eligible for an ordinary rerun.
- The approved original scope excludes storyboard (`web-rendering`) full-rerun preservation. The separate draft amendment below proposes that policy under #1204; it is not effective until reviewed and merged.
- No change to quiz identity allocation (`docs/QUIZ_IDENTITY.md`) beyond documenting that preserved manual quizzes keep their ids.
- No three-way merge that re-applies a user's delta onto fresh model output.
- No retrofit of server-side stamping onto glossary, captions or speech; they keep working as they do.
- No authorship migration; SPEC-0001’s one-time legacy review-baseline migration is permitted and must not fabricate authorship. A stored entry without `source` has unknown authorship and is protected, as required by Decision 4 and AC-11. Absence never authorizes ordinary replacement.
- No change to the restored content/version selection or that version's authorship. The save/restore admission guards in Decision 10 and AC-18 still apply.
- No per-user identity, timestamps or model keys on entries. Provenance is one value, `ai` or `manual`; that is all the preservation rule reads. Which model wrote an entry is already in the LLM log and in SPEC-0001's input signature; "when" belongs on the stored version, not the entry. Because the field is optional, a later spec can add `author` and `at` beside it without migration, exactly as `source` is added now.
- No general preservation/resume guarantee on the CLI/DAG runner. `packages/pipeline/src/pipeline-dag.ts` persists through its own code. The original #810 report described destructive restart; the current SPEC-0001 prerequisite instead refuses an existing-book extraction rerun with `UNSAFE_RESUME_UNAVAILABLE`. The guarantee of this spec covers the API path: Studio and any HTTP caller. The DAG writers stamp `ai` on the four nodes (AC-19) so a book produced by the CLI is not perpetually legacy when opened in Studio. Its quiz executor also passes protected page groups to the shared batching helper, consistent with the owner-selected AC-4 correction; this does not establish existing-book CLI resume safety, which remains owned by #810.

## Approved design

**Option A — a `source` tag plus merge on rerun (the glossary/captions pattern), stamped server-side.** Optional `source: "ai" | "manual"` on four schemas (≈20 lines, 4 files in `packages/types`); each PUT route stamps what the user changed (≈80 lines, 4 files in `apps/api/src/routes`); the translation and quiz steps read the prior node, keep manual entries wholesale and send only the rest to the model, the sectioning step skips manual pages, the TOC step replaces protected output only after named confirmation (≈120 lines across `stage-runner.ts`, `quiz-ids.ts`); one shared helper module (≈80 lines, `packages/pipeline`); a badge in four views and one line in the existing rerun confirmation, plus five catalogs (≈90 lines); tests ≈350 lines. The original estimates were about 750 lines over ≈20 files. Under the owner-authorized workflow these are coherent commits in PR #880, not five new PRs; estimates do not bound the required safety work.

**Option B — node-level "user-owned" flag, no schema change.** A user PUT marks the whole node (a language's translation, the book's quizzes or TOC, a page's sectioning) user-owned; the step skips user-owned nodes. ≈120 lines, 5 files. Coarse: one corrected entry freezes a language's 8,850 entries, and new source entries never get translated unless the user regenerates explicitly — which then loses the edits. Reintroduces the problem at a different grain.

**Option C — three-way merge on rerun** (prior AI output, prior current, new AI output; re-apply the user's deltas). ≈500+ lines; undefined for sectioning, where a re-partition has no stable diff base; not before November.

**Chosen: Option A under one rule — protect the unit the model regenerates in one call.** Translation entries and quizzes are regenerated per entry and have stable identities (the data ID shared with the source; the never-reused `quizId`), so they get a per-entry tag and an entry-level merge. A page's sectioning and the TOC are regenerated whole — sections partition a page and are re-divided on every run, TOC ids are positional — so they get one tag on the whole record: the page's sectioning node, the single TOC document. No per-section tags, no TOC entry merge, no id matching or allocation, no `pruned` flag. The rule is mode-independent: a future chapter-level or transformed sectioning mode protects whatever record one generation call replaces.

Approved design decisions, with the qualifications and follow-ups above:

1. **Stamping is done by the API, against the version the editor loaded.** Each PUT carries `baseVersion`; the API compares the incoming document with that version (decision 10 guarantees it is the current one) and sets `source: "manual"` on entries whose content changed or that are new; untouched entries keep their prior `source`. Existing glossary/caption save mechanisms are reused; the SPEC-0001 prerequisite already owns guarded caption stamping. Rationale: the API is the one path every caller shares (layer rule in AGENTS.md), so any future caller is honest by construction.
2. **Manual entries are kept wholesale and excluded from the model request.** They are never regenerated implicitly (SPEC-0001 section 4); the only way to replace one is SPEC-0001's explicit *Regenerate and replace my edit* action (section 6).
3. **Sectioning is protected per page, stamped in one place.** `saveStoryboardNode` (`pages.ts:682`), which every sectioning edit already passes through (PUT, clone, split, merge, cross-page merge, delete, ai-edit), stamps the page's sectioning record `manual`; the sectioning step stamps `ai`. An ordinary rerun skips a manual page: no model call, record not rewritten, section ids not retired. The structural cases follow by construction: deleting an AI section, or the last section, leaves a manual page the rerun does not refill; a cross-page merge saves both pages, so both are manual and the moved content is not regenerated on the source. Section ids keep their factory, their shape and their retirement rules; ordinary runs skip protected pages, and replacement retirement moves into successful publication. Replacing a protected page requires the explicit action in Decision 9, naming its saved version.
4. **Only `ai` is replaceable.** An ordinary rerun replaces an entry only when a pipeline step stamped it `ai`. `manual` and absent provenance are both protected: an absent value means the entry predates the field and could be either, and SPEC-0001's legacy walkthrough governs it (kept, reported with a provenance warning, resolved by *Keep existing content* or an explicit regenerate, in bulk where needed). Every step stamps `ai` on what it writes (captions and glossary already do); PUTs stamp changed/new authored content `manual` while untouched entries retain their prior source (Decision 1). No authorship migration: the first rerun after upgrading regenerates nothing it cannot vouch for and still fills missing output.
5. **The TOC is protected as one document, and its stage rerun is the explicit replacement.** `PUT /books/:label/toc` stamps the document `manual`; the TOC step stamps `ai`. Rerunning the TOC stage on a manual TOC is never silent: the existing rerun confirmation (`LandingPageShell.tsx:78–81`, `CascadeResetDialog.tsx:32`) gains one line — "Your table of contents was edited by hand. Regenerating replaces it; the edited version stays in history." Confirming makes the rerun the explicit replacement of decision 2; cancelling leaves the TOC untouched. Entries can be edited, re-pointed, re-levelled, inserted and deleted in the editor; a deleted entry is simply absent from the saved document. No entry-level merge, no `pruned` flag, no id matching. Retirement still drops entries whose section is gone (`section-ids.ts:372`); that system edit keeps hrefs valid and does not change provenance.
6. **Survival is tested through the HTTP run route**, so the pre-run clear is exercised and a regression in SPEC-0001's non-destructive invalidation fails this spec's tests too.
7. **History is always kept; being active follows the source.** Protection guards against replacement, never against source removal. A manual translation whose source entry disappears leaves the active document on the next run and stays in version history, restorable. A TOC entry whose section is retired is dropped the same way. Quizzes have no source-removal path and stay active.
8. **Quizzes retain protected identities and skip their source-page groups.** A rerun keeps every manual or unknown-authorship quiz with its id. Form the ordinary eligible page batches first, then skip any batch whose complete set of source page IDs matches a protected quiz's `pageIds`, regardless of selection order or quiz placement. Do not remove individual covered pages and regroup the remainder; unaffected batches keep their inputs/cache identity. Different or partially overlapping groups after a settings/source change remain eligible. Generate fresh-id AI quizzes only for the remaining batches, drop prior AI quizzes from the active set while keeping history, and order the result by `afterPageId`; an explicit reading order is untouched. This also retires an unedited AI alternative previously generated alongside a protected quiz. Never deduplicate or discard protected quizzes. Explicit Add Quiz → Replace remains the way to regenerate protected work; Add after still intentionally adds a quiz.
9. **Replacement is explicit, per entity, and never silent.** Translation uses SPEC-0001's inline *Regenerate and replace my edit*. Quizzes use the existing *Replace* placement. The TOC uses its stage rerun after the confirmation line. Sectioning uses its stage rerun with an opt-in in the existing confirmation, off by default, that replaces the listed hand-edited pages too. A replacement becomes `ai` only when its new version is published; failure or cancellation leaves the manual version current.
10. **A save is guarded twice, so a stale screen can never stamp stale text as manual.** ADT Studio is one desktop app, but the Studio screen and the local API that owns the book database are separate processes, and the screen can hold a version the API has since moved past — a run finished, a version was restored, a second window saved. So each of the four PUTs requires `baseVersion`, the version the screen loaded; if it is not the current version the API answers 409 with the current version and writes nothing, and Studio reloads and re-applies the pending edits (it already keeps pending entries apart from the loaded document). Second guard: a PUT or a restore while the step that writes that node is running answers 409, as `assertQuizzesIdle` (`quizzes.ts:51`) and `assertNoActivePipelineRun` (`pages.ts:666`) already do; translation and TOC gain the same guard. Without the first guard, one save from a screen opened before a translate run would stamp every entry that run changed as manual.
11. **Translation batches keep their windows; eligibility is decided first by SPEC-0001.** The ordered source list is partitioned into fixed windows of fifty (`catalog-translation.ts`; `runTranslateStep`), then protected and ineligible entries are removed from each request body. Empty windows are skipped. Changing protection within one window must not shift later windows. Request-level cache identity still uses the complete index-plus-text body and effective prompt/model/settings. Current output is skipped before the adapter: it is not a cache hit. A wider request never authorizes wider publication. See the explicit AC-2 reconciliation below; no paid generation is required merely because a person corrected a translation.

12. **A manual page can be reverted in its own Sectioning editor.** The owner's 2026-10-11 review requested a single-page undo without adding version browsing. **Revert manual edits**, beside the page's authorship badge, confirms the page number and restores the highest-numbered explicitly `ai` version older than the current version. It restores the whole page's sectioning, keeps all saved history, leaves other page records untouched and makes this page eligible for ordinary regeneration. It makes no model call, does not just clear an authorship flag, and does not guess that legacy content was generated. With no eligible AI version, explain that the action is unavailable. Disable it while local edits are unsaved or another local mutation is in flight; reuse the restore API's current-version and busy guards. Cancellation and rejection leave the saved edits untouched. This shortcut retains the existing restore semantics; it does not introduce per-page regeneration or undo a cross-page operation on both pages.

### Keeping, accepting and replacing protected work

Three verbs. **Keep** needs no action anywhere: ordinary reruns skip protected content (decisions 2–5). **Accept as valid after an upstream change** uses SPEC-0001's guarded review actions. Translation has per-output lineage; Quiz, glossary and TOC generation now have generator input notices and guarded Keep/Re-run actions under merged SPEC-0001 clarification C1 and Note 7. Accepting an input baseline does not change authorship or grant replacement consent. **Replace** is explicit and per entity:

| Entity | Explicit replacement | Owner and dependency |
|---|---|---|
| Translation | the small inline icon exposing *Regenerate and replace my edit* beside the entry | SPEC-0001 section 6; ships with its slice 4. Until then *Edit and Save* is available and wholesale replacement of one manual entry is not |
| Quizzes | the existing Add Quiz → *Replace* placement (`AddQuizDialog.tsx:283`; `quizzes.ts:152`), which drops the quiz at that position and generates a fresh-id one. When that quiz is manual, the dialog's existing sentence (`AddQuizDialog.tsx:159`) says it was edited by hand. An already explicit action needs no extra modal (SPEC-0001) | this spec |
| TOC | the stage rerun after the one-line confirmation (decision 5) | this spec |
| Sectioning | the stage rerun keeps manual and unknown-authorship pages by default. The confirmation lists them, explains that other pages will be regenerated, and offers one opt-in, unticked on every open: "Also regenerate these pages and replace their saved content". The run request carries the choice (`replaceManual`, default false) and named versions; the sectioning step honours it. A single page's **Revert manual edits** action restores its last eligible `ai` version under Decision 12, making it eligible for ordinary reruns; per-page regenerate remains a follow-up (non-goals) | this spec |

Provenance transitions:

| Action | On success | On failure or cancel |
|---|---|---|
| Save through an editor | `manual`, new version | no version written |
| Ordinary rerun | `ai` entries regenerated; `manual` untouched | manual untouched |
| Explicit replace (any entity) | `ai`, new version; the manual version stays in history | manual version stays current; nothing published |
| *Keep my edit* (translation, SPEC-0001) | stays `manual`; warning cleared | unchanged |
| Restore a version | that version's tags | unchanged |

One ordering requirement follows for sectioning: when a manual page is explicitly replaced, its section ids are retired when the new page is published, not in the pre-run clear; otherwise a failed page would carry retired ids under a still-active manual record. Inspection of the published SPEC-0001 implementation found that it did not yet move page-sectioning reconciliation to publication. This PR moves that existing retirement helper into the page publication transaction; no separate retirement mechanism is introduced.

### Per-entity policy

| Entity | Identity | Protection unit | What counts as an edit | Deletion | Source removed | Restore |
|---|---|---|---|---|---|---|
| Translation | data ID shared with the source, per language | entry | a PUT that changes an entry's text | not possible from the editor | entry leaves the active document, kept in history | version restore; tags intact; SPEC-0001 rechecks lineage |
| Quizzes | `quizId`, never reused | quiz | a PUT that changes a quiz or adds one | removed from the active set; id retired per QUIZ_IDENTITY | none today; stays active | per QUIZ_IDENTITY; tags intact |
| Sectioning | page ID; sections keep factory ids | page record | any write through `saveStoryboardNode` | section removed; page manual; empty page allowed | page node removed with the page | version restore; page provenance intact |
| TOC | the single document | document | any PUT | entry absent from the saved document | entry dropped by retirement; provenance unchanged | version restore |

## Impact map

- `packages/types`: `text-catalog.ts` (`TextCatalogEntry.source`), `quiz.ts` (`Quiz.source`), `page-sectioning.ts` (`PageSectioningOutput.source`, on the page record, not on sections), `toc.ts` (`TocGenerationOutput.source`, on the document, not on entries). All optional. No change to `PIPELINE`; `pipeline-effects.ts` retains page sectioning, TOC, quizzes, glossary and rendering during ordinary preparation, so workers can read the prior versions before publication.
- `packages/pipeline`: new `manual-edits.ts` — `stampManualEdits(prev, next, keyOf, isEqual)` and `mergePreservingManual(generated, existing, keyOf)`, extracted from the glossary pattern at `glossary.ts:74`; used by translation and quizzes only; `quiz-ids.ts:82–107` (`"replace"` must keep the ids of preserved manual quizzes); `catalog-translation.ts` (skip list); `section-ids.ts:359` and `apps/api/src/routes/stages.ts:46` (retirement occurs only on successful page publication — commit slice 5); `pipeline-dag.ts` stamps `ai` where it writes the four nodes (`:568`, `:597`, `:734`, `:840`, `:933`). `toc-generation.ts` is untouched.
- `apps/api`: `routes/text-catalog.ts:151`, `routes/quizzes.ts:122`, `routes/toc.ts:71`, `routes/pages.ts:682` (`saveStoryboardNode`, which every sectioning edit passes through) — each gains `baseVersion` and the running-step guard; `routes/pages.ts:1683` (restore gains the running-step guard); `routes/stages.ts:29` (run body gains `replaceManual`, default false); `services/stage-runner.ts` at `runTranslateStep` (2546–2634, window bodies per decision 11), `runQuizzesStep` (1918–1931), `runTocStep` (2309–2315), `runSectioningStep` (1479–1508, honours `replaceManual`).
- `apps/studio`: `LanguageView.tsx`, `QuizzesView.tsx`, `TocView.tsx`, `SectioningPageDetail.tsx` — badges and guarded draft handling; badge pattern from `CaptionCard.tsx:38–110`; `LandingPageShell.tsx` / `CascadeResetDialog.tsx` — one line for a manual TOC, one sentence and one opt-in for manual sectioning pages; `AddQuizDialog.tsx:159` — one label when the replaced quiz is manual; the four save calls in `api/client.ts` (`:1297`, `:1770`, `:1826`, `:1853`) pass the loaded version and their views reload and re-apply pending edits on 409; `src/locales/{en,es,fr,pt-BR,sq}.po`.
- Docs: `docs/QUIZ_IDENTITY.md` gains one sentence (preserved manual quizzes keep their ids across full regeneration); `docs/INVARIANTS.md` gains a row (below). `docs/ARCHITECTURE.md` unchanged.
- Invariants: **entity versioning** (core principle 2) — every write stays a new version; nothing is mutated in place. Registry row 2 (no unconditional clear of user-touched entities) is strengthened in intent; its checker belongs to SPEC-0001. Row 3 (ids only via the factories) — preserved sections and quizzes keep their ids; nothing new is minted outside the factories. New row: "manual entries survive a rerun of their stage" — the route-level survival tests each slice adds.
- Schema/migration: none. Zod object schemas strip unknown keys, so an older app reads a newer book without error; an older app's rerun still overwrites (accepted for the beta; noted in the support statement alongside SPEC-0001's equivalent). Entries without `source` are protected (decision 4), so upgrading never regenerates over an existing correction.
- Collisions: **SPEC-0001 slice 1** (*Preservation foundation*: the pre-run clear stops deleting node data) is the prerequisite for every behavioural slice here (slices 2–5) and for AC-9; **SPEC-0001 slices 2–4** supply lineage, the Warning on a preserved entry whose inputs changed, and the keep / edit / replace actions; **SPEC-0003** (sectioning modes) — a mode change must not silently keep a page sectioned under the old mode; coordinate with SPEC-0003 before integration; **SPEC-0008** / the #784–#787 stack — section-id retirement; #808 (text-catalog race) and #830 (TTS editor) are independent.

## Corrections and implementation status — 2026-10-11

The owner authorized implementation in this same PR before human approval,
initially without pushing, then authorized publication after an independent review
on 2026-10-11. At that checkpoint the spec stayed `draft`, and every acceptance checkbox stayed open.
[Implementation evidence and AC map](SPEC-0002-implementation-evidence.md) records
the refreshed baseline, dependencies, implemented behavior and verification limits.

- **AC-4 product correction from manual testing:** the owner observed the original generated pages 6–8 quiz appearing below the hand-edited quiz after every rerun, then explicitly selected “Keep the edited quiz and skip its page group.” Decision 8 and AC-4 now exclude protected source-page groups before model calls and at publication. This supersedes the earlier deliberate additive behavior. Identity allocation, version history and explicit replacement consent are unchanged. This session authorizes the correction in existing PR #880; specification/release approval remains separate.

- **AC-12 / AC-15 usability correction from manual testing:** the owner confirmed Sectioning preservation and the authorship badge, then located the rerun dialog and reported it works but its wording is confusing. They requested a way to cancel one page's saved manual edits in that page. Decision 12 adds the restore shortcut without a history browser; the rerun dialog now states that listed pages are kept by default and other pages regenerated. This is owner-authorized review work in existing PR #880; it does not establish human specification or release approval.

- **Authorship correction (requested by the owner):** the old non-goal saying
  absent `source` meant AI conflicted with Decision 4 and AC-11. It now says
  unknown and protected. This changes no accepted rule. Unknown authorship stays
  separate from lineage/freshness and explicit review acceptance. References to
  manual preservation below also require preserving unknown content; unknown
  work must be identified as such when requesting explicit replacement.
- **AC-2 reconciliation, selected under delegated authority on 2026-10-11:** the previous AC required every AI entry
  to be regenerated and every window to be submitted on an ordinary rerun, with
  one provider call after a lone correction. That contradicts SPEC-0001 section 4
  and AC-8, which skip current output. It can bill a user for unrelated current
  translations solely because they corrected one word. AC-2 and Decision 11 now
  separate ordinary eligibility from the controlled full-eligibility cache test.
  The former submits zero translation requests after that correction when all
  other translations are current. The latter retains the original fixed-window
  and one-changed-window cache experiment, explicitly at the adapter boundary.
  No new full-recompute UI or cache bypass is introduced. Retry counts and cache
  validity preclude a universal one-provider-call promise. The owner authorized
  reasonable assumptions to finish implementation, so this is the working
  contract, not an unresolved implementation choice. PR/spec review remains
  pending; it is not a universal provider-cost guarantee.
- **Dependency correction:** #879 now publishes the SPEC-0001 implementation at
  `a10d3fa0`. This branch is stacked on that exact prerequisite before approval
  or merge, as authorized by the owner. Its shared writer admission, catalog
  freshness, retained history and publication checks are reused. Inspection of
  the real run route found that page sectioning, TOC and downstream quizzes still
  lost activeness in preparation; SPEC-0002 extends that existing preparation
  mechanism to retain authored units until successful publication. Section IDs
  are retired in the page publication transaction, after all required model
  work succeeds. This corrects the earlier assumption that all entity kinds
  were already covered by SPEC-0001; it does not introduce a parallel subsystem.
- **AC-9 versus AC-6:** AC-9's TOC survival case uses an ordinary HTTP run without
  explicit protected-work replacement. AC-6 separately exercises the named,
  confirmed TOC replacement. An upstream run or generic rerun is not confirmation.
- **AC-18 conflict handling:** re-applying a draft after reloading must retain the
  draft and expose overlapping edits for resolution, not automatically save a
  stale full document or relabel another writer's content as manual. Admission
  must cover queued execution and recheck captured versions at publication.

### Integration clarifications — 2026-10-12

The owner authorized implementation against refreshed SPEC-0001 before either PR
was approved or merged. At that checkpoint PR #880 was separately stacked on #879;
approval metadata and the original AC checklist were pending.

- **No-op saves (AC-5/7):** the older wording “Saving … stamps manual” is read with
  the owner's explicit requirement to stamp only genuinely changed/new content.
  A TOC or page save with unchanged authored content retains its previous AI,
  manual or absent provenance. A real edit still protects the whole document or
  page; this does not narrow the protection unit. A user-requested AI edit which
  changes rendered content protects its owning page even if its semantic tree
  did not change. Client-supplied authorship never overrides the server.
- **TOC draft recovery (AC-18):** generated positional IDs do not establish chapter
  identity. Replacement, changed chapter targets, membership/order changes and
  ambiguous identities require an explicit whole-document choice. Preserve the
  original draft; lock editing during that choice and explain that loading the
  latest document discards the whole draft. Independent field edits merge only
  while the document/target identities remain verifiable. No new persistent ID
  scheme is introduced.
- **Combined replacement (AC-6/14/18):** exact named consent may follow a TOC version
  created by that same run's committed section retirement. It cannot follow an
  external version. A mismatching confirmation fails explicitly instead of
  reporting successful replacement after skipping generation.
- **TOC output projection (AC-17):** when a stored or restored TOC refers to an
  unavailable destination, preview and web export retain its
  titles/hierarchy as unlinked headings until the actual destination is restored;
  they never reuse the stored URL to point at unavailable content. An explicitly
  empty saved TOC stays empty. Successful source retirement still removes active
  references under AC-14; this projection does not change that publication rule. Webpub uses its standard HTML contents fallback
  when unlinked headings cannot be represented by manifest Link Objects. This
  does not extend AC-17 to EPUB/PNLD's separate navigation conversion policies.
- **Retained fixed-layout output:** preserve positioned tree and HTML together
  through Sectioning success, failure, cancellation and restart. Adapt the
  minimal pair-retention rule from SPEC-0003 #884 and the preview resolver from
  SPEC-0012 #888. This is not full Storyboard-rerun preservation or the complete
  mode-transition lifecycle owned by those downstream specifications.
- **Legacy output qualification:** use merged SPEC-0001's ratified C2/C4/Note 7
  policy: explicit stable owners and the shared mutually unique complete-leaf
  compatibility fallback are supported. Contradictory or ambiguous ownership is
  retained in raw content/history/assets but omitted from preview/export with
  disclosure. No positional inference or historical ownership reconstruction is
  added here. K3 pruned-element repair remains deferred; AC-9/11/17 do not promise
  unrestricted legacy preview/export or certify pre-schema-14 books.
- **Legacy translation compatibility:** unchanged duplicate or retired entries
  may pass through a full-list save alongside an unrelated valid edit. An actual
  unambiguous edit to the visible active ID may resolve that ID's duplicates;
  untouched protected copies and their history remain retained. Ordinary
  generation protects them; source retirement removes only active membership.
  This supersedes the earlier blanket rejection of legacy translation saves.
  It does **not** relax TOC identity policy: duplicate/blank chapter identities
  remain readable, editing is disabled and guarded Save rejects the ambiguous
  document. History restore remains available.

### Integration reconciliation — 2026-10-26

This records compatibility with merged SPEC-0001, not approval of SPEC-0002 or
new acceptance scope. Sources: [SPEC-0001 final ratification and Note 7](https://github.com/unicef/adt-studio/pull/879#pullrequestreview-5552755170),
its clarification-to-acceptance map, and the [SPEC-0002 deferrals](https://github.com/unicef/adt-studio/pull/880#issuecomment-6137679220).

- The final labels are **Out of sync / Needs review / Warnings / Missing**.
  Generator input review is separate from authorship, entry-level freshness and
  explicit replacement consent. Earlier statements that generators have no
  input notices are superseded by SPEC-0001 C1.
- AC-11's historical phrase “nothing is migrated” means no authorship is inferred
  or rewritten. SPEC-0001 C3 permits one-time review-baseline metadata under writer
  admission; this does not add downgrade-editing or pre-schema-14 certification.
- At this integration checkpoint SPEC-0001 was merged and SPEC-0002 was unapproved. The proposed PR base was
  develop. The owner authorized the narrow shared resolver correction for a
  JSON-null retired fixed-layout record; this does not import SPEC-0003's broader
  lifecycle. Preserved positioned tree/HTML pairs still follow the shared owner
  resolver and the documented legacy bounds.
- The [ADR-028 resolution](https://github.com/unicef/adt-studio/issues/892#issuecomment-6195713552)
  concerns authored fields without a catalog home. This integration keeps the
  shared provenance and invariant ownership, with no second storage architecture.
- The six explicitly deferred SPEC-0002 findings and SPEC-0001 Note 7 remain
  visible in the integration evidence; passing regressions do not close them.

## Acceptance criteria

### Stored empty TOC clarification — owner decision, 2026-11-01

The owner explicitly selected **“Keep every stored empty TOC empty”**, including
AI-authored documents, in the implementation conversation. An unchanged Save
retains AI authorship, so that tag cannot distinguish a deliberately accepted
empty document from generated emptiness. Accordingly the TOC output projection clarification for AC-17's “explicitly
empty saved TOC” means **every stored empty TOC**, regardless of `ai`, `manual` or absent
authorship. Preview/export must not infer headings merely because its source is
`ai`. This confirms the current stored-document behavior and supersedes the
prior review's F5 policy proposal. Missing-document fallback, unavailable
destinations, Webpub's documented projection and the separately deferred D3
saved-empty TOC Run behavior are unchanged. This decision is not specification
approval or release verification.

- [ ] AC-1 Saving a translation document through `PUT …/text-catalog-translation/:language` stamps `source: "manual"` on exactly the entries whose `text` differs from the current version; every other entry keeps its prior `source`; the response version increments.
- [ ] AC-2 **Reconciled with SPEC-0001 under the owner's delegated implementation decisions on 2026-10-11; ratified by the approval above.** An ordinary translate rerun keeps every protected entry byte-for-byte while its source remains active, skips current AI output, regenerates selected changed AI output and fills missing output under SPEC-0001, and removes entries whose source ID is no longer active while retaining history. Build fixed windows over the complete ordered source list before filtering each request body; never compact the full list around protected or ineligible entries. Send only non-empty eligible windows. At the adapter boundary, assert protected entries are absent. Measure adapter requests, cache hits, actual provider calls (including retries) and provider cost separately; a skipped current window is not a cache hit. With all other output current, saving one correction causes zero translation requests/calls on both subsequent ordinary runs. Separately, in a controlled full-eligibility adapter/cache test with valid warmed caches and no retries, excluding one corrected entry changes only its window: the first pass incurs one provider call and other windows hit cache; the identical second pass incurs none. Empty/protected-only windows submit no request. These controlled adapter passes do not authorize publishing current or protected entries or add a force-fresh action.
- [ ] AC-3 Saving quizzes through `PUT …/quizzes` stamps `source: "manual"` on quizzes whose content changed or that are new; ids are preserved exactly as `saveQuizOutput(…, "edit")` does today.
- [ ] AC-4 A full quiz rerun keeps every manual and unknown-authorship quiz with its `quizId` and option identities (so catalog entries, translations and audio still resolve), skips model calls and publication for already-protected source-page groups, and generates fresh-id AI quizzes only for remaining batches without regrouping their pages. Repeated reruns do not append an alternative for a protected group. Prior AI quizzes leave the active set but remain in history, including duplicates created by the earlier behavior. Order by `afterPageId` and leave explicit reading order untouched. Runs with no eligible pages or only protected batches retain protected quizzes; fully protected batches make zero model calls. Explicit Replace still generates a fresh AI identity only after success.
- [ ] AC-5 Saving a TOC through `PUT …/toc` stamps the document `source: "manual"`; the TOC step stamps `ai`.
- [ ] AC-6 Rerunning the TOC stage on a manual TOC shows the existing rerun confirmation with the one-line manual-edit notice; confirming replaces the document with fresh `ai` output and keeps the manual version in history; cancelling leaves it untouched.
- [ ] AC-7 `PUT …/pages/:pageId/sectioning` and each structural op (clone, split, merge, cross-page merge, delete, ai-edit) stamp the page record `source: "manual"` through `saveStoryboardNode`; the sectioning step stamps `ai`; section ids are minted and retired exactly as today.
- [ ] AC-8 As amended by SPEC-0003, ordinary Sectioning retains every existing page (manual, unknown and AI, including empty records): no model call, rewrite or ID retirement. It generates only missing pages. Explicit version/receipt-confirmed replacement is separately governed by SPEC-0003 RAC-6/7; identities retire only when replacement successfully publishes.
- [ ] AC-9 The full chain, with the model mocked: save through the real route → `POST /books/:label/stages/run` → read the node → read its version history (the manual version is listed) → preview and export (AC-17). One manual unit of each of the six types (translation entry, quiz, TOC document, page's sectioning, caption, glossary term) survives (a) a rerun of its own stage and (b) a rerun from `sectioning`. Both cases run after SPEC-0001 slice 1; see Rollout.
- [ ] AC-10 Each of the four views shows "Edited manually" on manual entries using the captions badge pattern; the string exists in `en`, `es`, `fr`, `pt-BR` and `sq`, and `pnpm lint` passes.
- [ ] AC-11 A stored node without `source` is never regenerated by an ordinary rerun: its entries are kept, missing entries are still filled, the node is reported as legacy per SPEC-0001's walkthrough, nothing is migrated, and a build without this change reads a book saved with it.
- [ ] AC-12 Restoring an older version keeps that version's `source` tags, and the next rerun honours them. Sectioning's **Revert manual edits** shortcut restores only the selected page's last eligible AI version under Decision 12, retains the manual history, and leaves neighboring pages unchanged. Cancellation, a missing AI baseline, unsaved drafts and stale/busy rejection must not discard edits.
- [ ] AC-13 The structural cases hold: deleting an AI section leaves a manual page the rerun does not refill; deleting the last section leaves an empty manual page that stays empty; a cross-page merge leaves both pages manual and the rerun regenerates neither, so the moved content appears exactly once.
- [ ] AC-14 Source removal keeps history but not activeness: when a source catalog entry disappears, its manual translation leaves the active document on the next run and remains restorable from version history; when a section is retired, its TOC entry is dropped from the active TOC, the document's provenance is unchanged, and the previous version remains restorable.
- [ ] AC-15 The Sectioning rerun confirmation lists the manual pages by number and keeps them unless the opt-in is ticked; the opt-in is unticked on every open; with it ticked, every listed page is regenerated as `ai` and its manual version remains in history; a run without the opt-in never rewrites a manual page.
- [ ] AC-16 Explicit replacement is all-or-nothing per unit: on failure or cancellation the manual version stays current and nothing is published; a replaced manual page's section ids are retired only when its new version is published; the quiz *Replace* placement on a manual quiz names the hand edit, writes an `ai` quiz with a fresh id, and leaves the manual quiz in history.
- [ ] AC-17 After AC-9's chain, the preview and the web export contain the manual text for each of the four entities, read from the current versions as `packaging/web.ts:317`, `:356` and `:691` do today, and a manual page's sections render as saved.
- [ ] AC-18 Each of the four PUTs requires `baseVersion`. A PUT whose `baseVersion` is not the current version returns 409 carrying the current version and writes nothing. A PUT or a restore while the step that writes that node is running returns 409. A PUT with a matching `baseVersion` stamps exactly the entries that differ from that version. Studio handles 409 by reloading and re-applying pending edits.
- [ ] AC-19 The DAG runner stamps `ai` on the four nodes it writes, so a book produced by the CLI opens in Studio with those entries `ai`, not legacy. No preservation is asserted on the CLI path (non-goals).

## Test plan

- **API tests** (`apps/api/src/routes/*.test.ts`, in-memory storage as today): `text-catalog.test.ts` (extend the describe at line 124) — AC-1, AC-11 for translation; `quizzes.test.ts` — AC-3 and the quiz half of AC-16 (generate-one with `placement: "replace"` on a manual quiz); new `toc.test.ts` — AC-5, AC-14 (TOC); `pages.test.ts` — AC-7 and AC-13 for the PUT and each structural op, and the restore guard of AC-18; `stages.test.ts` — the `replaceManual` flag is parsed and defaults to false. AC-18 in each of the four route files: stale `baseVersion` → 409 and no version written; missing `baseVersion` → 400; save while the writing step is running → 409; matching `baseVersion` → exact stamping.
- **Runner tests** (`apps/api/src/services/stage-runner.test.ts`, model mocked exactly as the captions tests at lines 548–696): AC-2, AC-4, AC-8, AC-11, AC-12, AC-13, AC-14 (translation), AC-15 (the flag replaces listed pages and only them), the sectioning half of AC-16 with failure injected on the replaced page (manual record still current, ids not retired), and the `ai` stamp and history halves of AC-6. AC-2 is asserted at the adapter boundary by spying on `translateCatalogBatch` through the existing `vi.mock("@adt/pipeline")` (line 41), and its four numbers are read from `llm_log`; the "no model call" half of AC-8 is asserted the same way.
- **Unit tests** (`packages/pipeline/src/__tests__/manual-edits.test.ts`, new): `stampManualEdits` and `mergePreservingManual` over each key function, including the property "every manual entry in the input appears unchanged in the output"; `quiz-ids` id retention in `"replace"` mode (extend `apps/api/src/routes/quiz-id-lifecycle.test.ts`).
- **Route-level survival** (new `apps/api/src/routes/manual-edit-survival.test.ts`, driving the run route through `app.request` as `books.test.ts` does, with `@adt/llm` mocked as `stage-runner.test.ts:55` does): AC-9 and AC-17, one case per entity type, added by the slice that ships that entity, over a three-page synthetic fixture under `packages/pipeline/src/__tests__/fixtures/` with one translation language, two quizzes, three TOC entries and one manual page. Preview is asserted through the `adt-preview.test.ts` pattern; export through the web packaging. This file is the invariant-registry row's checker.
- **DAG parity** (`packages/pipeline/src/__tests__/`): AC-19, the `ai` stamp on each of the four nodes the DAG runner writes; nothing more is asserted on that path.
- **Studio**: AC-10, the confirmation halves of AC-6 and AC-15, and the quiz label of AC-16 via the CI `i18n` job (extract + lint) and a check in a running Studio before the spec moves to `verified`; a component test is optional (76 exist under `apps/studio/src`).
- **Harness** (`pnpm acceptance`, SPEC-0005): on Mathematics STD 5, edit one translation entry, rerun translate twice, and assert AC-2's four numbers at scale: the entry survives; ordinary runs skip current output; controlled full-eligibility adapter/cache passes meet the amended AC-2 accounting without claiming those passes are ordinary reruns.
- **Development scale and compatibility:** `catalog-execution.test.ts` also runs the fixed-window/provider/cache experiment over 8,850 synthetic entries (177 windows). This supplements the unavailable representative-book harness; it is not that book or a release run. `node scripts/probes/spec-0002-compatibility.mjs --baseline /path/to/built/pre-change/tree` performs current HTTP saves, reads/previews/exports with the actual pre-change API in a separate process, then reopens with the current API and checks that all four units' authorship, identities and history are unchanged. AC-11 promises old-build readability, not safe editing/regeneration by an old build without these guards.
- Fixtures: `tests/fixtures/raven.pdf` is the only committed book; the synthetic fixture above is enough for every AC except the harness row.

## Rollout

The original PR slices below are **commit slices in existing PR #880** under the
owner's authorization. Approval-before-implementation sequencing is overridden
for this task; the runtime dependency gates and pending human review are not.

- **Dependency, stated once:** every behavioural slice (slices 2–5) lands after SPEC-0001 slice 1, *Preservation foundation*, because until then the pre-run clear deletes the very node each merge must read. Each slice carries its own route-level survival test (AC-9) for its entity. Slice 1 has no dependency.
- **Slice 1** — the four optional schema fields and `packages/pipeline/src/manual-edits.ts` with unit tests. No behaviour change. Enables everything; closes nothing. ≈150 lines.
- **Slice 2** — translation: stamp in the PUT, merge and skip in `runTranslateStep`, badge, catalogs. Also the restore guard and the survival test harness. Closes AC-1, AC-2, AC-10 (translation), AC-11, AC-12, AC-14 (translation), AC-17, AC-18 and AC-19 for translation, and AC-9 for translation plus the two already-preserving types (captions, glossary) that share its harness. ≈340 lines.
- **Slice 3** — TOC: stamp in the PUT, `ai` stamp in the step, badge, one line in the rerun confirmation. Closes AC-5, AC-6, AC-10 (TOC), AC-14 (TOC), AC-9, AC-17, AC-18 and AC-19 for TOC. ≈150 lines.
- **Slice 4** — quizzes: closes AC-3, AC-4, AC-10 (quizzes), AC-9, AC-17, AC-18 and AC-19 for quizzes, the quiz half of AC-16; the `QUIZ_IDENTITY.md` sentence. ≈300 lines.
- **Slice 5** — sectioning (retirement interplay at `stages.ts:46` / `section-ids.ts:359`): closes AC-7, AC-8, AC-13, AC-15, the sectioning half of AC-16, AC-10 (sectioning), AC-9, AC-17, AC-18 and AC-19 for sectioning. ≈360 lines.
- Order: 1 → {2, 3, 4} in any order → 5. The invariant-registry row lands with slice 2. No feature flag. Every slice is independently revertable: the fields are optional and the merges additive, so reverting one returns that entity to overwrite-on-rerun and leaves stored `source` tags inert.

## Scope decisions and follow-up

On 2026-10-11 the owner authorized reasonable assumptions to finish this work.
The following choices resolve implementation scope; they do not approve this
spec, ADR-024, the prerequisite PR or a release.

1. **Easy-read stays with SPEC-0001 and [#736](https://github.com/unicef/adt-studio/issues/736), now consolidated into [#1204](https://github.com/unicef/adt-studio/issues/1204).** Reuse the prerequisite's guarded editor and full-section preservation. Do not add a fifth implementation slice or a competing ownership model here. Any remaining easy-read coverage/ownership needs reproduction against the delivered contract; this amendment does not resolve it. Tracking owner: @ksokolovic.
2. **No additional ADR.** This change applies ADR-024's existing preservation, admission and publication design to the four declared units. Identity factories and the book storage/versioning architecture are unchanged. ADR-024 retains its current proposed status in #879.
3. **Full Storyboard-rerun preservation:** [#144](https://github.com/unicef/adt-studio/issues/144) was superseded by [#1204](https://github.com/unicef/adt-studio/issues/1204). The original implementation protects sectioning records, not arbitrary hand-edited `web-rendering` output during full Storyboard regeneration. The draft below supplies the separate proposed contract. Tracking owner: @ksokolovic.
4. **Compatibility and release boundary.** AC-11 requires an older build to read the saved book. Safe downgrade edits/reruns are not assumed. Stored reading-order records must remain untouched; a new reading-order editor is not part of AC-4. The real-book harness, signed installers and platform release checks remain required at their owning release/harness gates; unavailable checks are not inferred from development tests. This separates implementation completion from `verified` status without dropping the test plan.
5. **Sectioning-mode integration.** Keep SPEC-0003's integration coordination explicit: a mode switch must not silently replace protected old-mode pages. Its mode-change policy is not introduced or certified by this PR.

## Storyboard rerun amendment — DRAFT, 2026-12-02

**Owner:** @ksokolovic. **Issue:** [#1204](https://github.com/unicef/adt-studio/issues/1204),
starting with [#144](https://github.com/unicef/adt-studio/issues/144).
**Lane:** spec amendment: this adds saved authorship and replacement-consent
semantics, touching invariants 2, 3, 5, 8 and 9. It applies ADR-024's separation
of protection/freshness and ADR-025's publication boundaries; it changes neither
standing decision and introduces no new history-deletion exception.
All requirements in this section are **PROPOSED until approval**, including the
recommended answers below. Merge the reviewed contract before implementation;
the historical #880 sequencing override does not apply to this amendment.

### Evidence and delivered boundary

Inspected `origin/develop` at `a9e7d35495924c0caf5c69a4a4b9b7af65d858e6` on
2026-12-02. These are source observations, not newly executed acceptance tests.
Repository links below refer to that baseline's paths; use this SHA when comparing
later changes.

| Area | Delivered contract / implementation evidence | Actual residual here |
|---|---|---|
| Ordinary saves and downstream history | SPEC-0001 §4/7; [`saveStoryboardNode`](../../apps/api/src/routes/pages.ts), `clearCaptionData` and source reconciliation retain catalog/output history; Storyboard saves use one guarded source/render transaction | Add Storyboard authorship and effective no-op behavior without restoring destructive clears or provider work on Save |
| Other authored entities | Original SPEC-0002 AC-1–19, D1–D6; [`manual-edit-survival.test.ts`](../../apps/api/src/routes/manual-edit-survival.test.ts); SPEC-0003 RAC-5–7 retains **every** existing Sectioning record | Translation, captions, glossary, quizzes, TOC, Sectioning and downstream history are inherited guarantees; they are not missing features to rebuild |
| Full Storyboard | [`WebRenderingOutput`](../../packages/types/src/web-rendering.ts) contains `sections` but no authorship; `runStoryboardStep` in [`stage-runner.ts`](../../apps/api/src/services/stage-runner.ts) processes active pages without a manual/unknown filter, including fixed layout | Stored HTML can be replaced on a full rerun despite source Sectioning protection; old versions alone do not keep it current |
| Save / Ask AI / restore | [`pages.ts`](../../apps/api/src/routes/pages.ts): rendering/storyboard PUTs guard selected versions; queued AI edit checks again before writing; restore preserves selected version data. AI edit currently stamps Sectioning through `renderingChanged`, not a rendered-page authorship field | Classify actual rendered edits at the server; keep failed, unsupported and unchanged Ask AI outcomes from creating manual versions; restore the selected version's classification |
| Targeted render and dialog | [`StoryboardSectionDetail`](../../apps/studio/src/components/pipeline/stages/storyboard/components/StoryboardSectionDetail.tsx) has edit-instruction support and custom-activity guards; [`page-edit-service.ts`](../../apps/api/src/services/page-edit-service.ts) merges by stable owner. [`useStageRunConfirmation`](../../apps/studio/src/components/pipeline/components/use-stage-run-confirmation.tsx) reads protected work only for Sectioning/TOC | Keep targeted editing and unaffected siblings; prompt instructions are not a durable authorship or replacement-consent guard. Add Storyboard scope disclosure to existing entry points |
| Publication | [`storyboard-publication.ts`](../../packages/pipeline/src/storyboard-publication.ts) checks captured inputs/output versions and publishes HTML/tree pairs; [`storyboard-publication.test.ts`](../../apps/api/src/services/storyboard-publication.test.ts) covers incremental pages and full-window layout switches | Add protection/consent checks to these boundaries; do not replace the publisher or copy Sectioning's pre-generation reset |

The archived [#144 status comment](https://github.com/unicef/adt-studio/issues/144#issuecomment-5185756204)
predates the merged contracts. Its claims about missing translation, quiz,
Sectioning and TOC preservation are historical. Timecodes remain derived for this
workstream; this amendment adds no timecode authorship policy.

### Decision table and product questions

**Source P:** *ADT Studio · Team Assignments*, week of 24 November 2026, updated
25 November: p.4 assigns Kemal “spec first” and preservation by default; p.8
explicitly calls the four answers recommendations until Elias confirms them.
The supplied local extraction is
`.local-docs/next-step-plan-20261130/sources/team-assignments.txt`, lines 117–123,
262 and 268–276 in the primary checkout. It is a historical planning source, not an
approval record. Source G is the live [#1204 contract boundary](https://github.com/unicef/adt-studio/issues/1204).

On 2026-12-02, #1204 and #1205 had no comments; #144's latest comment was the
2026-11-23 consolidation. The checked #956 reviews and repository issue/PR
conversation comments by @elasticsounds updated since 2026-11-25 contained no
new answer to these questions. This bounded search does not assert that no answer
exists in an unprovided private conversation. No approval is inferred from silence.

| Decision | Recommended answer | Source / rationale | Status and unresolved question |
|---|---|---|---|
| P1 — pages predating tracking | Protect unknown authorship by default; list it separately from known manual edits and offer default-off explicit regeneration | P p.8; G #144 residual; original Decision 4 | **PROPOSED.** Elias: confirm the legacy default and bulk choice |
| P2 — fixed/reflowable switch | Name protected pages; require explicit whole-required-window confirmation; replace only when every required page publishes successfully in one transaction | P p.8; SPEC-0003 RAC-11 / ADR-025 already require atomic full-window publication | **PROPOSED consent addition.** Elias: confirm that switching requires replacement of protected pages, with no mixed-layout keep option |
| P3 — targeted page/section rerender | The target is the chosen scope; add one clear replacement confirmation if its page is protected. A section choice never authorizes replacing its siblings | P p.8; G requires named scope/versions; current stable-owner merge | **PROPOSED.** Elias: confirm conservative prompting for any section on a protected page; per-section authorship is not proposed |
| P4 — manual edit definition | Any effective rendered-content Storyboard editor save, including Ask AI, is manual. Source-only Sectioning changes, copied text, automatic repair and font-only operations do not create manual authorship | P p.8; current shared save path cannot identify intent merely by which helper ran | **PROPOSED.** Elias: confirm the operation/equality and mixed-edit rules below, especially font-only raw HTML changes |
| P5 — partial replacement classification | Keep the page's prior manual/unknown protection after a section-only replacement; only successful whole-page replacement can classify the whole page as generated | Consequence of P3's page-level protection; no trustworthy per-section provenance exists | **PROPOSED design recommendation**, reviewed with P3; avoids making edited siblings eligible on the next full rerun |

Elias owns product answers P1–P4; the non-author maintainer reviews P5 and the
technical contract with Kemal. Ask for resolution in the spec's three-working-day
review window once its PR opens. No response deadline grants implementation
authority: unresolved blocking questions keep this amendment draft/in-review.
Record explicit decisions and their links here before approval.

### Proposed design

**Choice:** optional page-level `source: "ai" | "manual"` on `WebRenderingOutput`,
reusing `AuthoredContent`; absence means unknown. “ai” means generated by a known
server pipeline operation, including deterministic/template/fixed rendering, not
necessarily a model call. No attribution is inferred from Sectioning's `source`,
timestamps, version number, identical HTML, completed steps or cache presence.
Historical payloads stay untouched. All books' data and evidence stay book-local.

Alternatives: a warning with no stored classification is small (dialog only) but
cannot enforce preservation for API/queued runs; per-section authorship requires
schema/editor/structural-operation migration across stable owners and is a larger
follow-up; model-assisted delta merging adds calls and cannot prove retention of
custom markup/scripts. The page tag plus shared admission/publication checks is
the bounded choice. The implementation slices below are estimates of review
scope, not a promised line count or an approved per-section provenance design.

#### A. Server-owned authorship and effective saves

The server derives authorship from the admitted operation and canonical saved
content. Client `source`, `manual`, `renderingInSync`, UI dirty flags and task names
cannot assert generated origin or clear protection. Generator publication stamps
`ai` only for a complete newly generated page, including the fresh CLI writer;
this does not authorize existing-book CLI resume (#1211).

| Operation | Proposed rendered-page classification |
|---|---|
| Effective direct rendering/Storyboard edit: text, images, markup, layout, non-font style, scripts or activity answers | `manual`, on the successfully saved page; mirrored source text is saved atomically as today |
| Effective Ask AI edit accepted/persisted through the editor, including an accompanying user draft | `manual`; the model performed a user edit rather than an ordinary generation |
| No effective change, unsupported Ask AI, failed/cancelled/conflicting save | Keep classification and selected content versions; unsupported/failure diagnostics may be logged separately |
| Source-only Sectioning save or automatic text carry-over/repair | Do not mark rendering manual merely because a shared helper writes it. Retained rendering carries its prior protection; it is never downgraded to `ai` |
| Font-only settings or server-verifiable font-only edit | Keep prior classification; settings may change without a rendering write. If a rendering rewrite is needed, retain its protection |
| Mixed edit containing an effective direct rendered edit plus font/repair/source changes | `manual`; excluded operations cannot mask the direct edit |
| Structural copy/move retaining manual or unknown rendering | Carry protection with the retained content to every receiving page. Sectioning origin is not rendering origin; ambiguous carry-over remains protected |
| Explicit whole-page regeneration and replacement | `ai` only at successful publication; old authored versions remain restorable |
| Section-only regeneration/replacement | Preserve the containing page's previous classification; untouched sibling payloads remain unchanged |
| History restore | Use the restored version's classification, including unknown; restoring generated content is an explicit history choice, not automatic removal of the current manual history |

An **effective no-op** compares the request's canonical editable payload to the
captured current version after validation and the same deterministic
normalizations on both sides. Include HTML text, meaningful whitespace, style,
scripts, image references, stable owners/order and activity answers; ignore
transport guards, transient editor-only IDs and server-owned diagnostic metadata.
Do not use rendered appearance, a text-only diff or catalog equality to erase a
layout/script edit. Font exclusion must be a narrow server-verified operation or
delta, never a caller's unrestricted “font-only” claim. Unclassified direct
rendering differences count as manual.

Check versions/admission **before** deciding equality. An identical stale request
still conflicts. A genuine no-op returns the canonical current pair and versions,
writes no duplicate source/render version, starts no provider work and changes no
authorship, freshness/review evidence or downstream content. A necessary metadata
repair is a separately identified system write retaining authorship, not a fake
manual edit. If only one side of a paired save changes, version only the changed
side while preserving atomic consistency and the existing save receipt.

Save and Save & leave share these rules; a response acknowledges only its submitted
draft. Conflicts retain the draft, never silently rebase onto a later writer's
version or discard a successor draft. Starting generation does not silently save
or discard a draft. Ask AI's provider request is explicit; ordinary Save stays free.

#### B. Page protection and replacement consent

An ordinary same-layout full rerun retains every active manual/unknown page as
saved: no rendering/model/refinement work for that page, no content version,
identity retirement, authored-activity reset or media replacement. This includes a
valid intentionally empty saved rendering. Missing output can be generated;
unreadable/ambiguous existing output is retained and diagnosed, never treated as
missing or as safely replaceable AI. Explicit versioned deactivation remains
distinct from an intentionally empty page. Safe ownership/preview qualifications
remain unchanged; unknown authorship alone does not hide usable output.

The rerun UI names kept manual and unknown pages separately and offers a
default-off explicit replacement choice. A protected-only run reports that it
kept the pages; it does not claim regeneration, an input review, or a cache hit.
The choice resets on every dialog open and book/scope/layout change. API callers
receive the same protection without needing a Studio dialog.

A **server-derived frozen replacement plan** binds:

- the admitted book instance (not just a display label or coincident version
  numbers), action kind, source and target layouts, exact persisted active page/
  part window and generation-input receipt;
- page IDs and human-readable numbers, and stable section IDs for a targeted
  section (index is display-only); the requested replacement set and any required
  expansion, never an implicit future “all protected” set;
- selected rendering, semantic Sectioning and positioned-tree versions, explicit
  missing/deactivated states, and any editable-activity versions the action could
  replace; protection state and effective prompt/config/input context.

Admission validates the frozen plan before provider work or mutation, queued
execution validates it again, and publication validates current inputs, versions,
protection and consent in the committing transaction under existing writer
admission. Duplicate, foreign, out-of-window, changed-owner, absent, stale or
broadened replacement targets fail with an actionable conflict and no destructive
write. A boolean such as `replaceManual` or a cache bypass is insufficient.
Refresh the displayed plan for a new explicit choice; never silently substitute
new versions into old consent. A committed replacement consumes that authority;
replay cannot replace the successor version. Cancel/restart/retry grants no new
scope and does not persist a standing overwrite preference.

Keep the existing targeted editor workflow and custom-activity restrictions.
For a protected page, even a single-section rerender explains which section may
change and obtains scoped confirmation; a prompt asking to preserve edits is not
consent or a deterministic preservation guarantee. Bind that section by stable
owner, preserve sibling content/answers and keep page-level protection afterwards.
If ownership is ambiguous, refuse rather than widening to the page. Fixed-layout
section targeting remains unavailable where the renderer requires a whole page;
offer a new whole-page plan for explicit confirmation, never expand silently.

#### C. Success-only publication, restore and media

Reuse [SPEC-0003's rendering/publication contract](SPEC-0003-sectioning-modes.md#rendering-and-structural-edits):

- **Same layout / first generation:** publish each complete validated page pair
  atomically before exposing it as available. Retained protected pages need no
  publication. A later failure, Skip, cancellation, stale-input rejection or crash
  leaves already published pages committed and the failing/unpublished page's
  prior active pair, authorship, activities and assets intact.
- **Actual fixed ↔ reflowable switch:** derive the required set from the complete
  active window and actual existing output layout. Name all required pages and
  highlight protected ones. Without consent covering all protected replacements,
  refuse the switch before calls/writes. Stage every required pair; only after
  all succeed and all guards still match, publish the whole window atomically,
  including positioned-tree deactivation when switching to reflowable. Any
  missing/failed/skipped/cancelled/stale required page retains the entire old
  window. A targeted subset cannot create mixed layout. With no prior output,
  first generation remains incremental.

**Never deactivate current Storyboard at the start of an ordinary Storyboard
rerun or its explicitly confirmed replacement.** SPEC-0003's separately confirmed
Sectioning reset intentionally deactivates active Storyboard before generation;
that exception remains restricted to that action. A combined Sectioning→Storyboard
run must disclose and authorize the Sectioning reset separately; Storyboard
consent does not authorize it, and failure cannot undo an already confirmed reset.

Publish content, classification, owner/identity changes, affected source tracking
and selected pair together. Retire identities only where the existing factory/
source rules require it and only with a successful replacement, never while
preparing a run. A section-only patch cannot certify unrendered siblings or a
complete book. Keeping a protected page leaves its unresolved source/freshness
warning intact; completion telemetry is not acceptance.

Keep all prior versions and physical files referenced by them, including uploaded
recordings, images, pinned media and editable activity history. Do not overwrite
live media while staging or depend on cache files for rollback. Unaffected pages,
outputs and shared consumers retain their identities, selected versions and files.
Reconcile only actual changed inputs through SPEC-0001; this grants no blanket
downstream reset or permission to replace protected downstream output.

Restore uses existing busy/version guards, retains drafts on rejection, and
preserves the selected version's authorship and the existing qualified owner-
omission behavior. A source restore may leave retained rendering omitted until
its actual owner returns; never reassign it by index. Validate a restored
rendering's layout/tree compatibility: do not activate an incompatible HTML/tree
pair or silently switch one page's layout. If the existing restore cannot safely
activate it, refuse with a clear explanation while keeping history inspectable;
this amendment adds no whole-window history-restore feature.
Retained safely owned output remains available to preview/export with inherited
warnings. Failure before package publication keeps the last published directory.
Already-lost legacy bytes and safe editing by old builds remain outside scope.

#### D. Interface with #1205 and adjacent work

[#1205](https://github.com/unicef/adt-studio/issues/1205) owns candidate selection,
selected/stale-only execution, context expansion, unchanged generated-output reuse
and cache/force-fresh behavior. This amendment owns classification, protection and
replacement permission. Its narrow interface is:

1. The selection planner supplies stable candidates, required read context and
   input receipts. Context may include protected content; that does not make it
   a generation target or authorize returning/publishing a replacement for it.
2. This policy returns kept/protected targets, eligible generated/missing targets,
   any required layout-window expansion, and the frozen protected-replacement
   disclosure. #1205 may narrow eligible work; it cannot turn kept work eligible
   through freshness, cache misses, retries or force-fresh.
3. The executor carries the admitted plan unchanged; shared publication rechecks
   it. Wider provider responses cannot widen publication. Progress distinguishes
   kept pages, reused output, published replacements and failed/skipped attempts.

Settings Save & Re-run must first acknowledge the settings save. If that changes
the reviewed input receipt, obtain a fresh default-off replacement choice before
execution. Cancelling that later choice retains the saved preferences and starts
no generation or reset; an unrelated content change conflicts rather than being
silently added to the receipt.

The no-op save work overlaps [D4/#1042](https://github.com/unicef/adt-studio/issues/1042)
at the Ask AI publication boundary. Reuse that issue's changed-only Sectioning
write rule and preserve its requirement that a changed rendered edit on an
AI-owned page still stamps the owning Sectioning manual. The new rendering tag
does not remove existing Sectioning stamping. Coordinate one implementation of
the shared comparison; this draft does not close or broaden #1042 into history
compaction.

No SPEC-0001 selection design is edited here. SPEC-0012/#888 and #1206 source
alignment are later separate work, not prerequisites for this policy. Do not
reactivate old stacked branches to implement it.

Live [#956](https://github.com/unicef/adt-studio/pull/956), inspected at
`7bb33c81de87e309b5b8ac9216e108c6b344d1eb`, remains open with changes requested
over lane/overlap, resume admission and in-memory skip persistence. It owns a
skip/resume proposal, not this consent contract. Any integration must preserve
the old output on Skip, reject late publication and re-admit resumed work without
reviving consent. Missing-page rendering uses the same classification gate.
It is an overlap to coordinate with #1211, **not a hard dependency or approval**.

### Proposed acceptance criteria

Original AC-1–19 and D1–D6 retain their scope and evidence. New checkboxes below
are deliberately uncompleted; tag implementation tests `SB-AC-n:`.

- [ ] **SB-AC-1:** Real rendering/paired-save and persisted Ask AI paths classify an effective rendered edit `manual` server-side; spoofed client authorship cannot downgrade it. Source-only, repair, carry-over and font-only operations retain classification; mixed direct edits become manual.
- [ ] **SB-AC-2:** Valid effective no-op saves and unchanged/unsupported Ask AI results retain both selected versions and authorship with no provider work from Save, content-history churn or freshness change. Identical stale saves still reject. Newer drafts survive an older response and Save & leave waits for the acknowledged draft.
- [ ] **SB-AC-3:** Full ordinary HTTP Storyboard reruns in both layouts retain manual/unknown pages, including empty records, with zero rendering/refinement requests for those pages; unknown/unreadable output is not silently regenerated. Generated/missing eligibility follows #1205 without widening replacement.
- [ ] **SB-AC-4:** Rerun confirmation names manual/unknown pages and the exact replacement scope; default-off state resets on reopen, navigation and scope change. Protected-only runs report retention honestly. Drafts are saved/discarded only by explicit user action.
- [ ] **SB-AC-5:** Missing, duplicate, cross-book, stale-version, stale-input, out-of-window and broadened consent fail before generation/mutation; queued admission and publication reject changes after confirmation. Replay cannot authorize a successor version.
- [ ] **SB-AC-6:** Successful whole-page replacement publishes generated classification and a new complete pair while retaining manual/unknown history and media. A section-only confirmed replacement preserves all sibling content/answers and the page's prior protection; ambiguous owners and unsupported fixed-section targets fail without expansion.
- [ ] **SB-AC-7:** Same-layout page success is immediately readable; failure, Skip, cancellation (including a late provider result), conflict and crash before another page's commit retain that page's old active content/activities/media. A transaction failure publishes no partial pair or classification.
- [ ] **SB-AC-8:** A real layout switch requires the complete active window and explicit replacement consent naming protected pages. Successful publication is atomic across that window; missing input, partial target, failed/skipped/cancelled/stale page or commit failure retains every old pair. First generation remains incremental.
- [ ] **SB-AC-9:** Restoring generated/manual/unknown versions keeps their classification and history; the next ordinary rerun honors it. An incompatible owner/layout pair is refused safely. History/media remain usable after cache deletion; restore conflicts retain drafts and current output.
- [ ] **SB-AC-10:** Ordinary Storyboard never performs Sectioning's pre-generation deactivation. A combined run cannot borrow Storyboard consent for Sectioning reset; the separately confirmed reset retains its existing failure semantics. No unrelated identities, authored downstream records, versions or files change.
- [ ] **SB-AC-11:** #1205 selected/stale-only/force-fresh choices and any #956 skip/resume integration obey the same guards. Context-only pages and extra provider results confer no write permission; kept protected pages do not gain freshness acceptance or regenerated completion claims.
- [ ] **SB-AC-12:** Reload, book export/re-import and an older-read/current-reopen fixture preserve new authored metadata or conservatively return unknown where unavailable; no legacy authorship backfill occurs. Fresh API/CLI generation stamps generated origin, without claiming existing-book CLI resume support. Preview/export retain usable protected content under current ownership/coverage rules; all new Studio copy is translated in all five locales.

### Test matrix and implementation slices

Use disposable synthetic books, real routes/storage and stubbed recording
providers. Seed AI, manual, unknown, empty, malformed and safely retained legacy
pages; include multiple sections, fixed pairs, editable activities, a part window,
shared IDs and uploaded media. Compare selected versions, raw retained payloads,
history, file hashes, provider requests and rendered preview/export separately.

| Tests to add/extend | Criteria | Required cases |
|---|---|---|
| `packages/types/src/__tests__/web-rendering.test.ts`; API `pages.test.ts` and Storyboard save/AI-edit tests | SB-AC-1/2/12 | Direct/paired/raw HTML and Ask AI; font-only versus mixed; meaningful whitespace/script/style; spoofing; unchanged success and unsupported; no-op after deterministic normalization; fresh generation; older reader round trip |
| `apps/api/src/routes/manual-edit-survival.test.ts`; runner and fixed-render tests | SB-AC-3/6/10 | Real stage run route after saved edits, restore and restart; protected/empty/unknown/malformed pages; full and section replacement; unrelated caption/translation/quiz/TOC/Sectioning and media retention |
| Stage admission / queued-task / targeted page-route tests | SB-AC-5/6/11 | Equal version numbers in two books; changed page window/config/layout/section owner/rendering/activity; duplicates; request replay; stale plan before call and after generation; extra response targets |
| `apps/api/src/services/storyboard-publication.test.ts`; existing Sectioning lifecycle tests | SB-AC-7/8/10 | First page visible while next is slow; failure/Skip/late cancellation; crash/reopen at commit boundary; rollback; both layout directions; part windows; no reset on Storyboard; explicit Sectioning-reset regression |
| Restore, immutable-media, preview/export and package-coverage tests | SB-AC-9/12 | Every provenance state; incompatible tree/layout; preserved assets after deleting disposable caches; safe ownership omission; previous package retained on failure |
| Storyboard editor, `LandingPageShell.authorship.test.tsx`, `use-stage-run-confirmation` and navigation-guard tests; Studio walkthrough | SB-AC-2/4/5/6/11/12 | One scoped confirmation; default reset; same scope reopened; book A→B→A; draft/save races; settings Save & Re-run changes receipt; protected-only message; target siblings; five locales |

Suggested small implementation PRs **after approval**, each within the repository
review budget (split again if it exceeds about 1,000 changed lines / 25 files):

1. **Authorship and no-op saves** — schemas, canonical comparison, server save/Ask
   AI/restore/carry-over paths and fresh generator stamps; SB-AC-1/2/12. Do not
   claim protection is delivered merely by adding metadata. Preserve unknown on
   old records; no backfill. This addresses the Storyboard no-op slice deferred
   in SPEC-0001 and coordinates its shared Ask AI boundary with D4/#1042; report
   that issue's remaining acceptance separately.
2. **Ordinary full-rerun retention** — classification at admission and publication
   in both layouts, retained-page outcomes and route survival; SB-AC-3/7/10/11.
   Until scoped replacement ships, protected replacement/layout switching must
   fail closed with an explanation. Keep existing editor/Ask AI use available.
3. **Scoped consent and targeted replacement** — shared plan/schema/API and
   existing dialog wiring, targeted guards, history behavior, catalogs;
   SB-AC-4/5/6/9. Coordinate the interface with #1205 without taking its selector.
4. **Protected layout switching and integration** — whole-window consent through
   the existing publisher, failure/crash matrix, re-import and preview/export
   checks; SB-AC-8/10/11/12 and the full cross-slice regression set.

Revert code without deleting new fields/history. A rollback that removes the
preservation guard must disable affected reruns until a safe build is restored;
silently returning protected books to overwrite-on-rerun is not a safe rollback.
Old builds may read optional fields but are not certified to edit/regenerate them.
Each slice records local tests and hosted CI separately. Maintainer/product
approval and representative-book/platform release verification remain distinct;
do not promote this draft or mark any SB criterion passed from source inspection.

### Later #1204 residuals — retain, reproduce, then slice

| Residual | Existing-contract coverage | Proposed later work; not acceptance claimed here |
|---|---|---|
| [#736](https://github.com/unicef/adt-studio/issues/736) | SPEC-0001 source reconciliation, free Save, guarded Easy Read and physical-history retention; SPEC-0002 protected entities; the old whole-book deletion diagnosis is superseded | Reproduce remaining Easy Read, unknown-authorship and restore paths through cosmetic/text/image saves. Patch only a demonstrated gap; retain corrections and every version, not merely caches |
| [#747](https://github.com/unicef/adt-studio/issues/747) | SPEC-0001 preserves manual speech/recordings and derives generated-audio freshness from actual provider inputs | Test dirty display→speech, speech→display and a successor draft during save; choose coordination/ordering/atomic save within the contract. Include normalization-profile Save & Re-run and valid uploads. No blanket invalidation |
| [#649](https://github.com/unicef/adt-studio/issues/649) | SPEC-0001 Save is non-destructive and Save & leave waits for persistence/drafts; current Storyboard entry points share save handlers | Audit remaining floating-save callers, conflicts, cancellation and async dialog snapshots. Disclose actual replacement effects in one dialog where needed; do not resurrect the obsolete cascade-reset warning or stack modals |

These stay in #1204 after this amendment's immediate #144 contract is reviewed.
No issue closure, original D1–D6 resolution, implementation completion or release
qualification follows from drafting this section.
