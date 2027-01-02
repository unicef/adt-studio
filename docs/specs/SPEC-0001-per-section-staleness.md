---
id: SPEC-0001
title: Catalog-based freshness and scoped regeneration
status: in-review
owner: "@ksokolovic"
approvers: ["@elasticsounds"] # Product reviewer; non-author integration approver is still unassigned.
issues: ["#735", "#131", "#733", "#736", "#619", "#626", "#1205", "#1085", "#837", "#731"]
prs: ["#879"]
adr: "docs/DECISIONS.md#adr-024"
created: 2026-09-10
updated: 2026-12-31
amendments:
  - issue: "#1205"
    status: approved
    prs: ["#1309"]
    approvers: ["@rechkunov", "@elasticsounds"]
    technical_reviewer: "@rechkunov"
    product_reviewer: "@elasticsounds"
    implementation: in-review
    implementation_prs: ["#1313"]
  - issue: "#1205"
    scope: "B6 generator reuse"
    status: approved
    prs: ["#1524"]
    approvers: ["@rechkunov"]
    technical_reviewer: "@rechkunov"
    product_direction: "recorded 2026-12-30 by the spec owner; see #1205-b6-amendment"
    implementation: in-progress # TOC (#1529), Glossary (#1538) and Quiz (#1534) consumers landed, with tests #1539 and #1540; AC-29–AC-42 not yet formally checked
    implementation_prs: ["#1529", "#1538", "#1534", "#1539", "#1540"]
---

## Decision under review

**Current amendment:** [#1205 Storyboard reuse and fresh section Re-render](#1205-storyboard-amendment)
has technical and product approval recorded at `8373dd89a` for [PR #1309](https://github.com/unicef/adt-studio/pull/1309);
its final recording/conflict-resolution head still requires non-author reapproval and green CI before merge.
Its lifecycle and named reviewers are recorded in [INDEX](INDEX.md).
The historical #879 metadata and acceptance limits below remain separate.

The separate [#1205 B6 generator reuse amendment](#1205-b6-amendment) (Quizzes, Glossary,
TOC) is approved: @rechkunov approved head `b2552a599` of #1524, which merged with green CI as
`c8185e3ab`. Its TOC (#1529), Glossary (#1538) and Quiz (#1534) consumers have landed; its
acceptance criteria are not yet formally checked (B6.8).

Implementation of the September 27 contract is prepared on this PR's branch.
The owner authorized implementation before approval; this specification and
ADR-024 remain under integration review. Elasticsounds ratified the product clarifications and remaining scope in [review Note 7](https://github.com/unicef/adt-studio/pull/879#pullrequestreview-5552755170); this does not assign an integration approver or certify release acceptance. See the [implementation evidence and limits](../verification/spec-0001.md).
The numbered acceptance criteria retain their original scope; the clarification-to-AC map below makes subsequent normative details and ratified exceptions explicit. Narrative requirements are part of the contract, not optional guidance.

**Compare each downstream output's relevant inputs through the book's text catalog and image inventory. Preserve existing output and manual corrections. Generate only when requested, using existing caching. Let usable work continue, with Out of sync, Needs review, Warnings and Missing explaining unfinished work. Core TTS uses displayed text as an automatic fallback.**

This is a proposed amendment to the section-only design in PR #879. Freshness belongs to an output identified by its data ID and applicable language/voice. Sections remain useful for selection, status and operations that need section context, especially easy-read. They are no longer the universal freshness unit. Ordinary regeneration need not replace every output in a selected section.

The mechanism is input comparison and fixed rules for existing steps, not a general dependency-graph engine or a separate stale-flag system.

## Problem and evidence

The following describes the pre-implementation baseline; code anchors are historical, not assertions about the current branch.

Local edits originally reach book-wide clears: `saveStoryboardNode` in `apps/api/src/routes/pages.ts`, `reRenderPage`'s `finally` block in `apps/api/src/services/page-edit-service.ts`, and `makeBeforeRun` in `apps/api/src/routes/stages.ts`. Most node-type clears remove historical rows as well as current output (`packages/storage/src/book-storage.ts:76`).

The original code already had a useful foundation: `packages/pipeline/src/text-catalog.ts` gathers page text, captions, activity answers, glossary entries and quiz text. However, `TextCatalogEntry` originally recorded only `{ id, text }`; it does not prove freshness or manual ownership. Easy-read uses full-section context (`packages/pipeline/src/easy-read.ts:203`), Core TTS uses neighboring text (`packages/pipeline/src/core-tts.ts:248`), and speech writes live filenames on both generation and cache reuse (`packages/pipeline/src/speech.ts:1005`). These paths require explicit handling.

Core TTS originally stored failed preparation with null speech text and omits it from `getReadyCoreTtsEntries`. V1 deliberately changes this behavior to a visible fallback, including failed LaTeX conversion; raw notation may sound awkward. This document specifies proposed behavior, not guarantees already implemented.

## Scope and non-goals

| Included | Behavior |
|----------|----------|
| Captions | Track image inputs and existing caption consumers |
| Easy Read | Reconcile the source catalog; process affected sections while preserving protected entries |
| Translate | Catalog translation, Core TTS preparation and enabled image translation |
| Speech | Audio and enabled word timestamps, including uploaded-audio preservation |

All step names and ordering remain derived from `PIPELINE`. A deterministic whole-book catalog rebuild is acceptable; it must not cause whole-book output replacement or provider calls.

Storyboard's own freshness is excluded. Editing Sectioning and having a Storyboard run select only affected pages remains a follow-up. Changing glossary, quiz and TOC generation algorithms or adding them to catalog-scoped regeneration remains outside scope. Their input freshness notices and guarded Keep/Re-run interactions are in scope, as described below. Their saved content is retained, while edits to their existing catalog entries can affect translations and speech. This does not certify those generated source artifacts as semantically current under every source edit; their existing generation policies remain separate.

**Generator input-review compatibility (Decision C1 in the clarification log):**
Source generators remain outside catalog-scoped regeneration. Compare each
existing generator's actual inputs before and after source edits, restores,
structural changes and successful generation publication. Reset only the
changed generator's attempt, atomically with the source publication, retaining
its saved content, versions and assets. This supersedes October 13's broad
reset of all three generators on any substantive source edit:

- Glossary: the rendered page text its collector consumes.
- Quiz: selected page text, page IDs, eligibility and batch membership using
  the run's section-type filter and pages-per-quiz policy.
- TOC: first section headings and their identities, section/page membership
  and reading order; original TOC text only for extract mode.

Retained affected content shows “Generated before your latest edits,” an amber
sidebar state, an explicit Re-run action and a stage-level Keep existing
content action, presented like the catalog stages' attention panel. The
warning survives reload, skip, failed/cancelled runs and manual output edits.
It clears on successful complete publication against unchanged captured
inputs, or on Keep, which records the inputs current at that moment as the
accepted baseline under the writer lease and restores the stage's completed
status without generating anything or writing a content version. The next
source change compares against that baseline and warns again. The existing
stage Overview/Run and content editor remain reachable. Preparing a run alone
does not declare unaffected retained generators outdated.

Saving compares edited HTML against the saved rendering before propagating
real text changes into sectioning. Cosmetic renderer/source differences, such
as printed blanks rendered as inputs, must not overwrite source text. Mixed
structural and HTML drafts are saved together without automatic generation;
unrendered structural edits remain out of sync. Historical blank drift is not
silently repaired.

For legacy generators without a recorded selection policy, use saved Quiz
page IDs for text coverage and conservatively detect possible eligibility or
batch membership changes. Treat unknown TOC mode as extract until a successful
run records its mode. The warning applies prospectively: erased historical
attempts do not prove which older source changes affected a retained output.
Opening must not invent or persist historical generator selections. This restriction does not prohibit the separately ratified first-open review-metadata baseline in §6; ownership projections remain read-only.

Fixed-layout content remains readable until a successful per-page reflow
publication atomically retires that page's positioned source. Failed or
cancelled runs retain the old pair. A legacy positioned tree requires semantic
Sectioning before switching to reflow; a partial re-render must not mix layout
strategies. Existing spread extraction can retain an earlier page addition if
later recording preservation fails; only generators affected by the committed
addition are reset. This does not change Extract's page-retirement policy.
See the [Note 3 evidence](../verification/spec-0001-note3.md).

No automatic paid generation on save, model-cache redesign, arbitrary dependency graph, separate review application, new glossary-caption consumer, or recovery of files already lost in older versions. Reuse existing editors and lists for warnings/actions. Explicit force-fresh behavior in #731 is separate from ordinary cache-enabled regeneration.

## Proposed design

### 1. Reconcile current content by stable identity

The catalog remains derived from the latest saved authored content, not a second editable source of truth. Compare normalized content by stable data ID, recording active membership and page/section references where available. Preserve meaningful reading order and roles used by downstream steps. Catalog records must distinguish source text from derived variants such as translations and easy-read; changing one variant must not overwrite its source.

- Changed content under an existing ID: reconsider outputs consuming it.
- New ID: its applicable outputs are missing.
- Removed ID: deactivate dependent output if no active references remain; preserve history and manual work.
- Unchanged content: do not invalidate merely because a save or entity version changed.

Moves retain identity; new or cloned elements receive new IDs. Reject new or changed conflicting duplicate IDs on save with HTTP 409 and the ID. Reads of legacy conflicts keep the first value in reading order and report one source-conflict warning per ID in the attention panel. An unchanged legacy conflict does not block unrelated or cosmetic saves; resolving it must not reassign retained corrections to a different ID. Positional activity IDs currently minted during catalog extraction must be made stable before relying on them for correction preservation. Reconcile a complete snapshot or an explicit source contribution; never treat a partial-page response as a complete catalog and retire unseen entries.

**Legacy glossary identity (Decision C2):** legacy glossary
IDs are projected without writes or writer admission on GET and materialized on
the next successful write. A version-bound projection signature identifies the
IDs shown to the editor; stale projections are rejected without applying a draft. Where explicit and positional IDs collide,
the first catalog owner keeps its ID; later terms receive unused IDs without
moving the first owner's translations or recordings. Divergent retained
translations display their first copy. For divergent legacy Easy Read copies,
the displayed authority is the first manual copy, otherwise the first protected
copy, otherwise the first copy. This preserves an authored correction when its
original section disappears. Raw copies/history remain intact, ordinary
generation preserves the conflict, and a warning requires an actual edit or
explicit replacement. Keep cannot certify conflicting copies. Replacement is
bound to every retained copy, including values not displayed. Current source
membership alone controls Preview/export inclusion. This Easy Read authority
rule is a ratified compatibility assumption; integration approval remains separate.

Keep an image inventory alongside the text catalog using existing book image storage. It records active image IDs, physical availability and references from Storyboard/glossary. An image must be discoverable before a caption exists. Image freshness is ID-based: in-app crops and generated replacements mint new image IDs; displayed size and CSS do not affect freshness. Per elasticsounds’ October 13 review decision, changed pixels under the same ID (including re-extraction or external file edits) do not invalidate captions or image translations in this revision; detecting that case is deferred. Decision (October 16): the caption store is the only source of an image description. The HTML `alt` attribute is derived from that store at export and in the reader and is not an authoring input; Storyboard saves never read it into captions, and export writes the stored description regardless of the renderer's attribute. Descriptions are edited through catalog editors: the Captions stage today, a Storyboard panel field with the Pipeline UI work later.

### 2. Store the inputs used by each output

Conceptual identity: `(output kind, data ID or context group, language, voice slot)` where applicable. Retain the published output/version, its input signature, source-version references needed for inspection, and provenance/protection. Record explicit review acceptance separately from generation authorship. Warning resolutions refer to the relevant inputs and output reviewed, not a permanent dismissed flag.

The signature covers normalized input content, effective prompt/model/settings and the context the step requires. Exclude timestamps, irrelevant styles and raw save-version increments. Canonical ordering must be deterministic. Hashing is an implementation choice; equality of relevant inputs is the contract.

| Output | Required input basis |
|--------|----------------------|
| Caption | Stable image ID, language, summary and caption prompt/model/settings; page/image bytes are generation context, not freshness inputs |
| Translation | Source entry, source/target language, prompt/model/settings and any explicitly required context |
| Easy-read | Full eligible section text, IDs/order, section type and settings |
| Core TTS | Display text, relevant source-language context, required neighboring text and preparation settings |
| Audio | Effective speech text (prepared, manual or fallback), voice/provider/settings and required neighboring speech context |
| Timestamps | Actual audio identity, matching text and alignment settings |
| Image translation | Source image identity, target language and effective generation settings |

V1 catalog translation is entry-based: batch membership is a transport choice, not a reason to replace every entry in that batch. If a translation prompt requires wider semantic context, that context must be explicit in its input basis and affected outputs must be expanded accordingly. For existing context-dependent steps such as easy-read and Core TTS, do not pretend unchanged neighboring text guarantees unchanged inputs. Reordering or inserting an entry can change those inputs too.

Captioning may similarly expand to its actual page/image context. Shared assets have one authoritative output with multiple consumers, not conflicting copies assigned to arbitrary sections. Glossary and Quizzes are selection groups for their existing IDs, not synthetic section identities.

### 3. Use four labels and plain explanations

| Condition | Display and ordinary action |
|-----------|-----------------------------|
| Generated output exists but relevant inputs changed | **Out of sync**; regenerate affected output |
| Protected content needs a keep/edit/replace decision | **Needs review**; preserve it until the decision |
| Usable fallback needs checking or another informational warning remains | **Warnings** with a reason; usable work can continue |
| Applicable output has no usable result, including never generated, failed or skipped items | **Missing** with a reason; generate when selected and usable inputs exist |
| Inputs match valid generation/fallback or review evidence and upstream freshness is resolved | Current; no additional badge |
| Disabled, pruned or genuinely no eligible input | Excluded/not applicable; not unfinished work |

Manual content has a **Manual edit** label; the edit itself is not a warning. Running, failed, cancelled and skipped describe attempts, not replacement rules. An unsuccessful attempt may leave valid current output intact. Missing means no usable output for that output kind: playable fallback audio is not missing just because normalization failed.

Derive page/section/group/stage summaries, including glossary/quiz IDs. Show counts such as “5 out of sync · 2 needs review · 1 warning · 1 missing”; the stage warning icon opens affected items. Count each output once under its primary issue: Missing first, then Out of sync, then Needs review, then Warnings. Details retain all reasons. Excluded entries do not contribute outstanding counts. Before a stage's first attempt (no completed or failed run and no saved output), its never-generated output is expected work, not attention: hide Missing from that stage's badge, counts and item indicators until then. Other issues are unaffected, and preview/export disclosure still lists the missing output.

A section/stage is current when every included, applicable output has valid matching input evidence or a review baseline, and upstream freshness is resolved. A declared Core TTS fallback satisfies the speech-input requirement and can be current while carrying a quality warning. Unreviewed protected/legacy inputs or stale translations cannot be certified current merely because dependent generation finished. Usable and current are distinct internally; no extra user-facing status vocabulary is required.

Unresolved-input warnings propagate to actual dependents and link to their source. Resolving the source rechecks dependents; unchanged actual speech inputs allow reuse. Do not require separate acceptance of the same translation warning on every dependent audio item. Job completion and export do not establish freshness. Determine expected work from included source inputs, not only successful results, so failed/omitted phrases remain visible.

### 4. Save, execute and publish

1. Save the source edit and reconcile its catalog/inventory contribution consistently. Keep previous outputs; make no provider calls. Reconcile again before planning work so every mutation path, including restores and generation, is covered.
2. A page, section, group or stage action selects candidate outputs. Update eligible changed generated output and fill missing output. Preserve protected content. Use available inputs even if they carry upstream warnings; show the reason and retain the unresolved freshness. Missing usable input prevents only the affected operation, not other runnable work. A context operation requires its whole usable input group.
3. Expand work where a step requires a context group. Easy-read regenerates an affected section's eligible generated entries. Existing request batching may compute additional results, but cannot publish outputs outside the affected selection or replace protected work. Display shared/context-driven scope expansion before running.
4. Reuse the existing LLM cache. Only identical complete requests with valid cache entries avoid provider calls. A changed batch can miss the cache even if some entries are unchanged. Per-output freshness and request-level caching are different checks.
5. Read/merge/write new versions of page/book/language collections. Validate captured inputs and target version/protection/selection before publication. Pre-existing warnings may remain; an input change or conflicting edit during execution rejects obsolete publication. Retain previous output on failure, cancellation or rejection. Concurrent partial runs must not overwrite each other's results.

6. Reconcile changed published output before dependent execution. Later steps in an explicitly requested stage range may consume successful earlier results. Speech alone does not silently start Translate or other upstream provider calls; it can resolve the deterministic fallback below.

Cancellation cleanup is part of the admitted writer's operation. Clear its running
step records before releasing that same admission; a cancelled queued job must
not clear records belonging to a subsequently admitted writer. Failure to acquire
admission does not authorize cleanup of another writer's state.

If the actual chosen input signature already has a valid output, reuse it even while an upstream warning remains. Do not repeatedly generate identical audio merely because its translation awaits review. Retaining old rows must not make runners incorrectly skip actual input changes.

### 5. Core TTS fallback, skipping and exclusion

When preparation is requested, use the existing bounded retry policy. On failure, or when Speech encounters missing/outdated generated preparation, use the current selected display text in the requested language. Record that fallback's input basis and the reason; do not falsely record successful normalization. Preserve usable manually edited speech text even when its source changes, with a review warning. Intentionally disabled normalization uses displayed text without a failure warning.

Successful fallback audio shows “Text preparation failed. Audio uses the original text,” or the corresponding missing/outdated-preparation reason. Ordinary runs reuse a failed attempt's fallback for unchanged preparation inputs and reuse audio when its actual speech inputs match. A fallback recorded without an attempt (missing or outdated preparation) keeps that reason and is prepared on the next requested preparation run, unless it was checked for the same inputs and text. **Retry preparation** explicitly attempts normalization again; relevant input changes make preparation eligible again when requested. If new preparation produces identical speech inputs, reuse audio. Fallback never substitutes a different language or creates missing text/audio. A synthesis failure retains previous audio; without usable audio, Speech is Missing even though speech text exists.

**Fallback input basis (Decision C4):** A failed preparation describes its
recorded input basis, not every later fallback with the same display text.
If prompt, model, profile or required context changes, Speech records an
outdated, not-yet-attempted fallback for the new basis. The next requested
Language run may prepare it; Speech itself makes no preparation call. Matching
failed inputs and checked fallbacks are reused, manual speech remains protected,
and the old attempt/review remains in entity history. This clarifies AC-14,
without broadening the deferred provider-failure classifier.

**Legacy preparation recovery (Decision C5):** A pre-evidence preparation explicitly
recorded as a failed non-manual attempt with no usable speech (a failed generation,
or a preparation the pre-evidence code invalidated as `unchanged`) is unfinished
work, not protected authored speech. It may be prepared on a requested Language run or
Retry; subsequent attempts obey the normal evidence-based retry rules. An absent
physical audio file likewise permits requested synthesis unless its row declares
manual origin (including `provider: manual`). Usable unknown-origin content and
manual output remain protected. Recovery appends versions and preserves the old
failure/recording metadata and surviving assets; it does not infer provenance for
usable content or certify freshness from ownership alone. This deliberately
cannot recover a missing historical recording's bytes.

**Skip this run** makes no further attempt for the selected operation in that run; it does not exclude content or erase existing output. The next explicit run retries selected unfinished eligible work, preserving protected content. Skip/cancel must not commit a late result for that abandoned operation. **Prune/exclude** persists until restored, using existing scope: excluding speech does not delete source text. Source exclusion removes only affected active references; shared consumers remain. Restoring inclusion rechecks retained output rather than automatically regenerating it.

For single-item Gemini generation with page batching preferred, no alignment key and highlighting
disabled, synthesize only the requested item and record the actual per-item basis.
Reuse that audio for unchanged item inputs, even if an alignment key later becomes
available. Actual page batches retain ordered page context and alignment needs;
highlighting retains its separate timing requirement. This restores Gemini-only
item use without treating an item request as a completed page batch.

### 6. Resolve warnings beside the content

Attach review actions directly to the warning; use the existing content editor for edits. Acceptance is an action, not a permanent checkbox or a new badge.

In Language, Captions and Easy Read, keep these controls compact: show a small amber **Manual edit** pill with a text-input icon for a draft or saved manual edit, with its saved/unsaved state in the accessible label and tooltip. Clicking the indicator reveals details and actions; regeneration must not dominate the content. Existing prepared speech remains visible and unchanged after a display-text edit, with a small out-of-sync indicator when its saved inputs differ. A pass-through copy is not separately prepared speech: changing display text must not reveal that old copy as a new speech area. Absent preparation stays absent. Optional preparation does not count as unfinished translation work in the Language summary. Speech follows the same first-attempt rule (§3). After a completed or failed run, missing audio appears as a neutral **No audio** action in the item header; full warnings and generation controls remain available on click. Current audio or recorded failures keep these indicators available if a later text edit resets the stage status. Deleting all speech returns to the pre-run presentation: empty current versions must not enable missing-audio indicators merely because restorable history exists. Suppress missing-output indicators while speech is queued or running. Place the speech-edit pencil at the bottom right in normal layout flow so it cannot overlap text.

| Action | Resolution and protection |
|--------|---------------------------|
| **Keep my edit** (or **Keep existing content** for legacy output) | Confirm valid existing content against the inputs shown; clear that review warning, preserve authorship and protection |
| **Edit and Save** | Store a new manual version against reviewed inputs; clear that review warning and recheck dependents |
| **Regenerate and replace my edit** | Explicitly authorize replacement; successful publication creates generated content and retains the old manual version in history |
| **Mark checked** on a fallback warning | Accept this fallback for the reviewed inputs/output; clear only that warning, retain failure history, and do not invent successful normalization or manual authorship |
| **Retry preparation** | Successful preparation resolves its warning; failure retains fallback and a visible reason |

Show “Source changed. Your edit has been kept” for protected translations, easy-read or speech text. In easy-read, a changed section context warns on affected manual entries; even full-section computation must preserve them when publishing. Ordinary regeneration never removes manual protection. An explicit replacement becomes generated content only after success; failure/cancellation keeps the manual version active.

When a user edits, show Save/Cancel instead of acceptance until the draft is resolved. A small regenerate icon must expose “Regenerate and replace my edit” as an explicit inline choice before replacing protected content. An already explicit replacement action needs no additional modal. Bulk replacement identifies affected manual items and is off by default. Do not add popups to ordinary runs.

A Save response acknowledges only the submitted draft. Edits made while it is
pending, including in the same UI batch as its response, stay unsaved and
recoverable. A follow-up save advances to that response's own version and
identity evidence, never a later writer's refreshed version. “Save & leave”
waits for persistence and stays on the editor after rejection, while another
save is pending, or while a newer draft remains. An open caption textarea is
part of that draft even before its local commit button is pressed. These rules
also apply to internal selectors: language switching waits for translation or
speech drafts to settle, and caption filtering keeps an unsaved/saving editor
and its navigation guard visible. A response from an earlier book or language
cannot acknowledge or rebase the current editor's draft. These rules use the
existing navigation guard and save/version mechanisms; stale authored
source-screen guards remain the explicitly coordinated SPEC-0002 Decision 10
work, not a guarantee supplied by writer serialization alone.

Restoring a version temporarily disables edits in that owning editor until the
restore and its refresh settle, including controls rendered in a header or
portal. A successful restore acknowledges only its original owner; failure
keeps the prior draft. An older completion cannot clear a different book, page
or language. Editors that disable input during saves must keep the same gate
through persistence and refresh, release it after failure, and retain the draft
for retry. This is an interaction safeguard, not a second writer lock.

Prepared speech is edited per output even though its storage version belongs
to a language catalog. Two independently opened speech entries may save in
sequence without making the second editor adopt an arbitrary refreshed
baseline: a stale collection version may merge only when the complete target
entry is identical in the requested historical version and the current
version, and its source/exclusion receipt still matches. Merge into the current
collection, preserving every other entry and unknown retained metadata. Missing,
malformed or ambiguous historical evidence fails closed. The receipt identifies
the actual locale storage namespace as well as its inputs; equal version numbers
in legacy and canonical locale namespaces are not interchangeable. Manual saves
retain that namespace and its history. Same-entry conflicts remain rejected.

The same per-entry merge rule applies to manual word-timestamp edits. Compare
both the complete timing entry and its target failure records against the actual
requested historical version; unrelated timing changes do not prevent Save &
leave. The recording receipt must still match. The first physical snapshot of a
legacy recording is the sole representation exception: its retained
`legacySnapshotOf` relation and paired timing version must prove that only the
filename/hash alias changed. An alias without that history is insufficient.
Missing/future baselines, changed targets, changed recordings and namespace
switches remain conflicts. A hash-only older client cannot distinguish equal
versions in coexisting legacy/canonical locale chains and must obtain a
namespace-bound receipt before saving there.

Speech reads expose normalized language selection and the selected physical
storage namespace separately. Playback uses the latter (including `pt_BR`),
while editing uses the selected language and its namespace-bound receipt. A
canonical record takes precedence even when empty or malformed; reads must not
revive the older namespace or rewrite the book. These are compatibility and
safe-save clarifications of AC-7, AC-9, AC-11 and AC-12, not a new migration.


The stage summary is a neutral, compact panel with one count of affected items across the book, not a checklist of every output. Offer **Update all** and **Keep all existing content** directly when applicable. Update regenerates eligible outdated/missing output and retries preparation fallbacks, preserving protected content. Keep acknowledges existing protected content or usable preparation fallbacks using the existing guarded review actions; it does not accept missing output or ordinary outdated generated output. Resolve inherited warnings at their linked sources, deduplicating shared sources and naming any source stages affected by the bulk actions. Queue source updates before their selected consumers, using the pipeline's stage order. **Replace edits…** separately lists the protected content before an explicit replacement action. On a stage page the summary first appears in full, including **Update all**; the user may collapse it to **Items needing attention: N** and **Review**, which restores the full summary. That choice is presentation only, remembered per book and stage on that computer across restarts and never stored in the book or its archive; it is cleared once that stage has no items needing attention, so its next warnings appear in full, and it never applies to the sidebar warning dialog or Export, which always show the full summary.

Show compact, clickable counts for **Out of sync**, **Needs review**, **Warnings** and **Missing** beside the summary. Each item has one primary issue (missing first, then outdated generated content, then protected content needing a keep/replace decision, then other warnings); details retain every warning reason. These counts reflect the selected content, language, page and section, so switching the issue filter remains possible. Style **Update all** as a small amber button with a refresh icon, matching the stage warning icon, with text meeting WCAG AA contrast. While updates run it reads “Updating…”, stays focusable and reports that it is busy. When the stage rail is collapsed, the stage icon carries the same amber attention badge.

**Review items** expands one bounded list containing only affected output, with readable text and optional per-item details/actions. Every collapsed row shows its content category and data ID alongside the output kind and language, so glossary, page text and other content can be identified without opening details. Category labels match the content filter. Content, language, page, section and status filters consistently narrow the list, total count and bulk actions; filtered actions are labeled explicitly, including while the list is collapsed. Page and section filters use catalog location metadata, including all locations of shared output. Choosing a page narrows section choices and clears the previous section selection. No checkbox selection is required. Block bulk mutations during unsaved drafts (including local speech edits) and active book runs; refresh after partial failures so successful actions are retained and stale review guards remain effective. Preview/export uses the same compact disclosure list without bulk mutation controls.

Resolve warnings only against the reviewed output and relevant inputs; reject acceptance if they changed during review. The stage count updates and its warning icon disappears when no active warnings remain. A new relevant input change reassesses the item. Checking fallback audio cannot approve an upstream translation warning, invent missing files, clear a required audio update or bypass validation. Saving corrected speech text can clear preparation review while audio becomes Out of sync.

**Protected correction walkthrough:** English changes beneath edited French. Retain French with Needs review. Speech may use it and inherits a linked Warning, without repeatedly regenerating matching audio. Keep my edit confirms French against the new source and rechecks speech; unchanged speech inputs reuse audio. Edit/replace changes only actual consumers and retains history.

**Legacy walkthrough (Decision C3):** On first open through the sidebar-summary read, accept existing usable, included outputs with neither input evidence nor review as an initial Keep baseline, preserving provenance and protection; perform this metadata migration under the shared writer lease, skip quietly if busy and retry on the next sidebar-summary read, create at most one new version per changed node/item, and do not force an audio snapshot. This is a compatibility assumption: older versions deleted downstream output on source changes, so surviving legacy content is treated as initially consistent. It is not fabricated generation history. A one-time book receipt prevents a later restore from silently accepting old content against new inputs. Existing evidence (including older speech input signatures), conflicting copies and malformed collections are not overwritten or automatically accepted. Missing/invalid files remain Missing; omitted or excluded content is not certified. A later relevant source change warns again. Opening performs no provider calls, content deletion or media-byte hashing. The first verified physical snapshot carries matching reviews and timing evidence through a representation-only filename change; stale evidence stays stale. Downgrade support is not assumed.

**Legacy ownership compatibility assumption (Decision C2):** When both the saved
`sectionId` and HTML `data-section-id` are absent, a legacy rendering may inherit
a same-page section of the same type if that section is unclaimed, has at least
one content leaf, and every leaf's exact `data-id` appears as an HTML attribute.
Synthetic container IDs do not participate. There must be exactly one qualifying
section and no other unowned rendering may qualify for it, including renderings
that themselves have multiple candidates. Never match by array position or
override contradictory explicit ownership. Supported historical fixed-layout
outputs retain the dedicated positioned-tree and older single positioned
`page-sectioning` fallback.

This narrow fallback is a compatibility assumption, not historical proof. Moving
an entire content tree can yield a misleading match; the reviewer explicitly
accepts that limitation. Historical reconstruction, migration tracking and a
repair screen are deferred. The former root/receipt lookup and ownership repair
workflow are superseded. A pre-edit snapshot supplies ownership for structural
changes, re-rendering and assistant edits. Ownership read projections do not rewrite books. The separate first-open baseline migration above changes review metadata only.
Successful edits persist resolved ownership in a new version, preserving existing
IDs, HTML/scripts, answers, translations and history except changes explicitly
requested by the edit itself. Resolving ownership does not certify freshness or
trigger generation. Existing explicit Split/Merge/Delete behavior and warnings
still apply to the selected content; compatibility recovery does not promise to
partition arbitrary custom scripts or retain deliberately deleted active content.
Unrelated content and prior versions remain protected.

If no unique match exists, retain the rendering/history and its omission warning
without assigning an owner. The editor projection gives unmatched renderings no
selectable live section index; the page exposes structural drift through the
shared SPEC-0012 synchronization response shape. Restoring a source owner
realigns it by stable identity, never by the retained index. Preview/export remain read-only and add no approval
popup. De-codable pg006 acceptance remains assigned to elasticsounds under Decision C3; the
implementation ledger must keep that verification pending until reported.

**Ownership projection and ID preservation (Decision C4):** Omission also excludes that
rendering's contributions from the active text catalog and image inventory,
before deduplication or first-open baseline acceptance. Retained HTML cannot
supply a live section's text merely by preceding it with the same data ID.
Independently owned active references still contribute shared text and images.
Within each page, catalog and Easy Read traversal follows the reader's ascending
section index, not incidental saved-array order; reads preserve the raw rows.
This applies the existing ownership/reading-order contract, without adding an
ownership repair or migration framework.

The same pre-edit ownership snapshot applies when restoring a sectioning
version. Freeze an inferred owner in a new rendering version before moving the
source pointer, within one transaction. A failed restore rolls both back; a
successful restore may omit the retained rendering until its actual owner is
present again. Never re-infer it as a different owner from the restored tree.

New activities, both custom and templated, cannot copy a section owner or
active/historical text ID. Templated creation checks the supplied tree before
rendering and the returned HTML before publication. Assistant section edits
retain local IDs but reject newly introduced reused IDs and new or changed
catalog conflicts, with the same transactional conflict rule as editor saves.
Unchanged legacy conflicts remain editable cosmetically; shared images are
allowed. Rejecting an edit publishes neither source nor rendering changes.
The tool rejects these inputs before writing and requests a corrected retry;
it does not rewrite arbitrary JavaScript selectors. It stamps the corrected
activity's server-allocated owner, preserving local DOM/activity keys and shared
image IDs. A cloned non-catalog wrapper retains its local `data-id` alias so a
legacy script can still locate it; cloned catalog leaves receive fresh IDs.

ID reservation is book-wide across source kinds and retained output history,
including legacy glossary/quiz IDs and source-less translations, speech, captions
and answers. Reserve deterministic Easy Read slots before generation as well as
afterward. Reject a draft introducing both a source ID and its derived slot, in
either order. This is a preservation rule, not evidence of historical ownership:
existing local IDs, explicit moves and restores retain their identities, and
unchanged legacy collisions remain editable. Cosmetic saves do not require an
additional history scan when they introduce no IDs. No media bytes are read or
hashed for these checks.

New text identities must also be nonblank: reject newly introduced empty or
whitespace-only IDs before publishing an editor or assistant change. Preserve
an unchanged malformed legacy ID and its retained corrections; this is not an
automatic repair of historical blank drift. Cloning that content allocates a
fresh ID and stamps it consistently in the copied source and HTML, while its
old corrections remain attached only to the original identity.

Preview/export may include usable stale or review-needed content under existing eligibility rules. Show outdated content included, missing content omitted, and actual fallback use. Warnings introduce no extra approval popup or freshness gate; exporting does not clear them. Disabled/excluded features do not warn about work not included. Apart from Core TTS fallback, this spec adds no new export fallback.

### 7. Preserve physical assets

Audio, uploaded recordings and their matching timing data must remain restorable, not just their database rows. Generate into unpublished storage; publication must preserve files referenced by retained history. Cache hits obey the same rule. History must not depend on a disposable LLM cache. Read-only status, ordinary reuse and packaging cache checks use recorded immutable hashes/filenames and contained, readable, nonempty-file existence checks. They do not rehash retained media. External same-name corruption is an accepted read-time detection gap; publication and explicit restore still verify bytes. Scope also includes preserving replaced image-translation variants where retained output versions reference them.

Failure before a scope publishes keeps its previous playable output intact; other scopes already published successfully need not roll back. Page-batched generation cannot overwrite neighboring live assets. Preview/export resolve the active manifest's files, and published asset changes invalidate cached packages. Preserve legacy files before the first modifying operation; do not promise recovery of already-overwritten historical bytes.

## Four worked examples

All examples describe saving first, then a separately requested regeneration. Existing outputs and history remain available. Unrelated global settings are unchanged.

### Example 1 — Layout only in Storyboard

**Edit:** Change text color, spacing and displayed image size. Keep text, IDs, semantic roles, reading order and actual image content unchanged.

**On save:** Relevant catalog/inventory inputs are equal. Captions, easy-read, translations, preparation, audio and timestamps remain current. Manual corrections are untouched. No provider calls occur.

**Next action:** No downstream regeneration is required. Repackage when the user wants the new layout in an export; packaging freshness is distinct from content freshness.

### Example 2 — Change one Storyboard text string

**Edit:** Change `pg012_tx003` from “Pick three apples” to “Pick five apples.” Its French translation was manually corrected. The section has easy-read, captions and speech.

**On save:** Generated translations show Out of sync; manual French is retained with Needs review. Easy-read depends on the whole section: affected generated entries need updating, while manual entries remain protected with Needs review. Source speech inputs and required neighboring context are rechecked. Captions remain current if their image/context inputs are unchanged. Glossary, quizzes and TOC generation is not triggered.

**Next action:** Generate eligible work explicitly. French speech may use retained French with the linked warning. Review French beside the changed source: Keep my edit preserves protection and rechecks dependents; unchanged speech inputs reuse audio. Edit/replace changes actual consumers. If preparation fails, generate from displayed text with a fallback warning; Listen and Mark checked can resolve that warning. Unchanged regenerated easy-read similarly permits downstream reuse once upstream freshness is resolved.

### Example 3 — Edit a glossary string and attach one image

**Edit:** Change `gl001_def` under its existing ID and attach a new image to that glossary entry. Storyboard text is unchanged.

**On save:** The definition's generated translations need updating; protected translations are retained with Needs review. Actual speech inputs and required neighboring context are rechecked. Speech can use retained translations with the upstream warning. The image inventory discovers the new asset before caption text exists; its caption is Missing. Unrelated Storyboard easy-read remains unchanged. Selecting an existing image reuses its caption if actual inputs match.

**Next action:** Generate the affected caption and text-derived outputs when requested. Image translation is applicable only if enabled and the image is selected for it. A glossary-only image currently has no caption consumer in the glossary export, so generating its caption does not invent caption translation/audio there. If the same image is used by Storyboard or another existing catalog consumer, its caption enters that consumer's normal translation/speech path. The caption adapter must discover glossary images independently of their appearance in rendered HTML. No glossary generation is triggered.

### Example 4 — Delete text, add text and add an image in Storyboard

**Edit:** Remove `pg012_tx003`; add a new text element `pg012_tx009` and new image `pg012_im007`. New content receives new IDs.

**On save:** If the removed ID has no remaining active references, retire its active translations, easy-read entries, audio and timestamps through versioned reconciliation; do not destroy historical corrections/files or offer the retired ID for regeneration. New text has missing applicable translation/preparation/audio. The image has a missing caption unless valid output already exists. The changed section's easy-read needs regeneration; neighboring-context consumers are rechecked. Unaffected output elsewhere is preserved.

**Next action:** Generate the new text's eligible outputs and the image caption. Applicable caption translation/speech remains Missing while no usable caption text exists; other work continues. Once the caption exists, its actual consumers can generate. Generate selected image translation only when applicable. New IDs cannot inherit deleted IDs' corrections or recordings. Restoring the old source can reactivate retained output only after rechecking input signatures. Pruned content remains excluded until explicitly restored.

## Acceptance criteria and test mapping

| ID | Required assertion | Test level |
|----|--------------------|------------|
| AC-1 | Example 1: cosmetic saves preserve downstream freshness/content and make no provider calls | Canonical-input unit tests + API save test |
| AC-2 | Example 2: changed ID, easy-read section and required context are affected; manual French and easy-read entries survive ordinary/full-section runs; reviewed unchanged French reuses audio | Pipeline/API integration + review UI walkthrough |
| AC-3 | Example 3: changed glossary definition and new image work without a Storyboard edit; actual caption consumers only; unrelated outputs preserved | Catalog/caption API integration |
| AC-4 | Example 4: additions, retirement, shared references, stable IDs and restore retain history and never reassign corrections by index | Storage + API integration |
| AC-5 | Effective prompt/model/voice/context changes affect consuming output; incidental cosmetic/version changes do not | Input-signature unit tests |
| AC-6 | Stale/review-needed but usable inputs permit work with inherited warnings; missing usable input affects only dependent work; all expected phrases remain counted; existing matching audio is reused despite an upstream warning | Runner/API integration |
| AC-7 | Protected and legacy walkthroughs preserve provenance/history; keep/edit/explicit replacement have the stated effects; unknown authorship stays protected; no generation/deletion on open; changed-during-review acceptance is rejected | Storage/API tests + Studio walkthrough |
| AC-8 | No-op ordinary run skips current output; identical requests with a valid cache make zero provider calls; batch misses and actual cost remain visible | Recording-provider integration + representative-book measurement |
| AC-9 | Page/section/stage actions share a selector; concurrent input edits, target edits and exclusion changes cannot overwrite unrelated/protected work or publish obsolete results; valid pre-existing warnings are allowed | API integration with concurrent edits |
| AC-10 | Failure/cancellation/rejected publication after audio production preserves previous playable files, timings and active references; selected-section page batches leave neighbors unchanged, including cache hits | Filesystem/API failure injection |
| AC-11 | Restore recovers generated/uploaded audio and matching timing data after cache cleanup; active asset changes invalidate packaging reuse | Storage/filesystem/packaging integration |
| AC-12 | Preview/export permits usable stale/review-needed output within existing gates, discloses included/omitted/fallback output, adds no warning-approval popup and changes no review/freshness evidence | Packaging/API tests + Studio walkthrough |
| AC-13 | Missing/outdated/failed generated Core TTS preparation uses requested-language display text; disabled normalization does not warn; manual speech text stays protected; bounded failures including batch/provider errors never silently omit phrases; no text means no language substitution | Pipeline/runner integration with preparation failure injection |
| AC-14 | An unchanged failed-attempt fallback avoids repeated preparation and reuses matching audio; a never-attempted fallback is prepared on the next requested run unless checked for the same inputs; explicit retry or changed inputs permit preparation when requested; success with identical speech text reuses audio; synthesis failure preserves old audio or remains Missing | Recording-provider + API integration |
| AC-15 | Warning actions appear beside content; stage icon/count tracks affected outputs; keep/edit/replace/check clears only resolved reasons; inherited warnings resolve at source; checked fallback can warn again after relevant change | Status unit/API tests + Studio walkthrough |
| AC-16 | Skip retries selected unfinished work on a later run without replacing manual edits; skip/cancel cannot publish late results; pruning persists across runs/input edits; restore rechecks retained output; disabled/not-applicable work is not Missing | Runner/storage/API integration |

### Clarification-to-acceptance map

These subcases make the existing criteria testable; they neither waive their narrative
requirements nor pull the ratified follow-ups into this PR. Test paths are relative to
the repository root. Results and pending acceptance live in the [verification ledger](../verification/spec-0001.md).

| Normative clarification | ACs | Concrete verification and limits |
|---|---|---|
| Generator stale-input notices, Keep/Re-run, first-attempt reset and captured-input guards | AC-5, AC-9, AC-15 | `apps/api/src/routes/pages.test.ts`, `apps/api/src/routes/stages.test.ts`, `apps/api/src/services/output-review-run.integration.test.ts`; change source, retain generated content, Keep only the shown input basis and reject changed-during-review requests. Generator algorithms remain outside scope. |
| Reject new/changed duplicate IDs with 409; reserve historical and derived IDs; reject new blank IDs; preserve unchanged legacy collisions | AC-4, AC-7, AC-9 | `apps/api/src/routes/pages.test.ts`, `apps/api/src/routes/rendered-ownership.integration.test.ts`, `packages/pipeline/src/__tests__/rendered-identity.test.ts`; assert atomic rejection and preserved corrections/history, including assistant and clone paths. Positional-ID carry-over and historical blank repair remain deferred. |
| Edits during a pending save remain recoverable; only the save's acknowledgement advances their guard; restore blocks editing and retains failed drafts | AC-7, AC-9 | Studio `LanguageView.save.test.tsx`, `components/WordTimestampViewer.test.tsx`, `EasyReadEditor.test.tsx`, `EasyReadEditor.restore.test.tsx`, `EasyReadEditor.restore-draft.acceptance.test.tsx`, `VersionPicker.restore.test.tsx`; delayed success, later-writer refetch, conflict, navigation and restore failure. |
| Speech entry merges across collection versions and actual locale namespaces | AC-7, AC-9 | `apps/api/src/routes/speech-freshness.integration.test.ts`, `apps/api/src/routes/timing-entry-merge.integration.test.ts`, `apps/api/src/services/scoped-speech.integration.test.ts`; accept only unchanged target/source receipts, preserve other entries, and reject ambiguous or stale target evidence. |
| Legacy timing edits without an audio hash | AC-7, AC-9, AC-11 | `apps/api/src/routes/tts.test.ts`; GET issues a metadata-only identity without media reads/writes, PUT validates that identity and timing version, uses existing physical preservation, and returns its own persisted receipt. Changed/missing audio rejects the write; retained audio and prior timings remain restorable. First modifying saves may snapshot; merely opening does not. |
| First-open accepted baseline, writer admission and one-time receipt | AC-7, AC-9, AC-11 | `apps/api/src/services/legacy-output-baseline.integration.test.ts`, `packages/storage/src/__tests__/speech-history.test.ts`; idempotent metadata-only migration, busy-writer retry, no provider/media reads, and no silent acceptance after restore. |
| Failed legacy preparation recovery and unchanged fallback/audio reuse | AC-6, AC-7, AC-13, AC-14 | `packages/pipeline/src/__tests__/core-tts.test.ts`, `apps/api/src/services/catalog-preparation.integration.test.ts`; recover known nonmanual failures (including pre-evidence invalidated `unchanged` entries), preserve manual/unknown content, and count transport calls for reuse/retry. |
| Mutually unique legacy ownership, pre-edit snapshot and read-only projections | AC-4, AC-7, AC-12 | `packages/pipeline/src/__tests__/legacy-rendering-ownership.test.ts`, `apps/api/src/routes/rendered-ownership.integration.test.ts`; Preview/export and structural/assistant edits share ownership, retain history and fixed-layout compatibility. Ambiguous/pruned-leaf cases keep omission disclosure; historical repair and De-codable acceptance are not certified by fixtures. |

## Impact, storage and rollout

`packages/types` defines Zod schemas for input basis, provenance, fallback and review evidence; storage stays inside each book. Pipeline code derives canonical inputs and scoped work. API paths reconcile changes and publish safely. Studio uses existing selection/editing surfaces with translated warnings/actions. Align SPEC-0002's manual-edit preservation with this contract. ADR-024, invariant row 5 and the spec index accompany the same proposed contract.

Do not copy whole source documents into every output record. Store signatures and references to retained versions. As an illustration, 50,000 records with one 64-character hexadecimal hash each contain about 3.2 MB of raw hashes in total, not per row or per page; IDs/indexes/history add overhead. Compute/read inputs on demand rather than holding all history in RAM. Measure representative-book metadata, memory and run cost; retained media/history is a separate growth concern. No fixed savings percentage is promised.

1. **Preservation foundation:** establish version/protection/legacy storage and physical-file publication/restore. Guarantees no loss on replacement and restorable artifacts: storage portions of AC-7 plus AC-10 and AC-11. Review UI is completed in slice 4.
2. **Catalog/signature reconciliation:** establish stable identity, canonical inputs and derived freshness. Guarantees cosmetic saves leave output current and membership/context changes are detected: AC-1, AC-4 and AC-5; status derivation in AC-15.
3. **Scoped execution and fallback:** preserve protected/unselected output, merge safely, continue usable work, and implement fallback/retry/exclusion. Guarantees selective safe execution with complete accounting: AC-2, AC-3, AC-6, AC-8, AC-9, AC-13, AC-14 and AC-16.
4. **Review/status/export UI:** complete AC-7, AC-12 and AC-15 with inline warning actions, stage counts and disclosure; walk through all four examples before declaring V1 complete.

A whole-stage execution fallback broadens selection only; disclose it and apply the same manual protection, usable-input/fallback rules, warning accounting and physical publication/restore guarantees. It cannot silently expand a section request or claim per-ID precision or measured cost savings. This execution fallback is distinct from Core TTS's text fallback. Slices describe implementation ordering, not permission to expose operations before their safeguards exist. No calendar or line-count estimate is asserted.

## Review and issue coverage

Implementation proceeds in the existing PR; product reviewer @elasticsounds ratified the clarifications and scope decisions in [Note 7](https://github.com/unicef/adt-studio/pull/879#pullrequestreview-5552755170). Integration approval and the final historical-book product pass remain pending. The integration approver remains unassigned. Hash representation and physical-file publication mechanism are implementation choices, subject to these criteria.

#735 is partially addressed; Storyboard/Sectioning freshness remains deferred. #131's inline regeneration is not delivered: saving is free of paid generation and regeneration is explicit. #619 and #626 are background/deferred requirements. The preservation contract addresses #733/#736, but this combined specification/implementation PR does not by itself close those wider issues.


## Ratified compatibility limits and follow-up ownership

The following are explicit October 16 Note 7 decisions, not claims that the
original promises were all verified. They must remain visible in acceptance and
release reporting:

- **Positional activity IDs:** carry-over for old sorting/multi-select labels is
  deferred. Those books need Language and Speech runs after upgrade; old manual
  output and history remain retained, but automatic reattachment across the
  changed IDs is not delivered. Matching by page/text/uniqueness is follow-up work.
- **Speech publication order:** previous playable output is preserved, but newly
  synthesized audio is still published after Word Highlighting. Until the staged
  publication follow-up lands, cancelling during Word Highlighting can discard
  the new unpublished audio; previous playable output remains preserved. This is
  the explicit Note 7 release limitation, not a request to disable cancellation.
  Track the staged-publication issue at merge time as Note 7 requires and link its
  owner here. [#958](https://github.com/unicef/adt-studio/pull/958) is coordination
  for Gemini failure recovery, not evidence that this fix is implemented or assigned;
  [#966](https://github.com/unicef/adt-studio/pull/966) owns no-key highlighting and
  timestamp retention on that path. Neither subsumes manual timing-edit guards.
- **Provider-wide preparation failures:** distinguishing authentication/quota
  failure from content fallback depends on SPEC-0013/#889's classifier.
- **Legacy ownership:** ambiguous or pruned-leaf custom activities remain retained
  with omission disclosure. Ownership-claim UI/history reconstruction is deferred;
  the doctor finding these on a real book triggers that follow-up. Books older
  than schema 14 and already-saved historical blank drift are not certified here.
- **Other follow-ups:** bulk review; projection caching after a 100-page measure;
  no-op Storyboard-save short-circuit; listing unassigned sign-language videos;
  a server-computed quiz plan; Storyboard caption field/preview mirroring with
  Pipeline UI; lease parsing/release-lock with SPEC-0010/#886; and selecting only
  out-of-sync Storyboard pages with #619/SPEC-0012. Quiz remainder grouping stays.

Before field release, run the read-only doctor over the Tanzania sample and
verify a clean Docker `app` image. Elasticsounds owns the final Frankenstein and
De-codable spot checks. Product ratification does not replace those checks or the
unassigned integration maintainer's approval. No release verification is inferred
from development tests.

## Clarification log and acceptance fixtures

Dated discussion is recorded here; the operative rules remain in their design
sections and the acceptance map. Product ratification and implementation evidence
are distinct from non-author integration approval.

| Decision | Record | Effect |
|---|---|---|
| C1 — Generator input review | [Note 4](https://github.com/unicef/adt-studio/pull/879#pullrequestreview-5524868514), ratified in [October 16 Note 7](https://github.com/unicef/adt-studio/pull/879#pullrequestreview-5552755170) | Retain source generators; expose their input warnings and guarded review actions without catalog-scoped generator replacement. |
| C2 — Legacy ownership and identity | [Note 6](https://github.com/unicef/adt-studio/pull/879#pullrequestreview-5551228504) and Note 7 | Accept the narrow mutually unique leaf-ID assumption and fixed-layout fallback; defer ownership repair and positional-ID carry-over. |
| C3 — Initial legacy review baseline and scope limits | Note 7, sections A–F | Permit first-open review-metadata versions without forced audio snapshots. Keep the four-label vocabulary, explicit follow-ups and historical-book acceptance assignments. |
| C4 — Input basis, omission and stable-ID implementation details | [October 20–21 verification records](../verification/spec-0001.md) and the acceptance map above | Make the existing freshness, ownership, pending-save, restore and preservation rules explicit; no additional release certification. |
| C5 — Pre-evidence preparation recovery | [Published implementation revision](https://github.com/unicef/adt-studio/commit/c8553add731ef6338b8b747e96fa30047ce04ab7), §5 and AC-13/14 | Recover known nonmanual failure states without replacing protected speech or repeatedly retrying unchanged failed input. |
| C6 — October 22 timing/editor regression correction | [Recorded findings](https://github.com/unicef/adt-studio/pull/879#issuecomment-6332386481), [rechkunov's review](https://github.com/unicef/adt-studio/pull/879#issuecomment-6340376966) | The PR owner requested these three specific findings be fixed before merging, superseding their initial later-follow-up disposition. Older Note 7 and performance follow-ups (#995, #996, #997) remain deferred. Integration review remains pending. |

**Doctor** means the existing read-only CLI command
`pnpm pipeline doctor [books-dir] [--label <label>] [--json]`, implemented in
`packages/pipeline/src/book-doctor.ts`. It reports schema/lock conditions, unresolved
ownership, duplicate identities and positional re-keying; it does not migrate or
repair books. See the [doctor review record](https://github.com/unicef/adt-studio/pull/879#issuecomment-6221112256).

**Frankenstein** is the reviewer-owned 14-page, schema-14 composite book described
in Note 6, generated on develop `0b5474083`: mixed text/activity types, a custom
activity, three quizzes, glossary, TOC, Easy Read, French translation and audio in
two languages. **De-codable pg006** is the reviewer-owned historical custom-activity
spot check from the legacy ownership review. **Tanzania sample** is the field book
collection assigned to the pre-release doctor pass in Note 7. These are acceptance
data, not aliases for the synthetic test fixtures. Record the exact supplied copy,
revision and result when each is exercised; this spec does not assert those private
copies are available locally or that their pending acceptance has passed.

<a id="1205-storyboard-amendment"></a>
## #1205 Storyboard amendment — 6 December, revised 22 December 2026

This supersedes the unpublished 2 December amendment proposal, including its
AC-17–38 and S1–S9 plan. Original AC-1–16 and the delivered catalog contract above
are unchanged. The immediate contract is **Storyboard B1/B3/B4/B5**; the later-work
ledger below preserves the rest of [#1205](https://github.com/unicef/adt-studio/issues/1205).
This is a documentation-only amendment in [PR #1309](https://github.com/unicef/adt-studio/pull/1309),
not implementation or acceptance evidence. Its `approved` amendment metadata
records the human decisions below as the pre-merge lifecycle update; the GitHub PR
is ready for review. No implementation criterion
is closed, and final-head technical reapproval and green CI remain required.

### A1. Decision source, review and delivery order

The [verbatim B1–B8/C1 companion](SPEC-0001-storyboard-product-decisions-2026-12-06.md)
records the supplied product decisions. The table below is their implementation
scope map. Preserve that dated source; the [12 December product response on #1309](https://github.com/unicef/adt-studio/pull/1309#issuecomment-7660519969)
and [implementation response on #1313](https://github.com/unicef/adt-studio/pull/1313#issuecomment-7660520550)
supersede its Settings/UI and release details only. The
[canonical #1310 decisions](https://github.com/unicef/adt-studio/pull/1310#issuecomment-7660519713)
and [#1312 implementation requests](https://github.com/unicef/adt-studio/pull/1312#issuecomment-7660520253)
belong to #1204; this amendment consumes them without a second policy.
The [plain Save / Save & leave decision](https://github.com/unicef/adt-studio/pull/1310#issuecomment-7677135421)
and [frozen-prompt requirement](https://github.com/unicef/adt-studio/pull/887#issuecomment-7679052663)
also apply through that shared contract. The
[dynamic-dependency finding](https://github.com/unicef/adt-studio/pull/887#issuecomment-7811656829)
requires complete consumed-input proof; a directory/history hash is not that proof.

Alexey [approved the technical contract at `8373dd89a`](https://github.com/unicef/adt-studio/pull/1309#pullrequestreview-6446543770);
Elias [gave product sign-off on the same revision](https://github.com/unicef/adt-studio/pull/1309#issuecomment-7927149713)
on 21 December, confirming the three matching edits and 13 December Save rules.
The [layout-switch disclosure requested on #1310](https://github.com/unicef/adt-studio/pull/1310#issuecomment-7927110664)
is inherited here through that producer-owned dialog. This approval-recording and
resource-boundary clarification still needs Alexey's exact-head reapproval and
green CI; it does not certify application activation or release acceptance.

Delivery order is #1201 / PR #1286, then **#1204 Storyboard preservation A1–A4**, then
this amendment's Storyboard B1/B3/B4/B5. Preparation and review can run in parallel.
**#1204 has no reverse code dependency on #1205.** #1205 consumes its server-derived
provenance/work eligibility, typed-origin, consent and revert interface; local and
stacked draft integration can precede preservation landing, but reuse lands after it.
It does not implement a second classifier. The 12 December delivery sequence was
**#1310 → #1312 → #1309 → #1313**. The current 22 December landing sequence separates
specification approval from implementation: approved specs **#1310 → #1309** may
land first; implementations still land **#1312 → #1313**, in the **same release
with no beta between their landings**. Landing this spec does not authorize or
merge either implementation. Remaining #1204 work
(#736/#747/#649) precedes broader B2/B6/B7. Source alignment remains the independent
#1206 / SPEC-0012 stream; no old #888 stack is a prerequisite.

| Supplied decision | Immediate disposition |
|---|---|
| B1 | Ordinary Storyboard runs reuse current pages before rendering or paid work; compare content and effective generation inputs, not raw version movement. |
| B2 | Requested scope narrower than actual work requires truthful disclosure. Implement the Storyboard boundaries below first; broader capability/fallback work is later. No new notice for a normal whole-stage Glossary, TOC or Packaging run. |
| B3 | Existing supported section Re-render is fresh even with empty or repeated instructions. Retain accepted results on ordinary runs; failure/cancel keeps prior output. No new button or book-wide fresh run. |
| B4 / A2 | Typed rerender instructions set page-level manual protection, displayed by the thumbnail marker. Protection survives generation settings changes until revert or explicit replacement. This replaces the earlier persistent-input-only retention proposal. |
| B5 | Kept pages keep their existing visual-review result/status and incur no repeat review cost. Unapproved review remains shown as today; no new label. |
| B6 | Generator reuse approved **in direction**, with its own later amendment. This draft does not approve quiz/glossary/TOC policy implementation. That amendment is now the separate, approved [B6 section](#1205-b6-amendment). |
| B7 | Save starts no generation. Existing needs-update markers and each stage's own update action are the offer; no downstream prompt after Save. Speech never implicitly starts Translate. Broad integration is later. |
| B8 | Section parallelism, reviewer sampling and stopping-policy changes await measurement. A retry response is never stored under the original request's key. |
| C1 | Plain Settings Save (subject to #1204's layout-safety boundary) and a later trial are separate; cancelling the trial retains the saved prompt. Consume #1204's revised Settings contract: same-layout Save & Re-run confirms before Save when protected pages would be kept, as does an actual layout switch. Cancel saves/runs nothing and keeps the draft. No protected pages/no switch retains save-then-queue without a dialog; current AI reuse alone does not trigger confirmation. General post-save rollback remains #1254. |

### A2. Existing surfaces and precise scope

**No additional consumer-owned copy is required beyond the #1204 lines below.**
This #1205 amendment adds no screen,
dialog, selection control, “Try fresh” button, “Update selected” button, status
label or post-Save prompt. #1204 owns its new preservation lines, default-off
replacement boxes and Storyboard revert affordance; do not duplicate that work.

**UX impact:** ordinary runs should reduce paid work and preserve reviewed output
(AC-17/20/25/28); frozen resources must avoid history-dependent reads and spurious
run failures (AC-18/22d). Save stays free, confirmation/counts stay truthful, and
inherited controls must be usable in every supported locale (AC-27). Live source
conflicts still preserve newer work (AC-22). Runtime timing, existing-book and
browser evidence belong to implementation; this documentation revision claims none.

| Existing surface at the inspected base | Behavior in this amendment |
|---|---|
| `StoryboardLandingPage` → `LandingPageShell`: **Run Storyboard**, **Re-run**; #1204 integrates Storyboard protection into the shared confirmation | Ordinary same-layout work considers pages in the existing active window, applies #1204's effective protection/work eligibility first, then renders only eligible missing/outdated pages. #1204 explicit replacement/layout-switch consent remains authoritative. Its zero-work sentence introduced by #1310 and any work count use exactly this eligible set. |
| `SectionEditPanel`: **Re-render section**, **Optional instructions for the LLM...**, **Cancel**, **Re-render** | The existing supported LLM section action bypasses cache reads. Clicking this Re-render uses #1204's existing-box consent; it is not a second dialog. Other sections' content and identities stay unchanged. |
| Page-list thumbnail: small round manual marker, tooltip/accessibility name **Edited manually**; existing version menu | Consume #1204's per-version classification and manual marker. Storyboard shows no legacy badge/status and gains nothing in its page top bar. Revert and **edited**/**generated** labels use the existing version menu. Accepted typed instructions protect the page even for identical HTML; empty instructions retain classification. |
| Storyboard Settings and `FloatingSaveBar`: **Save**, **Save & leave**, **Save & Re-run** | Consume #1204's approved Save availability across Settings tabs and truthful no-run Save & leave when confirmation would be needed, subject to its layout-safety boundary. Plain Save runs nothing and shows no run dialog. A later existing section Re-render remains a separate trial. #1205 adds no selector or competing Save protocol. |
| Existing review/log and downstream status surfaces | Preserve existing visual-review result/status, inspectable calls and needs-update markers. Existing stage update actions remain the only downstream offer; no new label or dialog. |

#1204 owns the revised Settings distinction: same-layout Save & Re-run with
protected pages, or an actual layout switch, opens the existing rerun dialog
**before any pending settings/prompt/template Save**. Cancel saves nothing, runs
nothing and retains the draft. Confirm saves the captured inputs and queues only
the acknowledged run with the selected replacement scope. No protected pages/no
switch retains save-then-queue without a dialog. “Kept” means protected manual or
unknown pages, not current AI output reused by B1; a current-only run stays
no-dialog, zero-render and no-version. Counts use the effective pending config and
prompt/template inputs through #1204's read-only preview and guarded Save handoff.
An unchecked replacement group is not an unguarded Save or blanket consent.
#1205 adds no separate consent protocol or general #1254 rollback. Cancelling a
later trial after an acknowledged plain prompt Save still keeps that saved prompt.
Plain Save is available on all Settings tabs; when leaving saves without running,
the action says **Save & leave**, never **Save & Re-run**. Consume #1310's
[approved actual-layout-switch exception and product-requested disclosure](https://github.com/unicef/adt-studio/pull/1310#issuecomment-7927110664):
fixed↔reflowable switching uses Save & Re-run; plain Save and Save & leave are
unavailable for that actual switch, with the producer-owned reason. Saved layout
currently selects Preview/export interpretation, so saving it without replacing
incompatible output is unsafe. The existing switch dialog also inherits #1310's
single-line downstream-cost disclosure, requested for page-text translations,
Easy Read and speech with image captions kept, in every supported locale. Final
named outputs and exact wording follow #1310's source check; #1205 neither invents another line nor claims
that downstream generation has run. This is not general #1254 rollback.

Consume #1310's zero-work copy: **“No pages will be regenerated with these
choices.”**, then **“Tick a box above to regenerate those pages.”** in the
protected-group dialog where boxes exist. Its Re-run is disabled at zero runnable
work; Cancel remains available. The displayed work count/zero-work state and
execution must derive from the same server-computed B1
work set and #1204 consent snapshot: effective protection, selected replacement,
missing/outdated evidence, actual output, active window and layout. Current-only
ordinary work counts zero; eligible known-generated pages missing usable recipes
count as work, including when dynamic dependency proof is unavailable; an imported
page claiming AI origin stays excluded without valid
replacement consent. A page retaining fresh section A while completing B counts
once. Recompute for consent choices; revalidate changed inputs at admission instead
of silently executing a different set. Use unique actual work IDs plus selected
replacement-work IDs, not raw protected-group lengths. Consume #1204's narrow
legacy-blank eligibility before reuse: fillable legacy blanks are missing work;
proven no-content legacy blanks are neither protection-group nor work members and
receive no output/recipe/cache acceptance. Their full-window guards remain in an
atomic switch. If every page is a proven no-content legacy blank, there is no
displayed old layout and no actual switch or dialog; keep ordinary zero-work behavior. A real switch retains its
required output set, which B1 does not narrow. Do not invent a checkbox, empty
version or fresh call to raise the count.

The immediate capability map is deliberately only Storyboard:

| Request | Inputs/context read | Work and publication boundary |
|---|---|---|
| Ordinary same-layout stage run | Current active-window pages, each page's actual source and generation recipe | Page-level eligibility and reuse. Within an eligible page, retain accepted current fresh-section results while completing remaining work; a missing/outdated neighbor does not authorize replacing them. Current pages do no rendering/refinement/answer work. |
| Existing LLM section Re-render | Stable section owner, containing page, required shared context, effective prompts/models/settings and typed-instruction origin | Fresh target only; merge through guarded atomic page publication without modifying other sections. Reading page/shared context does not authorize publishing neighbors. |
| Fixed/positioned section or typed-instruction request | Existing unsupported-action validation | Keep current refusal. Do not widen silently to a page or book, add a fallback dialog, or invent paid calls for fixed/template rendering. Deterministic template paths stay deterministic; custom-activity Re-render stays disabled. |
| Explicit layout switch or whole-page replacement | Existing #1204 / SPEC-0003 confirmed scope | Remains its owning contract; this amendment neither adds a book-wide fresh action nor weakens all-or-nothing layout publication. |

A wider-scope notice is needed only if a future action actually runs more than the
user requested. No new wider execution is introduced here, so no notice copy is
added. Do not treat normal whole-stage Glossary/TOC/Packaging as scope expansion.
Imported-ADT locked stages, part windows, pruning, provider availability and all
current action guards remain enforced. Derive any runtime capability/order lookup
from `PIPELINE`; this table is a contract, not a second stage registry.

### A3. Ordinary reuse, authorship and publication

**Reuse before work.** Determine eligibility only from #1204's server-derived
effective classification and consent, including its import boundary and trusted
merge-invalidation handling. Never read a raw `source: "ai"` flag as replacement
authority or infer authorship from recipe evidence. In particular, imported bytes
claiming AI origin remain effectively protected, even with no usable recipe.
Consume the same classification for status, planning, execution and publication.
Then compare accepted page evidence with actual persistent content and effective generation
inputs. Include ordered source owners/content, relevant images/assets and shared
context, layout/template or prompt contents as selected by the owning resolver, resolved render/answer/review
models/provider options, settings and a versioned recipe definition. Include only
inputs actually consumed by that strategy. A config save or node-version increment
with identical relevant values does not make output outdated. Version checks still
serve as concurrency guards; they are not freshness evidence.

**Freeze consumed resources, not directories.** At admission, share the selected
prompt/template/styleguide bytes, resolved generation models/settings and their
consumed dependencies through
preparation, rendering, retries/review and accepted recipe evidence. The renderer
must actually read that snapshot; retaining a live filesystem-backed engine or
only its first digest is insufficient. Unrelated prompt saves and unselected
history entries do not alter it or invalidate publication. A later Save of a used
prompt does not change or abort an admitted ordinary run; record the bytes that
run consumed, then compare the newer saved inputs honestly on the next requested
run. No Save or upgrade automatically generates. The shared resolver must observe
app, CLI and manual-file changes at the next admission; no long-lived stale cache.

**Application code and review resources.** Installed Tailwind stylesheets and their
imports, plugins/configuration and nested modules are process application code:
identify the application/resource build used, rather than claiming an arbitrary
JavaScript module graph is frozen per run. Existing supported execution remains;
modifying installed application code in place while its process runs is outside
this guarantee. Book/user inputs remain captured as above. This boundary follows
the [application-code review](https://github.com/unicef/adt-studio/pull/1313#issuecomment-7923435583),
not a new Settings capability or permission to fall back to live book inputs.

Compiler source declarations and custom-code classification are fixed at process
startup. Stateful JavaScript output or declarations that change through external
state are outside this guarantee; an undeclared late input is refused with a
diagnostic. For the shipped declarative configuration, captured bytes establish
identity in a checkout too. Build provenance and an optional supplied custom
identity supplement, never replace, the byte fingerprint. Custom configurations
without a supplied identity still render and undergo review, but their review
results are not reusable. Explain this once per process in the log and in
inspectable page inputs. Changing the identity prevents reuse under the old one;
identity never overrides incomplete input evidence. An ordinary current-page
shortcut must not suppress review required by this no-reuse capability; ordinary
generation does not thereby become fresh, and exact-request caching is unchanged.

As agreed in the [22 December compiler-boundary review](https://github.com/unicef/adt-studio/pull/1313#issuecomment-7958102576),
fixed config `content` sources outside the exact application roots are excluded
before scanning and are not read by an admitted operation. The [explicit roots and diagnostic projection](https://github.com/unicef/adt-studio/pull/1313#issuecomment-7968511616)
use canonical `webAssetsDir` and, when present, exact `runtimeSourceDir`; ancestor,
package-resolution and plugin/module-parent directories do not widen them.
Rendering and review continue from held inputs, but this configuration's review
results are never reusable, even with a supplied identity. Identify each excluded
declaration by its actual logical entry-stylesheet path and original compiler-source
ordinal; redact the outside target and do not invent config-file attribution.
The diagnostic must explain the output difference: the held page's own classes
are still scanned, while rules for classes found only in excluded files and theme
variables such as `--tracking-widest` can be absent. This is deliberately not
equivalent CSS to the legacy scan. Inside-root config sources remain captured.
This exception concerns fixed config `content`, not a blanket exclusion of
stylesheet `@source` declarations or imports.

The bounded Storyboard review-materializer direction is Tailwind `source(none)`
with explicit held content HTML, runtime source when present, base bundle and base
source map. Identity must cover those resources' bytes and presence/absence;
[implicit base scanning and packaged source-map classes](https://github.com/unicef/adt-studio/pull/1313#issuecomment-7925790018)
cannot be silently lost. Additional declared `@source` and imports must remain
accounted for; four explicit sources are not a universal dependency inventory.
Activation requires actual-page/browser parity in both checkout and packaged
resource layouts for retained sources, with the stated config-source exclusion
and its output difference verified separately. Any change to a shared builder
must also preserve Studio preview. The existing `ADT_RESOURCES_ZIP` extraction
branch must be removed or brought explicitly inside the application-resource
identity and parity boundary; calling it dormant does not qualify it. Empty-content
class counts are not that proof. This clarification changes neither export CSS
generation nor ADR-024 exact-request cache keys or accepted-cache semantics. It records required acceptance, not that the materializer or current
runtime has passed it.

Dynamic includes, including provider-derived prompt dependencies, require complete
evidence for the dependencies actually consumed.
Do not recursively hash historical versions or certify reuse from partial static
analysis. If proof is unavailable, retain supported generation with a conservative
no-reuse outcome; never fabricate current page/sibling evidence. This does not
weaken #1204's live source/output/owner/layout/consent checks. Resources not safely
captured and actually consumed must still satisfy their live acceptance guards.
The captured-resource rule also applies to fresh actions; saving a prompt cannot
silently change what that attempt consumes. It does not extend replacement consent:
a fresh action still refuses stale or revoked authority under #1204's revision rules.
An ordinary current-output shortcut, including diagnostic-only skip acknowledgement,
still requires admission, an existing selected output matching its own receipt's
output digest, and valid current input evidence; completion of an
attempt under older captured inputs is not proof of currentness or permission to
replace manual/unknown output.

A current page retains final HTML, tree, activity answers/scripts, assets,
provenance and visual-review result. Skip before rendering, screenshot/refinement,
answer generation or provider transport, even after request-cache deletion or
attempt-log cleanup. `step_runs` completion is not output evidence. A missing
output stays missing regardless of completed attempts; protection/current status
cannot fabricate its existence or validity. Kept but outdated protected content
retains honest existing status; protection does not certify currentness.

<a id="storyboard-recipe-storage"></a>
**Proposed recipe storage.** Define `StoryboardGenerationEvidence` in `@adt/types`
and store it through ordinary versioned book storage in `node_data`, node
`storyboard-generation-evidence`, item ID `JSON.stringify([pageId, renderingVersion])`.
The selected `web-rendering` version is a positive integer; it is an output
reference, never a freshness test. The schema is:

| Field | Meaning |
|---|---|
| `version: 1`, `pageId`, `renderingVersion` | Schema and exact selected page-output identity |
| `operationId?` | Accepted operation UUID linking immutable request logs |
| `page?: {recipe, output}` | SHA-256 digests of the complete consumed-input recipe and accepted publishable content |
| `freshSections: [{sectionId, recipe, output, freshReviewPrompt?}]` | Unique stable owners with accepted current fresh results; each has its own consumed-input/output digests |
| `freshReviewPrompt?: {name: 'visual_review_flexible', digest}` | Additional actual prompt dependency when automatic edit instructions selected the existing flexible review prompt; no persisted instruction text or new review policy |

The versioned recipe definition covers actual strategy inputs and ordered owners.
Full inputs stay in their existing book records and inspectable call history;
receipts store digests, not copied images/documents. Transient trial instructions
are execution history; the additional review-prompt digest prevents retaining a
fresh result after the actual policy it consumed changes. Reuse reads/captures
inputs on demand, not an all-book inventory of decoded images.

This deliberately differs from `OutputMetadata.input` / `OutputInputEvidence`
(`signature`, `contentHash`, `references`) on catalog output identities.
Storyboard needs a selected page-version key plus independently accepted owners
inside an incomplete page. Putting that proof on `WebRenderingOutput.input`
would also require new rendering versions merely to refresh evidence. Keep the
existing source-warning evidence in `source-generation-state` separate: neither
catalog metadata nor a source warning proves complete generation/review coverage.
#1204 alone owns classification, tree pairing and consent.

Evidence is written in the guarded output transaction described in
[ADR-024's cache mechanism](../DECISIONS.md#storyboard-accepted-cache).
Repeated equal evidence writes nothing; changed proof may append a receipt version
without a duplicate content version or package rebuild. Packaging hashes actual
publishable content, not these bookkeeping nodes; live source-warning disclosure
must still refresh when evidence changes on an otherwise cached bundle.

Intact same-label book copy/archive and SQLite checkpoint preserve the records;
relabelled image URLs can legitimately change consumed inputs. #1204 Revert/history
restore uses the existing restore API and `setCurrentNodeVersion` pointer selection
for the saved rendering version (and its paired fixed tree where applicable),
retaining all recipe history; it does not append a copy of the restored output. Read that selected version's own key
and compare current inputs/output/owners again: an equal accepted recipe can reuse;
a stale or missing recipe takes the ordinary known-AI fallback. Restore itself
performs no generation and cannot refresh stale proof. A compatibility writer
that creates a new output version without a new receipt gets the same fallback. Intentional part/ADT import does not confer
recipe authority on imported output; #1204's effective import protection applies.
Invalidating the selected output cannot make it current through an older receipt;
old-version recipe history remains available for supported history restore. Full
extraction cleanup uses the existing checkpoint-before-retirement boundary before
clearing live output/recipe rows; narrow Extract reset keeps its existing owned-node
boundary. Page retirement tombstones that page's recipe-key current
selections, so a recreated ID/version cannot borrow or collide with old-life proof.
It does not delete the evidence history. Older parsers may drop unfamiliar metadata on Save; the new
output cannot borrow another version's proof. Safe editing by older binaries is
not promised. Reading missing/corrupt records has no write side effect.

Missing/corrupt recipe evidence means
unknown freshness, not unknown authorship: never infer one from the other.
An effectively known-generated AI page, as classified by #1204's server interface,
without usable recipe evidence is eligible
for a conservative rebuild on the next explicitly requested ordinary run; it
cannot take the current-output shortcut. Successful publication records certifying recipe evidence only where dependency
proof is complete, so subsequent unchanged runs reuse it. Without that proof,
effectively generated eligible pages remain work on each requested run; exact-request
cache reuse still applies, but whole-folder/history hashing cannot manufacture proof. Failure/cancel keeps prior output and its
recorded authorship. Manual, unknown-authorship and imported protected pages remain
protected under #1204 even without recipe evidence, subject only to its explicit
legacy-blank work eligibility above; historical provenance remains unchanged.
Do not relabel or regenerate
anything merely on book open, Save or upgrade. This includes known-AI pages written by #1204 before
#1205: their first requested run may incur generation despite unchanged content,
because historical recipe equivalence cannot be proven. No migration invents that
proof or a new UI label. A selected historical version
must be evaluated against its own evidence. Partial section publication advances
only selected-owner evidence; it cannot certify untouched owners or missing page
coverage. A page is current only when its required output and all relevant evidence
support that conclusion.

**Acceptance constructs evidence for the actual new selected version.** When
fresh A replaces A on an otherwise current page, revalidate the captured prior
page recipe against the run's frozen resources and live content, require unique
unchanged stable owners and
unchanged sibling output digests, and prove the complete new page's coverage.
Inside the output transaction, write a new receipt key for the actual published
version: recompute the new page output digest, retain the proven unchanged input
basis, and record A's accepted fresh-owner digest. Untouched sibling proof is
carried by this newly validated complete-page receipt; it is not a blind reference
to another rendering version. If prior complete evidence or any owner/input/output
comparison fails, do not certify those siblings. Carry earlier fresh-owner receipts
only when their owner, consumed inputs and output still match. Thus fresh A on a
fully current page, with complete proof for A's newly consumed dependencies,
leaves the next ordinary whole-page run at zero calls, while
an incomplete/stale page still completes its unproven owners as below.

**Mixed page evidence must retain a fresh section.** If section A was successfully
Re-rendered with empty instructions under current relevant inputs while section B
still has missing/outdated evidence, the next ordinary run keeps A's accepted
HTML/answers/review result and performs no render/answer/review calls for A while
completing B's required work. Bind accepted fresh output and recipe to A's stable
owner; merge remaining eligible work without rerendering that accepted target or
certifying B from A's success. Publish the resulting page pair atomically with
truthful owner coverage. This retention is required by B3 even when page-level
freshness is false. A genuine later change to A's consumed inputs (including shared
context it actually used) can make unprotected A eligible again; B's missing
evidence alone cannot. This adds neither selection UI nor a broad section-cache
feature. Owner retention requires complete dependency proof for A's consumed
inputs, including any fresh-only review prompt. Without it, no owner receipt is
certified and eligible A follows ordinary exact-request/accepted-overlay lookup;
B's absence alone still cannot invalidate proven A. Typed-instruction A instead
makes the page protected under #1204.

The required owner-level evidence is bounded to accepted fresh-section results:
stable owner/output identity, its consumed-input recipe and accepted final result.
Ordinary page evidence may remain page-granular elsewhere; this amendment does not
require a universal per-section cache or reuse engine. The owner evidence is still
required to retain A inside an outdated page, and cannot mark unrelated owners
current. Share existing source/publication evidence rather than duplicate ownership.

**Consume and regress #1204's authored-intent interface.** #1204 owns preserving
the typed field's deliberate origin through UI → client → API → queued operation
→ accepted publication and deriving effective classification. This amendment
consumes that interface through fresh/reuse paths; it does not restamp provenance
with an independent rule or add a second typed-origin implementation. Today
`StoryboardSectionDetail.handleRerender` joins automatic edit-diff instructions
with the typed prompt before calling `api.reRenderPage`. A nonempty combined prompt
is therefore insufficient to assign manual authorship. Automatic instructions,
Sectioning carryover and repair leave classification unchanged; accepted nonblank
typed instructions set the whole page manual under A2. Whitespace-only instructions
count as empty. Existing mixed manual edits remain manual.

Consume #1204's accepted typed-instruction transition even when the HTML equals
the old HTML. If classification changes, preserve that transition without overwriting
history, retaining the newest earlier generated version for #1204's revert. This
is distinct from a no-op ordinary Save or duplicate content publication. An
already-manual page does not acquire duplicate content versions merely because
another identical result is accepted; retain the attempt and evidence separately
as needed. Repeated ordinary reuse writes no new content or duplicate evidence.
Changed recipe evidence alone may be recorded once without a duplicate content
version or package invalidation when publishable content/semantics are unchanged.

Empty-instruction section Re-render preserves prior classification. Its accepted
generated result is reusable while relevant persistent inputs remain current;
its exact attempt/retry instructions are execution history, not a recurring prompt
setting. Typed-instruction output is protected **even after settings change** until
#1204 revert or explicit replacement; staleness/warnings never remove that manual
marker. Failure, cancellation or rejected publication cannot set a new marker or
remove an old one. #1204 still owns whole-page replacement, merges and revert semantics.

Capture book identity, active window, stable section/page IDs, expected source/output
versions, effective inputs, protection/consent and operation identity before work.
Revalidate at queued start and publication. Reject changed identities, reorders,
splits/merges/deletes, non-frozen relevant settings/assets, stale output or consent
rather than rebinding a positional index or using a delayed result. Frozen resource
selection follows the rule above: a later prompt Save is not an authored-content
conflict and cannot rewrite the accepted recipe to claim newer bytes. Replacement
consent remains revision-bound under #1204 even when restored bytes are identical.
Preserve newer drafts,
unrelated writes and prior output/history. Reuse the existing book writer and
SPEC-0003 guarded atomic HTML/tree/evidence publication: incremental safe pages for
same-layout runs, complete-window transaction for a real layout switch. No new
entity overwrite, destructive clearing or blanket invalidation is authorized.

### A4. Fresh section requests and exact-request cache history

Freshness is an explicit action policy, not a property of the shared rerender
service or the presence of `sectionIndex`/prompt text. Preserve the validated action
identity through queued work. The existing callers have these boundaries:

| Current caller | Cache policy under this amendment |
|---|---|
| `SectionEditPanel` → `StoryboardSectionDetail.handleRerender` → singular page rerender route/service | Explicit supported LLM section Re-render is fresh. |
| Activity panel **Regenerate**, currently `onRegenerate={() => handleRerender()}` | Supported alias of that explicit section action is fresh; consume #1204's routing through the same consent/action boundary, including the existing box on protected pages. No new alias UI. |
| `executeMergeSection` automatic `api.reRenderPage(...mergedSectionIndex)` | Ordinary request-cache policy; merge confirmation is not a fresh-attempt request. |
| `executeMergeCrossPage` → batch `api.reRenderPages(...)` | Ordinary request-cache policy for affected whole pages. |
| `SectioningOverview` automatic missing-HTML fill after unprune | Ordinary request-cache policy, despite its section index. |
| `useReRenderPage`, singular route without section, batch `/pages/re-render`, stage runner/layout replacement and other whole-page/service callers | Ordinary request-cache policy; sharing `reRenderPage`/`reRenderPages` does not confer fresh behavior. |

<a id="storyboard-fresh-api"></a>
**Request vocabulary, owned by #1310.** Consume its `StoryboardRenderOrigin`,
`StoryboardRenderRequest` and `StoryboardConsent`; do not add a `fresh` boolean
or another authorship classifier.

| Transport | Fields and default |
|---|---|
| `POST /books/:label/pages/:pageId/re-render?sectionIndex=n` | Body `{origin?, consent?, targetSectionId?, prompt?}`. `origin` is `{kind, scope, userInstruction?, automaticInstruction?}`. |
| Explicit section Re-render / supported Regenerate | Fresh allowlist is `origin.kind` is `section-rerender` or `activity-regenerate` with `scope: 'section'`, one supported stable `targetSectionId` and valid #1310 consent. |
| Missing `origin`; automatic/page/stage callers | Ordinary cache policy. Absent indexed origin is `automatic/section`; absent whole-page origin is `stage/page`. #1310 still enforces its scoped receipt and instruction rules. Server-proven missing-only unprune uses its own producer-owned absence receipt, not user replacement consent. |
| Instruction fields | `userInstruction` carries deliberate typed text and `automaticInstruction` generated edit-diff/repair text. Consume #1310's definitive kind → action → allowed instruction/legacy-prompt table; do not infer authorship from the combined execution prompt or accept any nonempty legacy `prompt`. |
| Stable target and consent | `sectionIndex` addresses the route; `targetSectionId` and frozen version/owner receipts identify the replacement. Stale/mismatched target refuses. Intent never grants replacement permission. |
| Batch `POST /books/:label/pages/re-render` | `pageIds`, optional `requests: StoryboardRenderRequest[]` or `consent`; automatic post-merge continuations retain ordinary policy. |
| Other consent transports | The same `StoryboardConsent` travels as `storyboardConsent` on stage/config/merge/restore, and as `consent` on rerender/internal requests. Existing `AuthoredReplacement` / `protectedReplacements` remains Sectioning/TOC only. |

The full origin kinds, receipt fields, legacy prompt and stable-target validation
are defined by the [#1204 amendment in PR #1310](https://github.com/unicef/adt-studio/pull/1310)
and its API contract. #1205 only applies the fresh allowlist above after admission.

These policies do not change #1204's replacement authority or disabled-action
guards. Only a supported explicit section action/alias receives fresh policy;
automatic, whole-page and ambiguous legacy calls cannot accidentally opt in.
For that supported explicit action, bypass current and legacy cache reads for
all render, retry, LLM answer and visual-review calls in that operation. Empty or
repeated instructions still make a fresh model call. Deterministically derived
answers and template rendering do not acquire artificial provider calls. Reuse
current visual-review sampling, bounded iteration, structural validation and
last-valid-revision rules; accepted valid-but-unapproved output keeps its existing
status. Do not mark it approved because it was kept or because a task completed.

**Preserve existing retry-key correctness.** At develop `3fef2118`, the LLM client
already keys each attempt from its exact messages including validation feedback
and removes an invalid first response. B8/AC-23 pin this behavior by regression;
they do not introduce retry-key correctness. Never alias a retry answer under the
original key. Retain prompts/responses, parent-attempt/key lineage, validation,
cost and publication disposition with existing key redaction.

<a id="storyboard-cache-proposal"></a>
**Chosen technical proposal: private fresh candidates plus a transactional
accepted-cache overlay.** Each page operation shares one cache-access port across
render, answers, review and retries. Ordinary lookup consults the exact-key overlay
first. An accepted value wins; superseded, malformed or explicit SQL-null records
suppress raw fallback. A governed current-format key miss also blocks all legacy
fallback for that request, including legacy variants not previously probed. With
no overlay record, ordinary calls retain immediate `.cache` read/write/invalidation
and legacy promotion. Successful individual calls remain reusable after later page
failure/cancel and create no versioned cache rows.

Fresh requests bypass current and legacy reads and stage candidates privately.
Locally, only accepted fresh actions introduce overlay keys; copy/part assembly
transfers existing governed records without creating records for ungoverned keys.
Later ordinary changes to already governed keys also stage privately. Cost: an
ordinary call missing on an already governed key stages for atomic replacement,
so that paid call repeats after page failure/cancel. This is limited to keys a
fresh action wrote or superseded. Inside #1204's guarded publication
transaction, append changed output/classification, recipe evidence and staged
exact-key values/markers together. Accepted values supersede older same-key values;
markers prevent obsolete original/legacy fallback. Expected-record comparison
rejects incompatible concurrent acceptance, including a fresh record appearing
during an ordinary transport. There is no later filesystem promotion.
Failure/cancel/conflict before commit retains prior output/evidence and accepted
overlay; completed ungoverned ordinary calls remain in the file cache. Restart
after commit exposes the accepted pair and cannot resurrect masked raw files.

[ADR-024](../DECISIONS.md#storyboard-accepted-cache) specifies record shapes, layer
ports, lookup order and copy/import/reset/cleanup limits. This is the concrete
design submitted to Alexey in this amendment, not an approval inferred from its
local prototype. Settle it here before public application delivery; if it cannot
be settled here, slice 2b waits for a reviewed follow-up amendment. No extra product
gate arises solely from choosing a book-local storage location. Generic ordinary
LLM clients outside Storyboard retain their existing cache policy.

Accepted-output reuse and exact-request lookup are different paths. An ordinary
current page or retained current fresh owner is skipped before any request-cache
lookup, even if a retry produced its final result or request caches were deleted.
If regeneration is required and no valid exact-request result can be reused, it
may incur calls. Deliberate fresh actions always incur fresh model work. “Never
pays twice” describes avoiding repeat work for accepted current output, not a
promise that intentional fresh trials or every missing/changed-output replay is free.

Log raw hit/write/invalidation, accepted-overlay hit, staged work, fresh transport,
retry, validation failure, cancellation, spent cost and publication conflict
honestly. A prior accepted hit remains accepted if the current page later fails;
cancellation after a valid raw result retains that completed cache work. Retry
backoff cancellation uses the existing skipped event with no provider call or
usage, excluded from call/error/latency counts. This is observability
through existing logs, not a new UI vocabulary. A successful fresh action alone
cannot claim coverage for unselected or missing output.

### A5. Immediate acceptance criteria and verification plan

All criteria are **unchecked**. They describe future implementation checks, not
checks performed by this draft. Test names start `AC-n:`; use disposable books,
real SQLite/filesystem and recording transports through the actual public routes.

- [ ] <a id="ac-17"></a>**AC-17** Ordinary current Storyboard pages make zero render/answer/review/provider calls and write no duplicate content/evidence versions, including after request-cache deletion and attempt cleanup. **Planned check:** Stage runner + publication integration; two repeats, selected-output digest mismatch, and missing-output/completed-attempt counterexamples. Complete dependency proof is required for currentness. (B1/B5)
- [ ] <a id="ac-18"></a>**AC-18** Content/effective-input equality determines currentness; version-only/no-op saves do not trigger work. Changed relevant source/prompt/model/settings regenerate only eligible missing/outdated pages in the active window. **Planned check:** Recipe fixtures for equal content, changed values, shared inputs, layout/template and part boundaries; actual-resolver LLM-only render-effort isolation and mutation proof; complete versus unprovable dynamic dependencies; current-only zero work and missing-recipe counts match execution/consent. Frozen resources follow A3; shipped-update exceptions are deferred under A6. (B1)
- [ ] <a id="ac-19"></a>**AC-19** Eligibility consumes only #1204's server-derived effective protection/work eligibility and consent, never raw source flags; missing/corrupt recipe never invents authorship/currentness. Effectively known-generated pages without usable recipes rebuild on a requested run, then reuse after acceptance only with complete dependency proof. **Planned check:** Imported page with an AI claim and absent recipe makes zero calls and is excluded from work without replacement consent; compare pre-#1205 effectively generated pages counted as work, protected stale content, missing output, reopen/archive/restore and no mutation on open. (B1/B4)
- [ ] <a id="ac-20"></a>**AC-20** Umbrella retained for existing references; complete only when every AC-20 child below is verified.
- [ ] <a id="ac-20a"></a>**AC-20a** Existing supported section Re-render makes fresh render/answer/review calls with empty instructions. **Planned check:** Actual route/client recording transport.
- [ ] <a id="ac-20b"></a>**AC-20b** Repeated instructions still make a fresh attempt. **Planned check:** Repeat the identical explicit request.
- [ ] <a id="ac-20c"></a>**AC-20c** Successful section publication changes only its stable target; sibling content/answers/identity remain. **Planned check:** Publisher and route sibling assertions.
- [ ] <a id="ac-20d"></a>**AC-20d** Accepted current fresh A with complete dependency proof incurs zero calls and retains its result while ordinary missing/outdated B completes, including after a sibling prune/delete. **Planned check:** Mixed-owner route/runner fixture; truthful remaining membership.
- [ ] <a id="ac-20e"></a>**AC-20e** Relevant A input changes permit ordinary regeneration when A is unprotected. **Planned check:** Change consumed source/prompt/model/settings.
- [ ] <a id="ac-20f"></a>**AC-20f** Supported Regenerate alias uses the same explicit fresh action and consent. **Planned check:** Existing activity UI → API path.
- [ ] <a id="ac-20g"></a>**AC-20g** Automatic same-page merge uses ordinary cache policy. **Planned check:** Merge continuation route/client.
- [ ] <a id="ac-20h"></a>**AC-20h** Automatic cross-page merge uses ordinary cache policy. **Planned check:** Batch continuation route/client.
- [ ] <a id="ac-20i"></a>**AC-20i** Automatic missing-output unprune uses ordinary cache policy. **Planned check:** Existing Overview/API fill.
- [ ] <a id="ac-20j"></a>**AC-20j** Whole-page, stage and other ordinary service callers do not inherit fresh policy. **Planned check:** Runner/service/CLI call sites.
- [ ] <a id="ac-20k"></a>**AC-20k** Fixed/positioned unsupported section or instruction requests retain refusal. **Planned check:** API boundary fixture.
- [ ] <a id="ac-20l"></a>**AC-20l** Template rendering stays deterministic without artificial model calls. **Planned check:** Template route and no-op receipt test.
- [ ] <a id="ac-20m"></a>**AC-20m** Custom-activity Re-render remains disabled/refused. **Planned check:** Existing UI guard and API fixture.
- [ ] <a id="ac-20n"></a>**AC-20n** Fresh A with complete consumed-dependency proof on a fully current page carries proven unchanged siblings into the new version's receipt; the next ordinary whole-page run makes zero calls. **Planned check:** Changed target HTML/new output version, unchanged sibling input/output/owners, next-run zero calls and history restore selecting its own receipt. This restores the original AC-20 base case separately from mixed evidence in AC-20d.
- [ ] <a id="ac-21"></a>**AC-21** Consume and regress #1204's typed-origin/effective-classification interface: accepted typed instructions set page manual protection even for identical HTML and after later settings changes; automatic-only instructions do not. Empty instructions preserve classification; failure/cancel never confers acceptance. **Planned check:** #1204 interface regression through fresh/reuse handler/API paths, separating typed origin from automatic edit-diff without a second classifier; generated baseline survives for revert, repeated identical manual result avoids duplicate content. (B4/A2)
- [ ] <a id="ac-22"></a>**AC-22** Umbrella retained for existing references; complete only when every AC-22 child below is verified.
- [ ] <a id="ac-22a"></a>**AC-22a** Stale book/window capture is rejected before publication. **Planned check:** Admission/start/publication race.
- [ ] <a id="ac-22b"></a>**AC-22b** Changed stable owners/reorder/split/merge/delete reject delayed work without index rebinding. **Planned check:** Identity race fixtures.
- [ ] <a id="ac-22c"></a>**AC-22c** Selected source/output version changes preserve newer output and drafts. **Planned check:** Delayed publication/version race.
- [ ] <a id="ac-22d"></a>**AC-22d** Publication records the frozen resources actually consumed; later prompt saves/history growth do not abort admitted ordinary work. Non-frozen relevant input changes still refuse delayed output. **Planned check:** Book/global unrelated-Captions and used-prompt Save races through prepare/render/review/acceptance, 0/300 unselected-history read counts, next-run new-byte visibility, and retained live input/consent guards. Never certify reuse from incomplete dynamic/provider-derived dependencies; separately verify A3's application identity, retained scan sources and actual-page/browser checkout and packaged parity without claiming a frozen JavaScript module graph. Verify custom no-identity rendering/review, changed-identity invalidation, late-declaration refusal, inside-root capture, and fixed outside-root config `content` exclusion with zero admitted-operation reads, no review reuse even with supplied identity, and the specified redacted diagnostic/output difference. No current-page shortcut may bypass that required review.
- [ ] <a id="ac-22e"></a>**AC-22e** Stale consent or operation identity cannot replace output. **Planned check:** Producer receipt regression.
- [ ] <a id="ac-22f"></a>**AC-22f** Output/tree/recipe and staged fresh or already-governed cache acceptance share the guarded same-layout page or complete layout-window transaction; ungoverned ordinary file caching remains immediate. **Planned check:** SQLite rollback/reopen boundaries and concurrent fresh/ordinary exact-key CAS.
- [ ] <a id="ac-22g"></a>**AC-22g** Partial success cannot certify untouched owners or missing page coverage. **Planned check:** Mixed-evidence and completed-attempt counterexamples.
- [ ] <a id="ac-22h"></a>**AC-22h** Failed B completion retains accepted A and prior page/history. **Planned check:** Provider/answer/review failure; success is AC-20d.
- [ ] <a id="ac-22i"></a>**AC-22i** Cancellation and delayed completion retain prior output/accepted overlay and cannot stamp accepted evidence; completed ungoverned ordinary file-cache work remains reusable. **Planned check:** Abort before/after response, queued admission, retry backoff and acceptance.
- [ ] <a id="ac-23"></a>**AC-23** Fresh render/answer/review/retry reads bypass current/legacy caches; accepted exact requests write through in agreement with guarded publication; unaccepted candidates cannot replace prior accepted cache. Pin existing retry-key behavior: history has its real key, never an original-key alias; old fallback cannot return. **Planned check:** Real cache/filesystem transport fixtures, raw request-key/log assertions and first-request-versus-retry success cases. (B3/B8)
- [ ] <a id="ac-24"></a>**AC-24** Failure/cancel/rejection retains prior output/accepted overlay; recovery across acceptance/publication/cache-write boundaries is idempotent and cannot revive superseded keys or admit unaccepted staged candidates. Completed ungoverned ordinary calls remain reusable. **Planned check:** Persisted-state interruption/restart and fault injection before/after SQLite acceptance, plus both children below; prove pre-acceptance retention and post-acceptance recovery. Child-process probes are optional where suitable. (B3)
- [ ] <a id="ac-24a"></a>**AC-24a** Successful ungoverned ordinary calls survive later page failure/cancel and are reused after reopening without versioned cache rows/history growth. **Planned check:** Partial render/answer/review completion, exact retry keys and valid-response cancellation; compare raw files, provider calls and overlay rows.
- [ ] <a id="ac-24b"></a>**AC-24b** Raw-cache deletion releases ungoverned response copies while accepted fresh masks remain authoritative through reopen/import/reset. **Planned check:** File deletion and governed current-key miss with an unprobed legacy variant; no stale fallback or heuristic overlay retirement.
- [ ] <a id="ac-25"></a>**AC-25** Current/kept pages retain existing refinement result/status; invalid refinements never publish, valid last-revision behavior stays, no repeat review costs or new label. **Planned check:** Render/review integration including invalid first/later revision, screenshot failure, answer failure and valid-unapproved result. (B5/B8)
- [ ] <a id="ac-26"></a>**AC-26** Required work returning identical publishable content does not duplicate content versions or invalidate packaging; evidence/classification transitions remain honest and versioned where needed. **Planned check:** Publication tests including HTML, answers/scripts/tree, changed recipe and generated→manual transition; next ordinary repeat writes nothing. (B1/B4)
- [ ] <a id="ac-27"></a>**AC-27** Umbrella retained for existing references; complete only when every AC-27 child below is verified.
- [ ] <a id="ac-27a"></a>**AC-27a** Inherit #1204's plain Settings Save and no-run Save & leave when confirmation would be needed: persist only, with truthful labels and no generation/run dialog, subject to the documented layout-safety boundary. **Planned check:** General/prompt/template routes and Settings hosts; verify the producer-owned actual-layout-switch refusal before saves and inherited disclosure, alongside same-layout Save availability.
- [ ] <a id="ac-27b"></a>**AC-27b** Cancelling a later trial keeps the acknowledged saved prompt. **Planned check:** Save then cancel fixture.
- [ ] <a id="ac-27c"></a>**AC-27c** Same-layout Save & Re-run confirms before any Save when protected pages would be kept. Cancel persists nothing, queues nothing and keeps the draft; Confirm saves captured inputs then queues only the acknowledged bound run. No protected page/no switch retains save-then-queue without a dialog, including B1 current-only reuse. **Planned check:** General/prompt/template draft and mixed protected/current/ordinary-work Settings fixtures; no Save/provider call on Cancel.
- [ ] <a id="ac-27d"></a>**AC-27d** Actual layout-switch Cancel preserves persisted settings/content and unsaved draft. **Planned check:** #1204 Settings regression.
- [ ] <a id="ac-27e"></a>**AC-27e** Actual layout-switch Confirm saves acknowledged captured inputs before queueing. **Planned check:** #1204 Settings receipt regression.
- [ ] <a id="ac-27f"></a>**AC-27f** Current-only eligible work displays zero and executes zero without a protection dialog. In protected-group dialogs, zero runnable work shows both exact sentences and disables Re-run. **Planned check:** Shared planner/count/runner and rendered confirmation host; no fictitious choice or version.
- [ ] <a id="ac-27g"></a>**AC-27g** Known-AI missing recipe displays work and uses conservative ordinary fallback. **Planned check:** Counts and accepted-repeat fixture with complete dependency proof; unprovable dynamic dependencies remain eligible work with ordinary exact-request caching.
- [ ] <a id="ac-27h"></a>**AC-27h** Checkbox choices use the same server-derived eligible work IDs and consent as execution, including pending effective Settings inputs and #1204's no-content exclusion. **Planned check:** Deliberate snapshot/Settings/count route; mixed current/protected/pruned pages, duplicate-ID union and stale preview refusal.
- [ ] <a id="ac-27i"></a>**AC-27i** This amendment adds no consumer control/copy beyond the inherited #1204 manual thumbnail marker, version menu, zero-work lines and approved Settings Save/confirmation behavior. No Storyboard top-bar/legacy status, post-Save prompt, unsupported action or general #1254 rollback is added. **Planned check:** UI/diff/surface audit, six locales and 1440px supported Re-render control.
- [ ] <a id="ac-27j"></a>**AC-27j** Speech does not implicitly start Translate. **Planned check:** Existing dependency regression.
- [ ] <a id="ac-28"></a>**AC-28** Repeat-run fixtures show unchanged current pages retain exact output/versions with zero calls; render/refinement/answer retry counts, cache disposition and cost remain inspectable. Parallel-section, sampling and stopping defaults remain unchanged. **Planned check:** #1085/#837-shaped fixtures and protocol below; report unprovable-dependency pages separately as work, and inspect source/diff for deferred changes. (B1/B3/B5/B8)

Extend `apps/api/src/services/storyboard-publication.test.ts`, actual rerender/run
route tests, `packages/llm` client/cache tests and Studio section/settings tests.
Retain invariant rows 2/3/5/8/9/10 and their existing checkers; do not claim the
planned `pnpm lint:invariants` entry point exists or add checker-free invariants.
Implementation PRs link the exact criteria/subcases verified; partial ACs remain
unchecked. Runtime tests, typecheck/lint and i18n checks belong to implementation.
If review introduces new copy, record exact wording here and translate all locales.

**Measurement:** record baseline/candidate heads, fixture checksum, active window,
runtime/hardware and effective prompts/models/settings. Use the #1085 11-page
pg027 split and #837 95-page refinement shapes: accepted baseline, two unchanged
ordinary repeats, one source edit, repeat again, then two existing section
Re-render attempts with identical instructions. Repeat with request cache cleared
but output retained. Separate the proven-current zero-call fixtures from
unprovable-dependency work; the latter may call providers with an empty request
cache and cannot claim B1 currentness. Include retry-dependent output, a structurally invalid review,
manual/unknown neighbors and multi-section activities. Report considered/reused/
computed/published pages, versions, calls, cache hits, retries, review iterations,
tokens/cost, cancelled spent calls, elapsed time and output hashes separately.

Historical #1085 evidence was seven byte-identical new versions plus three drifting
retry pages among ten untouched pages; all ten must remain unchanged in the
controlled repeat fixture. Historical #837 evidence was 367 calls on 95 pages,
with 9 visual-review hits/17 misses and 7.4 paid minutes; these are not new measured
results or promised savings. Label replicas if original books are unavailable.
Use recording transports for exact zero-call assertions; live-provider measurement
records its budget and variance separately. No sampling/stopping/concurrency
experiment becomes implementation approval from this draft.

### A6. Full source coverage and later-work ledger

“Later” is an explicit boundary, not completion. Source issues closed as superseded
remain requirements of #1205; immediate Storyboard delivery does not close #1205.
After the Storyboard work, remaining #1204 (#736/#747/#649) precedes broader B2/B6/B7.

**Shipped-update policy is explicitly later.** [Elias accepts Storyboard first](https://github.com/unicef/adt-studio/pull/887#issuecomment-7817140451),
then a separate SPEC-0001 amendment after SPEC-0011 D. Until then, changed effective
shipped prompts/default models can make otherwise reusable generated output
outdated and incur work on an explicitly requested run; manual protection remains.
The later amendment's shipped-update handling also covers recipes delivered by
#1313; #1313 itself keeps the immediate order. That amendment must distinguish
accepted-current status from explicit adoption via existing Re-run, without false
request-cache keys or a new fresh button. Historical handling is
[conservative](https://github.com/unicef/adt-studio/pull/887#issuecomment-7817281984):
correct reliably proven shipped-only cases, preserve uncertain/user-stale cases;
matching old hashes alone does not prove input origin. No automatic regeneration.
This timing decision is settled, not a new gate on this amendment.

Imported/merged receiving baselines stay in F / [#1369](https://github.com/unicef/adt-studio/issues/1369):
preserve sender-stale state, suppress only arrival-induced differences and retain
part-merge acknowledgement for materially different settings. That future status
baseline cannot grant replacement permission or fabricate a recipient recipe.
SPEC-0011 owns shared prompt precedence, [Use default inheritance/history](https://github.com/unicef/adt-studio/pull/887#issuecomment-7824460604)
and truthful tuned hints. The machine-local collapsible attention box is separate
presentation work, not this amendment or the later update offer.

| Original requirement | Immediate coverage / retained later work |
|---|---|
| [#735](https://github.com/unicef/adt-studio/issues/735): compare inputs, affected output/status, shared context, restart/re-import; `step_runs` is not freshness | Original catalog contract plus Storyboard AC-17–19/22/28. Broad all-stage adapters, selected-item scope and truthful fallback remain later B2; source alignment is #1206. |
| #735: every stage and page/section/item/whole-stage scope | Storyboard capability rows only now. Later retain Extract restrictions; Sectioning page scope; Quizzes group context; Captions shared-image owners; Glossary/TOC aggregate scope; Easy Read section context; Translate text/image owners and languages; Speech preparation/audio/timing dependencies; Package active-window aggregation. `PIPELINE` remains authoritative. |
| [#619](https://github.com/unicef/adt-studio/issues/619): saved prompt trials on pages/sections/book; identity, versions and consent | C1 and existing section trial, AC-20/22/27. New selected-page/multi-section/whole-book trial UI remains later, with no implied book-wide fresh approval. Saved prompts/history and #1204 protection remain required. #1254 is separate. |
| [#1085](https://github.com/unicef/adt-studio/issues/1085): unchanged pages, duplicate versions, retry drift, performance | AC-17/18/23/26/28. Parallel sections deferred pending measured IDs/order, answer dependencies, combined provider/screenshot limits and cancellation. Original-key retry alias rejected; never a later implementation shortcut. |
| [#837](https://github.com/unicef/adt-studio/issues/837): refinement reuse, billing/drift, temperature and first-structural-failure stop proposal | AC-17/23/25/28. Existing last-valid policy retained; reviewer sampling and stopping experiments deferred until measurement and separate decision. |
| [#731](https://github.com/unicef/adt-studio/issues/731): empty/repeated instructions, no-op cache hits, write-through across rendering/answers/review | AC-20/23/24/25. Existing supported section action only; no new fresh control. |
| [#131](https://github.com/unicef/adt-studio/issues/131): edits and explicit translations, speech, captions and associated quizzes | Original free-Save/catalog contract and AC-27 boundary. Existing needs-update markers/stage actions are the offer. Broader affected downstream/group integration is later B7; Save never generates and Speech never starts Translate. Shared-source deduplication, language/voice namespaces and immutable media/history remain required. |
| B6: unchanged quiz/glossary/TOC generator reuse | Approved in direction only. **Separate later amendment** must reconcile current generator replacement/group/identity policy and protected manual/unknown items. No generator implementation slices or acceptance closure in this amendment. Superseded by the approved [B6 generator reuse amendment](#1205-b6-amendment) (#1524). |

### A7. Implementation handoff and limits

Kemal authorized local development and separate draft implementation review while
amendment review is pending; [#1313](https://github.com/unicef/adt-studio/pull/1313)
contains reuse, stacked on preservation [#1312](https://github.com/unicef/adt-studio/pull/1312).
This exception supplies no product/technical approval or blanket authorization for
other implementers. #1309 remains documentation only. The review map below is
retained as a guide for the complete implementation diff, not a new slice-PR gate.

| Sequence | Reviewable implementation slice | Criteria / prerequisite |
|---|---|---|
| 1 | Page recipe/accepted evidence and ordinary pre-render reuse through existing source/publication paths, retaining accepted current fresh-section results within pages needing other work | AC-17–19/22a–h/26; stable #1204 pin locally, landed preservation before reuse merge |
| 2a | Explicit-action fresh read bypass, truthful exact request/retry history and inspectable logs, behind existing action wiring | AC-23; enumerate automatic/whole-page callers; no partial public behavior |
| 2b | Accepted-cache write-through/supersession and recovery coordinated with publication, including render/answer/review chain | AC-20a–e/20n/22f–i/23–25; 2a and accepted A4/ADR-024 design; no exposure before failure/cancel/recovery guarantees |
| 3 | Existing section action/alias wiring; consume and regress #1204's typed-origin/effective-classification and consent interface through settings/revert and mixed-owner reuse | AC-20f–m/21/26/27a–j; #1204 interface and 2b; no second classifier or new controls |
| 4 | Cross-route regression fixtures and measured repeat-run evidence | AC-28 plus remaining complete subcases; no policy experiments enabled |

The [6 December slice agreement](https://github.com/unicef/adt-studio/pull/1309#pullrequestreview-6211747362)
is historical. Alexey subsequently [accepted the full-draft format](https://github.com/unicef/adt-studio/pull/1313#pullrequestreview-6223282667)
and [approved #1313 at `2fb978d8`](https://github.com/unicef/adt-studio/pull/1313#pullrequestreview-6241668944).
Future edits need renewed review; previous approvals and green CI apply only to
their exact heads. Keep the `feat/1205-…` convention and preserved review ranges.
Merge current develop additively, without rebase or force rewrite. After #1312
lands, merge then-current develop into reuse, verify landed producer content and
all resolution/consumer deltas, retarget #1313 to develop, rerun hosted CI and
obtain Alexey's reapproval. **Never merge reuse into preservation.**

Under the current landing sequence in A1, approved specs **#1310 → #1309** may
land before the implementations. Land implementations **#1312 → #1313** in the
same release with **no intervening beta**. Preserve separate implementations and
ownership; the release requirement is not a reverse code dependency. Hold release
if reuse cannot land safely.
Refresh shared-path inputs from #956 and #964; do not revive their old branches or
#888's retry alias. #1206 / SPEC-0012 remains separate.

Release composition is also [decided](https://github.com/unicef/adt-studio/pull/887#issuecomment-7856171732).
Storyboard may precede D, but its Windows installer and every intervening installer
must include per-installation pre-uninstall rescue. Release notes disclose that
global prompts and Models/Speech temporarily use shipped values and rescued edits
become effective only with D. Document the initial macOS limitation and pre-upgrade
global-prompt backup instructions; post-D edits survive updates. Separately scoped
Models/Speech persistence ships with D, separating user choices from defaults.
Temporary fallback to shipped inputs can therefore reduce reuse under the interim
actual-input rule; no upgrade-specific currentness exception is added here.
These are external installer/release obligations, not changes to #1205 or unanswered
product questions; actual upgrade testing/review remains required before release.

Keep independently reviewable follow-up changes within the repository review budget
and retain the existing #1309/#1313 history. Co-dependent snapshot/publication safety
changes stay together. The review map is not permission to publish an unsafe prefix
or replace the existing PRs; every new head still needs normal review and CI.

Use additive book-local evidence and existing storage. Rollback preserves content,
provenance, history and accepted receipts; an ordinary cache fallback must not
revive a superseded result. Do not promise safe editing by older binaries that
ignore new evidence. [The design-review record](../verification/spec-0001-1205-design-review.md)
lists exact source/baseline evidence and verification limits. Documentation checks,
local runtime checks, hosted CI, human technical review, product sign-off and
release acceptance are distinct; this draft claims only documentation checks.

<a id="1205-b6-amendment"></a>
## #1205 B6 generator reuse amendment — 30 December 2026 (approved; consumers landed, criteria unchecked)

### B6.1 Source, lifecycle and boundary

The [6 December product decision B6](SPEC-0001-storyboard-product-decisions-2026-12-06.md)
approved in direction: "Ordinary quiz, glossary and TOC updates reuse unchanged output.
Manual and unknown items stay protected as SPEC-0002 already says." A1 and A6 required a
separate amendment. This section is that amendment.

**Product direction.** On 30 December 2026 the spec owner recorded product approval of the
four behaviour groups specified here: (1) unchanged quiz groups and glossary/TOC documents
are reused with their identities, with no provider call and no content version; (2) glossary
entries without authorship are protected; (3) evidenced empty output is reusable and no new
fresh-generation action is added; (4) unrelated author edits and glossary pruning preserve
reuse, and deletion adds no tombstone. Later the same day the spec owner recorded product
approval of two further details raised in technical review: (Q1) AI quizzes that are no group's
evidenced output, such as Add Quiz results and legacy duplicates, are kept unchanged in every
ordinary run, and Add Quiz writes no generation evidence; (Q2) glossary entries without
authorship are shown as "Legacy · protected", and the "Manual only" filter becomes "Protected
only" covering manual and unknown entries. (Q3) After technical review of the Quiz consumer
(#1534) showed that, under item 12 as first approved, membership changes (inserting, removing or
pruning an eligible page, `pages_per_quiz`, `quiz_section_types`) kept every earlier ordinary
quiz active, the spec owner recorded product approval of a narrow retirement rule: an AI quiz
that still has its own single, content-matching generation receipt is provably unedited output
of an earlier ordinary run, and when that receipt's captured group is no longer any current
batch, the quiz retires (B6.5 item 12). Add Quiz results, legacy quizzes and edited, manual,
unknown or ambiguously evidenced quizzes are unaffected. No GitHub review records these
approvals, and they are not technical/spec approval.

**Lifecycle.** Approved: @rechkunov (non-author technical/spec reviewer) approved head
`b2552a599` of #1524, merged with green CI as `c8185e3ab` (SDD §4, §9). The evidence format,
storage, prompt capture and runner structure in B6.4 and B6.9 were technical choices for that
review, not product decisions. Implementation remains `in-progress` until a PR formally checks
the criteria (SDD §5a): the TOC consumer landed in #1529 (`b7850fa7e`; cancellation test #1539,
`30a33a259`), the Glossary consumer in #1538 (`75e5c7b65`) and the Quiz consumer in #1534
(`cc8debaee`), with the reused-quiz catalog, translation and recording test in #1540
(`4720a3092`) ([quiz verification note](../verification/spec-0001-b6-quiz-reuse-2026-12-30.md)).
No criterion is closed by approval or landing alone. It does not close #1205, which
remains tracked through the A6 ledger, and does not change A6's remaining B2/B7 rows or the
shipped-update, receiving-baseline or fresh-attempt boundaries.

**Consumed, unchanged.** C1 generator input review, including each generator's current
baseline rule (B6.6); SPEC-0002 authorship and explicit replacement, except the clauses
amended in its [#1205 B6 reconciliation](SPEC-0002-manual-edit-preservation.md#1205-b6-reconciliation);
B2 (no new whole-stage notice); B7; B8 (no retry alias); SPEC-0011 prompt ownership.

### B6.2 Current behaviour this changes

Anchors are `develop` at `3437e9578`.

- Every successful run writes a new content version: Quizzes through `saveQuizOutput(…, "replace")`
  (`apps/api/src/services/stage-runner.ts:2406`), Glossary (`:2703`) and TOC (`:2796`), even
  when inputs are identical.
- `replace` strips the identity of every unprotected generated quiz (`packages/pipeline/src/quiz-ids.ts:111-112`),
  so unchanged groups get fresh IDs and new catalog keys (`text-catalog.ts:371-377`);
  existing translations and recordings then belong to retired quizzes.
- Quiz options are reshuffled after every model call, including request-cache hits
  (`quiz-generation.ts:40-63`, `:223`).
- Glossary regeneration keeps only `source: "manual"` and pruned terms
  (`glossary.ts:173`, `:185-236`); terms with no `source` are replaced.
- The C1 `source-generation-state` signature (`source-generation-state.ts:67-92`) covers
  source content, membership, the quiz batching policy and TOC mode. It omits prompt bytes,
  model, reasoning effort, language and other settings, and Keep rewrites it without
  generating (`:142-152`). The request cache key (`packages/llm/src/cache.ts:56-75`) covers
  one request; a hit still runs post-processing, identity allocation and publication.

### B6.3 Units and consumed inputs

A **unit** is what one reuse decision covers: a Quiz **page group** (one batch as formed by
`batchPages` before protected-group filtering), the whole **Glossary** document, the whole
**TOC** document. Per-batch glossary reuse is excluded: completion-order deduplication and
global sorting make per-term attribution to a batch unprovable.

A unit's **recipe** is the ordered inputs its generator actually consumes plus a versioned
recipe definition. It includes exactly what the generator reads when implemented; when a
later change (for example open #777 ordering or #806 filtering) alters what is read, the
recipe follows the code. This amendment owns neither ordering nor eligibility.

| Input class | Quiz (per group) | Glossary (document) | TOC (document) |
|---|---|---|---|
| Source content | Ordered `{pageId, text}` from `collectQuizPageTexts` over the group's selected renderings | Ordered `{pageNumber, text}` from `collectPageTexts` | Ordered first headings `{sectionId, title, textType, headingLevel}` from `collectHeadingsAndToc`; original TOC text in extract mode only |
| Membership | Eligible pages, `isContentPage` with `quiz_section_types`, `pages_per_quiz`, page order | Fixed batch size over pages with text | Section/page membership used for headings |
| Language | The language passed to `buildLanguageContext` | same | same |
| Prompt | Resolved prompt bytes for the configured prompt | same | same |
| Model and options | Resolved model and provider, reasoning effort, provider options | same | same |
| Settings | Retry limit | Retry limit, amount, user instructions, seed terms | Retry limit, TOC mode, derived token limit |
| Self-derived context | — | Pruned words sent as excluded words: sent, not compared (B6.5 item 6) | — |
| Not compared | Timeout, `quizIndex`, `generatedAt` | `generatedAt`, `pageCount` | `generatedAt`, `pageCount` |
| Recipe definition version | Schema, validation, option shuffling, output shaping | Schema, deduplication, sort and merge rules | Schema, entry filtering, positional ID format |

Version numbers remain concurrency guards, never freshness evidence. A config save or
version bump with equal values changes nothing.

The table lists what each generator can consume; its recipe holds what it actually consumes on
that run. A TOC with no first heading makes no request, so its generator reads no prompt, model
or setting and its output is deterministically empty; its recipe is the empty heading list, and
a later heading is the input change that regenerates it.

### B6.4 Accepted generation evidence

Evidence is written only by a successful generation publication, in the same transaction,
using ordinary versioned book storage separate from content nodes and from
`source-generation-state`. It records digests; full inputs stay in their book records and in
the inspectable call log. Evidence versions are appended, never rewritten, and history is
retained. Recording or reading evidence never writes a content version, and reading has no
write side effect.

**Binding** (so author saves to the same book-level document do not discard reuse):

- **Quiz:** a receipt per regenerated group recording the published `quizId`, an
  accepted-content digest of all authored fields except `quizIndex`, the captured group (its
  ordered source `pageIds` as batched) and the recipe digest. A receipt is **valid** for a
  current group when its `quizId` is an `ai` quiz in the current content, that quiz matches the
  content digest, and the captured group equals the group as currently batched. The group's
  **evidenced quiz** is the quiz of its single valid receipt. Matching `pageIds` alone never
  selects a quiz: with zero, one or several current AI quizzes whose `pageIds` equal the group,
  none is chosen by position, first, last or newest. Zero valid receipts, or more than one valid
  receipt naming different quizzes, means the group is ordinary work (fail closed). Reuse
  requires an evidenced quiz and an equal recipe. Protected-group skipping (B6.5 item 1) is
  decided before any receipt is read.
- **Glossary:** the recipe digest and the published set of `ai` items (ID and content). Reuse
  requires an equal recipe and the current `ai` items to be a subset of that set. Author
  deletions, prunes, additions and manual edits do not invalidate it; an `ai`-labelled item
  whose content differs from the evidence makes the document ineligible.
- **TOC:** the recipe digest keyed to the selected document version. Any author save makes
  the document manual and therefore protected.

**Restore and history.** After a version restore, the restored content is evaluated against
the same binding as any current content: a restored AI quiz or glossary whose content still
matches recorded evidence can be reused; a restored TOC version uses its own version-keyed
evidence; anything else is ordinary work. Restore never writes or refreshes evidence, and an
invalidated selection cannot be made current through older evidence.

**No evidence.** Missing, corrupt or unprovable evidence means unknown freshness, never known
or unknown authorship. A known-AI unit without usable evidence is ordinary work on the next
explicitly requested run, which is today's behaviour; successful publication then records
evidence. No migration, book open, Save, restore, upgrade or Add Quiz (either placement, even
when its pages equal a batch) writes evidence or authorship. A generator
input that cannot be enumerated produces no certifying evidence. C1 Keep baselines and
request-cache hits cannot certify generated output.

**Technical choices for maintainer review.** Exact storage keys and schema, and the shared
planner used by both runners (B6.9). Prompt bytes come from SPEC-0011 captured input taken at
operation admission (B6.5 item 10).

### B6.5 Ordinary run behaviour

Eligibility comes first from SPEC-0002 authorship; reuse applies only to units an ordinary
run could otherwise replace.

1. **Protected units** — manual and unknown-authorship quizzes and TOC documents, manual and
   pruned glossary terms — are kept exactly as SPEC-0002 specifies. Protected quiz groups are
   still skipped after batching without regrouping.
2. **Glossary unknown authorship.** Glossary items without `source` are protected like manual
   items: kept with their word, definition, ID, image and sign-language video assignment, not
   relabelled, and not replaced by a generated item with the same word. Generation adds terms
   around them. This amends SPEC-0002's glossary non-goal.
3. **Reuse.** An AI unit whose recipe equals its accepted evidence under the B6.4 binding is
   reused: no adapter request, no provider call, no new identity, no content change. Evidenced
   empty AI output (no eligible quiz pages, no glossary text, no headings, or a model returning
   no entries) is reused on the same terms.
4. **Work.** An AI unit whose recipe changed, or that has no usable evidence, is regenerated.
5. **Quiz identity.** A reused AI quiz keeps `quizId`, option IDs and order, `afterPageId`,
   `pageIds` and content, so its catalog keys, translations and recordings stay attached.
   Regenerated groups receive fresh IDs from the existing factory, never one present in any
   retained version. When a group with an evidenced quiz regenerates, that quiz leaves the
   active set and remains in history. The only other AI quiz an ordinary run retires is an
   obsolete evidenced quiz (item 12).
   Ordering by `afterPageId` is unchanged.
6. **Glossary pruning exception.** Pruned words are sent to every glossary request as excluded
   words, but a prune alone does not invalidate a reused glossary: the current document already
   reflects it and the server-side merge enforces it. When another input causes regeneration,
   its requests still carry the excluded words and the result keeps those terms pruned. This is
   the only place the comparison deliberately omits a consumed value.
7. **Deletion.** No tombstone is added. A deleted AI quiz leaves its group without current
   output, so the group is ordinary work on the next run, and a deleted extra (item 12) is simply
   gone; a deleted AI glossary term can return
   when the glossary is next regenerated. Pruning remains the way to keep a term out.
8. **Glossary and TOC aggregates** regenerate as wholes when their recipe changed: the
   glossary through the existing merge that keeps manual, unknown and pruned terms and carries
   media and video assignments; an `ai` TOC directly; a manual or unknown TOC only through the
   existing confirmed replacement.
9. **Named replacement.** A unit named in explicit replacement consent (Add Quiz → Replace, a
   confirmed TOC replacement) is never treated as reusable or as a no-op. Replacement keeps its
   current semantics, including ordinary request caching; it is not a fresh attempt. Add Quiz →
   Replace removes the quizzes at its placement as today and writes no generation evidence.
10. **Publication.** If every unit is reused or protected, the content is unchanged (extras of
    item 12 included), so the run writes no content version and completes the step. A run that
    regenerates any unit publishes one content version holding reused, regenerated and protected
    units and every retained extra unchanged, and records evidence for the regenerated units in
    the same transaction. A run whose only change is retiring obsolete evidenced quizzes (item
    12) publishes one content version without them, with no provider call and no group
    evidence; when no current group remains, that publication appends the existing empty
    receipt (AC-36), even if an earlier valid empty receipt exists.
    **Operation admission.** A generation operation is one generator's step in an explicitly
    requested run. When it is admitted, it captures the resolved prompt bytes, model and
    provider options and the settings it consumes (B6.3), and uses those same captured values
    for its generation and for the evidence it records. A global prompt, model or settings save
    made while it runs does not change its requests or evidence and does not fail it; the save
    applies to operations admitted afterwards, whose differing recipe makes the unit work. The
    snapshot is per operation, not per run: no promise spans the stages of a multi-stage run,
    and in either runner a later operation of the same run captures the values current at its
    own admission. Book-level changes stay refused by the book writer the run holds.
    Reused units' evidence, obsolete retirements and the book's source inputs are rechecked at
    publication under the existing guards (manual protection, and the API runner's
    selected-version check); source inputs changed during the run fail with the existing
    source-input error and publish nothing.
    Failure or cancellation keeps prior output and evidence.
11. **No new action.** Ordinary Run is reuse-aware. No button, route, option or string is added
    to regenerate unchanged AI output; changing an input or setting, or Quiz Replace for one
    quiz, remain the ways to obtain different output.
12. **Obsolete evidenced quizzes and extras.** An AI quiz with exactly one valid receipt (its
    own, with matching content) whose captured group is no current batch is an *obsolete
    evidenced quiz*: provably unedited output of an earlier ordinary run whose group membership
    changed. It retires like a regenerating group's evidenced quiz: it leaves the active set,
    stays in history and its retirement publishes (item 10); it has no successor. Batches are
    formed before protected-group filtering, so a protected group is still a current batch.
    Several valid receipts for one captured group fail closed: those quizzes are retained. A
    later run whose batches again include that captured group does not bring the retired quiz
    back: its receipt certifies only a current quiz, and the group is generated with a fresh ID.
    Every other AI quiz that is no group's evidenced quiz ("extras": Add Quiz results, legacy
    duplicates, and AI quizzes without a valid receipt, including edited ones) is kept with its
    `quizId`, option IDs and order, `afterPageId`, `pageIds`, content and media, identically
    whether every unit is reused or another group regenerates. Keeping an extra does not relabel
    it, make it manual or protected, or certify it current; it never suppresses work for a group.
    A group without an evidenced quiz is generated as usual, so its new AI quiz can appear
    beside an extra with the same pages. Explicit Delete and Add Quiz → Replace remain the ways
    to remove extras. No other deduplication, first-match, recency or latest-receipt rule applies.
13. **Add Quiz.** Add after and Add Quiz → Replace stay explicit, cache-enabled actions and
    write no generation evidence, including when their pages equal a batch. After Add after, the
    batch's evidenced quiz, if any, is reused and the added quiz is an extra. After Replace
    removes a group's evidenced quiz, that group has no valid receipt and the next ordinary run
    generates it beside the added quiz. A retired `quizId` is never made current again.

### B6.6 C1 interaction (existing rule kept)

A run that reuses instead of publishing applies each generator's current C1 baseline rule to
its outcome as if it had published. Quizzes record the baseline only when there are no
protected page groups (`stage-runner.ts:2406`, `:2422`; `pipeline-dag.ts:854`, `:859`);
otherwise the warning stays for an explicit Keep. Glossary records it on every successful run
(`stage-runner.ts:2703`; `pipeline-dag.ts:931`). TOC records it when the `ai` document is
retained or published (`stage-runner.ts:2796`; `pipeline-dag.ts:951`); a protected TOC without
consent still skips and records nothing (`stage-runner.ts:2736`). Keep is unchanged and writes
no generation evidence. After a source change and Keep, the next requested run still
regenerates affected AI units, because Keep records an accepted baseline, not a recipe.

### B6.7 User-visible consequences

- Rerunning Quizzes, Glossary or TOC when nothing relevant changed finishes with no cost and
  no new version; quiz translations and recordings stay attached.
- Editing one page's text regenerates only its quiz group; the glossary, and the TOC if a
  first heading changed, regenerate as wholes. Inserting or removing an eligible page
  regenerates that quiz group and every later one (existing batching). The former unedited
  quizzes of those groups are obsolete evidenced quizzes and retire to history (B6.5 item 12),
  as they did before this amendment. Pruning a page whose group then disappears, while the
  remaining batches are unchanged (for example one-page groups), retires its quiz in a
  publication with no provider call; otherwise the shifted groups regenerate as above. A
  `pages_per_quiz` or section-type change retires the old unedited ordinary quizzes the same
  way while the changed or new groups regenerate. Edited, Add Quiz and legacy quizzes stay.
- Changing a generator's prompt, model or settings regenerates its AI output on the next run
  when that output consumed them (B6.3: a TOC with no heading consumes none); manual and unknown
  work stays protected.
- **First run after upgrade.** It regenerates AI output as today, because no evidence exists; later
  unchanged runs reuse. For quizzes, AI quizzes present before that run have no receipt, so they
  are kept as extras (B6.5 item 12) beside the newly generated quizzes until the author deletes
  them.
- An Add Quiz result, with either placement, stays after every ordinary run. If the group it
  stands beside has no evidenced quiz (for example after Replace), the next ordinary run adds a
  generated quiz for that group next to it.
- Older glossaries whose terms have no `source` keep those terms on regeneration. In the
  Glossary view such a term shows the badge "Legacy · protected" instead of "Generated by AI";
  manual terms keep "Added manually" and `ai` terms keep "Generated by AI". The "Manual only"
  filter is renamed "Protected only": it lists and counts manual and unknown-authorship terms,
  excludes `ai` terms, combines with search and the active/pruned filter as today, and resets when
  no protected term remains. The badge reuses the existing shared authorship string "Legacy ·
  protected", already translated in all supported locales; only "Protected only" is a new
  string, which the implementing change translates. Both are product-approved. Display never
  writes a `source`.
- **Empty AI TOC.** Today an ordinary Run on an empty AI TOC publishes a new `ai` version
  ([saved-empty TOC evidence](../verification/spec-0002-d3-empty-toc-run-2026-12-28.md), "Empty AI"
  row). After this amendment an unchanged Run does no work. The TOC card's earlier copy, "The
  last generated table of contents has no entries. Preview and export show it empty until it is
  regenerated.", no longer describes what Run does. The implementing change replaces it, in all
  supported locales, with: "The last generated table of contents has no entries. Preview and
  export show it empty. An ordinary run reuses this empty table when saved generation evidence
  confirms unchanged inputs. Changes to content, language, model, prompts or settings may require
  generation." Product confirmed that exact wording on 2026-12-30, after this amendment was
  approved; the TOC consumer change implements it in all supported locales. The protected
  (manual or unknown) empty-TOC copy is unchanged, and stored-empty Preview/export projection is
  unchanged.

### B6.8 Acceptance criteria

All unchecked. Every consumer has landed, with scoped evidence for the criteria its
verification note lists: TOC in #1529 and #1539 (AC-29, 30, 36–40;
[verification note](../verification/spec-0001-b6-toc-reuse-2026-12-30.md)), Glossary in #1538
(AC-29, 30, 33–38, 40, 42; [verification note](../verification/spec-0001-b6-glossary-reuse-2026-12-30.md))
and Quiz in #1534 and #1540 (AC-29–31, 33, 36–41;
[verification note](../verification/spec-0001-b6-quiz-reuse-2026-12-30.md)); AC-38's
operation-admission clause (B6.5 item 10) is evidenced for the API runner by one route case per
consumer and for the CLI runner by one Quiz case, added with that clause and listed in the notes. AC-32 has no
criterion-named row or tagged test; its behaviour is exercised only indirectly (AC-30, 34, 35 and
existing confirmation tests). Each note states its limits; landed evidence is not a formal check.
A criterion is ticked only by the PR whose evidence closes it for every generator it names.

- [ ] <a id="ac-29"></a>**AC-29** Unchanged rerun: for each generator, after an evidenced run, a second unchanged ordinary run makes zero adapter requests and provider calls, writes no content version, and leaves quiz IDs, option IDs and order, and catalog keys byte-identical.
- [ ] <a id="ac-30"></a>**AC-30** Input sensitivity: one fixture per B6.3 input class changes only that input and makes the affected unit work; a config save or version bump with equal values, or a timeout-only change, does not.
- [ ] <a id="ac-31"></a>**AC-31** Quiz groups: a text change on one page of group k regenerates only group k; inserting an eligible page before group k regenerates groups k and later only; protected groups are unchanged; regenerated IDs were never used in any retained version; reused quizzes keep translations and recordings.
- [ ] <a id="ac-32"></a>**AC-32** Glossary and TOC aggregates: a recipe change regenerates the whole document through the existing merge or confirmation path, retaining manual, unknown and pruned terms and media/video assignments.
- [ ] <a id="ac-33"></a>**AC-33** Author saves: a quiz PUT that edits one quiz and reorders others, and a glossary PUT that edits, adds, prunes and deletes terms, leave a following unchanged run at zero calls and zero content versions; an `ai`-labelled glossary item whose content differs from the evidence prevents reuse.
- [ ] <a id="ac-34"></a>**AC-34** Pruning: after a prune alone, an unchanged run makes zero calls; after a later source change, regeneration requests carry the pruned words and the result keeps them pruned.
- [ ] <a id="ac-35"></a>**AC-35** Unknown authorship: quizzes and TOC without `source` are never replaced by ordinary runs; a fixture with `ai`, `manual`, absent-`source` and pruned glossary items keeps every manual and absent-`source` item's word, definition, ID, image and video, unrelabelled, across a regenerating run, and changes only `ai` items.
- [ ] <a id="ac-36"></a>**AC-36** Empty output: evidenced empty AI quiz, glossary and TOC output with an unchanged recipe makes no call and writes no version; one changed input regenerates; stored-empty TOC Preview/export stays empty; the TOC card shows the B6.7 copy in all supported locales.
- [ ] <a id="ac-37"></a>**AC-37** No evidence: legacy known-AI output without evidence is regenerated on the next requested ordinary run and then evidenced; the following run reuses; earlier AI quizzes without receipts remain as extras; nothing writes evidence or authorship on open, Save, restore, upgrade or Add Quiz; protected units keep bytes and IDs.
- [ ] <a id="ac-38"></a>**AC-38** Admission, publication and history: source inputs changed between operation admission and publication fail without publishing for reused and generated units; a global prompt, model or settings save during an admitted operation leaves its requests and evidence on the admitted values and does not fail it, and the next requested operation uses the saved values (B6.5 item 10); failure or cancellation keeps output and evidence; Keep writes no evidence; after a restore, reuse follows only the B6.4 binding and the restore writes no evidence; C1 state after a run equals what the B6.6 per-generator rule records.
- [ ] <a id="ac-39"></a>**AC-39** Replacement and controls: existing SPEC-0002 AC-6 and AC-16 tests pass unchanged; a unit under named replacement consent is never reused or skipped as a no-op; no new control or route is added, and no string except the B6.7 TOC copy and the "Protected only" filter label.
- [ ] <a id="ac-40"></a>**AC-40** Runners and inspection: evidence written by either runner is accepted by the other on unchanged inputs, per generator, with no added CLI preservation or resume guarantee; the LLM log shows exactly the provider calls made and never reports a reused unit as a cache hit.
- [ ] <a id="ac-41"></a>**AC-41** Quiz receipts and extras: for a group with zero, one and several current AI quizzes whose `pageIds` equal it, exactly one valid receipt selects only its `quizId`; no valid receipt, or valid receipts naming different quizzes, regenerates instead of selecting by position or recency; an AI quiz whose single valid receipt's captured group is no current batch retires to history (a membership change such as `pages_per_quiz` 2→3→2→4 keeps only the current batches' ordinary quizzes active, with fresh IDs; pruning a page while the remaining batches are unchanged, for example one-page groups, retires its quiz with zero provider calls and one publication, then an unchanged run makes no call or version; otherwise the shifted or new groups regenerate as in item 5), while edited, manual, unknown, receipt-less, Add Quiz and ambiguously evidenced quizzes are retained and a retired ID is not made current again when its group returns; Add after with pages that form no batch, and Add after and Add Quiz → Replace with pages equal to a batch, write no evidence; extras keep ID, options, content, media and stored `source` both when every unit is reused (zero content versions) and when an unrelated group regenerates; a group whose evidenced quiz was removed by Replace or Delete is generated beside the remaining quiz; protected groups are still skipped; Replace still allocates a fresh ID; no retired ID becomes current.
- [ ] <a id="ac-42"></a>**AC-42** Glossary provenance and filter: `ai`, `manual` and absent-`source` terms show "Generated by AI", "Added manually" and "Legacy · protected"; "Protected only" lists and counts manual and absent-`source` terms and excludes `ai` terms, with search and the active/pruned filter unchanged; removing or pruning the last protected term resets the filter; regeneration keeps unknown terms' ID, text and media; no view, save or run writes a `source` for them; the badge uses the existing shared "Legacy · protected" string and "Protected only" exists in all supported locales.

### B6.9 Test plan

| Criteria | Where |
|---|---|
| AC-29, AC-31, AC-33, AC-38 | Route-level runs through `POST /books/:label/stages/run` in the style of `apps/api/src/routes/manual-edit-survival.test.ts`; quiz identity cases in `quiz-identity-regressions.test.ts` |
| AC-30 | Pipeline unit tests beside `quiz-generation.test.ts`, `glossary.test.ts`, `toc-generation.test.ts` for the recipe builders |
| AC-32, AC-34, AC-35 | `packages/pipeline/src/__tests__/glossary.test.ts`; `manual-edit-survival.test.ts` for TOC |
| AC-36 | The saved-empty TOC cases and Studio TOC view tests; quiz no-eligible-pages case |
| AC-37 | Legacy fixtures without evidence through the run route |
| AC-39 | Existing AC-6/AC-16 tests, unchanged |
| AC-40 | DAG parity under `packages/pipeline/src/__tests__/`; LLM-log assertions in the route tests |
| AC-41 | Route-level runs and `POST /books/:label/quizzes/generate-one` in `quiz-identity-regressions.test.ts` |
| AC-42 | Studio Glossary view tests; `glossary.test.ts` for retention |

Existing assertions encoding today's churn — `quiz-identity-regressions.test.ts:345` (fresh IDs
on each unchanged full rerun) and the AI-neighbour case in `manual-edit-survival.test.ts:474` —
are re-scoped to fixtures without usable evidence, not deleted. The saved-empty TOC evidence's
"Empty AI" expectation is re-scoped the same way.

Both runners (`apps/api/src/services/stage-runner.ts` and `packages/pipeline/src/pipeline-dag.ts`)
are expected to use one shared reuse planner and record the same evidence; this structure is
subject to technical review.

### B6.10 Exclusions

- No change to C1 warnings, labels, Keep, any generator's C1 baseline rule, catalog freshness,
  identity factories or `PIPELINE`; quiz retirement changes only as B6.5 items 5 and 12 state.
- No fresh-attempt semantics for generators and no change to explicit replacement or its request
  caching; fresh attempts remain the Storyboard-only #731/B3 scope recorded in A6.
- No per-batch glossary reuse, partial TOC reuse, concurrency, sampling or cache-key change, and
  no new notice, label or button beyond the B6.7 glossary badge and renamed filter.
- No `source` stamping or migration for glossary terms, no Add Quiz evidence producer, and no
  automatic deduplication of extras.
- No B7 downstream offers, shipped-update adoption, receiving-baseline policy (#1369) or evidence
  authority for imported output.
- No quiz ordering or anchor policy and no glossary eligibility filtering.

### B6.11 Dependencies, rollout and stop point

- Lands after the remaining #1204 work (#736/#747/#649), per A1/A6, consuming its authorship
  interface without a second classifier.
- SPEC-0011 owns captured prompt bytes. Each generator captures its resolved prompt bytes once
  at operation admission and uses those bytes for generation and evidence (B6.5 item 10); no
  snapshot spans a multi-stage run.
- Before implementation, refresh interactions with open #777 (quiz page order), #806 (glossary and
  quiz input filtering, glossary validation), #1260 (generator model options) and #886 (draft
  generation-evidence model, not adopted). If they land first, their consumed inputs enter the
  recipe; if they land later, affected books regenerate once on their first run.
- Rollout after approval: evidence types and recipe builders with no behaviour change; Quiz reuse
  with identity retention; TOC reuse; Glossary reuse and unknown-authorship protection, each within
  the review budget and independently revertable (without evidence, behaviour is today's).
  Implementation authorized after approval takes TOC first, bundling the TOC evidence type and
  recipe builder with its consumer; this ordering adds no product policy.
- This amendment authorizes only the reuse described here and claims documentation checks only.
