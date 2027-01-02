---
id: SPEC-0002
title: Manual-edit preservation for translation, quizzes, sectioning and TOC
status: approved
owner: "@ksokolovic"
approvers: ["@elasticsounds"]
issues: ["#736", "#144", "#1204"]
prs: ["#880"]
amendments:
  - issue: "#1204"
    status: approved
    prs: ["#1310"]
    approvers: ["@rechkunov", "@elasticsounds"]
    technical_reviewer: "@rechkunov"
    product_reviewer: "@elasticsounds"
    implementation: published-draft
  - issue: "#1205"
    scope: "B6 generator reuse reconciliation (Decision 8, AC-4, glossary unknown authorship)"
    status: approved
    prs: ["#1524"]
    approvers: ["@rechkunov"]
    technical_reviewer: "@rechkunov"
    implementation: in-progress # SPEC-0001 B6 TOC (#1529), glossary (#1538) and quiz (#1534) landed; criteria not yet formally checked
adr: ""
created: 2026-09-21
updated: 2026-12-31
---

<!-- Drafted by an agent from #736, #144, SPEC-0001 and the codebase on 2026-09-21
     (develop at 7a8896528). Initially a proposal for owner review. Every original
     path:line anchor was opened and checked against that baseline.
     Revised 2026-09-28 for review areas 1–4: aligned with the revised SPEC-0001, Terms added,
     protection unit defined per entity, structural cases and source removal specified,
     keep / accept / replace actions defined per entity, save conflict policy, translation
     batching corrected, CLI path bounded, tests made end-to-end. -->

## Current scope checkpoint — 2026-12-06

The original contract remains **approved**, with its D1–D6 deferrals and release
qualifications. PR [#880](https://github.com/unicef/adt-studio/pull/880) merged on
2026-11-02; [#884](https://github.com/unicef/adt-studio/pull/884) merged on
2026-11-23. The pending-review/merge-order statements below are historical
requirements, not the current PR state or evidence that their order was followed.
SPEC-0003's approved ordinary Sectioning and publication rules now apply.

At this 6 December checkpoint, the [Storyboard amendment](#storyboard-rerun-amendment--draft-2026-12-06)
was a draft proposal for the #144 residual now owned by
[#1204](https://github.com/unicef/adt-studio/issues/1204). Its separate 21 December
approvals are recorded below and in INDEX; the original approver list does not
supply them. No application behavior or acceptance completion is delivered by
this documentation change.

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
- No retrofit of server-side stamping onto glossary, captions or speech; they keep working as they do. *Amended by the approved [#1205 B6 reconciliation](#1205-b6-reconciliation):* glossary items without `source` have unknown authorship and are kept on regeneration like manual items; no stamping is retrofitted.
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
8. **Quizzes retain protected identities and skip their source-page groups.** A rerun keeps every manual or unknown-authorship quiz with its id. Form the ordinary eligible page batches first, then skip any batch whose complete set of source page IDs matches a protected quiz's `pageIds`, regardless of selection order or quiz placement. Do not remove individual covered pages and regroup the remainder; unaffected batches keep their inputs/cache identity. Different or partially overlapping groups after a settings/source change remain eligible. Generate fresh-id AI quizzes only for the remaining batches, drop prior AI quizzes from the active set while keeping history, and order the result by `afterPageId`; *as amended by the approved [#1205 B6 reconciliation](#1205-b6-reconciliation), an AI quiz whose group has matching accepted generation evidence is retained with its id, option identities and content, so fresh ids and retirement apply only to regenerated groups; only a regenerated group's evidenced quiz and an obsolete evidenced quiz (single content-matching receipt whose captured group is no current batch) are retired, and other AI quizzes that are no group's evidenced quiz (Add Quiz results, legacy duplicates including an AI alternative beside a protected quiz, edited or ambiguously evidenced quizzes) are kept unchanged. This approved clause supersedes, for AI quizzes that are no group's evidenced quiz, "drop prior AI quizzes from the active set" and the sentence "This also retires an unedited AI alternative previously generated alongside a protected quiz."; the quiz consumer implementing it landed in #1534 ([verification note](../verification/spec-0001-b6-quiz-reuse-2026-12-30.md))*; an explicit reading order is untouched. This also retires an unedited AI alternative previously generated alongside a protected quiz. Never deduplicate or discard protected quizzes. Explicit Add Quiz → Replace remains the way to regenerate protected work; Add after still intentionally adds a quiz.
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
- [ ] AC-4 A full quiz rerun keeps every manual and unknown-authorship quiz with its `quizId` and option identities (so catalog entries, translations and audio still resolve), skips model calls and publication for already-protected source-page groups, and generates fresh-id AI quizzes only for remaining batches without regrouping their pages. *As amended by the approved [#1205 B6 reconciliation](#1205-b6-reconciliation): a remaining batch whose AI quiz has matching accepted generation evidence is reused with its `quizId`, option identities and content, and only regenerated batches receive fresh ids; only a regenerated batch's evidenced quiz, and an obsolete evidenced quiz (single content-matching receipt whose captured group is no current batch), leave the active set, and other AI quizzes that are no batch's evidenced quiz, including duplicates created by the earlier behavior, Add Quiz results and edited or ambiguously evidenced quizzes, stay active unchanged. This approved clause supersedes the sentence "Prior AI quizzes leave the active set but remain in history, including duplicates created by the earlier behavior." except for a regenerated batch's evidenced quiz, which still leaves the active set and remains in history; the quiz consumer implementing it landed in #1534 ([verification note](../verification/spec-0001-b6-quiz-reuse-2026-12-30.md)).* Repeated reruns do not append an alternative for a protected group. Prior AI quizzes leave the active set but remain in history, including duplicates created by the earlier behavior. Order by `afterPageId` and leave explicit reading order untouched. Runs with no eligible pages or only protected batches retain protected quizzes; fully protected batches make zero model calls. Explicit Replace still generates a fresh AI identity only after success.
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

<a id="1205-b6-reconciliation"></a>
## #1205 B6 reconciliation — 30 December 2026 (approved)

Companion to the [SPEC-0001 #1205 B6 generator reuse amendment](SPEC-0001-per-section-staleness.md#1205-b6-amendment),
which owns the reuse contract, evidence binding and acceptance (AC-29–AC-42). Product
direction for its four behaviour groups and the two later details (Q1, Q2) is recorded there.
@rechkunov approved it with that amendment (#1524, head `b2552a599`, merged as `c8185e3ab`), so
the clauses below are in force. All three consumers have landed: the TOC consumer (#1529,
`b7850fa7e`), the glossary clause (#1538, `75e5c7b65`) and the quiz clause (#1534, `cc8debaee`;
reused-quiz catalog, translation and recording test #1540, `4720a3092`). The acceptance criteria
stay unchecked until a PR formally checks them.

- **Decision 8 / AC-4 (quizzes).** Protected-group skipping after batching, no regrouping,
  history retention, ordering by `afterPageId`, explicit Add Quiz → Replace and the identity
  factories are unchanged. The only change: an AI quiz whose page group has matching accepted
  generation evidence is reused with its `quizId`, option identities and content. Fresh ids,
  and retirement of the group's evidenced quiz from the active set, apply only to regenerated
  groups, and to an obsolete evidenced quiz: an unedited AI quiz whose single, content-matching
  receipt names a captured group that is no current batch (SPEC-0001 B6.5 item 12). Other AI
  quizzes that are no group's evidenced quiz (Add Quiz results with either placement, legacy
  duplicates, edited or ambiguously evidenced quizzes) are kept unchanged, not relabelled and
  not certified current; matching
  `pageIds` alone never selects an evidenced quiz. Add Quiz writes no generation evidence, so a
  group whose evidenced quiz it replaced is generated on the next ordinary run beside the added
  quiz. A unit named in replacement consent is never reused.
- **Glossary unknown authorship.** The glossary non-goal is narrowed: items without `source`
  have unknown authorship and are protected like manual items on regeneration (word,
  definition, id, image and video assignment retained, not relabelled). This brings glossary
  under Decision 4's rule that absence never authorizes ordinary replacement. Server-side
  stamping is still not retrofitted, and the glossary save path is unchanged. The Glossary view
  shows these items as "Legacy · protected", and its "Manual only" filter becomes "Protected
  only" covering manual and unknown items (SPEC-0001 B6.7); display writes no `source`.
- **Unchanged.** Manual and unknown quiz/TOC protection, the TOC confirmed-replacement path
  (Decision 5, AC-6) and its request caching, all-or-nothing replacement (AC-16), and the
  stored-empty TOC projection. Freshness or reuse never grants replacement consent.

## Storyboard rerun amendment — DRAFT, 2026-12-06

**Lane:** spec amendment for [#1204](https://github.com/unicef/adt-studio/issues/1204),
starting with #144: authorship/replacement affect invariants 2, 3, 5, 8 and 9.
Apply ADR-024 protection/freshness separation and ADR-025 publication; no
history-deletion exception. [Supplied A1–A4 decisions](SPEC-0002-storyboard-product-decisions-2026-12-06.md)
supersede conflicting older recommendations. [INDEX](INDEX.md) records reviewers
and lifecycle; the separate approvals below cover this amendment, not the original approval. The local-development
exception and review gates are recorded there; application publication/promotion
still require the reviewed contract and the delivery gate below.

Preservation remains independently implemented and reviewed. Ordinary generated/missing
work uses the current runner until #1205 supplies its separate eligibility/cache
policy. The mandatory same-release hold below prevents any beta between #1312
and #1313; independent code does not imply independent user delivery. No new
screen, dialog type or fresh-run button is introduced.

**Product decisions of 12 December 2026.** Elias's
[12 December decisions](SPEC-0002-storyboard-product-decisions-2026-12-12.md)
change status placement, pre-save Settings confirmation and the effective work/protection
eligibility of legacy blank pages. Historical provenance and versioned storage are
not rewritten; an eligible unknown blank is not fabricated as generated history. Where that record differs from
the 6 December record, the 12 December record governs:

- **Nothing from this amendment is placed in the Storyboard top bar** (the
  `StoryboardSectionDetail` header controls): no pill, badge, button or
  sentence. The top bar gains no element and must never wrap onto a second
  line because of this work.
- **Old pages show nothing.** A page made before edits were tracked has no
  badge, marker, Revert control or message. Its protection is disclosed only
  where the user acts: the Re-run dialog, section Re-render box and existing
  scoped merge confirmations; no persistent status is added.
- **Edited pages** show a small marker on their thumbnail in the page list.
- **Revert** is an action inside the existing version menu.
- **The Re-run dialog** shows page ranges, says what to do when nothing would
  be regenerated, and keeps Re-run unavailable until something would be.
- **Save & Re-run** opens that same dialog whenever a page would be kept.
  **Plain Save** is available on every Storyboard Settings tab; **Save & leave**
  saves without running when the run would require confirmation, with the
  layout-safety exception below (decided 13 December).
- **Old blank pages are not protected.** An old page with no rendered content
  is filled by the next run when it has content to render. A page whose
  content is all pruned is left as it is; pruned content is never rendered.

Elsewhere in this amendment “badge” means the thumbnail marker of a `manual`
page, and “removes the badge” means that marker is no longer shown.

### Approval and disclosure follow-up — 21 December 2026

This revision incorporates Elias’s [#1371 proposal](https://github.com/unicef/adt-studio/pull/1371)
at `1ff2982a63d84ddc77ce41d6c47cd642703bae4a`, including both Settings decisions,
with permission to take its changes without merging that PR.

- [Alexey approved the technical contract](https://github.com/unicef/adt-studio/pull/1310#pullrequestreview-6446164248)
  at `85c7d311c63f67bcc7cc47afa93baf65bf275156` against develop `e2927e60a`.
- [Elias accepted both rewritten opening sentences](https://github.com/unicef/adt-studio/pull/1310#issuecomment-7923989171)
  in the 12 December decision record; they do not need reverting.
- [Elias gave product sign-off on that revision](https://github.com/unicef/adt-studio/pull/1310#issuecomment-7927110664),
  including the exact layout-save exception/reason, with the single layout-switch
  cost disclosure now included below. It is one added line in the existing dialog,
  translated in all supported locales; no new screen or confirmation.

Front matter and INDEX record this approved contract. These links identify the
reviewed revision and the requested follow-up; they do not claim that a later
commit has a new GitHub approval. All 35 implementation criteria stay unchecked.
Local/model review, hosted CI, human review of the final merge candidate and
implementation/release acceptance remain separate. Original-spec approval
and its historical deferrals are unchanged.

Keep #1310/#1312 and their review history. Alexey accepted the full-draft #1312
format; the earlier slice/promotion mechanism below is historical guidance, not
a requirement to replace that PR. Preserve additive develop history and the
#1310 → #1312 → #1309 → #1313 order, with no beta between implementations.
The [13 December Save answer](https://github.com/unicef/adt-studio/pull/1310#issuecomment-7677135421)
remains: plain Save on every tab, truthful conditional Save & leave, write-free
Cancel and disabled zero-work Re-run. The layout-safety exception in §D is now
explicitly accepted; this documentation update does not complete application work.

### Evidence and delivered boundary

Inspected `origin/develop` at `3fef211880b89ce42c23abc5502a809f900b730e` on
2026-12-06. These are source observations, not newly executed acceptance tests.
Repository links below refer to that baseline's paths; use this SHA when comparing
later changes.

| Area | Delivered contract / implementation evidence | Actual residual here |
|---|---|---|
| Ordinary saves and downstream history | SPEC-0001 §4/7; [`saveStoryboardNode`](../../apps/api/src/routes/pages.ts), `clearCaptionData` and source reconciliation retain catalog/output history; Storyboard saves use one guarded source/render transaction | Add Storyboard authorship and effective no-op behavior without restoring destructive clears or provider work on Save |
| Other authored entities | Original SPEC-0002 AC-1–19, D1–D6; [`manual-edit-survival.test.ts`](../../apps/api/src/routes/manual-edit-survival.test.ts); SPEC-0003 RAC-5–7 retains **every** existing Sectioning record | Translation, captions, glossary, quizzes, TOC, Sectioning and downstream history are inherited guarantees; they are not missing features to rebuild |
| Full Storyboard | [`WebRenderingOutput`](../../packages/types/src/web-rendering.ts) contains `sections` but no authorship; `runStoryboardStep` in [`stage-runner.ts`](../../apps/api/src/services/stage-runner.ts) processes active pages without a manual/unknown filter, including fixed layout | Stored HTML can be replaced on a full rerun despite source Sectioning protection; old versions alone do not keep it current |
| Save / Ask AI / restore | [`pages.ts`](../../apps/api/src/routes/pages.ts): rendering/storyboard PUTs guard selected versions; queued AI edit checks again before writing; restore preserves selected version data. Assistant tools in [`book-tools.ts`](../../packages/agents/src/tools/book-tools.ts) publish source/render pairs through `publishSourceEdit`. AI edit currently stamps Sectioning through `renderingChanged`, not a rendered-page authorship field | Classify actual rendered edits at the server; keep failed, unsupported and unchanged Ask AI outcomes from creating manual versions; restore the selected version's classification |
| Targeted render and dialog | [`StoryboardSectionDetail`](../../apps/studio/src/components/pipeline/stages/storyboard/components/StoryboardSectionDetail.tsx) has edit-instruction support and custom-activity guards; [`page-edit-service.ts`](../../apps/api/src/services/page-edit-service.ts) merges by stable owner. [`useStageRunConfirmation`](../../apps/studio/src/components/pipeline/components/use-stage-run-confirmation.tsx) reads protected work only for Sectioning/TOC | Keep targeted editing and unaffected siblings; prompt instructions are not a durable authorship or replacement-consent guard. Add Storyboard scope disclosure to existing entry points |
| Publication | [`storyboard-publication.ts`](../../packages/pipeline/src/storyboard-publication.ts) checks captured inputs/output versions and publishes HTML/tree pairs; [`storyboard-publication.test.ts`](../../apps/api/src/services/storyboard-publication.test.ts) covers incremental pages and full-window layout switches | Add protection/consent checks to these boundaries; do not replace the publisher or copy Sectioning's pre-generation reset |

The archived [#144 status comment](https://github.com/unicef/adt-studio/issues/144#issuecomment-5185756204)
predates the merged contracts. Its claims about missing translation, quiz,
Sectioning and TOC preservation are historical. Timecodes remain derived for this
workstream; this amendment adds no timecode authorship policy.

### Decision ledger — supplied product decisions and technical reconciliation

| Decision | Product direction supplied on 6 December, as changed on 12 December | Contract / remaining technical review |
|---|---|---|
| A1 — unknown/imported pages | Keep unknown/imported output; no relabeling on open. Two independently default-off boxes in the existing stage dialog; page numbers, not versions. **12 Dec:** old pages show no label or control anywhere; `Legacy · protected` is not used in Storyboard | Implement two distinct consent sets, not one `replaceManual` blanket. Hidden version/receipt guards still apply. An intentional page/bundle import is protected even when incoming metadata claims `ai`; importing cannot bypass the guard. Reopening the same intact book preserves its stored classification |
| A2 — badge and effective changes | One manual status, existing wording `Edited manually`. **12 Dec:** shown as a marker on the page-list thumbnail, never in the top bar. Saved direct edits, accepted Ask AI/assistant edits and typed-instruction rerenders set manual. Direct element font/style edits count. Book-wide typography, automatic carry-over/repair and uninstructed section rerenders retain classification. No-op Save writes no version | Server-owned stamping and canonical comparison across every write path; effective Ask AI edits are manual, unsupported/unchanged results do not create a false edit. A successful typed-instruction render is deliberately authored even if its HTML matches a previous result |
| A3 — targeted replacement and Revert | Existing section Re-render box/button is consent; no second dialog. Siblings/badge stay. Revert restores the newest earlier eligible generated page version; generated history restore removes the badge. **12 Dec:** Revert is an action inside the version menu, not a top-bar button, and is not shown where no generated version exists | Page-level provenance stays conservative after uninstructed partial replacement. Restore only explicit generated origin with safe owner/layout evidence; no guessed legacy AI baseline |
| A3 — merges | Cross-page merge clears/rerenders both pages; same-page merge replaces only merged sections. Existing confirmations disclose lost edits. Merge-created empty Storyboard output is not protected; next run fills it. **12 Dec:** this holds for old books too: an old page with no rendered sections is filled by the next run when it has content to render, and is left as it is when all its content is pruned | Distinguish server-recorded merge invalidation and the legacy-blank rule in §C from `manual` and imported empty output. Bind both pages and all affected versions before the structural transaction. “Clears” means new versioned output/deactivation, never erased history |
| A4 — layout switch | Same rerun dialog, no boxes; all-page rebuild disclosure, manual page list and unknown count. Cancel changes no content. SPEC-0003 whole-window atomic publication stays | Derive actual layout and active part window, then bind every required page. No partial switch or Sectioning reset borrowed from the confirmation |
| 12 Dec — status placement, dialog and Save & Re-run | Nothing in the Storyboard top bar. Old pages show nothing. Thumbnail marker for edited pages. Revert in the version menu with edited/generated labels. Page ranges; next-step sentence and unavailable Re-run when nothing would be regenerated. Save & Re-run opens the same dialog when a page would be kept | UI changes plus per-version classification transport and prospective Settings admission. Stored provenance is unchanged; the separate old-blank decision below changes effective missing-work eligibility. Existing replacement authority remains. Settings confirm-before-save extends from the implemented layout-switch case to every protection-kept case |
| 13 Dec — plain Save and leaving | Plain Save on every Storyboard Settings tab, no run or dialog. When a run requires confirmation, the leave guard saves only and reads **Save & leave** | Use the existing Settings save bar, never the Storyboard top bar. The conditionally authorized layout exception prevents a newly saved fixed/reflowable preference from misinterpreting old output in preview/export; preflight the entire captured draft before any write |
| Order and boundary | A1–A4 first; Storyboard #1205 B1/B3/B4/B5 next; #736, #747, #649 later in that order | Current runner handles unprotected AI/missing pages in this delivery. New stale-only selection/reuse, forced-fresh calls and cache write-through belong to #1205 |

The supplied reply settles the four original product questions. Technical review
must check merge invalidation evidence, generated-version restore eligibility and
all existing UI/API entry points. Auxiliary wording and exact Elias quotations
are identified below; their acceptance is recorded in the approval section above.
Implementation and final merge-candidate review gates remain in [INDEX](INDEX.md).

### Existing controls and exact wording

Reuse the current controls below. Values in `{braces}` are localized placeholders,
not literal braces in the UI. Display page/section numbers; keep IDs/versions and
receipts internal. Every added/changed string must use Lingui and be translated
in **every supported locale (en, pt-BR, es, fr, sq and uk on `develop` today)**, with extraction/compilation and lint in the
implementation PR. Existing strings reuse their catalog entries. No locale or
application changes ship in this documentation PR.

**Auxiliary copy and approval record:** in this table, the non-Elias
additions/adaptations are the rerun title/description/group headings; zero-work
sentence; Re-render tooltip; Revert description and unsafe-baseline message;
same-page merge variants; history/sibling sentences; supported and unsupported
recovery lines; replacement for “cannot be undone”; and the original layout-rebuild disclosure,
manual-page list and unknown-count lines; and the three new auxiliary strings
**“This page is empty and will be re-rendered automatically.”**,
**“This page is empty. Run Storyboard to render it again. Previous versions stay in history.”**,
and **“This saved Storyboard version cannot be safely restored with this page’s current sections and layout.”**
Their placement/behavior is defined below; none is an Elias quotation. The new
layout-exception reason in §D, **“To change this book’s layout, use Save & Re-run.”**,
was additional technical wording beyond the 12 December copy acceptance; Elias
explicitly accepted it in the 21 December sign-off linked above.
The exact Elias checkbox/section-warning/cross-page-merge quotations and the
21 December layout-switch cost line are labeled; the latter is his supplied
quotation added after the 12 December wording acceptance.
Existing **“Edited manually”**, button and loading/error strings are reused.
Added in the 12 December session: **“Tick a box above to regenerate those pages.”**,
**“Revert to last generated version”** and the version labels **“edited”** /
**“generated”**. On 12 December Elias accepted the then-current table wording,
after five plain-language changes that are retained here: the
no-provider merge line, the fixed-layout merge line, the Revert description,
the layout-switch sentence and the three lines that said “no rendering”.

| Existing surface / action | Exact wording and behavior |
|---|---|
| Page-list thumbnail in [`StoryboardIndex`](../../apps/studio/src/components/pipeline/components/StoryboardIndex.tsx), beside its existing round activity and skipped markers | A `manual` page shows one small round marker on its thumbnail, in the style of the existing activity marker, with tooltip and accessible name **“Edited manually”** (existing string). It must not cover the activity, skipped or comment markers. Generated pages and pages made before edits were tracked show no marker. [`AuthorshipBadge`](../../apps/studio/src/components/pipeline/components/AuthorshipBadge.tsx) is **not** used in Storyboard and **“Legacy · protected”** is not shown anywhere in Storyboard; Sectioning, TOC and Quizzes keep their badges unchanged. Nothing is added to the `StoryboardSectionDetail` header controls: the marker is not a new warning status and is never a pill in the top bar |
| [`StoryboardLandingPage`](../../apps/studio/src/components/pipeline/stages/storyboard/StoryboardLandingPage.tsx) Run/Re-run → [`useStageRunConfirmation`](../../apps/studio/src/components/pipeline/components/use-stage-run-confirmation.tsx) → existing [`CascadeResetDialog`](../../apps/studio/src/components/pipeline/components/CascadeResetDialog.tsx) | Title **“Re-run Storyboard?”**. Description **“Pages edited manually and pages made before edits were tracked are kept unless you choose to regenerate them.”** Show two page-number groups: **“Pages made before edits were tracked”**, **“Pages edited manually”**. Write consecutive pages as a range (**“1–54”**, **“3, 7, 12–15”**), never one number per page. Independently default-off boxes, Elias's exact labels: **“Also regenerate pages made before edits were tracked”** and **“Also regenerate pages edited manually”**. A group with no pages needs no active checkbox |
| Same dialog, zero eligible work | **“No pages will be regenerated with these choices.”** followed by **“Tick a box above to regenerate those pages.”** While this is shown the dialog's **“Re-run”** button is unavailable and **“Cancel”** stays available; a run that would regenerate nothing cannot be started from this dialog. Recompute after either checkbox changes and make Re-run available as soon as at least one page would be regenerated. Do not claim provider work, regeneration, cache reuse or freshness acceptance. Derive the count from the same server eligibility used by the run, including merge-invalidated pages |
| [`SectionEditPanel`](../../apps/studio/src/components/pipeline/stages/storyboard/components/SectionEditPanel.tsx), existing **“Re-render section”** box with **“Optional instructions for the LLM...”**, **“Cancel”** / **“Re-render”** | Add Elias's exact manual line: **“This page has manual edits. Only this section will be replaced. The current version stays in history.”** Legacy variant: **“This page may have manual edits. Only this section will be replaced. The current version stays in history.”** The existing Re-render button submits the frozen scoped consent; no second dialog. Use **“Re-render this section”** for the trigger tooltip, removing the old promise **“Re-render (your edits will be preserved)”** where it could contradict replacement |
| [`ClassicActivityPanel`](../../apps/studio/src/components/pipeline/stages/storyboard/components/ClassicActivityPanel.tsx) **“Regenerate”** → `StoryboardSectionDetail.handleRerender` | For a supported protected section, open the existing `SectionEditPanel` Re-render box and use its exact warning/button above. Keep the Regenerate label; no extra dialog or new copy. Retain unsupported-action guards |
| Existing [`VersionPicker`](../../apps/studio/src/components/pipeline/components/VersionPicker.tsx) menu for `web-rendering`: the “v{n}” button already in the header and its **“Version history”** popover. No Revert button, sentence or other element is added to the header | Inside the popover, each listed version carries a small label in the style of the existing **“current”** label: **“edited”** for a `manual` version, **“generated”** for an `ai` version, and no label for a version of unknown authorship. When `StoryboardRevertStatus` reports an eligible generated version, the popover shows one action, **“Revert to last generated version”**. It opens the existing `CascadeResetDialog` confirmation: title **“Revert manual edits on page {pageNumber}?”**; adapted description **“This restores the last generated version of this page. Your edited version stays in history. Other pages keep their edits. This page can be regenerated again.”** When no earlier generated version exists, as on every page made before edits were tracked, the action is **not shown** and no message takes its place. If generated history exists but none is safe to restore, the action is shown unavailable inside the popover with **“Earlier generated versions exist, but none can be safely restored with this page’s current sections and layout.”** Reuse loading/error/toast behavior and the existing Revert confirm label. [`RevertSectioningEdits`](../../apps/studio/src/components/pipeline/stages/sectioning/RevertSectioningEdits.tsx) supplies the confirmation pattern only; its button and its **“No earlier AI-generated version is available for this page.”** line are not rendered in Storyboard |
| `StoryboardSectionDetail` `handleMergeCrossPage` → existing **“Confirm merge”** dialog / **“Continue”** | For each affected manual page, Elias's exact sentence with its page number: **“Page {pageNumber} has manual edits. They will be lost.”** Unknown variant: **“Page {pageNumber} may have manual edits. They will be lost.”** Keep the existing whole-two-page consequence; add **“Previous versions stay in history.”** Do not describe history as deleted |
| Same dialog via `handleMergeSection` for a same-page merge | Scope-specific draft wording: **“Page {pageNumber} has manual edits. Edits in the sections being merged will be lost.”** Unknown: **“Page {pageNumber} may have manual edits. Edits in the sections being merged will be lost.”** Add **“Other sections keep their edits. Previous versions stay in history.”** These are the scoped adaptations of Elias's merge sentence; do not imply the rest of the page is replaced |
| Same-page merge without an automatic render, existing consequence line; failed automatic rerender, existing error surface | **Only for targets that support section Re-render**, replace the ordinary-stage-run guidance with **“The sections will be combined but not re-rendered. Once an AI provider is set up, use Re-render on the combined section.”** On a failed automatic rerender show **“The sections were combined, but re-rendering failed. Use Re-render on the combined section to try again. Previous versions stay in history.”** Retain the combined result, siblings and page protection; do not silently swallow failure or send the user to a stage run that keeps this page |
| Same-page merge with section Re-render unsupported; existing consequence/error surface, HTML control and `VersionPicker` | For a custom activity **with retained editable HTML**, use **“Re-render is unavailable for this custom activity. Use ‘View HTML source’ to edit the combined content. Previous versions stay in history.”** For fixed layout, use **“This page uses fixed layout. To replace it, re-run Storyboard and choose to regenerate this page. Previous versions stay in history.”** If neither recovery action is supported, use **“Section Re-render is unavailable for this content. Review saved versions in version history.”** Do not offer an absent HTML editor, enable unsupported rendering, auto-select replacement boxes or imply a guaranteed compatible history restore |
| Same-page merge while a previous cross-page operation already left this page merge-invalidated | With supported automatic rendering: **“This page is empty and will be re-rendered automatically.”** Otherwise/on failure: **“This page is empty. Run Storyboard to render it again. Previous versions stay in history.”** Returned page-scope continuation replaces only this already-invalidated page, not a protected sibling page; no unsupported custom/fixed bypass |
| Existing `VersionPicker` error toast for unsafe manual/unknown/generated history | **“This saved Storyboard version cannot be safely restored with this page’s current sections and layout.”** under `STORYBOARD_RESTORE_UNSAFE`; this is auxiliary copy, distinct from the Revert action’s unavailable message |
| Same merge dialog, existing “cannot be undone” sentence | Replace the overbroad text with **“Are you sure you want to {mergeAction}?”** followed by the existing structural consequence, scoped authorship disclosure and history sentence. Retained version history is not a promise of one-click atomic undo of both pages |
| [`SectioningOverview`](../../apps/studio/src/components/pipeline/stages/storyboard/components/SectioningOverview.tsx) `onConfirmMerge` → `onConfirmAction` / `confirmDialog` → local `ConfirmDialog` (**“Cancel”** / **“Continue”**) | Apply the same exact same-page/cross-page disclosures, history sentence and “Are you sure you want to {mergeAction}?” replacement above. This is its existing merge confirmation, with no new title/dialog. Bind both participants and fail closed on unavailable protection data; the generic delete confirmation is outside this copy change. Overview currently merges and invalidates queries without automatically rerendering: same-page uses the supported/unsupported recovery copy above; cross-page uses **“Both pages will be emptied. Run Storyboard to render them again. Previous versions stay in history.”** Do not promise an automatic render this caller does not request |
| Existing whole-stage rerun dialog on an actual fixed/reflowable switch | No checkboxes. **“Switching layout rebuilds every page in this book's page range. The pages are replaced only when the whole rebuild succeeds.”** **“Pages edited manually: {pageNumbers}”** when any, with ranges as above; **“Pages made before edits were tracked: {count}”** (including zero). Add Elias’s single disclosure line: **“Translations, Easy Read and speech for page text will need to be generated again. Image captions are kept.”** Translate it in every supported locale and keep it in this existing dialog, with no new screen or confirmation. Keep **“Cancel”** / **“Re-run”**. The same button confirms the entire required replacement window |
| Existing Sectioning replacement dialog | **“Replace these pages and reset their Storyboard”** and its existing manual-edit disclosure stay unchanged. This amendment adds no second consent popup to that action |
| Existing settings **Save & Re-run**, [`StoryboardSettings`](../../apps/studio/src/components/pipeline/stages/storyboard/StoryboardSettings.tsx) → [`useStageSettingsBar`](../../apps/studio/src/hooks/use-stage-settings-bar.tsx) | **Save & Re-run behaves exactly like Re-run.** Before saving, read the same protection snapshot the stage Re-run reads, for the pending settings. If no page is protection-kept (both work-projection groups are empty) and there is no layout switch, keep today’s save-then-queue flow with no dialog. B1-current AI and proved no-content blanks do not trigger confirmation. If any page would be protection-kept, or on an actual layout switch, wire and render the existing rerun dialog **before saving**: the same groups, boxes, zero-work sentences and unavailable Re-run as above, or the A4 copy for a switch. Cancel saves nothing, runs nothing and keeps the unsaved draft on screen. Confirm saves the captured settings and queues the bound run with the choices made in the dialog. Plain **“Save”** is offered on every Storyboard Settings tab, saves without running and opens no dialog. The existing leave guard uses **“Save & leave”** and saves without running when a run would need confirmation; no stacked dialog. Apply the narrow layout-safety exception in §D to both paths before any write. This is the narrow adaptation of the existing dialog, not current delivered behavior or a general #1254 refusal/atomicity redesign |

The existing merge action menu is
[`SectionActionsDropdown`](../../apps/studio/src/components/pipeline/stages/storyboard/components/SectionActionsDropdown.tsx).
Use the same scoped disclosure in
[`SectioningPageDetail`](../../apps/studio/src/components/pipeline/stages/sectioning/SectioningPageDetail.tsx)
`requestSectionMerge` / `requestStructuralOp` → `CascadeResetDialog` when its
structural merge affects protected Storyboard. Keep the existing “Confirm merge”
/ “Continue” surface; no extra confirmation.
Warnings must be computed from fresh protection data for both cross-page
participants, not only the open page. While either participant cannot be verified,
keep Continue unavailable using existing **“Loading saved content…”** /
**“Saved content could not be verified. Try again.”** wording and retry behavior.
A failed/missing neighbor read is not proof of no protected work; a successfully
loaded page with unknown authorship is valid legacy data, not a read failure.
API callers must provide equivalent named consent; bypassing Studio is not an
exception. No new warning screen is needed for a new book with no saved edits.

### Proposed technical contract

#### A. Server-owned page authorship and effective saves

Use optional `source: "ai" | "manual"` on `WebRenderingOutput`, reusing
`AuthoredContent`; absent authorship is unknown/protected. “ai” identifies a known
generated page (including deterministic/template/fixed generation), not necessarily
a model call. It cannot be inferred from Sectioning's tag, version numbers, cache
hits, matching HTML or completed attempts. Opening/importing never fabricates AI
origin or retroactively labels old pages. Keep all evidence inside the book.

Define one **server-derived effective classification** for stored rendering:
`ai`, `manual`, `unknown` or `merge-invalidated`; genuinely missing output is a
separate existence state. This is the shared policy result, not an extra user
badge or a client-settable override. Derive it from admitted authorship, import
protection and valid versioned merge evidence. Raw `source: "ai"` alone is never
sufficient across an import boundary. Import/replay must preserve manual origin
or select protected unknown; incoming merge markers cannot grant the exception.
The server exposes this result with the frozen scope receipt to dialogs,
publication and later #1205 selection. Those consumers must not independently
read raw `source` to bypass protection. A missing recipe/freshness record cannot
turn an unknown/imported page into known AI. Tests cover imported AI claims with
zero generation/refinement calls, including the later #1205 handoff.

The server derives transitions from the admitted operation and saved delta:

| Operation | Result on successful publication |
|---|---|
| Effective saved editor change to text, images, markup, layout, style, scripts, activity answers, **including an element font change** | Whole page `manual`; preserve atomic source/render save and existing source stamping |
| Effective accepted Ask AI/assistant edit | `manual`, even though a model performed the user-directed edit |
| Re-render with nonempty user-typed instructions (trim whitespace) | `manual`; do not treat automatic repair/system prompts as typed instructions. Successful instructed generation sets protection even if generated HTML happens to match earlier HTML |
| Uninstructed section rerender | Preserve page classification and all sibling content/answers; a manual badge or legacy protection stays |
| Book-wide font/typography settings, automatic repair or text carried from Sectioning | Retain rendering classification; source-only changes do not stamp rendering manual. Direct style/font edits sent with them still make a mixed save manual |
| Effective no-op Save; unchanged/unsupported Ask AI result | No content version or authorship change; diagnostic/LLM logs may still record the explicit AI attempt |
| Whole-page replacement explicitly chosen in the stage dialog; successful whole-page merge rerender | New generated `ai` page, no manual badge; prior authored versions remain in history |
| Same-page merge and its uninstructed merged-section rerender | Retain page classification so potentially edited siblings stay protected; only the merged sections may change |
| History restore / Revert | The selected version's actual classification; generated restore removes the badge, manual/unknown restore remains protected |

Client `source`, dirty flags, `renderingInSync`, or a claimed operation name cannot
downgrade protection. Carry over protected rendering on non-destructive copy/move
paths; the explicitly confirmed merges below are a separate structural action.
**Intentional page/bundle import is protected regardless of an incoming `ai`
claim.** Preserve reliably recorded manual origin; otherwise the newly admitted
rendering is unknown/protected in the legacy group. Incoming source flags and
merge-invalidation markers cannot grant ordinary replacement or an eligible
generated Revert baseline. Preserve imported source bytes/history; record the
protected classification in the current version/projection, without rewriting
history. This includes [`seedImportedStoryboard`](../../apps/api/src/services/adt-import/seed/storyboard.ts)
and replay/projection paths. Opening or reopening the same intact book is not a
new import and must not relabel or regenerate its stored pages. An intact Project
backup/archive copying the complete database, selected versions, project identity,
history and media is this portable-book reopen case; copied transient receipts
are invalid in the new book instance/path. Exported ADT seeding and intentional
part/page projection are import boundaries even when they originated in this app.
This compatibility distinction is a concrete technical proposal for normal review,
not permission to trust a projected incoming `ai` claim. Later deliberate
editing, Revert to a locally eligible baseline or confirmed whole-page generation
follows the transitions above; importing does not create a permanent global lock.

`StoryboardSectionDetail.handleRerender` currently combines generated edit-diff
instructions and the typed prompt before calling the API. Carry the admitted
user operation and its actual typed instructions separately from automatic
carry-over/repair text through the request, queue and publisher. A nonempty final
LLM prompt is not proof of a manual operation. A successful instructed render
whose HTML is identical still changes classification when needed; content-version
deduplication must not erase that transition. The effective no-op Save rule below
is a different operation.

An **effective no-op** compares both canonical editable payloads after identical
deterministic normalization, including meaningful HTML whitespace, styles/scripts,
image references, owners/order and activity answers. Ignore transport guards,
transient editor-only IDs and server diagnostic metadata. Catalog/text equality
alone is insufficient: a style/font/script change is an edit. Validate admission
and base versions first; an identical stale save still returns a conflict.

Return the canonical pair and existing versions for a true no-op; no duplicate
source/render versions, provider work from Save, freshness/review mutation or
downstream clear. If only one persisted side changes (including required source
authorship), version only that side within the paired transaction. Metadata repair
is an identified system operation retaining authorship, not an invented editor
change. Retain successor drafts and existing Save & leave behavior. Starting a run
does not silently save/discard drafts.

#### B. Ordinary reruns and frozen consent

##### Named schemas and transport contract

Define the additive Zod schemas in `packages/types/src/storyboard-preservation.ts`.
Existing [`AuthoredReplacement`](../../packages/types/src/content-authorship.ts)
and `protectedReplacements` keep their Sectioning/TOC semantics unchanged.
Do **not** widen that reset contract to `web-rendering`: Storyboard has two
protection groups, section-owner replacement, merge continuations, history restore
and all-window layout consent. A separate `StoryboardConsent` expresses those
scopes without turning Sectioning's reset/`replaceManual` choice into a general
Storyboard overwrite permission. All fields below are proposed API additions;
local prototype code is not approval or delivered API behavior.

| Schema/export | Fields and meaning |
|---|---|
| `StoryboardClassification` | `ai`, `manual`, `unknown`, `merge-invalidated`; missing is separate `exists: false`, not a fifth authorship |
| `StoryboardPageProtection` | `pageId`, display `pageNumber`, `exists`, effective `classification`; nonnegative selected `renderingVersion`, `sourceVersion` (semantic Sectioning), `treeVersion`, `activityVersion`; stable `sectionIds`; `legacyBlank: none \| fillable \| no-content` as defined below; `contentReceipt` and complete page `receipt` |
| `StoryboardProtectionSnapshot` | `targetLayout: fixed \| reflowable`, `layoutSwitch`, `inputReceipt`, `configurationReceipt`, ordered active `pages: StoryboardPageProtection[]`, `workProjection: StoryboardWorkProjection` and `workCount` from the same protection/work planner |
| `StoryboardConsent` | `action: stage \| layout-switch \| section \| merge \| unprune \| merge-render \| restore`, `inputReceipt`, optional `configurationReceipt`, selected `pages: StoryboardPageProtection[]`, `sectionIds` (default `[]`), optional UUID `operationId` for the matching merge |
| `StoryboardRenderOrigin` | `kind: stage \| editor \| assistant \| page-rerender \| section-rerender \| activity-regenerate \| unprune \| merge-render \| automatic`; `scope: page \| section`; optional trimmed `userInstruction` and separate `automaticInstruction` |
| `StoryboardRenderRequest` | Internal/server-returned continuation `{pageId, origin, sectionIds, consent?}`; no client-created merge exemption |
| `StoryboardRevertStatus` | `generatedVersion: positive integer \| null`, `unavailable: none \| unsafe \| null`, optional `protection` only on an explicit receipt read |

Receipts are SHA-256 hex digests, re-derived by the server, never bearer authority
from a supplied classification or version alone. Bind book instance/path/identity,
actual and target layout, persisted window, source/content/settings and relevant
prompt/template/style/font inputs. `configurationReceipt` supports the prospective
Settings→acknowledged Save transition. A page guard's `treeVersion: 0` means no
selected tree; it is **not** a persisted matching tree (see §C). Exact replay of
unchanged state is not a standing preference; a relevant successor version/scope
or input selection invalidates an unexecuted choice. Duplicate or broadened scopes
fail closed. The execution lifetime below distinguishes that admission check from
publication of an already-admitted run.

##### Resolved inputs and receipt lifetimes

[The recursive receipt defect](https://github.com/unicef/adt-studio/pull/887#issuecomment-7706188370)
must be corrected before #1312 merges. At execution admission, capture once the
prompts Storyboard actually resolves for its effective models, their reachable
partials, the selected rendering templates/partials and selected styleguide bytes.
Rendering, fingerprints and the separate #1205 evidence consume the same immutable
snapshot. Use the common resolver, including prospective draft overlays; do not
reimplement prompt precedence or hash whole prompt/template/styleguide trees.
Capture actual book/global selected sources, not unused guides, preview assets or
unselected `.versions` history. Fixed rendering needs no unused LLM prompts.

Before admission, validate current relevant inputs and explicit replacement
consent. A relevant Save/Restore selection change invalidates an older choice,
including A → B → A with identical final bytes: consume the common prompt store's
selection revision, separately from the effective-byte/cache digest. Do not use a
global revision that makes unrelated Captions edits invalidate Storyboard choices.
SPEC-0011 owns durable prompt storage/selection revisions and migration; this
amendment does not add a parallel prompt store or Sectioning consent protocol.
This is a shared-interface prerequisite, not a dependency on all of D: the producer
and #887 owners must identify the common per-resource selection-revision seam before
claiming the A → B → A criterion. Versioned template/styleguide selection must supply
its corresponding selector revision through that same resolver boundary; do not
pretend a content digest or unselected-history scan proves selection continuity.
Until the required seam is available, record that subcase as unverified. Do not
silently relax the guard, duplicate the store or claim the full criterion passes.

After admission, related or unrelated prompt/template/styleguide file saves do
not cancel remaining pages or change their rendered inputs. Same-run Resume uses
the original resource snapshot. Recheck live book identity, active window/layout,
source/owner/absence, selected rendering/tree/activity versions, image/font/shared
content and cancel/Skip state before new provider work and publication. Those
checks must not reread live prompt trees or compare the captured resource digest
with newly saved bytes. A new operation resolves current inputs and obtains fresh
consent where required. Never revive old consent after Stop or scope change.

Unprovable dynamic dependency evidence must not certify reuse; preserve supported
generation and actual request/cache identity without recursive history scanning.
#1205 owns that no-reuse decision and acceptance/cache policy. Record the inputs
actually used, not files current at completion. Identical effective bytes may
still reuse valid cached work; selection revision is replacement authority, not
an artificial freshness change. Ordinary polling/Library/startup gain no prompt
history, lock or migration reads from these protection checks.

All paths below are relative to `/books/:label`. The **same** consent schema uses
`storyboardConsent` on stage/config/merge/restore and `consent` on render requests.
The checkbox selections are the chosen server-classified page receipts: selecting
the legacy group cannot authorize manual pages or vice versa. No replace-all flag.

| Existing/new route | Request/response addition and compatibility |
|---|---|
| `GET /step-status?storyboardProtection=true` | Explicit action reads return `storyboardProtection`; routine status polling omits the expensive snapshot. Page-detail reads expose cheap `storyboardClassification` and `storyboardExists`, never replacement permission |
| `POST /stages/run` | Optional `storyboardConsent`, action `stage` or `layout-switch`; existing run and Sectioning/TOC fields unchanged. Reject a Storyboard receipt attached to a combined run starting upstream; it cannot survive assumed future source writes |
| `POST /pages/:pageId/re-render?sectionIndex=…` | Body `{origin?, consent?, targetSectionId?, prompt?}`. Index addresses the UI section; stable `targetSectionId` plus receipt/source versions prove its owner. Supported section replacement requires action `section`; missing-only unprune requires its exact owner and server-captured absence receipt, without another dialog |
| `POST /pages/re-render` | `{pageIds, requests?: StoryboardRenderRequest[], consent?: StoryboardConsent}`. Requests must name exactly the distinct requested pages; returned cross-page merge continuations carry each operation-bound `consent`. Batch scope cannot bypass single-page admission |
| `POST /pages/:pageId/sections/:sectionIndex/merge` and `/merge-cross-page` | Existing direction and `baseVersion` (plus neighbor `targetBaseVersion`) with required `storyboardConsent`, action `merge`; response adds `continuations: StoryboardRenderRequest[]` for committed operation only |
| `GET /pages/:pageId/storyboard-revert` | Cheap generated-baseline availability by default; `?storyboardProtection=true` obtains the fresh restore snapshot on deliberate Revert/history opening |
| `POST /versions/web-rendering/:itemId/restore` | Existing `version`/`baseVersion` plus `storyboardConsent`, action `restore`; use the same owner/layout checks for Revert and version list |
| `POST /storyboard-protection` | Read-only `{config, storyboardSettingsDraft?}` using the existing config schema/part window; with a draft returns `StoryboardSettingsPreview`, otherwise the existing target snapshot. Includes resolved pending inputs without saving settings/prompts/templates |
| `PUT /config` | Existing config and `includeEffectiveConfig`, plus `storyboardSettingsDraft?` / `storyboardSettingsConfirmation?`; the separate confirmation permits `stage` or `layout-switch`. `BookConfigSaveReceipt` returns `storyboardSettingsDigest` and acknowledged `storyboardProtection` for the bound Save-to-run handoff. Legacy `storyboardConsent` compatibility is retained, but simultaneous legacy consent and new confirmation refuses. Plain Save has no replacement consent. Full rules are below; this is not a general settings rollback contract |

##### Render origin and authority mapping

`origin` describes intent, never replacement permission. This is the complete
mapping for the single/batch render admission, queued work and publisher; #1205
consumes it and supplies only its fresh-call allowlist. Whitespace-only instruction
fields count as absent. Inconsistent kind/scope/action/instruction combinations
refuse before provider calls or destructive writes.

| `origin.kind` / allowed scope | Required authority / `consent.action` | `userInstruction` / `automaticInstruction` | Authorship and caller boundary |
|---|---|---|---|
| `stage` / `page` | Same layout: optional `stage` receipt; without it only ordinary known-AI/missing/merge-invalidated work. Real switch: `layout-switch`, complete active window | Neither accepts nonempty text | Ordinary full run; successful generated publication is AI. Missing whole-page origin resolves here |
| `page-rerender` / `page` | Same-layout whole-page admission uses `stage`, including explicit selected-page replacement when protected; no separate `page-rerender` consent action | Both allowed, kept separate | Typed text makes successful output manual; uninstructed permitted whole-page generation is AI. A layout switch must use the whole-window `stage` operation, not this targeted action |
| `section-rerender` / `section` | `section`, exact page/owners/versions, existing box button | Both allowed, kept separate | Explicit deliberate section action; typed output is manual, uninstructed output retains existing classification/siblings; missing-output initialization follows §C |
| `activity-regenerate` / `section` | `section`, same receipt and existing box as section Re-render | Both allowed, kept separate | Supported Classic Regenerate alias for a deliberate action; same authorship rules and custom/fixed restrictions |
| `automatic` / `section` on render routes | `section`, same scoped receipt and sibling/owner restrictions; no implied replacement permission | No typed text; automatic carry-over text allowed | Ordinary internal/carry-over action; retains existing classification; missing-output initialization follows §C. Missing indexed origin resolves here, never to a deliberate fresh kind |
| `unprune` / `section` | Request `consent` is optional; the server captures an `unprune` **absence/admission receipt** at admission for exact `targetSectionId`, revalidating absence/owner/version even when a client receipt is supplied | Neither accepts nonempty text | No user replacement consent or dialog because no saved output is replaced. Server authority is still required; genuine missing-only fill retains existing classification/siblings and ordinary cache; missing-output initialization follows §C |
| `merge-render` / `page` or `section` | `merge-render` plus matching server-written operationId, page/owner scope and current versions from committed merge continuation | Neither accepts nonempty text | No second user confirmation. Page-scope completion becomes AI; section-scope retains page protection. Invalid/unproven marker refuses |
| `editor`, `assistant` / internal saved-edit scope | Not accepted on re-render routes; existing guarded editor/Ask AI/assistant save transaction and selected-version/source guards apply, not a fabricated Storyboard replacement receipt | Typed edit request uses its existing dedicated save/AI interface, not these render transport fields | Effective saved delta is manual; no-op remains unchanged. Server owns the internal origin stamp |

`automatic/page` may describe internal book-wide typography/carry-over stamping,
but is not an accepted public render-route combination. Merge and restore
structural endpoints independently require `storyboardConsent.action` `merge`
and `restore`; Settings uses the separate `stage | layout-switch` Save
confirmation envelope below, with optional replacement consent of the same kind. These are not additional render
origin kinds. Only deliberate UI section Re-render/Classic Regenerate supplies
`section-rerender`/`activity-regenerate`; section index or lack of origin never
implies that intent. An indexed request with absent origin remains
`automatic/section` and **still requires scoped replacement authority**; absence
alone does not invoke missing-only unprune.

Nonempty legacy `prompt` is refused both without origin and alongside origin,
even if its text duplicates an instruction field; never silently discard or
reinterpret input. Empty/whitespace legacy prompt is equivalent to absence.
Updated callers omit it, send typed text only as `userInstruction`, and put
system/edit-diff carry-over only in `automaticInstruction` where allowed above.
Only the explicit user kinds can use typed intent for manual classification;
automatic/unprune/merge work cannot be relabeled manual by supplied typed text.
A stable target mismatch refuses before provider work. No kind permits an
unsupported custom/fixed scope or implicit full-page/window expansion.

Old whole-stage requests without consent may perform current ordinary AI/missing
work while keeping protected pages. Old targeted replacements/layout switches
without the required receipt fail safely. Keep read-only legacy access; do not
silently introduce a permanent import lock or use missing metadata as consent.
#1205 consumes this origin vocabulary and defines only its freshness allowlist;
it does not create a second typed-action protocol.


Default same-layout full reruns keep manual/unknown/imported pages, including
intentionally saved empty rendering. No generation/refinement request, content
version, identity retirement or activity/media replacement is performed for a
kept page. Unreadable or ambiguous existing output stays retained with the current
diagnostic; it is not silently treated as missing/generated. The narrow recorded
merge-invalidation state in §C is eligible missing work, not protected emptiness;
so is a legacy blank page with content to render, under §C's 12 December rule.

**Existing-book first run:** pre-tracking saved pages have no trusted source and
appear in “Pages made before edits were tracked”, as a page range. If all saved
pages are legacy and no missing/merge-invalidated work exists, defaults select
zero work: the exact zero-work message and its next-step sentence are shown and
Re-run is unavailable until the legacy box is ticked. The legacy box explicitly
opts those pages in; do not backfill AI origin or silently preselect it.
**No persistent legacy status is added to an existing book:** no badge, marker,
Revert control or message on the page. Protection is disclosed in this dialog,
the section Re-render box and the existing scoped merge confirmations; the latter
retain A3’s unknown-page warnings. This visible first-run effect is included in
normal product sign-off under A1.

Unprotected generated and genuinely missing pages follow **the current runner**.
Preservation does not wait for a new freshness planner, stale-only reuse or fresh
cache behavior. Existing AI pages may still rerender until #1205 lands. Keeping
protected pages never clears unresolved source warnings or certifies freshness.
Valid merge-invalidated pages appear in neither protection group and count as
work. Dialog counts use this same effective-classification/eligibility result;
later #1205 replaces AI-work eligibility and must update counts from that plan,
without changing protected groups or claiming current pages will regenerate.

The two boxes authorize independent frozen target sets; selecting unknown pages
does not authorize manual pages, and vice versa. On every open/book/scope/layout
change, clear both choices. The layout-switch variant has no boxes and requires
the entire window. Existing section Re-render and merge buttons provide scoped
consent after their disclosures. A boolean or cache bypass alone is insufficient.

The server-derived receipt binds the admitted book instance, action kind, current
and target layout, persisted active page/part window, effective inputs/config,
page IDs, and stable section owners for targeted work. Include selected rendering,
semantic Sectioning, positioned-tree and affected editable-activity versions,
explicit missing/deactivated states and protection. Show numbers in the UI; do not
require users to read version IDs. A section index alone is not a stable target.

Validate live guards before calls/mutation, again at queued execution and inside
publication under existing writer admission. Reject duplicate/foreign/out-of-window
targets, stale versions/live source or book inputs/owners/protection, scope broadening
and replay against a successor. Validate resolved resource choices before execution
admission; after admission prompt/template/styleguide bytes are frozen under the
lifetime rule above. A changed admission receipt needs a fresh choice in the existing
control, not silent refresh of consent. Cancel/restart grants no standing overwrite preference.
Unknown classification cannot become an unrestricted replacement permit.

Section Re-render preserves siblings and its page badge; typed instructions set
manual if it was generated/unknown. Existing custom-activity and fixed-layout
target restrictions remain: refuse unsupported scoped work rather than expanding
to a whole page/window. The warning is in the existing instructions box, never
a second modal. A prompt saying “preserve edits” is not a retention guarantee.

Enumerate the actual callers: `SectionEditPanel.onRerender` supplies this box;
`ClassicActivityPanel.onRegenerate` currently calls `handleRerender()` directly.
For a supported protected target, that Regenerate action must open the existing
section Re-render box with its warning and optional-instructions field, then use
that box’s button as consent. Do not create another dialog or bypass dirty, busy,
custom-activity or fixed-layout guards. Unsupported actions stay unavailable or
refused. `executeMergeSection` and `executeMergeCrossPage` instead use the existing
merge confirmation and its operation-bound scope; they do not need a second box.
Their automatic renders retain ordinary cache semantics here. #1205 owns fresh
behavior for the explicit section Re-render action, not every internal caller.

`SectioningOverview.togglePruneMutation` is another caller: after unpruning it
currently computes `needsRerender` with `sectionIndex` and truthy `html`, then
calls `reRenderPage`. Retained HTML must be reused without a rendering call.
Only **genuinely missing HTML for the exact stable section owner** may be filled,
using ordinary cache semantics, retaining an existing non-null page’s classification
and every sibling; initialization from missing output follows §C.
That missing-only fill needs no **user replacement consent/dialog** because it
replaces nothing; the server still captures and enforces its `unprune`
absence/admission receipt as specified in the origin mapping.
The server validates the unprune operation, current source owner, source/render
versions and actual absence before admission, at queued start and at publication.
If output now exists, refuse the fill rather than replace it. The client’s
`!s.html`/index test is not authority: an intentionally saved empty section/page,
retained pruned HTML, ambiguous ownership or malformed rendering is not missing
work. Source/render/history evidence must establish genuine absence; uncertainty
retains the current state. No automatic full-page fallback or force-fresh request
is permitted for this caller, and existing custom/fixed restrictions still apply.
Failure leaves the admitted unprune source change and existing rendering/history
intact with current missing-output diagnostics; no implied source rollback.

#### C. Structural merges, versioned emptiness and Revert

At the inspected baseline, `pages.ts` same-page merge joins two sections' HTML,
retires the removed section ID and remaps affected editable activities;
`StoryboardSectionDetail.executeMergeSection` optionally rerenders the survivor.
Cross-page merge moves semantic content, appends `{ sections: [] }` rendering
versions to both pages, retires the moved ID, remaps activities and then the UI
requests both page rerenders. Preserve these disclosed structural scopes, not a
new general-purpose merge or undo system.

Before mutation, freeze the existing confirmation's exact pages, section owners,
source/render/tree/activity versions and layouts. Both-page preflight/structural
writes are one transaction; stale/busy/malformed/history-identity rejection changes
nothing. Preserve surviving IDs, retire only the removed/moved identities through
the factories, and never reattach history or media by index. Remapping sibling
indices is allowed; their owned content/answers and IDs are not regenerated.

**Cross-page merge is an explicit destructive structural operation:** the confirmed
transaction replaces both active rendering records with a server-recorded merge
invalidation, retaining all prior rows/assets. It must not leave an incompatible
positioned tree presented as active usable HTML. Only affected activities are
invalidated/remapped by their existing owner rules. Subsequent same-layout page
rerenders publish generated pages incrementally; success removes the badge.
Failure/cancellation after the structural commit leaves the invalidated pages
unrendered and eligible for a later run, with their old HTML/history recoverable.
It does not undo the committed semantic merge or pretend old HTML matches it.
The UI retains the existing provider/no-provider consequence: without a usable
provider it leaves the pages needing an explicit later run.

##### Versioned storage and compatibility

All records remain in the book database through existing entity versioning; no
new storage service, schema migration, telemetry inference or history deletion.

| Record/export | Proposed persistence and lifecycle |
|---|---|
| `WebRenderingOutput.source` / `imported` | Optional `ai \| manual`; optional `imported: true` makes incoming AI claims effectively unknown. Effective saves/approved publication control transitions; no relabeling on open |
| `WebRenderingOutput.mergeState: StoryboardMergeState` | Strict `{operationId: UUID, pageIds: one or two unique stable page IDs, scope: page \| section, sectionIds: stable affected owners}`. Only the guarded merge writer creates it on new rendering versions in the structural transaction; cross-page scope identifies both participants and empty output. Same-page scope retains joined HTML, sibling output and prior origin |
| `WebRenderingOutput.renderTreeVersion` | Optional **positive** selected `fixed-layout-sectioning` version, recorded on the rendering in the same successful publication transaction as its fixed tree. No inferred timestamp/index/count pairing |

A selected `null` `web-rendering` is **missing work**, including a reset made
before this amendment and a historical null version selected by restore. It is
reported as `exists: false`, appears in neither protection group and counts in
`workCount`. The
current non-test writer is the existing confirmed Sectioning reset; no supported
editor action uses null to represent intentional blank content. No additional
reset-proof record is required or written. Keep the reset's existing transaction,
selection and history behavior unchanged; this grants no Sectioning replacement
eligibility. Distinguish null from a **non-null** empty rendering object: manual
and imported empty objects stay protected under A1 unless they carry the
valid server-created merge invalidation described here, and an `unknown` empty
object follows the legacy-blank rule below. Unreadable selected bytes
also remain protected, never converted into missing work by a parse failure.
An admitted automatic/uninstructed section fill starting from genuinely missing
output writes known generated origin; it must not strand remaining missing
content as protected unknown output. This does not widen the admitted section
scope, relabel an existing non-null protected object, or weaken the manual
classification of deliberate typed edits.

A matching successful merge continuation (or supported explicit retry of exactly
the merged owners) consumes `mergeState` through a new rendering version. A
failed render leaves the marker/history intact. A cross-page invalidation followed
by another same-page structural merge remains page-scope missing output until a
complete render succeeds; it must not become a protected empty dead end. An
effective editor clear becomes manual and removes obsolete merge state; untouched
placeholder Save is still a no-op. A marker is not a completed generated baseline.

Intentional ADT/part/page imports strip incoming merge authority and
foreign `renderTreeVersion`; preserve trustworthy manual origin or stamp protected
unknown. Replay cannot mint a new local operation from copied flags. Intact book
copies preserve versioned history/pairs, but never transplant transient consent.
An older build's plain `z.object` parser may drop `source`, `imported`, `mergeState`
and `renderTreeVersion` on a subsequent Save. The resulting untagged version is
unknown/protected.
No pairing or later #1205 recipe evidence may be borrowed for a different version.
Missing merge evidence never turns a `manual`, imported or non-empty object into
runnable work; the legacy-blank rule below needs no merge evidence and infers none. Selected null remains missing without inferring authorship or a generated
Revert baseline.
Safe downgrade **edits/reruns** are not certified by the original read-compatibility
requirement. These compatibility cases need explicit tests, not migration guesses.

**Legacy blank pages (decided 12 December):** pre-tracking merges may have left
unmarked empty non-null rendering objects that cannot be told apart from a page
blanked on purpose before tracking. Elias decided these are **not protected**;
the earlier compatibility limit, which kept them blank until the legacy box was
ticked, is withdrawn. A selected non-null `web-rendering` with no sections,
effective classification `unknown` and no import marker is classified by what
the page currently has to render, never by guessing a past merge:

- **Something to render** (current `page-sectioning` has at least one section
  with included content, per `hasRenderableContent`): the page is missing work.
  It is reported as `exists: false`, appears in neither protection group, counts
  in `workCount`, is filled from its current included source by the next ordinary
  run and is stamped generated on success. The blank version stays in history.
- **Nothing to render** (every section pruned or structurally empty, or no
  sections): the page is complete as it is. It appears in neither group, does
  not count in `workCount`, and no run renders it or writes a version for it.

Pruned content is never sent to a renderer, by this rule or any other; the
existing renderer already skips it before any model call. A `manual` blank page
(cleared by hand after tracking), an imported empty object, a page with one or
more rendered sections and unreadable selected bytes all keep their protection.
No merge evidence is inferred, written or required, and no history is rewritten.

**Same-page merge** affects the merged sections only; its uninstructed rerender
keeps the prior page classification. A later provider failure retains the committed
joined result, siblings and all pre-merge history. It cannot clear the whole page
badge merely because the target section was regenerated. With no provider or a
failed automatic rerender, use the supported-target recovery lines only when
section Re-render is supported (and a provider can be supplied). Otherwise show
the corresponding custom/fixed/unavailable variant above: retained custom HTML
can be edited through its existing source control; fixed-page replacement needs
a new explicit choice in the existing stage dialog; version history can be
reviewed without promising a safe baseline. Do not direct a protected page to an
ordinary stage run, which keeps it. Replace the current swallowed
`executeMergeSection` rejection with the visible existing error state; no
structural rollback or extra dialog. Keep unsupported scoped rendering refused,
with no automatic scope expansion, enabled custom/fixed bypass or layout switch.

The exception is for **Storyboard output invalidated by an explicit merge**.
Every existing Sectioning record, including empty/manual/unknown/AI records, stays
protected by SPEC-0003's ordinary missing-only rule. Original AC-13's protected
merged Sectioning pages do not make merge-invalidated Storyboard output a
protected empty page. An emptied source page after a
cross-page merge must not be repopulated by re-sectioning the PDF; render only its
current included source, possibly a legitimately empty result. “Next run fills
it” restores rendering coverage, not moved/deleted source content.

**Revert to last generated version**, the version-menu action that replaces a
separate “Revert manual edits” button, restores the highest earlier effectively
`ai` generated `web-rendering` page version eligible under current
ownership/layout guards, using the existing version history/restore API and
Sectioning's confirmation pattern. No earlier generated history means the action
is not shown; existing but unsafe generated history shows it unavailable with the
distinct copy above. The version list read returns each version's server
effective classification so the menu can label it edited or generated; a version
of unknown authorship gets no label and the client never guesses one. Do not guess
that an untagged old version is generated. Bind the selected target and current
page pair; block during dirty drafts/mutations and preserve drafts on conflict.
A merge-invalidated placeholder is not completed generated output, even if it
carries a malformed/imported `ai` claim, and cannot be selected as the baseline.
For fixed history require positive `renderTreeVersion`, the retained tree at that
exact version, compatible current stable owners/layout, and atomic selection of
both versions. Older unpaired fixed output cannot be guessed into a baseline.
**Known-AI unpaired output keeps its AI classification and ordinary-run eligibility**;
missing pairing only disqualifies it as a fixed Revert baseline. Unknown authorship
remains protected independently. Require the same layout kind and no contradictory stable owner; do not reinterpret historical HTML as a new
owner’s rendering. A source text/input/version freshness mismatch alone does
**not** make Revert unavailable: restore a safe stale baseline, remove the badge
and keep SPEC-0001’s existing out-of-date/coverage warnings so ordinary rerun can
update it. Source versions still guard against concurrent changes during restore,
not against historical staleness. A split/retirement must use existing safe owner
projection/omission rules; never reassign history by section index or silently
restore old Sectioning to force compatibility. If no earlier generated version
can be projected safely with the current owners/layout, retain current output and
show the unsafe-baseline copy. Version-list restore applies the same safety and
badge rules. Manual/unknown history retains its protection and every edited
version stays. No whole-window undo or implicit fixed/reflowable switch is added.

#### D. Success-only rendering and layout publication

Reuse [SPEC-0003's publication boundary](SPEC-0003-sectioning-modes.md#rendering-and-structural-edits).
Ordinary or explicitly replaced same-layout Storyboard pages publish a complete
validated HTML/tree/classification pair in one transaction, immediately available
before progress announces it. A failed, skipped, cancelled, stale or crashed
unpublished page retains its previous active pair/activities/media; already
committed pages stay committed. An instructed render becomes manual only on
successful publication. No late result may publish after cancellation.

An actual fixed↔reflowable switch uses all required pages in the persisted active
window. The existing rerun dialog discloses all-page replacement, lists manual
page numbers and the unknown count, with no boxes. Only after every required page
succeeds and all guards match may one transaction replace the entire window,
including positioned-tree deactivation for reflowable output. Missing/failed/
skipped/cancelled/stale pages, partial targeting or a commit failure keep the whole
old window. No previous output means first generation, still incremental.
The existing layout-switch dialog also carries the single translated cost line
from the wording table. This is disclosure before the same consent button, not
an instruction to delete or automatically regenerate downstream data. New page-text
IDs can be Missing in translations, Easy Read and speech after successful switching;
earlier versions stay in history. Retained image captions are not reset by the switch.

**Source reconciliation for that line** (develop `e2927e60a`, code inspection,
not a performed switch): fixed rendering uses positioned `textId` values
([`fixed-layout-rendering.ts`](../../packages/pipeline/src/fixed-layout-rendering.ts));
semantic rendering uses Sectioning node IDs. [`text-catalog.ts`](../../packages/pipeline/src/text-catalog.ts)
and [`output-catalog.ts`](../../packages/pipeline/src/output-catalog.ts) derive page-text
outputs by those IDs. Saved quiz questions/options use quiz-owned IDs, and glossary
terms/definitions use glossary-owned IDs; the same catalog builder retains those
separate entries. Their source freshness can still change with rendered content,
but their IDs do not acquire the same page-text Missing consequence; they are not
added to that regeneration warning.
Stored TOC entries and titles are retained: [`toc-generation.ts`](../../packages/pipeline/src/toc-generation.ts)
records section/chapter references and [`packaging/web.ts`](../../packages/pipeline/src/packaging/web.ts)
resolves navigation against current sections, retaining unmatched headings without a
link. Their references/freshness may need existing reconciliation after a switch;
TOC is not a separate entry family in this page-text catalog, so it is not named as
requiring the same translation/Easy Read/speech regeneration. This does not promise
that every downstream item stays current or authorize rewriting a stored TOC.

The original 6 December source map described missing Storyboard wiring. The
published preservation implementation now routes landing/page reruns through
`useStageRunConfirmation`, renders Settings confirmation content, and previews
actual layout switches before Save. The 12 December correction extends that path;
it must not remove those existing guards or describe them as still absent:

- `StoryboardLandingPage` → [`LandingPageShell`](../../apps/studio/src/components/pipeline/components/LandingPageShell.tsx)
  uses `useStageRunConfirmation`; actual switches require its complete-window A4
  variant even without protected pages or downstream output.
- `StoryboardSettings` renders `useStageSettingsBar`'s existing dialog/notice and
  busy state. Its same-layout branch previously saved directly. Extend only the
  protection-kept case to prospective draft confirmation; bind pending
  prompt/template bytes as well as configuration before the first write.
- For **Save & Re-run whenever a page would be kept or the layout actually
  switches**, resolve the target layout, active window and protection snapshot
  against the captured pending settings and current published layout before any
  `save()` call. Show the existing dialog first: the two-group variant with its
  boxes when pages would be kept, the A4 variant with no boxes on a switch.
  Cancel leaves persisted settings, prompts/templates, output and history
  untouched and retains the unsaved draft. Confirm admits that exact snapshot,
  then calls the existing save callback and queues only after acknowledgement
  and matching receipt checks. A changed draft/scope before confirmation refreshes
  the same dialog; mismatched acknowledged inputs refuse execution rather than
  silently broaden consent. General post-save refusal/failure atomicity stays
  under #1254; this amendment does not promise a new settings transaction/rollback.
- **Save & Re-run with no kept page and no layout switch remains save then
  queue, with no dialog.** Server default-keep protection still applies to every
  run as the backstop. Plain Save never opens the dialog. First generation
  remains the current no-edit flow.

**Plain Save and Save & leave (13 December decision).** Reuse the existing
Settings save bar on every tab, including General and rendering templates.
Plain Save persists the captured draft without a run or confirmation. If a run
would need the protection dialog, the existing leave guard saves without running
and its action reads **“Save & leave”**, never **“Save & Re-run”**. Where no
confirmation is needed, retain the existing save-and-queue behavior. Bind the
shown label and action to the same prepared draft/book scope; delayed preparation
must visibly keep the action busy until its meaning is known. If that meaning
changes before the click, refresh/refuse within the existing surface rather than
silently change the action. Do not stack the rerun dialog over the leave guard.

**Conditionally authorized layout-safety exception.** Current preview and export derive reader
layout from saved config while the selected rendering/tree may still have the old
layout: see [`adt-preview.ts`](../../apps/api/src/routes/adt-preview.ts),
[`package.ts`](../../apps/api/src/routes/package.ts),
[`export-service.ts`](../../apps/api/src/services/export-service.ts), and
[`web.ts`](../../packages/pipeline/src/packaging/web.ts) /
[`epub.ts`](../../packages/pipeline/src/packaging/epub.ts).
Until that mismatch is safe, retain Save & Re-run for a draft that actually changes
fixed/reflowable layout of existing published content, as Elias explicitly allowed.
Plain Save/Save & leave must not persist that transition. Explain in the existing
Settings/leave surface: **“To change this book’s layout, use Save & Re-run.”**
This is auxiliary implementation copy, translated in all supported locales.
For that draft, keep plain Save and Save & leave unavailable with the reason above;
the leave guard retains Stay/Discard, and the user returns to Settings for the
existing Save & Re-run confirmation. No new dialog, export gate or general rollback contract is added.

For these Storyboard Settings requests, derive the transition from the complete
effective config with `isFixedLayoutBook`, including `section_render_strategies`;
do not infer it from the General tab’s default-strategy field alone. Reuse that
read-only preflight before any save and revalidate it at the Settings config PUT
backstop. Plain Save carries the captured `storyboardSettingsDraft` without
`storyboardSettingsConfirmation` or replacement consent. This narrow correction covers the Storyboard Settings
save/leave flows and their API handoff; it adds no generic refusal to Sectioning
Settings or unrelated config callers. Every actual Storyboard run still passes
its existing layout-switch admission regardless of which surface saved a preference.

Check the **aggregate** draft before any prompt/template/config save, including
Save invoked from a prompt tab with a dirty General-tab layout field. Do not
silently strip that field or save only part of the draft. First generation and
an all-no-content window establish no old layout and do not need this exception.
An unrelated draft that leaves an already-saved pending layout unchanged must not
be blocked merely because a mismatch pre-exists. The implementation PR must show
both-direction preview/export evidence and disclose this narrow exception; it
must not claim to fix all existing post-confirmed run-failure states under #1254.

Cancel at the layout-switch confirmation changes nothing; cancellation after an
already-confirmed run starts retains prior output under the publication rules
above. A separately completed explicit prompt Save remains saved when a later
rerender choice is cancelled (C1). That is distinct from the unsaved switch draft.
This A4 wiring/ordering and layout-save exception are covered by the recorded
technical/product approvals; implementation evidence remains required. They do
not change #1254’s refusal/atomicity policy.

**No pre-generation deactivation for ordinary Storyboard reruns or their whole-
page replacement choices.** Sectioning's separately confirmed reset stays exactly
as SPEC-0003 defines it. The explicit merge structural commit in §C retains its
existing destructive active-output semantics; do not copy either action into
ordinary reruns. A combined run must not borrow Storyboard consent for a Sectioning
reset or claim a failed renderer reversed a previously confirmed structural action.

Retain history and physical files referenced by it: uploaded recordings, images,
pinned media and activity versions. Do not overwrite live assets while staging or
depend on disposable caches for restore. Reconcile actual changed inputs using
SPEC-0001; do not broadly clear downstream authored data/history or claim unrelated
outputs current. Preview/export retain qualified usable output and existing
omission/coverage warnings. A failed package publication keeps the last directory.

#### E. Boundaries, source coordination and technical review

This delivery adds a protection/consent gate to the current runner. Later #1205
supplies narrowed candidate selection, read-context expansion and cache policy;
those candidates consume §A’s server-derived effective classification, pass the
same gate and carry the same frozen receipt. It must not substitute raw `source`
for that result, including known-AI-without-recipe fallback. Reading
protected content as context or receiving extra provider results never authorizes
writing it. Staleness, cache misses, retry or force-fresh cannot remove protection.
No new SPEC-0001 selection design, forced-fresh UI or provider cache mechanism is
required here. New-book runs with no edits retain current behavior.

Shared producer seam: `planStoryboardWork(snapshot, consent?, eligibleAi?)`
returns `{work, manual, unknown, replacementWork: {manual, unknown}, workCount}`; each work item is `{pageId,
sectionIds?}`. A later recipe predicate may narrow **only known AI** to a stable
owner subset, never protected/missing/merge-invalidated work or an all-window
layout switch. The same plan supplies server counts and execution; no independent
client eligibility implementation. `createStoryboardPublication` owns protection,
owner-subset and atomicity checks. Its `accept(storage, accepted)` hook runs
**inside** the guarded transaction with `StoryboardPublicationAcceptance`
`{pageId, renderingVersion, sectionIds, contentChanged}`. #1205's typed version-bound
evidence must commit there, with its own documented durable cache recovery; a
post-commit callback alone proves neither acceptance nor crash safety.
`requiresOutputVersion(pageId)` may request an honest classification/evidence
version; it never turns no-op editor Save or repeated identical manual rendering
into content churn. This amendment owns authorship/consent/no-op rules; #1205
owns recipe/cache records and fresh-call eligibility, subject to its separate
technical review. No raw origin flag or cache result bypasses this seam.

No-op comparison overlaps [D4/#1042](https://github.com/unicef/adt-studio/issues/1042)
at Ask AI. Share its changed-only Sectioning comparison and retain its required
source stamping; adding a rendering tag must not erase that existing behavior.
Track the issue's acceptance separately; no history compaction or unrelated
Sectioning cleanup is authorized. #1206/SPEC-0012/#888 stays later source-alignment
work and is not a prerequisite. Do not revive old stacked branches.

#956 has now landed and is integrated in #1312. Same-run page Resume rechecks
current page/owner/version and live input guards against its original admission
and retains that run’s frozen rendering resources. A newly queued Retry is a new
admission with current resolved resources and fresh consent where required. Neither
path may revive consent from a stopped run or bypass live authored/source guards.
Page-local Skip/Resume remains valid, run/step cancellation wins, unreached queued
pages render only in their original queue slot, and durable skips clear only after
accepted publication. Fixed retries remain scoped; layout-switch Skip discards staged
output and retains the old window. Typed step-warning integration from current develop
must report the saved skips of unaffected pages after a partial retry. These are
integration obligations, not new skip policy or #1205 recipe/cache semantics.

Technical sign-off covers the named additive API, storage/import/older-parser
rules, positive fixed pairs, all existing callers and the delivery mechanism
below. The recorded product decisions are unchanged; implementation presence is
not evidence of approval.

### December 12 shared producer contract

“Kept” in Settings means protection-kept, not SPEC-0001 B1-current AI reuse.
The five product scenarios describe ordinary eligible work after protection;
#1313 may narrow known generated work without new dialogs or forced generation.
The old 54-page zero-work scenario assumes nonblank unknown pages; fillable old
blanks add ordinary work and proved no-content blanks never do.

**Version transport.** The existing debug version-list route returns optional
`storyboardClassification` for every `web-rendering` row, derived independently
from that row's effective provenance. `manual` labels `edited`, trusted `ai`
labels `generated`; unknown/merge-invalidated/null/imported-claim history is not
invented as generated. Other node lists are unchanged. Read and parse rows
individually so malformed history does not break unrelated rows. Revert's existing
`none` state hides the action/message; `unsafe` retains its disabled action in the
version menu with “Earlier generated versions exist, but none can be safely restored
with this page’s current sections and layout.” Safe-stale owner/layout-compatible
baselines remain eligible, and positive fixed tree pairing remains required.

**Legacy blank eligibility.** Proposed `StoryboardLegacyBlankState` is
`none | fillable | no-content`, an ephemeral server result included in
`StoryboardPageProtection` and its receipt, not stored provenance or a client bypass.
Only valid non-imported unknown `sections: []` qualifies. Included current source
makes it `fillable`/`exists:false` for work/protection; its old version remains
unknown. Proved fully pruned/structurally empty source makes it `no-content`:
no group, render, version or freshness/cache acceptance. Missing/malformed source
cannot establish that proof. Manual/imported blanks and nonempty rendering-entry
lists retain existing protection. Selected null and durable merge-invalidated
missing output keep their existing policy; do not infer broad empty-record exceptions.

A page-local `readStoryboardLegacyBlankState` shared by admission and coverage
uses current semantic Sectioning. Legacy positioned `fixed-layout-page` sections
with viewport/placement in that slot count as included content, not empty structure.
Where modern semantic content is proved pruned but an old dedicated fixed tree
remains selected, the exact no-content legacy blank has zero required coverage
without mutating either tree/history. Other fixed ownership/coverage remains unchanged.
A changed source/version invalidates that proof. Partial admitted automatic fills
use the publisher's captured missing fact to initialize generated origin without
stranding remaining missing content as protected unknown; typed edits still set manual.

**Counts and atomic switch.** `StoryboardWorkProjection` exposes
`{work, manual, unknown, replacementWork: {manual, unknown}, workCount}` through
`StoryboardProtectionSnapshot.workProjection`; work arrays use stable
`{pageId, sectionIds?}` and groups contain `StoryboardPageProtection[]`.
One planner supplies counts and execution, including #1205's known-AI predicate.
UI uses the ID-union of actual work and selected replacement work, not raw group
lengths or duplicate eligibility logic. Both confirmation trigger and submit use
these groups; `no-content` does not re-enter a dialog merely because it is non-null unknown.

Layout consent still binds the complete window. The publisher captures inputs and
selected output versions for required replacements **and** unchanged no-content
members, stages only required output, then revalidates both sets in the atomic
transaction. Any changed no-content proof, required-page failure, Skip or cancellation
keeps the old window. No empty generated version/tree/reset marker is created to
satisfy completeness. The existing displayed-layout resolver ignores blank HTML;
an all-no-content window therefore is not an actual layout switch. It stays an
ordinary no-dialog no-work case, as does B1-current AI. A valid no-checkbox switch
dialog has positive required work. “Tick a box above…” appears only with the
protection boxes, never in a no-checkbox switch dialog; stale previews refresh/refuse.

**Prospective Settings.** Proposed `StoryboardSettingsDraft` is
`{config, prompts: [{name, modelId, content}], templates: [{name, content}]}`,
validated with the existing prompt/template name/path/model rules. Normalize both
configuration copies with the existing Save schema before equality/receipt checks,
including legacy or mixed-case model IDs. Preview is read-only,
resolves the same effective defaults/overrides as runtime (#964), and includes the
pending prompt/template bytes and dependencies. No preview write or provider call.
Conflicting duplicate draft destinations refuse rather than silently drop one edit.

`StoryboardSettingsPreview` returns `protection`, `plan: StoryboardWorkProjection`, `beforeInputReceipt`,
`draftReceipt`, and `prospectiveEffectiveInputsDigest`. The last is a digest of effective
resolved inputs, **not** the full saved snapshot's `inputReceipt`: the latter also
binds book/scope/selection authority. Historical filenames and directory contents
are not effective rendering inputs.
The same overlay supplies consumer recipe eligibility without changing B1 policy.
`readStoryboardSettingsInputs` returns read-only `promptSourceOverrides` and
`templateSourceOverrides` absolute-path→text maps. The former feeds
`createPromptEngine`'s `sourceOverrides`; template readers consult the latter
before filesystem/fallback resolution. Preview creates no temporary files.
The draft receipt binds all intended writes; the effective-input digest binds only
resolved rendering resources. An irrelevant prompt draft is still saved, but must
not become a resource dependency or force ordinary work. Use the same resolver
for editor selection, prospective inputs and actual execution; no second
`selectedPromptFiles` precedence algorithm or whole-directory fallback.

`StoryboardSettingsConfirmation` carries `kind: stage | layout-switch`, those three
bindings, `configurationReceipt` from the target protection snapshot,
`pages: StoryboardPageProtection[]`, and optional `replacement: StoryboardConsent`.
It is Save admission, not replacement authority. Both boxes unticked is valid when
ordinary work exists, without fabricating nonempty replacement consent. The new
Settings fields are `storyboardSettingsDraft` and `storyboardSettingsConfirmation`
on the existing config PUT with `includeEffectiveConfig:true`; the prospective
POST accepts `{config, storyboardSettingsDraft}`. A POST without the draft keeps
its existing snapshot response. Ambiguous simultaneous legacy `storyboardConsent`
and new confirmation are refused. Existing render-route
`storyboardConsent`/request-local `consent` naming and authority stay unchanged.

Capture draft/book/request scope before preview and confirm before **any** save.
Re-POST the captured preview as preflight and require unchanged saved inputs/draft/page
content receipts. Save only that draft. The final config PUT validates Settings-specific
content/config receipts, recomputes the prospective effective-input digest from saved
bytes, and returns `storyboardSettingsDigest` plus the acknowledged
`storyboardProtection` snapshot. Remint run consent only from that matching
acknowledgement with exactly the selected replacement scope; old page receipts include
pre-save input hashes and cannot be passed to generic run-consent equality checks.
Changed active drafts refuse before Save with visible verification feedback and
require a fresh preview in the same dialog; obsolete book/run responses are ignored.
Acknowledgement must not erase successor
drafts or queue in a different book. Cancel writes/queues nothing. Separate prompt/template
saves are not a cross-file transaction: post-confirm partial save/refusal still belongs
to #1254, and a mismatch refuses queue rather than claiming rollback.

Plain Save and the leave guard follow the answered 13 December decision and the
layout-safety exception in §D. No-protected/no-switch Save & Re-run retains
save-then-queue without a dialog. No recipe/currentness or
cache acceptance records are introduced by this producer contract.

### Acceptance criteria for this amendment

Original AC-1–19 and D1–D6 keep their scope/evidence. New criteria are uncompleted;
tag implementing tests `SB-AC-n:`. Recorded product direction is not a test result.

- [ ] **SB-AC-1:** Effective saved direct and Ask AI/assistant edits set server-owned page `manual`, including element font/style and mixed edits. Successful typed-instruction rerender sets manual even with identical HTML; automatic prompt text alone does not. Uninstructed section rerender, book-wide typography, carry-over and repair retain classification. Spoofed client origin cannot downgrade it; the existing **“Edited manually”** wording is reused on the page-list thumbnail marker.
- [ ] **SB-AC-2:** Valid no-op saves and unchanged/unsupported Ask AI results retain selected versions/classification without content churn or freshness mutation. Save makes no provider call. Identical stale saves still conflict; canonical responses preserve successor drafts and Save & leave behavior.
- [ ] **SB-AC-3:** Ordinary full reruns in both layouts retain manual/unknown/imported and intentionally empty protected output (legacy blank pages follow SB-AC-9), without rendering/refinement calls or versions for kept pages. Malformed output is retained/diagnosed. Other generated/missing work uses current runner semantics without requiring #1205. An intentional import with an incoming `ai` claim is still protected; replay cannot bypass protection. Dialogs, publication and the #1205 handoff consume server effective classification, not raw origin flags. Reopening an intact book preserves its classification.
- [ ] **SB-AC-4:** Existing whole-stage dialog displays page numbers as ranges and the two exact independently default-off boxes; each affects only its own group. Choices reset on open/book/scope change. Zero-work copy and its next-step sentence reflect the server eligibility and claim no regeneration/provider work when none is eligible; Re-run is unavailable while no page would be regenerated and becomes available when a ticked box makes work eligible. No new dialog/screen or unsaved-draft loss occurs.
- [ ] **SB-AC-5:** Admission, queued execution and publication enforce book/page/stable-section/version/input/protection-bound consent. Missing, duplicate, foreign, outside-window, stale/broadened or replayed requests fail without destructive writes; relevant settings/selection changes before admission require current consent, including A → B → A. Already-admitted runs keep captured prompt/template/styleguide inputs through publication and valid Resume; unrelated edits and unselected history neither invalidate consent nor add per-page resource reads. Live authored/source/layout/version guards remain enforced.

<a id="sb-ac-6"></a>
**SB-AC-6 — complete only when every child below has passing evidence:**

- [ ] **SB-AC-6.1:** Existing section Re-render box shows the exact manual/legacy warning and its button supplies consent without a second dialog.
- [ ] **SB-AC-6.2:** Uninstructed targeted replacement retains sibling HTML/answers and prior page protection.
- [ ] **SB-AC-6.3:** Typed instructions set manual, including the first identical-output classification transition; automatic prompt text alone does not.
- [ ] **SB-AC-6.4:** Supported ClassicActivityPanel Regenerate routes through that existing section box.
- [ ] **SB-AC-6.5:** SectioningOverview unprune reuses retained HTML by its stable owner without a rendering call.
- [ ] **SB-AC-6.6:** Server-proven genuinely missing HTML may be filled for exactly that owner without replacement consent, using ordinary cache and retaining existing classification/siblings; initialization from genuinely missing output follows §C without leaving protected unknown partial output.
- [ ] **SB-AC-6.7:** Intentional empty, malformed and ambiguous output cannot authorize a missing-only fill; a legacy blank page that is missing work under SB-AC-9 is missing output, not intentional empty.
- [ ] **SB-AC-6.8:** Admission, queued start and publication recheck absence, owner and versions; a fill is refused if output now exists.
- [ ] **SB-AC-6.9:** Unsupported fixed/custom targets refuse without broadening scope.
- [ ] **SB-AC-6.10:** Failed/cancelled rendering retains previous selected output; a committed unprune source change is not silently rolled back.
- [ ] **SB-AC-7:** Revert is an action inside the existing version menu, with no control in the Storyboard top bar; it uses the existing Sectioning confirmation pattern to restore the newest earlier eligible explicit generated page, removes the badge and allows ordinary regeneration. Listed versions are labelled edited or generated from server classification, with no label for unknown authorship. Version-list generated restore agrees. Merge-empty/imported placeholders are not generated baselines. Safe source-stale baselines remain restorable with existing freshness warnings; conflicting owners/layout pairs cannot be reassigned. With no generated history the action is absent and nothing is shown in its place; existing-but-unsafe generated history shows the action unavailable with the exact copy; conflicts/dirty drafts/unsafe layout pairs are handled without losing saved edits/history/media.

<a id="sb-ac-8"></a>
**SB-AC-8 — complete only when every child below has passing evidence:**

- [ ] **SB-AC-8.1:** The existing cross-page confirmation discloses both participants and guards their source/render/tree/activity versions and stable owners.
- [ ] **SB-AC-8.2:** Unavailable neighbor protection fails closed without omitting its warning or permitting Continue.
- [ ] **SB-AC-8.3:** The structural transaction commits both new versioned invalidations and the disclosed source change while retaining surviving identities, prior history and referenced assets.
- [ ] **SB-AC-8.4:** Supported automatic continuation rerenders only the affected page scopes under operation-bound admission/publication.
- [ ] **SB-AC-8.5:** Post-commit render failure leaves eligible missing output and committed structure, without protected-empty dead ends or silently resurrected old HTML.
- [ ] **SB-AC-8.6:** Same-page merge and its continuation replace only merged owners, retaining siblings/answers and page protection, with disclosure explicitly limited
  to the merged sections; an already page-invalidated continuation retains its page scope.
- [ ] **SB-AC-8.7:** No-provider/immediate/late failure guidance uses the exact supported Re-render or custom/fixed/unavailable recovery variant; no swallowed failure or unsupported action is introduced.
- [ ] **SB-AC-8.8:** SectioningOverview’s existing ConfirmDialog applies the same disclosures and guards, and promises no automatic render it does not submit.
- [ ] **SB-AC-9:** A recorded merge-invalidated empty Storyboard page is in neither protection group, counts as work and is filled from current source on the next run. Selected null rendering, including historical reset output and a null selected by restore, is also missing work without extra reset evidence, reported as `exists: false`, in neither protection group and counted in `workCount`. Automatic/uninstructed section fill from missing output does not strand remaining missing content as protected unknown output. A legacy blank page (non-null rendering with no sections, `unknown`, not imported) is missing work when its current Sectioning has included content to render, and is left untouched, in neither group and outside `workCount`, when everything on it is pruned or empty; no merge is inferred and pruned content is never rendered. `manual` and imported empty rendering remains protected without migration heuristics; malformed selected bytes remain protected, and arbitrary empty Sectioning stays retained by ordinary Sectioning. No inferred history deletion, moved-source duplication or client-authored exception marker is allowed.

<a id="sb-ac-10"></a>
**SB-AC-10 — complete only when every child below has passing evidence:**

- [ ] **SB-AC-10.1:** Same-layout successful HTML/tree pairs become immediately readable before progress announces publication.
- [ ] **SB-AC-10.2:** Later failure, Skip, cancellation, stale result or crash retains unpublished old pairs and already committed successes.
- [ ] **SB-AC-10.3:** An actual layout switch uses the existing rerun dialog with no boxes and complete active-window disclosure/consent, including the single translated page-text regeneration/image-caption retention line specified above; no additional confirmation or screen.
- [ ] **SB-AC-10.4:** Layout-switch publication is atomic: any required-page failure or commit/guard failure retains the whole old window and its pairs.
- [ ] **SB-AC-10.5:** Settings Save & Re-run displays the rerun dialog before any pending settings/prompt/template/content save whenever a page would be kept or the layout actually switches; Cancel persists nothing, queues nothing and keeps the draft.
- [ ] **SB-AC-10.6:** Save & Re-run with no kept page and no layout switch remains save then queue without a dialog or general #1254 rollback promise; with a kept page it offers the same groups, boxes and zero-work rule as the stage Re-run. Plain Save is available on every Storyboard Settings tab and saves without running or a dialog; when confirmation would be needed the leave guard saves without running and reads Save & leave. The conditionally authorized layout exception in §D applies to both: a new unsafe layout transition requires Save & Re-run, checked before any aggregate draft write.
- [ ] **SB-AC-10.7:** First generation remains incremental.
- [ ] **SB-AC-10.8:** Ordinary reruns and their replacement choices never perform the merge/Sectioning pre-generation reset.
- [ ] **SB-AC-11:** All prior versions and referenced media remain restorable after disposable cache removal. Unaffected identities, output, activities and files remain; SPEC-0001 source freshness and SPEC-0003 coverage/owner-omission rules hold. Protected pages gain no automatic freshness acceptance. Fresh API/CLI generation stamps known origin, without asserting existing-book CLI resume safety.
- [ ] **SB-AC-12:** Existing controls use the precise wording above, including scoped merge warnings, Revert and layout switch. No pill, badge, button or sentence from this amendment appears in the Storyboard top bar, which gains no element and does not wrap because of this work; a page made before edits were tracked has no persistent status, while the Re-run dialog, section Re-render box and existing scoped merge confirmations disclose its protection. All added/changed copy is translated in every supported locale (en/pt-BR/es/fr/sq/uk today). UI/API paths, including alternative save/merge entry points, share protection/consent. Integrated #956 retry/resume and separate #1205 reuse cannot bypass this gate; neither authorizes broader replacement. Same-release coordination does not merge their code ownership.

Stable mapping for earlier tests, slices and #1205 references: `SB-AC-6` →
`SB-AC-6.1–6.10`; `SB-AC-8` → `SB-AC-8.1–8.8`; `SB-AC-10` → `SB-AC-10.1–10.8`.
The parent anchors and original meaning remain; they are roll-ups, not checkboxes.
Record child IDs in new evidence; old parent-tagged tests must identify which
children they cover. All other SB IDs and original AC-1–19/D1–D6 remain unchanged.
No local test or code-review result checks off this draft's future implementation.

### Test matrix and scoped implementation slices

Use disposable synthetic books and real routes/storage with stub providers. Seed
AI/manual/unknown/imported, intentional non-null empty, legacy blank with and
without content to render, historical/current selected
null, merge-invalidated empty, malformed
and legacy-owned pages; multiple sections, fixed pairs, activities, part windows,
shared IDs and uploaded media. Check provider requests, selected versions, raw
retained history, physical assets and reader output independently.

| Tests to add/extend | Criteria | Cases |
|---|---|---|
| `web-rendering.test.ts`, API `pages.test.ts`, save/Ask AI/assistant and targeted service tests | SB-AC-1/2/3/6 | Element font/style versus book typography; mixed edits; no-op normalization; unsupported AI; typed/empty/whitespace/repeated instructions; identical instructed result; forged source/operation; typed versus automatically combined prompt; sibling retention |
| `manual-edit-survival.test.ts`, stage/fixed-render and queued-task tests | SB-AC-3/4/5/11 | Both checkbox combinations independently; protected-only no-work; imports claiming AI or merge invalidation, intact-book reopen; current-runner AI/missing behavior without #1205; page/window/config/version/activity race; equal version numbers in different books; replay |
| Storyboard `SectionEditPanel` / `StoryboardSectionDetail`, shared confirmation, page-list marker and header tests | SB-AC-1/4/5/6/10/12 | Exact labels; page ranges; Re-run unavailable at zero work and available after a tick; thumbnail marker on manual pages only; header controls unchanged on manual, legacy and generated pages; one existing Re-render box/button; no stacked modal; book A→B→A, reopen, actual switch confirm-before-save with Settings dialog rendered, Save & Re-run without a dialog when no page is kept and with the dialog rendered before save when one is (Cancel saves nothing), plain Save on General/template tabs with protected pages, truthful prepared Save & leave, aggregate layout-draft refusal before any writes, delayed label/draft/book races, both-direction preview/export safety, ClassicActivityPanel Regenerate, SectioningOverview unprune retained/missing/intentional-empty and owner/absence races, draft races, manual versus legacy groups, no user-facing version numbers |
| Revert/VersionPicker/guarded restore and immutable-media tests | SB-AC-7/11 | Highest earlier eligible AI version, later AI versions ignored, absent baseline/legacy (action not shown), edited/generated/unlabelled version rows, generated/manual/unknown history restores, merge placeholders excluded, safe source-stale restore versus contradictory owner/layout/tree, absent versus unsafe baseline copy, busy/current-version races and successor drafts, cache cleanup |
| Same/cross-page merge route and UI tests; Sectioning structural/ID tests | SB-AC-5/8/9/12 | Manual and unknown on either/both participants, only merged sections on same page, sibling IDs/answers, stale/unreadable second-page protection, supported/custom/fixed same-page recovery copy, all three merge confirmations, provider failure/cancel after structural commit, restart, exact disclosure, versioned empty reason excluded from both groups and counted as work, legacy blank page filled when it has included content and untouched with no version when fully pruned, forged/legacy empty marker, no-op Save of a merge placeholder, no PDF source refill |
| `storyboard-publication.test.ts`, Sectioning lifecycle and package/preview coverage tests | SB-AC-9/10/11 | First page visible while next slow; both layout directions disclose the page-text cost before consent, retain earlier output versions/image captions, and do not falsely list quiz/glossary/TOC as the same catalog-ID regeneration; transaction rollback/crash/reopen/late result; both layout directions and part windows; all-window failure retention; no ordinary reset; merge exception separate from Sectioning reset; historical/current selected null regenerates by default without extra proof, restored null versus non-null empty/unknown protection; retained media and prior package |
| Resolved-input snapshot and publication regression tests | SB-AC-5/10/11 | Related/unrelated book/global Captions saves during held rendering and Resume; next admission sees relevant edits; common-store Save/Restore A→B→A invalidates old consent but identical bytes can reuse cache (identify the shared selector-revision seam first; keep this subcase unverified while it is absent); preserve live manual/source/window/layout/Skip guards. Reproduce Guillermo’s control/book/global fixture and count only one post-capture `assertPageAdmission`: unrelated Captions Liquid reads must remain 0 with `.current` fixed on `0.liquid` and 0/300 unselected versions, not reported 1/301. Count actual resource reads/entries/bytes across 1/20 pages and 1/3 languages, no post-capture resource/history scans; timing and Windows results remain separate evidence |
| Six-locale (en/pt-BR/es/fr/sq/uk) extract/compile/lint plus existing Studio walkthrough | SB-AC-4/6/7/8/10/12 | Actual existing controls, quoted/adapted copy, no new screens/dialog types, thumbnail-marker states after each action, top bar unchanged and unwrapped at a narrow window, imported book, zero work and layout switch |

For reviewed delivery, use independently reviewable implementation
slices (split again above the repository's ~1,000-line / 25-file budget):

1. **Classification, merge state and effective saves:** shared server effective
   classification/import guards, no-op comparison, fresh generator stamps and
   durable merge-invalidation state in the same foundational slice;
   per-version provenance transport and guarded legacy-blank eligibility;
   SB-AC-1/2/3/7/9/11. Coordinate D4/#1042; no legacy backfill. Do not expose the marker
   or enable new replacement paths before the whole-stage gate is integrated.
2. **Whole-stage protection and existing dialog:** filter both layouts, consume
   classification for groups/work counts, independent choices, guarded full-page
   replacement and complete-window layout variant including the narrow Settings
   prospective confirm-before-save, every-tab plain Save, conditional Save & leave
   and the aggregate layout-safety exception; SB-AC-3/4/5/10/12. Enable the thumbnail marker only
   together with these guards. Current AI/missing selection needs no #1205.
3. **Targeted edits and Revert:** existing section box/button and activity caller
   routing, typed intent, sibling retention, safe stale restore versus unsafe
   ownership/layout, Revert inside the version menu with version labels, and localized copy;
   SB-AC-6/7/11/12. No new fresh-run cache behavior in this slice.
4. **Merge consent and cross-path acceptance:** scoped existing confirmations,
   both-page protection reads/guards, consume the foundational merge state,
   visible same-page recovery and cross-page refill, identity/media/history
   matrix; SB-AC-8/9 and full SB-AC-1–12 integration evidence.

Current correction ownership: the producer owns resolved-input snapshots/live
publication guards, selection-revision integration and per-version/legacy-blank
transport (SB-AC-3/5/7/9/10/11). The separate Settings/UI owner consumes that contract
for save/leave/layout preflight, marker/menu/rerun controls and six locales
(SB-AC-1/4/6/7/8/10/12). #1205 consumes the same frozen resources and work projection;
it owns recipe/cache policy, not preservation authority. Agree shared-file ownership
and a pinned producer interface before concurrent wiring; each chunk records its
actual AC contribution and final combined coverage, not premature closure.

**Historical slice mechanism agreed by Alexey, subject to these conditions:** keep the
complete #1204 application set on `feat/1204-storyboard-rerun-preservation`.
Review bounded logical slices, normally about 1,000 changed lines / 25 files
excluding generated catalogs, through **slice PRs targeting that integration
branch directly**, never another slice branch or `develop`. Each slice merges
only after **one non-author human approval and green CI**; enforce both manually
because the ruleset enforces neither outside `main` and `develop`. The
repository's pull-request CI is not restricted to a develop base. Record exact
reviewed base/head, child AC evidence, approval and CI per slice; split larger
slices again as needed. **Merge `develop` into the integration branch; do not
rebase reviewed ranges.** Preserve their approved commit identities.

Promote the combined #1204 head to `develop` only after slices 2–4 and their shared
foundation pass together and the amendment has technical/product sign-off. The
single promotion PR links every approved slice range. Its human review covers
**only previously unreviewed develop merges, their conflict resolutions and CI on
the combined head**; approved slices are not reviewed again. Re-run combined-head
checks and require green CI before promotion. This records Alexey's conditional
delivery agreement, not technical approval of this amendment or implementation.
`develop` ships betas, so no partial slice 2–4 application merge is allowed there.
No runtime feature flag is proposed. The documentation-only amendment can merge
independently first. #1205 is a separate successor and is excluded from #1204's
promotion. This is independent source/review ownership, subject to the mandatory
same-release hold below, not permission for a preservation-only beta.

**Current correction delivery:** keep #1310/#1312 and their review history.
The accepted full-draft format does not require replacing #1312. Review further
corrections as bounded coherent chunks; prerequisite/follow-up PRs may be stacked
only when dependency is real and the residual AC coverage is explicit. Do not ship
an unsafe partial preservation state merely to meet the review budget. A docs-only
revision can merge first. Producer, Settings/UI and reuse implementation retain
separate owners; final composition requires combined-head checks and human review.

**Release (decided 12 December):** #1204 and the #1205 Storyboard delivery reach
users in the same release: merge #1310 → #1312 → #1309 → #1313, with no beta
cut from `develop` between the two implementations. The release owner must confirm
that operational hold before #1312 merges. Pages
generated in that gap would carry no record of their inputs, and the first
Storyboard run after #1205 would regenerate each of them once.

[Elias permits Storyboard before the separate post-D shipped-update freshness
policy](https://github.com/unicef/adt-studio/pull/887#issuecomment-7817140451).
That later SPEC-0001 policy includes #1313 recipes; it is not implemented here.
The [answered desktop upgrade conditions](https://github.com/unicef/adt-studio/pull/887#issuecomment-7856171732)
remain release preparation: Windows pre-uninstall rescue in the Storyboard and
intervening installers, required disclosures, and separate Models/Speech persistence
with D. The separate collapsible attention-box UI is outside preservation scope.
Those decisions do not certify installer tests or authorize a release.

These are planning slices of the one preservation delivery, not permission to
ship an overwrite bypass between them. **Slices 2–4 reach users together** with
the complete stage, targeted and merge behavior. Refusing unsafe protected
replacement while a development slice lacks its guard/disclosure is interim
development safety, not a shipped partial UX; keep ordinary editor use.
Only a complete A1–A4 acceptance pass claims the preservation delivery shipped.
Reverting implementation must retain fields/history and disable unsafe reruns
rather than silently restore overwrite behavior. Older-read compatibility does
not certify old-build editing/regeneration. Local tests, hosted CI, non-author
review/product sign-off and release verification remain distinct.

### Later #1204 residuals — retain, reproduce, then slice

| Residual | Existing-contract coverage | Proposed later work; not acceptance claimed here |
|---|---|---|
| [#736](https://github.com/unicef/adt-studio/issues/736) | SPEC-0001 source reconciliation, free Save, guarded Easy Read and physical-history retention; SPEC-0002 protected entities; the old whole-book deletion diagnosis is superseded | Reproduce remaining Easy Read, unknown-authorship and restore paths through cosmetic/text/image saves. Patch only a demonstrated gap; retain corrections and every version, not merely caches |
| [#747](https://github.com/unicef/adt-studio/issues/747) | SPEC-0001 preserves manual speech/recordings and derives generated-audio freshness from actual provider inputs | Test dirty display→speech, speech→display and a successor draft during save; choose coordination/ordering/atomic save within the contract. Include normalization-profile Save & Re-run and valid uploads. No blanket invalidation |
| [#649](https://github.com/unicef/adt-studio/issues/649) | SPEC-0001 Save is non-destructive and Save & leave waits for persistence/drafts; current Storyboard entry points share save handlers | Audit remaining floating-save callers, conflicts, cancellation and async dialog snapshots. Disclose actual replacement effects in one dialog where needed; do not resurrect the obsolete cascade-reset warning or stack modals |

These stay in #1204 in the order #736 → #747 → #649, after the A1–A4
preservation delivery and Storyboard #1205 B1/B3/B4/B5, per the supplied reply.
No issue closure, original D1–D6 resolution, implementation completion or release
qualification follows from drafting this section.
