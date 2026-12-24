---
id: SPEC-0021
title: Source PDF assessment
status: in-progress
owner: "@gbergengruen"
approvers: ["@ksokolovic"] # maintainer + product sign-off, 2026-11-17 (#1017 comment 6946992457)
issues: ["#1016", "#1008", "#1012", "#901", "#676", "#985", "#326", "#749", "#957"]
prs: ["#1009", "#1013", "#1141", "#1015", "#1281", "#1282", "#1337", "#1339", "#1341", "#1343", "#1346", "#1347", "#1351", "#1352", "#1353", "#1356", "#1362", "#1364"] # PR 0 adopted 2026-10-29; #1013 implements §Step warnings; #1141 carries the #1012 fix; #1015 emits summary-missing; #1281 is PR 1 (the contract); #1282 is PR 3a (the pixmap pass); #1337 is PR 2a (the rule skeleton, the first rules and freshness); #1339 is PR 2b (the figure-geometry rules); #1341 is PR 2c (the signal-fed and document rules); #1343 is PR 2d (Extract writes the assessment); #1346 is PR 4a (the API read side and the fingerprint in four reads); #1347 is PR 4c (the derived Extract step warning); #1362 is PR 3c (the document reads, the password refusal and the text-stamp count); #1364 is PR 6 (the CLI: the source section of extract-report and assess-source)
adr: ""
created: 2026-10-27
updated: 2026-12-23
---

**After the `extract` step, every book gets one persisted, deterministic, LLM-free
assessment of its source PDF: a readiness grade, counts by severity, typed findings with
page and image evidence, and one recommendation per finding — a named extraction setting with
its value, or an action. Studio shows it on the Extract stage; the API and the CLI expose it.
It is advisory: it never gates a run or an export, and it never applies a setting.**

Decisions taken with the product owner on 2026-10-27 and encoded here: **assessment only**
(remedies are referenced follow-ups, §Rollout), **advisory only**, **deterministic in v1**.
Amended 2026-10-28 after reading the extractor against these goals: recommendations are data
(§Data contract), the pipeline rules ship before the `packages/pdf` signals (§Rollout), and the
assessment reuses the extractor's in-memory data so it is expected to cost nothing net (§Cost).
Amended 2026-10-29 against the encoding taxonomy *PDF Encoding Issues for ADT Extraction*
(@Elias, 2026-10-28): six kinds that silently lose, duplicate or leak content and cost only a
bounds test, a dropped callback or a catalog read join v1 (`raster-tiles`, `raster-occluded`,
`mixed-page-types`, `hidden-text-layer`, `optional-content`, `pdf-container`), `page-geometry`
gains the TrimBox; the rest of the taxonomy is parked as reserved kinds, experiments E10–E11
and follow-ups R-h–R-i, and its remediation design (§12 of the document) is input to SPEC-0020.
Revised the same day after an independent review of PR #1017: false-positive guards on the new
rules, schema gaps closed, every kind given a PR and an AC, and the read-only `extract-report`
CLI (#1009) adopted as PR 0 of this spec, with #1013 named as a hard prerequisite (§Rollout).
Amended again on 2026-10-29 after the review of #1013. Step notes become **typed step
warnings** (§Step warnings): data that Studio translates, instead of English server text
matched on its `"Completed —"` prefix. #1013 implements them. It moves from an independent
fast-lane PR to an implementation PR of this spec (§Rollout), because the change adds a column
to `step_runs` and changes what `GET step-status` and the `step-complete` event carry.
Amended on 2026-11-04 after @ksokolovic's review of PR #1017, to close four contract gaps. The
assessment's lifecycle is reconciled with SPEC-0010: it is derived from the extraction
inventory, every write appends a version, and absence is a supported state (§Lifecycle). Step
warnings stay truthful when a newer kind or an older app is involved: elements are parsed one
by one, the column is stamped with its completion, and the `source-assessment` warning is
derived from the node (§Step warnings). The snapshot is now distinct from current settings,
with refresh triggers (§Snapshot and current settings). The geometry passes have an explicit
work budget, and a truncated pass is reported as incomplete (§Work budget).
Amended on 2026-11-13 after @ksokolovic's re-review, to close three remaining gaps. Preserved
assessment history now names its prerequisite: an extraction rerun must be refused at the
common extraction boundary, either by SPEC-0010 or by an interim guard this spec adds
(§Lifecycle). Coverage is reported apart from severity on every compact surface, so a book
whose checks were cut short never shows a plain green pill (§Work budget). A completion
written by an older app is read through a bounded adapter for the one warning those apps
record, a page skip, and otherwise as "completed by an older version", never as a clean
completion (§Step warnings).
Amended on 2026-11-16, before the third re-review, against develop at af7972c72 (76 commits
after this spec branched). An extraction without the `packages/pdf` signals reports the
checks it could not run as incomplete, exactly as a Reassess does, and PR 2d ships in the same
release as PRs 3a and 3b (§Work budget, decision 20). Watermark removal now also learns stamps
baked into page images (#1106). Without removal, `watermark-detected` sees text-layer stamps
only, and with removal on it reports what was removed (decision 23). Images added in Extract
after extraction (#1104) are not part of the extraction inventory (decision 22). Books whose
working source is an imported ADT bundle (#803) get no assessment (decision 21). Reassess and
the other in-place triggers use the per-book writer lease that develop already has. The
`editing_language` fallback to the book language gets the same refresh hook. Every code anchor
was re-verified on develop.
Amended on 2026-11-17 after @ksokolovic's fourth review, to apply four corrections. A book
assembled from recorded and legacy parts keeps the recorded parts' typed warnings and discloses
the legacy parts separately (decision 24). An extraction rerun is refused under PR 2d's interim
guard and admitted by SPEC-0010's outcomes (verified reuse or rejection) once it lands
(decision 25). The watermark-removal counts are flat parameters. The `duplicate-images`
membership is built from extraction-time evidence only, so later pruning does not change it
(decision 26).
Amended on 2026-11-23, before implementation started, against develop at 680c8ce33. #884
(SPEC-0003) landed an extraction manifest and an extraction admission inside `extractPDF`.
That is the common boundary this spec was waiting for, so the interim guard is dropped and
AC-31 asserts the admission's outcomes (decision 25). A failure inside the extraction block now
marks the extraction as failed. The assessment is therefore written after the
manifest is complete and can never fail an extraction, and every `packages/pdf` signal pass is
isolated in the same way (decisions 27 and 28, AC-38). A password-required PDF is refused at
admission with its own code (decision 29). The `page-sectioning` outcome that #884 records as
free text becomes a typed step warning (decision 30). The metadata step joins the triggers,
because the editing language is usually unknown when Extract runs (decision 31). The
`clearExtractedRows` fix is no longer needed, PR 4 is split in three, and the code anchors of
the amended sections were re-verified.
The same amendment follows the Extract re-run amendment to SPEC-0003 (#1214, #1215,
RAC-20–24), which lets Studio and the API resume, retry or replace the extraction of a book
that holds nothing but Extract output. An assessment belongs to one extraction. A resume
leaves it as it is. A retry or a replace discards it together with the extraction, and the
new attempt writes a new first version (decision 32, AC-31). The node is written in the
attempt body that a first extraction and a reset share, so AC-38 covers both. Every other
rerun is refused by `prepareSectioningRun`, so PR 2d changes nothing in `makeBeforeRun`. A
recommendation that needs another extraction setting names Replace while the book can still
be replaced (decision 33, AC-41). #1215 merged on 2026-11-27. PR 1 builds on #1216, which
computes the content token, and PR 2d on the retry PR (#1219).
Revised on 2026-11-27, after #1215 was approved with changes and its implementation
(#1216, #1218, #1219, #1220) was updated to match. A retry or a replace is now bound to the
book content it was made against, by a content token over the Extract nodes. The assessment
is derived, no edit produces it and every new attempt rewrites it, so it stays outside that
token: otherwise a Reassess, or the version a settings save appends, would refuse the very
re-run the user asked for (decision 34, AC-42). A reset is also refused, before it discards
anything, for a part whose extraction settings no longer match the book it was split from.
AC-31 names that refusal and the token mismatch, and on a part the panel says that such a
setting is changed in that book (decision 33, AC-41). The deletion of the assessment history
by a reset is the exception to entity versioning that SPEC-0003 recorded in ADR 025 and
invariant 10; this spec adds none of its own.
Refreshed on 2026-12-03, after that implementation merged (#1216, #1218 and #1219 on
2026-11-30, #1220 on 2026-12-02). The code anchors were re-verified on develop at 3fef21188,
and the passages that described those PRs as pending now describe the merged code. No
decision or requirement changed.
Revised on 2026-12-04 after @ksokolovic's review of #1255, with three corrections and two
smaller ones. The note on how to apply a `setting` recommendation is now chosen by the setting
first. Only the two extraction settings get the Replace, part and new-book notes. The two
downstream settings get a save note of their own, and an active run is reported as a wait,
not as a reason for a new book (decision 33, AC-41). The legacy adapter reads the
unreadable-input message from now on, because v0.11.0 was released with #884 and without
#1013 (decisions 19 and 30, AC-27, AC-39). Every version records the render hash of each page
it assessed. A reader can therefore tell that the pages changed after the assessment,
whatever failed in between, and a Reassess reuses signals only for the pages that are still
the same (decision 35, AC-43). The password refusal names its synchronous check in the API
(decision 29, AC-10). The prerequisites table and AC-40's test row now follow the rollout.
Revised again on 2026-12-07 after @ksokolovic's second review of #1255, with one change and
two corrections. The per-page identity is no longer the render hash. It is a fingerprint of
everything extraction stored for the page (`SourcePageRollup.evidenceHash`): the page row,
the image rows extraction wrote, the positioned text and the extraction debug record. A page
extracted again under the same id with the same render and other images is therefore out of
date too, and the exception that the previous revision accepted for that case is removed.
A Reassess reuses a page's signals only when that fingerprint is unchanged (decision 35,
AC-43). The password refusal now separates a first extraction from a book that already has
an extraction record: when the PDF is replaced after the route's check, such a book is
refused as `EXTRACTION_SOURCE_CHANGED`, as it is today, and nothing it holds is touched
(decision 29, AC-10). The statement that an `extract` step row exists when the worker's
admission runs was wrong and is removed.
Amended on 2026-12-10, while PR 5b (#1353) was in draft, after the panel was tried on real
books. The geometry rules report one finding per page, so cuaderno4 (38 pages) got 67 rows and
english-std-4 (96 pages) 195, and the panel was more than ten screens long. The panel now
shows one row per group of findings that share kind, severity and recommendation: the kind's
title, the number of pages, one sentence about the pages together, the first three pages with
what was measured on each, and the rest on request. Nothing is left out: every finding of the
group can be opened from its row. The Critical, Warning and Info counts above the rows are
buttons that lead to the rows of that severity, by mouse or keyboard. Only Studio changes
(§Studio, AC-14). The assessment node,
the API and the counts in the summary and the sidebar are as before. This change to an
approved text needs the spec approver's confirmation.
Amended on 2026-12-10, while PR 3b (#1356) was in draft, to say what the occlusion pass reads
where the text left it open. An op that is blended, that shapes a soft mask or is drawn
through one, or that is a stencil or soft-masked image is not opaque. An op is read inside
every clip in force, each clip as its bounding box, and inside its own page's area. A
candidate raster is one with something opaque painted over it (§Where it is computed, §Work
budget, decision 36, AC-22). The fixture for AC-9 is a corrupt JPEG 2000 image, because mupdf
does not fail on a truncated DCT image (§Test plan). Only `packages/pdf` is concerned, and no
contract changes. This change to an approved text needs the spec approver's confirmation.
Amended on 2026-12-10, before PR 3c was written, to close a gap in it. With
`remove_watermarks` off, the text said that text-layer stamps are detected and reported, but
named no place for the result: the debug record that holds it with removal on is extraction
output, which the assessment may not change (decision 28), and a Reassess builds its input
from what is stored. The count of stamps found on a page is now one optional field of the
page's signals, `textWatermarkSignatures`, stored in the node and reused like every other
signal (§Data contract, §Where it is computed, decision 37, AC-44). It is the one addition to
the contract of PR 1. This change to an approved text needs the spec approver's confirmation.

## Problem (with evidence)

When the input PDF is bad, the user has no way to know before investing hours in the
pipeline. The Extract stage says nothing about the source's fitness; the defects surface
later as poor output, or as pruned images with an opaque free-text reason.

| Signal | Evidence (local corpus under `books/`, measured 2026-10-27) | Where it is lost today |
|---|---|---|
| No text layer | Pages with ≥ 20 non-whitespace chars: qa784 0/100, cuaderno5 0/100, cuaderno4 7/38, cuaderno3 22/25, Uruguay_Ceibal 17/25 (measured 2026-12-23; the October figure was 20/25 and is superseded, see AC-2), momo 9/10; PNLD `prac_math_vol2` 40/40. | The only warning, `text-layer-missing` (PR #513, `apps/api/src/services/extraction-warning.ts`), needs Sectioning's vision text (≥ 24 chars), so it appears one stage later, is computed on read, is never persisted and never reaches the CLI. |
| Figure split across stacked rasters | cuaderno4 owl (cover, `pg001`): body raster `pg001_im001` 252×236 pt and an overlay strip `pg001_im002` 110×34 pt 100 % inside it, holding the eyebrows, cap top and eye rims. With `figure_extraction_mode: off`, rasters never enter grouping (`packages/pipeline/src/pdf-extraction.ts:31-34` → `packages/pdf/src/extract.ts:1066` passes `rasterPlacements = undefined`), so both are exported separately and the meaningfulness model prunes the strip: *"only a narrow cropped fragment showing the top of the same character's head and eyebrows"*. 32 of the 35 pages with rasters hold such a pair (66 pairs); `pg006` has four owls, each losing one or two overlays. cuaderno3 `pg009_im001` contains three overlays. | Nothing records that two rasters overlap. The prune reason is free text. In `auto`/`all` the pair would be grouped by `shouldAttachToRasterPlacement` (`extract.ts:3231`) and page-cropped as one figure, so the loss depends on a setting the user cannot judge. |
| Vector render with holes | cuaderno4 `pg012_im012`: a 52-shape vector group whose box covers the swallow photo and two binder-clip rasters it does not include → SVG render with blank holes, pruned by the model ("major missing areas"); the arrows that belong to the figure are lost. | The render decision (`extract.ts:4140-4152`) never checks raster placements in `off` mode. |
| Whole-page screenshot as figure; crops cutting figures | #901, image-only PNLD book: 21/40 pages used a whole-page raster as the figure; crops cut through figures; an ISBN digit was misread. | Manual audit only. |
| Duplicate images | qa784: 1,049 extracted images, 761 distinct hashes, 288 byte-identical copies (27 %). | Only the read-only `extract-report` CLI counts them (#1009, adopted here as PR 0). |
| Signals seen and thrown away | Unmapped glyphs (`packages/pdf/src/page-stream-recorder.ts:494-497` returns on `ucs <= 0`), undecodable paragraphs (`extract.ts:1728-1732`), image decode, figure render and crop failures that drop content (`console.warn` at `extract.ts:2184, 3883, 3928`) and orientation transforms that were not applied (`extract.ts:1380`, `flip-utils.ts:212`), `producer`/`creator`/`format`/`encryption` from `extractPdfMetadata` (`extract.ts:883`, dropped by `toBookMetadata`), page boxes and `/Rotate` (#676), raster DPI at placed size (`stampRasterPlacementsFromOps`, `extract.ts:1334`, has native and placed sizes), colour-space class (`classifyImageColorSpace`, `extract.ts:643`), text and image watermark signatures (only when removal is on, `extract.ts:347-354`), spread suggestions (stored by `detectSpreads`, never compared with the mode). | Never persisted or shown. |
| Encodings that silently lose, duplicate or leak content | The taxonomy (@Elias, 2026-10-28) lists 81 print encodings with a structural detection signal each; its V1 triage ranks tiled images, stacked/MRC layers, scanned-or-mixed pages and covered figures as high or medium severity. Probed on mupdf 1.27.0 (2026-10-29): text drawn in render mode 3 (the hidden OCR layer of a scanned PDF) **is** returned by `toStructuredText()`, so it enters the page text, counts towards `text-layer-empty`'s 20 chars and is read aloud, while the device reports it through `ignoreText` (`page-stream-recorder.ts:289`), which discards it; `page.toPixmap()` draws annotations by default (`showExtras = true`), so review stamps are baked into page renders and page-crop figures; `doc.countLayers()` and `doc.wasRepaired()` are available. Nothing in `packages/pdf` reads `/OCProperties`, `/AcroForm`/`/XFA`, `/EmbeddedFiles`/`/Collection` or `TrimBox`. | Tiles (abutting, not nested) escape the overlay rule; occlusion is only checked raster-on-raster; the rest is never looked at. |
| Qualified completion | The `extract` step ends with no message (`pdf-extraction.ts:153`), so a fully scanned book shows a plain green pill. | SPEC-0013 calls a plain green completion insufficient when work is qualified. |

Cost context: Extract is 4–6 % of a conversion's LLM tokens, but it decides what every
later stage sees. A user who learns on day one that the PDF is a scan, or that figures are
layered, can obtain a better source or change one setting before paying for the rest.

## Goals

- G1. After `extract` completes, one persisted `source-assessment` node per book: readiness
  grade, counts by severity, typed findings with page and image evidence, per-page rollups.
- G2. Findings are data (`kind` + `params` + evidence refs) so Studio renders and translates
  them in all supported locales (currently six); the API and the CLI print English.
- G3. The Extract stage shows a Source quality panel, page badges, a sidebar count and the
  amber "Completed with a warning" pill (a typed `source-assessment` step warning, §Step
  warnings) when warnings exist or coverage is partial (§Work budget).
  A clean, fully assessed book stays plain green.
- G4. Every finding carries an actionable recommendation **as data**: either a named
  extraction setting with the value to set (`figure_extraction_mode: auto`,
  `remove_watermarks: true`, `image_filters.segmentation: true`, `editing_language`) or an
  action (obtain a text-based PDF, use figure cleanup (SPEC-0020), mark spreads, trim the page
  range, normalise pages). Studio renders it with the control's own label; a later
  recommender (SPEC-0016) or a one-click apply can consume it without parsing prose.
- G5. Advisory only: nothing is disabled or gated (SPEC-0001 vocabulary).
- G6. `extract-report` (PR 0, #1009) reads the persisted node; `pipeline run` prints the note
  (the console sink prints the English rendering of the step warnings, §Step warnings).
- G7. Zero model calls; the assessment adds ≤ 5 % to extract wall time. Expected: a net
  *saving* on single-page books, because the one pixel pass it adds replaces the full PNG
  decode `samplePageEdges` performs on every page today (§Cost).

## Non-goals

Binding. Each has an owner elsewhere so adjacent work is not blocked.

- Repairing defects: compositing stacked rasters, filling vector holes, re-cropping, OCR.
  Remedies are listed under Rollout as follow-ups with gates; figure repair is SPEC-0020.
- Choosing or changing extraction settings from the input. Recommendations may *name* a setting; they
  never set one (SPEC-0016 / #333 own recommendations; SPEC-0010 makes a changed source a
  new book).
- Text recovery for image-only pages by vision (a later spec; no number is reserved). This spec's
  `text-layer-empty` finding is its page selector.
- Any LLM or vision call. An opt-in spot check is an open question for v2.
- Fidelity scoring of figures by a model (SPEC-0020's non-goal as well).
- CI gating or corpus thresholds (SPEC-0005 consumes this node later).
- Password entry for encrypted PDFs (reported only).
- Persisted per-finding acknowledgement ("Mark checked"); open question.
- A zod schema or size bound for `extraction-debug` (separate fast-lane PR).
- A `/Resources/Font` dictionary walk (`font-risk`). The direct measures — unmapped glyphs
  and replacement characters — ship in v1; the walk only predicts what they observe and is
  reserved for v1.1.
- Proposing a *value* for `editing_language`: a script does not identify a language (Latin
  covers all five Studio locales), so `script-mismatch` names the setting only.
- The taxonomy's remediation design (render-and-crop "Path B", text-suppressed renders,
  two-background mattes, patch compositing, image-model transparency): input to SPEC-0020.
  Its Path A soft-mask merge already exists (`readSoftMaskMatte` and the SMask composite,
  `extract.ts:679-701, 2101-2144`), so `layered-artwork` reports masks but not as a defect.
- Taxonomy rows with no cheap structural signal or another owner: tables ruled with lines,
  equations, reading order and paint order (layout analysis), ICC-managed colour conversion,
  running headers/footers and ornaments (repetition; O1), QR/ISBN codes, scan skew and
  halftone, JPEG quality estimation, printer spreads (imposition).
- Changing what the renderer draws (for example `showExtras = false` to drop annotations):
  it changes extraction output, so it is a follow-up, not an assessment.

## Proposed design

### Options considered

| Option | Where the assessment is computed | Cost | Why not |
|---|---|---|---|
| A — end of the `extract` step, a sub-product node like `positioned-text`, `spread-suggestions` and `font-profile` (`pdf-extraction.ts:156-272`) | During the page loop, from data already in memory; one pass | ~1,330 lines in `packages/pipeline` (four PRs) + ~890 in `packages/pdf` (three PRs) | **Chosen.** 14 of the 25 v1 kinds (plus the text profile) are pure functions of what `ExtractedPage` already carries in every figure mode (§Where it is computed); the node is derived from the pages it describes, and every write appends a version (§Lifecycle). |
| B — a new `source-assessment` PIPELINE step after `image-cropping` | After the image passes, so it could record "the overlay was then pruned" | Same plus a step in `PIPELINE`, `STAGE_ORDER`, the runner, Studio pills | Depends on LLM verdicts (non-deterministic, skippable), arrives minutes later, adds a pill users must learn. |
| C — computed on read, like `extractionWarning` today | Nothing stored | ~150 lines in the API | Loses history, repeats O(pages) work per request, no CLI parity, no step note. |

Decisions a reviewer must ratify: (1) option A; (2) the finding-kind list and severity
rules below; (3) the note on the `extract` step only when warnings or criticals exist or
coverage is partial (decision 18);
(4) `text-layer-missing` stays as the after-Sectioning confirmation, not folded in; (5) no
"Mark checked" in v1; (6) recommendations as structured data (setting + value, or action)
rather than a flat hint enum; (7) pipeline rules ship before the `packages/pdf` signals, so
the first value-bearing PR touches no extractor code; (8) `font-risk` deferred to v1.1; (9) a
password-required PDF is a typed extraction error, not a finding; (10) the six encoding kinds
taken from the 2026-10-28 taxonomy join v1, everything else from it stays reserved or parked;
(11) the `extract-report` CLI (#1009) is adopted as PR 0 and owned by this spec; (12) step
notes are typed step warnings stored in an additive `step_runs.warnings` column, with no schema
version bump, and #1013 implements them (§Step warnings); (13) Studio no longer shows a
finished step's free-text message, only its translated warnings; (14) the `extract` step's
`source-assessment` warning is derived from the latest node on read and is never persisted,
so every surface shows one count (§Step warnings); (15) the node is derived from the extraction
inventory and not part of it, every write appends a version, and a new version is written by
the extract step, the spreads re-apply route, a change to a downstream setting the rules read,
and an explicit Reassess (§Lifecycle, §Snapshot and current settings); (16) every per-page
pass whose cost grows faster than the page's op count has a fixed work budget, and an exceeded
budget is reported as incomplete, never as "no findings" (§Work budget); (17) preserved
assessment history requires that an extraction rerun never clears an existing extraction.
The extraction admission that #884 landed in `extractPDF` decides this at the common
boundary: it reuses a verified, unchanged extraction or rejects the rerun before mutation
(§Lifecycle, decision 25). An explicit Extract reset is not such a rerun: it discards the
extraction itself, and the assessment with it (decision 32); (18) coverage is
independent of severity: a partial assessment turns the `extract` pill amber and is carried
on the sidebar, `BookSummary` and the CLI, while `extract-report` still exits 0 when no
evaluated check found a warning or critical (§Work budget, §CLI); (19) a completion written by
an app that does not know `step_runs.warnings` is read through a bounded adapter for the two
warning-bearing messages that released apps write, the page skip and the unreadable
sectioning input (decision 30), and is otherwise marked as completed by an older version,
never as completed cleanly (§Step warnings); (20) a kind that could not be evaluated because its input is
missing is incomplete whichever trigger wrote the version. An `extract` write without
`signals` or `source.structure` records it with `reason: "no-signals"`, the same as a Reassess,
and PR 2d ships in the same release as PRs 3a and 3b so that no release assesses every new
book as partial (§Work budget, §Rollout); (21) a book whose working source is not a PDF (an
imported ADT bundle, #803) is not assessed: it has no node, no `sourceReadiness`, and Reassess
is refused (§Lifecycle); (22) the assessment reads only the images extraction wrote. An image
added, cropped, segmented or cleaned up after extraction writes no new version (§Lifecycle);
(23) with `remove_watermarks` off, `watermark-detected` reports text-layer stamps only,
because learning a stamp baked into page images costs seconds (#1106) and is not run for an
assessment. With removal on, the same kind reports at `info` what was removed (§Where it is
computed); (24) a stored step-warnings envelope keeps the warning evidence apart from its
provenance. A book assembled from recorded and legacy parts keeps every typed warning and
records how many parts were legacy, which reads as `"mixed"` (§Step warnings); (25) an
extraction rerun follows the admission that #884 landed. A direct `extractPDF` call over an
identical, intact extraction is a verified reuse that writes nothing, and every other rerun is
rejected before mutation. The API refuses a run from Extract on a book that has pages or an
incomplete extraction in `prepareSectioningRun`, before anything is cleared, unless the
request names an Extract re-run action (decision 32). No interim guard is added, and
`makeBeforeRun` is not changed. Each of these outcomes keeps the assessment history and
the extraction assets (§Lifecycle, AC-31); (26) `duplicate-images` counts membership from extraction-time evidence
(inventory images, their hashes, the figure ids in the extraction debug). It never reads image
classification or pruning, so a later pass cannot change it. Image Meaningfulness's downstream
deduplication count is a separate metric and may differ (§Where it is computed, AC-37);
(27) the extract step writes the node after the extraction manifest is complete and verified,
outside the block whose failure marks the extraction as failed. A failed assessment write
leaves a complete extraction with no node. The node never enters the manifest, and
`assessedExtraction` holds the manifest's `attemptId` (§Where it is computed, AC-38); (28) every
`packages/pdf` signal pass is failure-isolated: a throw gives `signals: null` for that page,
which reads as `no-signals`. PRs 3a to 3c change no persisted extraction output, so
`EXTRACTION_CONTRACT_VERSION` stays 1 (§Where it is computed, AC-38); (29) a password-required
PDF is refused at admission with the code `EXTRACTION_PASSWORD_REQUIRED`, before a manifest, a
step row or a node exists. Admission runs in the worker, after the API has answered, so the
run route makes the same check itself before it creates a run, and that check is what returns
the HTTP 409 (§Where it is computed, AC-10); (30) a `page-sectioning` step that completes with unreadable
input pages carries the typed step warning `sectioning-unreadable`. A skipped step keeps its
free-text message, because only a done step carries warnings. v0.11.0 was released with
#884 and writes this outcome as free text on a done row, so the legacy adapter reads that
message as the same typed warning (§Step warnings, AC-27, AC-39); (31) the
metadata step appends a version when it changes the effective editing
language of a book that has a node (§Snapshot and current settings, AC-40). It has its own
trigger, `metadata`, so the panel does not say a setting changed when the user changed
none (2026-12-14 manual test); (32) an
assessment belongs to one extraction, the one `assessedExtraction` names. SPEC-0003's Extract
re-run actions (RAC-20–24: Studio and API only, on a book that holds nothing but Extract
output) follow from that. A resume runs no extraction and leaves every version as it is. A
retry or a replace discards the extraction and, with the other Extract-owned nodes, every
assessment version, and the new attempt writes a first version for its own `attemptId`. A
refused request changes nothing (§Lifecycle, AC-31). The deletion is covered by the exception
SPEC-0003 recorded for Extract's own nodes (ADR 025, invariant 10, `AGENTS.md` principle 2);
(33) the note on how to apply a `setting` recommendation is chosen by the setting first.
Only the two extraction settings (`figure_extraction_mode`, `remove_watermarks`) need the
book extracted again. Their note, and a panel state that needs the same, names the action
that step status offers for the book: Replace while the book holds only Extract output,
Retry after a failed extraction, and a new book otherwise. On a part book it says that the
setting is fixed by the book the part was split from, because a part extracted with another
value could not be merged back and SPEC-0003 refuses that retry. While a run is active
(`blockedReason: "run-active"`) it says that the answer is known when the run finishes,
because that refusal is temporary and says nothing about the book. The two downstream settings (`editing_language`,
`image_filters.segmentation`) are saved in place on any book. Their note says so and that the
assessment refreshes on save, and it never names Replace, the book a part was split from or a
new book. The segmentation note also says that saving does not segment the images already
extracted (§Snapshot and current settings, §Studio, AC-41); (34) the assessment is not part of the content
a retry or a replace is bound to. SPEC-0003 binds those requests to a content token over the
Extract nodes, the image rows and the extraction record, so that an edit made after the
request was built refuses it. The assessment is no such edit: it is derived, the user cannot
change it, the Replace confirmation does not describe it, and the new attempt writes it
again. The token therefore leaves out the `source-assessment` node, and no assessment
version, whatever its trigger, makes a re-run request stale. The edit behind a trigger still
does where it changes the book: a metadata edit and a spreads re-apply change the token
through the nodes, pages and images they write (§Lifecycle, §Snapshot and current settings,
AC-42); (35) an assessment is current only while the book still holds the pages it assessed.
Every version records, for each page, a fingerprint of what extraction stored for it
(`SourcePageRollup.evidenceHash`): the page row, the image rows extraction wrote with their
hashes and geometry, the positioned text and the extraction debug record. Crops, segments,
uploads, translated images and every classification decision are left out. Every reader
compares those pairs of page id and fingerprint with the pages in storage. When they
differ, the version is out of date: no surface presents its grade, counts, findings, page
badges or derived step warning as current, the panel says that the pages changed after the
assessment and offers Reassess, and the history is kept. The comparison is made on read from
data the book already holds, so it needs no flag written at the moment of a failure, and it
holds after a failed `spreads-reapply` append, after a spread splice that stopped half way,
and after any other writer that changes pages without assessing them. It also holds when a
page comes back under its old id with the same render and other extracted images. A Reassess
reuses a page's `signals` only when its fingerprint is unchanged (§Lifecycle, AC-43); (36) the
occlusion pass reports possible occlusion: a raster that opaque content appears to be painted
over. It is read from boxes and is not proof that anything is hidden from a reader of the
page, so the finding stays informational, and exact geometric detection is not required for
v1. What the pass leaves out is chosen so that content which plainly lets the raster show is
not reported. An op is not opaque, whatever its alpha, when it is a fill inside a blended group,
when it shapes a soft mask or is drawn through one, or when it is a stencil or soft-masked
image: a drop shadow or a vignette lets the raster show. An op is read inside every clip in
force when it is drawn, not the innermost one alone, and each clip is read as its bounding
box. Each page's ops are read inside that page's own area, so in a spread what one page
paints past its own edge is not read over the other page's rasters. A raster counts towards
the page's limit of candidate rasters only when an opaque op is painted over it. Three things
make the result approximate: a clip that is not a rectangle is read as its box, so content
cropped to another shape counts over the corners of that box too; the covered share is
counted on a coverage grid, not measured exactly; and an image with a colour-key mask
(`/Mask [..]`) counts as opaque, because mupdf's JS API does not expose the colour key
(§Where it is computed, §Work budget, AC-22, AC-29); (37) with `remove_watermarks` off, the text-layer
stamps found on a page are recorded in that page's signals, as the optional
`SourcePageSignals.textWatermarkSignatures`, and nowhere in the extraction output. Three
other places were considered. Writing `extractionDebug.watermarks` with removal off too would
change stored extraction output, against decision 28, and its readers would take the stamps
as removed. Keeping the count in memory would report the stamp after a fresh extraction and
lose it at the next Reassess or settings change, which would turn the book back to "Not fully
assessed". A field of `source` would keep page data outside the fingerprint rule of decision
35. The field is optional, so `schemaVersion` stays 1: a version written before PR 3c parses,
and its pages list `watermark-detected` with `reason: "no-signals"` when removal is off. With
removal on nothing changes: both builders read the page's debug record, and the field is not
written (§Data contract, §Where it is computed, AC-44).

### Data contract

New `packages/types/src/source-assessment.ts`, exported from `packages/types/src/index.ts`,
modelled on `accessibility.ts` (per-book findings node) and `packaging-warning.ts`
(warnings kept as data so Lingui can translate them). Node `source-assessment`, item `book`.

```ts
export const SourceFindingKind = z.enum([
  // text layer
  "text-layer-empty",        // page has < MIN_TEXT_LAYER_CHARS (20) non-whitespace chars
  "ink-without-text",        // page has visible ink (≥ 0.5 % of the render) and 0 chars
  "blank-page",              // ink < 0.1 %, 0 chars, no raster ops
  "text-unmapped-glyphs",    // glyphs dropped as ucs <= 0 in the recorder, plus U+FFFD in the text layer
  "script-mismatch",         // dominant Unicode script of the text ≠ editing_language's script
  "hidden-text-layer",       // invisible glyphs (render mode 3, reported via the device's ignoreText) ≥ 50 % of the page's glyphs
  "mixed-page-types",        // the book has both digital and scanned pages (SourcePageRollup.pageType)
  // figures
  "raster-overlay-split",    // raster B ≥ 80 % inside raster A, area(B) ≤ 50 % area(A), A < 85 % of page, A at least 20 pt on its shorter side; all four measured on the rasters' approximate visible bounds
  "raster-tiles",            // ≥ 2 rasters whose bounds abut within 1 pt and whose union is a rectangle at least 20 pt on its shorter side
  "raster-occluded",         // later-painted opaque fills or rasters (not text) outside the raster's figure and overlay pair cover ≥ 10 % of its clipped bounds
  "figure-render-holes",     // vector-rendered figure whose bounds overlap ≥ 50 % of a raster placement it does not contain (OQ8)
  "whole-page-figure",       // raster bounds ≥ 85 % of the page area
  "low-resolution-raster",   // nativeWidth / (bounds.width / 72) < 100 dpi, raster ≥ 1 in²
  "needs-convert-colorspace",// CMYK / Indexed / Separation / Lab sources converted on extraction
  "layered-artwork",         // blend mode, alpha < 1 or a clip path on a raster placement
  "image-decode-failed",     // an image, figure render or crop dropped at a console.warn site (extract.ts:2184, 3883, 3928)
  "duplicate-images",        // byte-identical hashes shared across pages ≥ 10 % of extracted images
  // document
  "page-geometry",           // size or orientation deviates > 2 % from the modal page or /Rotate ≠ 0 (warning); CropBox ≠ MediaBox or TrimBox ≠ CropBox alone (info)
  "spreads-unmarked",        // spread-suggestions non-empty while spread mode is off
  "watermark-detected",      // removal off: text-layer signatures found (warning); removal on: what was removed (info, params.removedText / params.removedImage)
  "pdf-encrypted",           // restricted permissions (copy / accessibility / print); a password requirement is a typed open error
  "optional-content",        // /OCProperties in the catalog (InDesign / Illustrator layers: language versions, print-only, hidden)
  "pdf-container",           // XFA form (/XFA in /AcroForm) or a portfolio (/Collection) / attachments (/EmbeddedFiles)
  "book-scale",              // > 300 pages or > 500 Mpx of raster data
  "shape-flood",             // > 1,500 vector shapes or > 60 rasters on one page
])
/** i18n placeholders and recommendation params; lists are rendered with Intl.ListFormat. */
export const SourceParam = z.union([z.number(), z.string(), z.boolean(), z.array(z.number()), z.array(z.string()).max(20)])
export const SourceSeverity = z.enum(["info", "warning", "critical"])
export const SourceReadiness = z.enum(["ready", "degraded", "poor"])
export const SourceRecommendation = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("setting"),
    key: z.enum(["figure_extraction_mode", "remove_watermarks", "image_filters.segmentation", "editing_language"]),
    value: z.union([z.string(), z.boolean()]).optional(),   // absent = "check this setting" (editing_language)
  }),
  z.object({
    type: z.literal("action"),
    action: z.enum(["get-text-pdf", "figure-cleanup", "mark-spreads", "normalise-pages", "trim-page-range", "none"]),
    params: z.record(SourceParam).optional(),   // mark-spreads: leads (number[]); trim-page-range: start, end
  }),
])
/** Per-page signals only the extractor can see (no table holds them); persisted in the node
 *  so the assessment can be recomputed from storage without re-extracting. null until the
 *  `packages/pdf` PR lands or for a page re-extracted without them. */
export const SourcePageSignals = z.object({
  inkFraction: z.number(),            // share of sampled render pixels darker than 240/255, 4 decimals
  unmappedGlyphs: z.number().int(), totalGlyphs: z.number().int(),
  invisibleGlyphs: z.number().int(),  // glyphs the device reports through ignoreText (render mode 3); mupdf still returns them as text
  replacementChars: z.number().int(), // U+FFFD in the text layer
  imageDecodeFailed: z.number().int(), figureRenderFailed: z.number().int(),
  orientationNotApplied: z.number().int(), // image kept with its original pixels (extract.ts:1380, flip-utils.ts:212); evidence only, not a failure
  rotate: z.number().int(), cropBoxDiffers: z.boolean(), trimBoxDiffers: z.boolean(),
  occludedRasters: z.array(z.object({ imageId: z.string(), coveredRatio: z.number(), byKind: z.enum(["fill", "image"]) })),
  rasters: z.array(z.object({ imageId: z.string(), colorClass: z.enum(["rgb", "gray", "cmyk", "indexed", "separation", "lab", "other"]),
                              imageMask: z.boolean(), softMask: z.boolean() })),   // no table stores these, so the storage builder needs them here
  annotations: z.number().int(),      // /Annots count; drawn into the render (showExtras), recorded for the reserved annotations-present kind
  truncated: z.array(z.enum(["raster-occluded"])),   // signal passes that hit their work budget on this page (§Work budget)
  textWatermarkSignatures: z.number().int().optional(), // text-layer stamp signatures found on this page; written only when remove_watermarks is off (PR 3c, decision 37)
})
export const SourcePageType = z.enum(["digital", "scanned", "mixed", "blank"])

export const SourceEvidenceRef = z.object({ pageId: z.string(), imageId: z.string().optional(), groupIndex: z.number().int().optional() })
export const SourceFinding = z.object({
  id: z.string(),                       // `${kind}` for a book-level finding, `${kind}:${pageId}` for a page-scoped one
  kind: SourceFindingKind,
  severity: SourceSeverity,
  pageIds: z.array(z.string()),         // sorted by page number
  params: z.record(SourceParam),        // count, total, ratio, dpi, mode, leads, layer names …
  evidence: z.array(SourceEvidenceRef).max(50),
  recommendation: SourceRecommendation,
})
export const SourcePageRollup = z.object({
  pageId: z.string(), pageNumber: z.number().int(),
  evidenceHash: z.string(),   // fingerprint of what extraction stored for this page when the version was written: page row, extraction-written image rows, `positioned-text`, `extraction-debug` (§Lifecycle); readers compare it with storage (decision 35)
  textChars: z.number().int(), imageCount: z.number().int(),
  pageType: SourcePageType,   // §Page type
  kinds: z.array(SourceFindingKind), severity: SourceSeverity.nullable(),
  unevaluated: z.array(SourceFindingKind),   // kinds not (fully) evaluated on this page: summary.incomplete, per page
  signals: SourcePageSignals.nullable(),
})
export const SourceAssessment = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string(),   // passed in through SourceAssessmentInput, never read from the clock inside assessSource
  rulesVersion: z.number().int(),   // SOURCE_RULES_VERSION when written; bumped by any rule, threshold or recommendation change (§Lifecycle)
  trigger: z.enum(["extract", "spreads-reapply", "settings-change", "metadata", "reassess"]),
  assessedExtraction: z.string().nullable(),   // the `attemptId` of the extraction manifest (`extraction.json`, #884) the input was built from; null for a book without a manifest (extracted before #884, or assembled from parts)
  source: z.object({ producer: z.string().nullable(), creator: z.string().nullable(), format: z.string().nullable(), encryption: z.string().nullable(), totalPagesInPdf: z.number().int(), bytes: z.number().int(),
                     producerFamily: z.enum(["indesign", "illustrator", "office", "web-design", "scanner", "inpage", "other"]),   // from producer/creator, the taxonomy's producer table
                     permissions: z.object({ copy: z.boolean(), accessibility: z.boolean(), print: z.boolean() }).nullable(),
                     structure: z.object({ layers: z.number().int(), layersOffByDefault: z.number().int(), xfa: z.boolean(), needsRendering: z.boolean(),
                                           portfolio: z.boolean(), embeddedFiles: z.number().int(), tagged: z.boolean(), repaired: z.boolean(),
                                           layerNames: z.array(z.string()).max(20) }).nullable() }),   // null until PR 3c
  settings: z.object({ figureExtractionMode: FigureExtractionMode, removeWatermarks: z.boolean(), spreadMode: z.boolean(), spreadPairs: z.array(z.number().int()),
                       startPage: z.number().int().nullable(), endPage: z.number().int().nullable(), editingLanguage: z.string().nullable(), segmentationEnabled: z.boolean() }),
  summary: z.object({
    readiness: SourceReadiness,
    pageCount: z.number().int(), pagesWithText: z.number().int(), pagesWithFindings: z.number().int(),
    counts: z.object({ info: z.number().int(), warning: z.number().int(), critical: z.number().int() }),
    // ≥ 0.8 / ≥ 0.3 empty: the thresholds of extract-report, on visible characters. Invisible
    // glyphs are subtracted only where the extractor recorded `signals`; without them every
    // character counts, and that does not mean the text was verified as visible.
    textProfile: z.enum(["image-only", "weak", "text-rich"]),
    // Kinds that could not be fully evaluated, never read as "no findings": a pass that hit
    // its work budget (`reason: "budget"`, §Work budget), or kinds whose input is missing
    // (`reason: "no-signals"`): signal-fed kinds on pages whose `signals` are null, and
    // document kinds while `source.structure` or `source.permissions` is null, whatever the
    // trigger (decision 20). A document kind's entry has `pageIds: []` (book-scoped).
    incomplete: z.array(z.object({ kind: SourceFindingKind, reason: z.enum(["budget", "no-signals"]), pageIds: z.array(z.string()) })),
    // "partial" exactly when `incomplete` is nonempty; independent of readiness (§Work budget).
    coverage: z.enum(["complete", "partial"]),
    incompletePages: z.number().int(),   // distinct pages across `incomplete[].pageIds`; a book-scoped entry counts every page, so > 0 exactly when partial
  }),
  findings: z.array(SourceFinding),
  pages: z.array(SourcePageRollup),
})
```

Constants Studio may import from `@adt/types` (constants only, per the layer rule):
`SOURCE_FINDING_KINDS`, `SOURCE_SEVERITY_ORDER` (least to most severe: `info`, `warning`,
`critical`), `MIN_TEXT_LAYER_CHARS = 20` and `TextProfile`
(moved here in PR 1 from `extract-report.ts`, which PR 0 / #1009 introduces, so both agree). Severity rules and numeric
thresholds live in `packages/pipeline/src/source-assessment.ts` as one exported
`SOURCE_THRESHOLDS` constant:

| Kind | Severity | Recommendation |
|---|---|---|
| `text-layer-empty` (book-level, `pageIds` = empty pages) | critical when the empty ratio ≥ 0.8, warning ≥ 0.3, info otherwise | action `get-text-pdf` |
| `ink-without-text`, `blank-page` (page; need `signals`, skipped while null) | info; `ink-without-text` raises `text-layer-empty` evidence | `blank-page` runs at either end of the range: action `trim-page-range` with `params.start/end` (ink-blank pages only, never a cover); else `none` |
| `text-unmapped-glyphs` (page) | warning > 2 % of glyphs, info otherwise | action `get-text-pdf` |
| `script-mismatch` (book) | warning | setting `editing_language`, **no value** |
| `hidden-text-layer` (page; needs `signals`) | warning when the page also has a whole-page raster (an OCR layer under a scan: the text is OCR output and is read aloud); info otherwise (invisible text on a digital page). `text-layer-empty` counts *visible* chars, `max(0, textChars − invisibleGlyphs)` (glyphs approximate chars; an OCR layer has one glyph per char), so an OCR'd scan is graded as a scan | action `get-text-pdf` |
| `mixed-page-types` (book, `pageIds` = scanned pages, `params.digital`, `params.scanned`) | warning when both counts are ≥ 1 and the minority is ≥ 5 % of pages; info otherwise; never raised from a `scanned` page type that rests only on the image-and-no-text test (§Page type) | action `get-text-pdf` (for the listed pages) |
| `raster-overlay-split` (page, evidence `[A, B]`) | pairs where either raster is in a figure group's `coveredRasterImageIds` are skipped (grouping already merged them; in `all` mode the covered rasters are filtered out of `images`, `extract.ts:1074-1076`); pairs whose A is thinner than 20 pt on the page are skipped (a print colour bar or gradient band is decoration, not a split picture: on a print-ready book such strips made 95 of 96 pages critical, while a thin piece over a real picture, such as a mascot's cap, is still reported; 2026-12-14 manual test). The 20 pt limit is a heuristic for v1 and it also leaves out a genuine small illustration: a real picture whose A is thinner than 20 pt and is split is not reported. **Geometry:** the 80 % containment, the half-area test, the 20 pt strip test and the 85 % page-plate test all read each raster's *approximate visible bounds*: its placement, cut to the page and to the bounding box of its clip path (`clipBounds`, in the page's coordinates, after a spread's offset). A raster of which nothing shows takes no part in a pair. The bounds are approximate because a round or irregular clip paints less than its bounding box: they say where a raster may show, never that it covers what lies there. A clip is taken as empty, so that its raster shows nothing, only when that box has no width or no height: every point of the path then lies on one horizontal or vertical line or on one point (extraction stores such paths), and whatever a path fills lies inside its box. Nothing else establishes an empty clip. The rule does not work out what a path fills, so a diagonal line, a path that crosses itself (whose signed area can be zero while it fills two regions) and a sliver with a positive area all keep their box and their pair. A clipped raster whose clip box is missing or unusable (the path could not be read, or the box is not finite or has a negative side) is measured by its placement intersected with the page, the widest reading the rule has; the usual tests then decide whether it pairs, and it still counts as clipped. No other rule reads these bounds: `raster-tiles`, `low-resolution-raster`, `figure-render-holes` and `layered-artwork`'s clip count use the placement and the `clipped` flag as before (2026-12-22, decided on #1016 after a 172-page textbook had 4 of 5 findings on photos placed larger than their frame, with the "overlay" outside the visible part). Every remaining pair is a warning in any mode; critical when B is drawn *under* an opaque, unclipped A (lower `streamSeqno`, A has no clip path, A has no soft mask, `blendMode` Normal, `opacity` 1). A clipped A is never critical in v1, also when its clip box covers B, because the box does not prove coverage; pairs without a `streamSeqno` are never critical | setting `figure_extraction_mode: auto` in `off`; action `figure-cleanup` in `auto`/`all` |
| `raster-tiles` (page, evidence = the tiles, `params.tiles`) | requires equal native ppi (± 2 %) across the tiles and a shared edge length, so two different photos that happen to line up do not qualify; the tiles must cover their box, whatever their number, and must not lie on each other: two tiles may share a strip along a seam as wide as the gap they may leave (1 pt) and no more, so rasters stacked in one place are not tiles (2026-12-23: on a real page two copies of one raster in the same place passed as a rectangle once the test only looked at coverage); covered tiles skipped as for overlays; a group whose union is thinner than 20 pt is skipped (a print colour bar or gradient band drawn as abutting pieces: on the same print-ready book, such strips made 95 of 96 pages a warning; a picture cut into thin bands is still reported, because its union is not thin; 2026-12-14 manual test). As for overlays, the limit is a heuristic for v1 and also leaves out a genuine small illustration: tiles whose union is thinner than 20 pt are not reported, whatever they show; warning (each tile is exported, captioned and pruned on its own) | same as `raster-overlay-split` |
| `raster-occluded` (page, evidence = the raster, `params.coveredRatio`, `params.byKind`) | info until E10 freezes the rule; it reports possible occlusion, not proof (decision 36) (the raw raster may hold content the reader never sees: labels under answer boxes, white-out corrections, old language versions). Occluders are opaque fills and rasters only — text never occludes, so labels and body text over a photo do not count; rasters ≥ 85 % of the page (plates) are never the occluded raster; members of a `raster-overlay-split` pair or of the raster's own figure group are excluded; each occluder's box is intersected with its active clip | action `figure-cleanup` |
| `figure-render-holes` (page, evidence figure + uncovered rasters; uncovered overlap ≥ 50 % of a raster, OQ8) | warning | same as `raster-overlay-split` |
| `whole-page-figure` (book, `params.liveTextOverlap` = pages where ≥ 20 visible chars sit on the raster) | warning when ≥ 25 % of pages, info otherwise | background plates (no live text on top): setting `image_filters.segmentation: true` when segmentation is off; art with live text on top (picture books) or segmentation already on: action `figure-cleanup` |
| `low-resolution-raster`, `layered-artwork` | info (thresholds frozen after E5); `low-resolution-raster` sets `params.uniform` when every raster in the book shares one ppi (a file downsampled by an optimiser); `layered-artwork` adds `params.stencil` (`/ImageMask`) and `params.softMask` (`/SMask`) counts | `none` |
| `image-decode-failed` (page, `params.images`, `params.figures`) | warning | `none` |
| `duplicate-images` (book) | info; warning ≥ 20 %. Membership comes from extraction-time evidence only (decision 26): inventory images (`source IN ('page', 'extract')`) with a hash, less the ids the page's extraction debug ties to a figure (`figureInvolvedImageIds`, `image-meaningfulness.ts`), counted when one hash appears on ≥ `MIN_PAGES_TO_SHARE` pages (the same constant). It never reads image classification, so pruning by a later pass (Image Filtering, Image Meaningfulness's dedup `planHashDedup`, #1011) does not change it on Reassess (AC-37). That downstream count is a separate metric and can differ. After watermark removal the hashes are those of the cleaned images, which extraction writes | `none` (#1011, merged, judges exact duplicates once) |
| `page-geometry` (book, `pageIds` = deviating pages) | warning for size, orientation or `/Rotate` deviation; info when only the page boxes differ (bleed and slug are the normal state of a print export). A page stored without a size (no placement record; width or height 0) is not compared and does not count toward the usual size: it is listed in `summary.incomplete` (`no-signals`) with the pages whose signals are missing (2026-12-23). Its rotation and page boxes are still reported; when no page has a size, `params.width` and `params.height` are absent (2026-12-24) | action `normalise-pages` |
| `spreads-unmarked` (book, `params.leads`) | info | action `mark-spreads` with the leads — the apply route (`POST /books/:label/spreads/apply`, `pages.ts:1407`) re-extracts only those pairs; naming `spread_mode` would imply a full re-extract |
| `watermark-detected` (book) | removal off: warning when text-layer signatures are found (`signals.textWatermarkSignatures` > 0 on a page, decision 37). A stamp baked into page images is not detected (decision 23). Removal on: info, with the page counts as two scalar parameters (`SourceParam` holds no objects), `params.removedText` and `params.removedImage`, from `extractionDebug.watermarks` and `extractionDebug.rasterWatermark.cleanedImageStrengths` (`extract.ts:1120-1125`), because removal can also take out repeated faint decorations (`docs/ARCHITECTURE.md`, watermark limits) | removal off: setting `remove_watermarks: true` (in `EXTRACTION_CONFIG_KEYS`: under SPEC-0010 a changed value is a new book, and the panel says so; the message adds that removal re-encodes extracted images and can take seconds per book); removal on: `none` |
| `pdf-encrypted` | info (restricted permissions) | `none` |
| `optional-content` (book, `params.layers`, `params.off`, `params.names`) | warning: only the default-visible configuration is rendered and extracted, so an alternate language layer is silently dropped and a print-only layer may be kept | `none` (the message lists `params.names`; choosing a layer is a follow-up, OQ9) |
| `pdf-container` (book, `params.form`, `params.portfolio`, `params.attachments`) | critical for a portfolio or a dynamic XFA form (`/NeedsRendering true`: the pages are a "please wait" placeholder); warning for static XFA; info for attachments only | action `get-text-pdf` (re-export the book itself) |
| `book-scale` (book) | warning | `none` |
| `shape-flood` (page, `params.shapes`, `params.rasters`) | info: the page is complex (more than 1,500 vector shapes or more than 60 rasters). The rule measures complexity, not an extraction defect and not a budget overrun, so alone it does not lower readiness. A pass that ran out of its budget is reported in `summary.incomplete` whatever this finding says | `none` |
| `needs-convert-colorspace` (book, `params.cmyk`, `params.separation`, …) | from `signals.rasters[].colorClass`; info | `none` |

**Page type.** Each rollup carries `pageType`, the classification the taxonomy asks for before
any figure or text work: `blank` when `blank-page` holds; `scanned` when a raster covers ≥ 85 % of
the page, visible chars < `MIN_TEXT_LAYER_CHARS`, **and** the scan is corroborated — the page
carries a hidden OCR layer, `source.producerFamily` is `scanner`, or ≥ 50 % of the book's pages
pass the image-and-no-text test (a scanned book); `mixed` when a whole-page raster carries
≥ `MIN_TEXT_LAYER_CHARS` visible chars on top (a baked-in picture-book page); `digital`
otherwise. A full-bleed photo or chapter-opener page in a digital textbook therefore stays
`digital`. Without `signals` the visible-char test uses `textChars`, and `blank` is never
assigned: a blank page reads as `digital`. `mixed-page-types` leaves a page that may be blank
(no `signals`, no text, no raster and no image shape) out of its digital count, so an empty
page does not make a scanned book read as mixed. This exclusion can omit genuine digital pages
whose ink was not measured; missing-signal coverage remains reported as incomplete.

Rejected mapping: `image_filters.min_side` for pages with many tiny rasters. The deterministic
filter already prunes them before any model call (`image-filtering.ts:31-35`), so the saving
is negligible and the advice can hide small real figures.

Readiness: any critical → `poor`; any warning → `degraded`; otherwise `ready`. Readiness
grades the evaluated findings only. Coverage (`summary.coverage`) is reported beside it and
never changes the grade (§Work budget).

Heuristic kinds are reserved, not shipped, until their experiment freezes a threshold:
`text-like-structure` (row-projection line bands on a page with 0 chars: the strong "needs
text recovery" flag, E1), `outlined-text` (text drawn as paths, E2), `garbage-text` (PUA /
replacement characters, vowel ratio, E3), `crop-cuts-ink` (ink continuing just outside a
crop edge, E4), `font-risk` (Type3 / no `ToUnicode` / non-embedded, from a `/Resources/Font`
walk; v1.1, see Non-goals). From the 2026-10-28 taxonomy: `legacy-font` (Zawgyi, Kruti Dev,
Preeti and similar name patterns, beside `isFMFont` in `packages/pdf/src/fm-sinhala.ts`, v1.1
with the font walk), `duplicated-text` (fake bold and shadows: identical runs at near-identical
positions in `positioned-text`, double narration), `lossy-jbig2` (`/JBIG2Decode` with
`/JBIG2Globals` in a scanned file: digits may be silently substituted), `annotations-present`
(`signals.annotations > 0`: stamps and notes drawn into the render). Adding one later is a
one-line enum change plus its rule and message.

### Where it is computed: reuse first, one input shape, two builders

**What the extractor already hands the pipeline.** When the page loop of `extractInitialPDF` (`pdf-extraction.ts:218`)
receives an `ExtractedPage`, it already holds — in *every* figure-extraction mode, because
`stampRasterPlacementsFromOps` runs unconditionally (`extract.ts:1057`) — `text`;
`images[]` with native `width`/`height`, placed `bounds` (page pt), `hash`, `renderMethod`,
`streamSeqno`, `blendMode`, `opacity`, `clipPath`; `positionedText` (page size);
`extractionDebug` with `groups[].{imageId, groupIndex, groupBbox, renderMethod,
coveredRasterImageIds}` and the shape counters; `fontStats`. `pdfMetadata` carries
`producer`, `format`, `encryption` (`extract.ts:883`; dropped today by `toBookMetadata`), and
the spread suggestions are computed in the same function (`pdf-extraction.ts:256-258`). So these
14 kinds are pure pipeline code with **no extractor change**: `text-layer-empty`,
`script-mismatch`, `raster-overlay-split`, `raster-tiles`, `mixed-page-types` (its ink-blank
half waits for `signals`), `figure-render-holes`, `whole-page-figure`,
`low-resolution-raster`, `layered-artwork` (blend, opacity and clip half), `duplicate-images`,
`page-geometry` (size and orientation half), `spreads-unmarked`, `book-scale`, `shape-flood`,
and the text profile. Their rules run on an `extract` write without `signals`, and only the
signal-fed half of a split kind (`page-geometry`'s `/Rotate` and page boxes, `layered-artwork`'s
stencil and soft-mask counts, `mixed-page-types`' ink-blank test) lands in
`summary.incomplete` (decision 20). `pdf-encrypted` is not among them: `encryption` is mupdf's
`getMetaData("encryption")` (method and key length), and permissions need `hasPermission()`
(PR 3c). `creator` is already in `PdfMetadata`; only `toBookMetadata` drops it.

**One input shape, two builders** (`packages/pipeline/src/source-assessment.ts`):
`PageAssessmentInput` (text counts and script histogram, page size, rasters, figures joined
from `extractionDebug.groups` to `images` by `imageId` — the figure's `bounds` carries the
spread `xOffset` that `groupBbox` lacks, `extract.ts:4167` vs `4200-4205` — counters, and
`signals: SourcePageSignals | null`) and `SourceAssessmentInput` (pages, pdf, spread
suggestions, settings). `pageInputFromExtractedPage(page)` builds it from memory inside
`extractPDF`; `pageInputFromStorage(storage, pageId, previousSignals)` builds the same shape
from the `pages` and `images` tables, `positioned-text` and `extraction-debug`, so the
spreads re-apply route (`pages.ts:1407`) and `extract-report` recompute without re-extracting.
Neither builder computes the page's fingerprint (`evidenceHash`). It is always read from
storage, by the one function `pageEvidenceHashes(storage)` that the readers use too, and
passed in with the page input, so the value a version records and the value a reader
compares come from the same code. The `extract` write can do this because it runs after the
manifest is complete, when the pages are stored. A caller passes `previousSignals` only for
a page whose fingerprint in storage equals the one the latest version recorded for that page
id. One function, `reusableSignals(latest, storage)`, decides that for every writer that
builds from storage (§Lifecycle, Pages changed after the assessment).
It reads only the rows extraction wrote, `images.source IN ('page', 'extract')`
(`packages/storage/src/db.ts:50`), because the table also holds crops, segments, uploads and
translated images added later, and `getPageImages` (`book-storage.ts:264`) does not filter
by source (decision 22).
Per-raster evidence is therefore never persisted twice; only `signals` (the numbers no table
holds) travel in the node. A test proves both builders agree on a raven page.

**`assessSource(input): SourceAssessment`** is pure (no provider import, no clock: `generatedAt`
is part of the input; deep-equal on identical input): one rule function per kind, `SOURCE_THRESHOLDS`, aggregation, readiness.
`sourceAssessmentWarning(a)` returns the step warning `{ kind: "source-assessment", warning: N,
critical: M, incompletePages: P }` only when `counts.warning + counts.critical > 0` or
`summary.coverage` is `"partial"` (§Step warnings, §Work budget).
`runExtractionAttempt` (`pdf-extraction.ts:124-154`) collects the page inputs while
`extractInitialPDF` loops over the pages. It writes the node only after the extraction manifest
is `complete` and verified (`pdf-extraction.ts:142-144`), still inside the writer lease and
before it emits `step-complete` for `extract`. The write sits outside the block whose failure
marks the extraction `failed` (`pdf-extraction.ts:129-152`), because an assessment must never
cost the user an extraction. Since the retry PR of the Extract re-run work (#1219), a first
extraction (`extractPDF`) and a reset (`reextractPDF`) both call this one attempt function.
The collector and the write live there, once, so a retry and a replace write the node exactly
as a first extraction does
(decision 32). Collecting a page and writing the node are both guarded: a failure is
logged, the extraction stays complete, and the book has no node, which reads as "Not
assessed" (§Lifecycle, decision 27). The node is written with plain `putNodeData` (`trigger:
"extract"`; every write appends a version, §Lifecycle) and never through `putExtractionNode`
(`pdf-extraction.ts:161-164`), so it does not enter `manifest.nodes` and verified reuse never
depends on it. `assessedExtraction` is the manifest's `attemptId`. PR 2d emits `step-complete`
without the warning, and PR 4c adds it to the event. The warning is not persisted: `GET
step-status` derives it from the latest node (§Step warnings).
The extraction half of `settings` is taken from the admitted inputs (`admission.inputs`,
`extraction-admission.ts:103-113`), which hold the normalised page range and the effective spread
pairs. The downstream settings the rules need (`editing_language`, the image-filter flags) are
not visible to `extractPDF` today, so `ExtractOptions` gains an `assessmentSettings` field,
filled by both callers through one resolver beside `extractionOptionsFromConfig`
(`extraction-admission.ts:14-25`): the stage runner
(`apps/api/src/services/stage-runner.ts:1174`) and the CLI DAG (`pipeline-dag.ts:317-336`).
It is never added to `ExtractionInputs`, so it cannot change the extraction fingerprint.

**What only the extractor can see** (`ExtractedPage.sourceSignals`, transient like
`fontStats`, filled in `extractPage` (`extract.ts:1004-1137`) and `extractSpreadPage` (1797)):

- **One pixel pass, replacing a decode.** Today every page render, single and spread, goes
  through `renderPageForExtraction` (`extract.ts:945-962`, called at 1016 and from the spread
  path), which returns PNG bytes from one of three paths: `renderPageWithoutRasterWatermark`
  (`raster-watermarks.ts:1911`), `renderPageWithoutWatermarks` (`watermarks.ts:322-328`, a
  wrapper of `renderPageFiltered`, 349-509), or `page.toPixmap(…).asPNG()`. The pixmap is
  never kept, while
  `samplePageEdges` (`pdf-extraction.ts:241` → `packages/pdf/src/png-utils.ts:37-57`) fully decodes that PNG
  again with pngjs on every page just to read two columns × 48 rows. The restructure keeps the
  pixmap, runs `scanPagePixmap` over `getPixels()` at a 4-px step (ink fraction = share of
  samples darker than 240/255; the 48 edge samples computed with the `png-utils.ts:47-55`
  formula verbatim so `detectSpreads` sees bit-identical input and `spread-detection.ts` is
  untouched), encodes the PNG, then `destroy()`s the pixmap explicitly.
  `renderPageForExtraction` returns the pixmap with the cleaned rasters, and
  `renderPageFiltered` hands its pixmap back before `asPNG` (`watermarks.ts:493`) instead of
  bytes. The pixel pass therefore measures the page as extracted, after any watermark removal.
  `samplePageEdges` stays exported: the API still uses it as the fallback for books extracted
  before inline detection (`pages.ts:1392`).
- **Counters at existing sites, zero cost**: `collectGlyphs` (`page-stream-recorder.ts:482-506`)
  returns the `ucs <= 0` count it drops today; the recorder's `ignoreText` callback
  (`page-stream-recorder.ts:289`, a no-op today) counts the render-mode-3 glyphs mupdf still
  returns in `toStructuredText()` (probed 2026-10-29 on mupdf 1.27.0); content-dropping
  failures counted at their warn sites (`extract.ts:2184` image, `3883` figure render, `3928`
  crop) and unapplied orientation transforms separately (`extract.ts:1380`,
  `flip-utils.ts:212`). These warn sites lose nothing and are not counted: the pixel digest
  (`extract.ts:2232`), the watermark-render fallback (`watermarks.ts:495`), and the three
  image-watermark sites from #1106, which keep the original image or render
  (`extract.ts:996`, `raster-watermarks.ts:656` and `1927`). U+FFFD is counted in the text.
  Images cleaned of a stamp replace the originals with new bytes and a new hash
  (`applyCleanedRasters`, `extract.ts:973-1001`), so `duplicate-images` and the ink and
  blank-page checks measure the cleaned output.
- **Occlusion from the recorded ops, pure JS**: the recorder already gives every `fillPath`
  its `seqno`, `bbox`, `color` and composed `alpha`, and `stampRasterPlacementsFromOps`
  stamps each raster's `streamSeqno` (`extract.ts:1372`). For each raster, the opaque
  (`alpha ≥ 0.95`) fills and images painted *after* it, outside its own figure group, each
  box intersected with the op's active clip, are marked on a coverage grid over its bounds
  (§Work budget); ≥ 10 % coverage lands in `signals.occludedRasters`. Text ops carry no colour
  or alpha in the recorder (`page-stream-recorder.ts:254-270`) and are not occluders. The pass
  has a fixed work budget; `shape-flood` only reports the complexity and bounds nothing. Three points the
  sentence above leaves open (decision 36):
  - **Not opaque, whatever its alpha:** a fill inside a blended group (any blend mode but
    Normal), a fill or image that shapes a soft mask or is drawn through one, and a stencil or
    soft-masked image. These let the raster under them show (a drop shadow, a vignette).
  - **The active clip is every clip in force** when the op is drawn, each read as its
    bounding box, and their intersection is what the op can paint. A placed graphic's own
    `/BBox` inside the frame that crops it therefore counts with the frame. A clip that is not
    a rectangle is read as its box, so a fill cropped to a circle counts over the corners of
    that box too.
  - **Each page's ops are read inside that page's own area.** A raster that runs off the page
    is measured on its on-page part. In a spread, what one page paints past its own edge is
    not read over the other page's rasters.
  - **The result is possible occlusion, not proof.** Clips are read as boxes, the covered
    share is counted on the grid, and an image with a colour-key mask (`/Mask [..]`) counts as
    opaque although the keyed colour lets the raster show (mupdf's JS API does not expose the
    key; `hasMask` covers `/SMask` and stencil masks only). A raster can therefore be reported
    while a reader still sees all of it.
- **Dictionary reads, microseconds**: `/Rotate` and MediaBox vs CropBox vs TrimBox from the page
  (`getBounds("MediaBox"|"CropBox"|"TrimBox")`), the `/Annots` count; colour-space class and
  `/ImageMask` / `/SMask` presence for every raster (into `signals.rasters`) by calling
  `classifyImageColorSpace` (`extract.ts:2112-2116`, today only for JPEGs); once per document: `needsPassword()` /
  `hasPermission()` (`openPdfFromBuffer`, `extract.ts:847-854`), `countLayers()` plus the
  `/OCProperties /D /OFF` array, `/AcroForm /XFA` and `/NeedsRendering`, `/Names
  /EmbeddedFiles` and `/Collection` from the catalog, `/MarkInfo /Marked`, `wasRepaired()`,
  the layer names (`getLayerName`) → `source.structure`; `producer` and `creator` →
  `source.producerFamily`.
- **Text-watermark detection always on**: `detectTextWatermarks` (`watermarks.ts:197-246`)
  samples ≤ 16 pages with one extra `page.run` each — the only net cost in this spec (≈ 100–300
  ms per book) — and its signatures are applied only when `remove_watermarks` is on. Learning a
  stamp baked into page images (`detectRasterWatermark`, `extract.ts:347-349`, #1106) is
  **not** made always-on: it costs seconds per book, up to about 45 s on a 300 DPI scan
  (`docs/ARCHITECTURE.md`), which would break G7. With removal off, `watermark-detected`
  therefore sees text-layer stamps only. With removal on, it reports what was removed from the
  debug record the extractor already writes (decision 23). With removal off the signatures are
  applied to nothing and written to no extraction output. The extractor counts, on each page,
  the signatures that match a line of the page, with the test that removal uses to drop such a
  line, and records the count as `signals.textWatermarkSignatures` (0 when none matches). Both
  builders read it from there: `pageInputFromExtractedPage` from the page in memory,
  `pageInputFromStorage` from the signals the latest version recorded, when the page's
  fingerprint allows them. A page without the field, or without signals, lists
  `watermark-detected` with `reason: "no-signals"` (decision 37).
- **Password-required PDFs**: no page can be loaded, so no node can be written.
  `openPdfFromBuffer` throws a typed `PdfPasswordRequiredError`. It surfaces first in
  admission, which counts the pages before anything is written
  (`extraction-admission.ts:172`). Admission maps it to the extraction error code
  `EXTRACTION_PASSWORD_REQUIRED` instead of the generic `EXTRACTION_INPUT_INVALID`
  (`extraction-admission.ts:176-179`), and the CLI pre-check does the same
  (`pipeline-dag.ts:193-195`). The run is refused before a manifest, a step row or a node
  exists. A retry and a replace resolve their inputs through the same admission code before
  they discard anything (SPEC-0003 RAC-22), so the mapping lives in that shared resolver and
  they refuse such a PDF with the same code, leaving the book untouched. That resolver
  reads the PDF before it compares a part's settings with its coordinator's (SPEC-0003,
  reset step 2), so a password-required PDF is reported as such on a part too.
  In the API, admission runs in the worker: `extractPDF` and `reextractPDF` call it
  (`pdf-extraction.ts:55`, `:95`) after the run route has answered
  (`apps/api/src/routes/stages.ts:288-326`), so mapping the error there cannot give an HTTP
  status. The run route therefore makes the check itself, before it creates anything. A new
  `assertSourcePdfNotLocked(pdfPath)`, exported beside the admission, opens the PDF and throws
  `ExtractionAdmissionError("EXTRACTION_PASSWORD_REQUIRED")` for a `PdfPasswordRequiredError`.
  It reports nothing else: every other unreadable input stays with admission. `POST
  /books/:label/stages/run` calls it for a request that starts at Extract and does not name
  `resume`, before the queue check, `prepareSectioningRun`, `makeBeforeRun` and
  `startStageRun`. The error handler already answers an `ExtractionAdmissionError` with 409
  (`apps/api/src/middleware/error-handler.ts:29`). No run is created or queued, no step row is
  written and nothing is cleared. The route's check comes before every other check, so a
  password-required PDF is reported as such at the HTTP boundary whatever else is true of the
  book. The worker's admission stays the authority, and its order is not changed. If the file
  is replaced by a password-required one between the check and the worker, the outcome
  depends on whether the book has an extraction record:
  - **No record (a first extraction).** Admission reaches the page count
    (`extraction-admission.ts:172`) and the run fails with `EXTRACTION_PASSWORD_REQUIRED`.
    No manifest and no node are written.
  - **A readable record (a retry or a replace).** The shared resolver compares the source
    hash with the record before it opens the PDF (`extraction-admission.ts:170-171`), so the
    run fails with `EXTRACTION_SOURCE_CHANGED`, as it does today for any replaced PDF. That
    precedence is kept. This happens before the reset (SPEC-0003, reset step 2), so the run
    makes no extraction write: the existing manifest, pages, images, Extract nodes and
    assessment history stay as they were (AC-31).
  - **A record that cannot be read (a retry).** There is no hash to compare, so the
    resolver reaches the page count and the run fails with `EXTRACTION_PASSWORD_REQUIRED`,
    also before the reset.

  These outcomes exist only for a request that passed the guards in front of the worker,
  and this spec changes none of them. Over HTTP the worker is reached by a first extraction
  or by an action that step status offers and that is bound to the book: a retry for a
  record that is not complete, readable or not, and a replace for a complete record
  (`packages/pipeline/src/extraction-rerun.ts:49`, `:59`). A replace on an unreadable
  record is not offered and is refused as `EXTRACTION_RERUN_STALE`. A run from Extract
  without an `extraction` action on a book that has pages is refused by
  `prepareSectioningRun` with 409 `SECTIONING_REGENERATION_BLOCKED`
  (`packages/pipeline/src/sectioning-lifecycle.ts:35-41`, `:58`). Neither request reaches
  the resolver. The source-hash precedence for an ordinary extraction, with no action, is
  therefore reached only at the pipeline boundary, by a direct `extractPDF` call on a book
  with a complete record. No test loosens a guard to reach the resolver.

  In all three cases the run was accepted and then failed. Admission runs before the
  `extract` step is started (`pdf-extraction.ts:55`, `:95`; `step-start` is emitted later, in
  `extractInitialPDF`, `:168`), so this spec does not require an `extract` step row for that
  run. Studio localises the code with the other admission errors
  (`apps/studio/src/lib/sectioning-error.ts`). `GET /books/:label/source-pdf/info`
  (`books.ts:217`), the earliest place Studio opens the file, calls the same function and
  answers 409 with the same code, where today it answers 500 for every read error
  (decision 29, AC-10).
- **Failure isolation**: since #884 a throw anywhere between the manifest's `extracting` and
  `complete` states marks the extraction `failed`. The whole extraction must then be retried
  (SPEC-0003 RAC-22) or, where no retry is offered, the book created again.
  Every signal pass in this list therefore catches its own errors. A failed pass gives
  `sourceSignals: null` for that page, which the rules read as `no-signals` (§Work budget), and
  extraction continues. None of these passes changes what extraction persists (pages, images,
  text, debug), so `EXTRACTION_CONTRACT_VERSION` stays 1 (decision 28, AC-38).

### Work budget

The page's op count is unbounded: `shape-flood` reports a page above 1,500 shapes or 60
rasters, as information, but caps nothing. A pass that compares rasters with ops or with each other can therefore grow as
rasters × ops. Each such pass gets a fixed budget, and an exceeded budget is reported, never
silently read as "no findings".

- **Occlusion (`packages/pdf`, PR 3b).** Occluders (opaque fills and images) are sorted once by
  `seqno`. For each raster, only occluders painted after it whose clipped bbox intersects its
  bounds are visited. Coverage is marked on a fixed 32 × 32 grid over the raster's clipped
  bounds instead of an exact union, so one occluder costs at most 1,024 cell marks. A raster
  stops early once its grid reaches the 10 % threshold. Candidate rasters are taken largest
  first; a candidate is a raster that has an opaque op painted after it over its clipped
  bounds, and a raster nothing is painted over costs only its intersection tests (decision 36). Per-page budget: at most 60 candidate rasters, 200,000 raster–occluder intersection
  tests and 2,000,000 cell marks. These are starting values, frozen by AC-29. When any limit is
  hit, the pass stops for that page and records `signals.truncated: ["raster-occluded"]`.
- **Pairwise geometry rules (`packages/pipeline`, PR 2b).** `raster-overlay-split`,
  `raster-tiles` and `figure-render-holes` compare rasters pairwise. Above 200 rasters on a page
  (19,900 pairs), they are skipped for that page.
- **Reporting.** Every skipped or truncated evaluation lands in `summary.incomplete` as
  `{ kind, reason: "budget", pageIds }`, and the page rollup lists the kind as unevaluated. The
  panel shows "Not fully assessed on N pages" with the kinds, and `extract-report` prints the
  same line. Readiness is graded from the findings that were evaluated, and the panel always
  shows the incomplete line next to the grade, so `ready` with an incomplete line never reads
  as a clean bill.
- **Coverage on every compact surface.** `summary.coverage` is `"partial"` exactly when
  `incomplete` is nonempty, whatever the reason (`budget` or `no-signals`), and
  `summary.incompletePages` counts the distinct pages. It is independent of severity: a book
  with zero warnings and criticals can be partial. Each surface that summarizes the
  assessment carries it, so the panel's qualification is never lost:
  - the `extract` pill is amber when coverage is partial, even with no findings. The
    `source-assessment` step warning carries `incompletePages`, and the popover adds "Not fully
    assessed on N pages" (§Step warnings);
  - the StageSidebar Extract badge keeps counting warnings and criticals, adds a partial marker
    and gets the tooltip "Not fully assessed on N pages";
  - page cards list a page's `unevaluated` kinds in their tooltip;
  - `BookSummary.sourceReadiness` carries `{ readiness, coverage }`, not the grade alone;
  - `extract-report` prints the line, and `--json` carries `summary.coverage` (§CLI).

  This stays advisory: nothing is blocked. A pre-spec book stays partial after a Reassess
  (`no-signals` on every page) until it is extracted again: by Replace while the book holds
  only Extract output, and as a new book otherwise (decision 33). That is what the amber pill
  then says.
- **Missing input on a fresh extraction.** The same rule applies to an `extract` write
  (decision 20). PR 2d writes the node before the `packages/pdf` PRs supply `signals` and
  `source.structure`. An extraction in that window records every signal-fed kind per page,
  and every document kind book-scoped, with `reason: "no-signals"`, just as a Reassess of a
  pre-spec book does. It never drops them. So a build that contains PR 2d without PRs 3a and
  3b would show every new book as partial. **PR 2d therefore ships in the same release as PRs
  3a and 3b**: they may merge to develop in the rollout order, but no release is cut between
  them. PR 3c's document reads (permissions and `source.structure`) are book-scoped
  `no-signals` until it lands, as is `watermark-detected` on every page of a book extracted
  with removal off, and the same release rule covers it unless it lands first.

### Cost

Per 1200 × 1680 render (a letter page at 2×):

| Signal | Cost | Net effect |
|---|---|---|
| Ink + edge samples from the pixmap view (1/16 of the pixels) | ≈ 1–3 ms | Replaces the pngjs decode in `samplePageEdges` (≈ 30–80 ms) → **−30 to −75 ms per page** in single-page mode |
| Explicit `pixmap.destroy()` | 0 | Less WASM heap pressure (today the pixmap waits for the finalizer) |
| Unmapped-glyph and failure counters | 0 (existing callbacks and catches) | — |
| U+FFFD / script histogram; all geometry rules | < 1 ms per page, pure JS | — |
| `/Rotate`, boxes, colour space, permissions | µs | — |
| `detectTextWatermarks` with removal off | ≈ 100–300 ms **per book** (≤ 16 `page.run`) | The only net cost; < 1 % of a 40-page extract. Image-watermark learning is not added (decision 23) |
| Node write | ≈ 5 ms per book; ≤ ≈ 100 KB at 300 pages (`extraction-debug` is already 298 KB on cuaderno4) | — |

Expected: net negative on single-page books, ≈ neutral in spread mode (no edge sampling
there today; `stitchPngsHorizontally` keeps its own decode, listed under O5).

### Relationship to existing signals

- `ExtractionWarning` / `text-layer-missing` stays as the after-Sectioning *confirmation*.
  The panel's `text-layer-empty` row adds "confirmed by Sectioning: N pages" from the
  existing `PageSummary.extractionWarning`. The `StageSidebar` boolean `hasNoTextLayer`
  becomes a count fed by both.
- `extraction-debug` stays the engineer-facing raw record; evidence refs (`imageId`,
  `groupIndex`) are the join key into its `groups[]` so `/debug/*` can explain any finding.
- The `extract` step's note is a typed step warning (§Step warnings), not text that Studio
  matches on a prefix.
- `extract-report` (PR 0) defines the `textProfile` thresholds and `MIN_TEXT_LAYER_CHARS`; PR 1
  moves them to `@adt/types` and PR 6 makes the report read the node instead of recomputing.

### Lifecycle

The extraction inventory is what extraction wrote: the pages, the images with
`source IN ('page', 'extract')`, positioned text and extraction debug. It is immutable once
extracted. It is what the extraction manifest (`extraction.json`, #884) inventories and what
verified reuse checks. The `images` table is not the inventory by itself: Extract now adds crops and
uploads to a page after extraction (#1104, `images.source` `crop`/`upload`), and segmentation
and translation add rows too (`packages/storage/src/db.ts:50`). The assessment is **derived from** that inventory and is **not part of it**: it
references pages and images by id, the manifest never lists it, and writing a new assessment
never invalidates reuse. It is listed in `EXTRA_STAGE_OUTPUT_NODES.extract` only so Studio
and the cache registry treat it as an Extract output.

Every write appends a version with `putNodeData`; no version is ever overwritten, and the
latest version is the current assessment. Each version records `rulesVersion` (`SOURCE_RULES_VERSION`, exported beside
`SOURCE_THRESHOLDS` and bumped by any rule, threshold or recommendation change), `trigger`, and
`assessedExtraction` (the extraction manifest's `attemptId`, or null for a book without a
manifest).

| Situation | What is written | What the user sees |
|---|---|---|
| Initial extraction | the extract step writes a version (`trigger: "extract"`) after all pages and images are persisted | the assessment |
| Verified reuse of an unchanged extraction (a direct `extractPDF` call, #884's admission) | nothing: reuse writes no extraction entity and no history | the existing latest version, unchanged |
| A book extracted before this spec (no node) | nothing automatically; no backfill | API `{ version: null, assessment: null, freshness: null }`; the panel says "Not assessed" and offers Reassess; no badges, no pill warning |
| `rulesVersion` older than `SOURCE_RULES_VERSION` | nothing automatically | the assessment, marked "Assessed with older rules", with Reassess |
| Spreads re-apply (`pages.ts:1407-1529`), an in-place operation on develop | a version with `trigger: "spreads-reapply"` (§API) | the new assessment |
| The pages in storage are not the pages the latest version assessed: the spreads re-apply changed pages and its append failed, or the route stopped half way, or an older app changed the pages | nothing automatically; no version is removed or rewritten | "The pages changed after this assessment", with Reassess. No grade, count, finding, page badge or derived pill count is shown as current (below, decision 35) |
| An image is added to a page, recropped, segmented, or replaced by an accepted figure cleanup (#1104, SPEC-0020) | nothing: these images are not in the inventory (decision 22) | the existing assessment. A finding may already be fixed (for example a `raster-overlay-split` pair replaced by a cleaned crop); the finding stays, because it describes the source |
| A book whose working source is not a PDF (`BookSummary.sourceKind` or `workingSource` is not `pdf`, an imported ADT bundle, #803) | nothing, and Reassess is refused with 409 (decision 21) | no Source quality panel, badge or pill warning. Extract is already locked for these books (`stages.ts:252-261`) |
| A downstream setting the rules read changes | a version with `trigger: "settings-change"` (§Snapshot and current settings) | the new assessment |
| Reassess | a version with `trigger: "reassess"`, built from storage | the new assessment |
| An attempted extraction rerun that names no Extract re-run action, or on a book that is not Extract-only | nothing: the API refuses it before anything is cleared; the CLI and a direct call go through admission, which gives a verified reuse (row above) or a rejection before mutation (below) | the existing versions, unchanged |
| Resume of an unfinished Extract stage (SPEC-0003 RAC-21) | nothing by the extraction, which does not run again. If the resumed `metadata` step changes the effective editing language, it appends a `metadata` version (§Snapshot and current settings) | the existing versions. A book that had no node stays "Not assessed" with Reassess |
| Retry of a failed extraction or Replace of a complete one (SPEC-0003 RAC-22, RAC-23) | the reset deletes every version together with the pages, the images and the other Extract-owned nodes. When the new attempt completes, it writes a first version (`trigger: "extract"`, `assessedExtraction`: the new `attemptId`) | the new assessment. The earlier versions described pages and images that no longer exist, and they are not kept (decision 32) |
| An extraction that failed or was interrupted (manifest `failed` or `extracting`) | nothing: the node is written only after a complete extraction, and every later trigger is refused (below) | no assessment. The extraction is retried when step status offers Retry (SPEC-0003 RAC-22); otherwise the book is created again |
| A book assembled from parts (`part-service.ts`) | nothing: the merge copies the pages and their per-page nodes, not the parts' assessments, and writes no manifest | "Not assessed" with Reassess. A Reassess has no signals, so coverage stays partial, and `assessedExtraction` is null |

**What the history guarantee requires.** Versions survive only while nothing clears the
node. Two operations clear it, and both remove the extraction it describes. The first is
`clearExtractedData`, which deletes every `source-assessment` version together with the pages
(`clearExtractedRows`, `book-storage.ts:736-750`). Its only caller is the API's
`makeBeforeRun` (`apps/api/src/routes/stages.ts:183-185`), which reaches it only for a book
without pages (below). The second is the reset of an Extract retry or replace (SPEC-0003
RAC-22 and RAC-23), which deletes every Extract-owned node. The node is one of them, because
it is listed in `EXTRA_STAGE_OUTPUT_NODES.extract`, and for the same reason the Extract-only
check counts it as Extract output and not as downstream work. That deletion is the one
exception to entity versioning SPEC-0003 recorded for Extract's own nodes (ADR 025,
invariant 10): confirmed, bound to the content the user saw, and limited to an Extract-only
book. In one respect the node is not treated like the other Extract-owned nodes: it is left
out of the content token that binds a retry or a replace (decision 34). `readExtractContentToken`
(`packages/storage/src/extract-only.ts`, from #1216) hashes the versions of the Extract-owned
nodes, and PR 1, which registers the node, excludes it there. `extractPDF` no longer clears
anything. Since #884 it runs the extraction admission itself (`prepareExtractionAdmission`,
`extraction-admission.ts:27-29`; its body is the resolver a reset shares, `resolveExtraction`,
`extraction-admission.ts:164-180`), under the writer lease and before it writes. An identical,
intact extraction is a verified reuse that returns without writing. Every other occupied book
is rejected with a typed `ExtractionAdmissionError`: a changed source or changed inputs, an
incomplete or damaged extraction, or `EXTRACTION_LEGACY` for a book that has rows but no
manifest. A direct call therefore cannot bypass it. The CLI runs the same admission before it
opens the book (`pipeline-dag.ts:197-210`) and turns a reuse into `UNSAFE_RESUME_UNAVAILABLE`.
That is the common boundary this spec required, so no interim guard is added (decision 25).

The API needs no change for this. Before `makeBeforeRun` clears anything it calls
`prepareSectioningRun` (`packages/pipeline/src/sectioning-lifecycle.ts:46-63`), which refuses
every run from Extract on a book that has a page (409 `SECTIONING_REGENERATION_BLOCKED`) or
an incomplete extraction (409 `EXTRACTION_INCOMPLETE`). The later 409
`UNSAFE_RESUME_UNAVAILABLE` in `makeBeforeRun` (`stages.ts:160-164`) is therefore never
reached, and `clearExtractedData` runs only on a book without pages. The writers keep a book
without pages free of versions. Reassess, the settings-change hooks, the spreads re-apply
version and `assess-source` write only when the book has at least one page and its
extraction is readable (`assertExtractionReadable`, `extraction-manifest.ts:268-271`: no
manifest, or a `complete` one). Otherwise the explicit triggers refuse with 409
`EXTRACTION_INCOMPLETE`, and the hooks do nothing. A node therefore implies pages.

With the Extract re-run amendment, a run from Extract that carries the `extraction` field is
admitted only for an Extract-only book and only for the action and `attemptId` that step
status reported, and a retry or a replace only with the content token reported with them
(otherwise 409 `EXTRACTION_RERUN_STALE`, or today's refusal for a book that
is not Extract-only). No assessment write changes that token (decision 34). A resume then
runs only the unfinished Extract steps, and a retry or a
replace resets the book as described above, unless its inputs are refused first: a missing or
changed PDF, an invalid page window, a password-required PDF, or a part whose extraction
settings no longer match its coordinator (`EXTRACTION_PART_SETTINGS_CHANGED`). An app older than v0.9.0-beta.2 has no guard and
can still clear the node, which a newer app cannot detect afterwards. AC-31 covers each entry
point and each action.

**Reassess** builds the input with `pageInputFromStorage` and appends a version. It reuses a
page's `signals` from the latest version only when that version recorded the same
fingerprint for that page id as storage holds now (`reusableSignals`, below). A book that
has no node, a page whose fingerprint changed or that the latest version did not assess, and
a page whose `signals` are null are assessed without the signal-fed kinds, which land in
`summary.incomplete` with `reason: "no-signals"`. It re-extracts nothing and calls no
provider. Surfaces: `POST /books/:label/source-assessment/reassess` (a Reassess button on the
panel) and a new `pnpm pipeline assess-source <books-dir> --label <label>` subcommand.
`extract-report` stays read-only, as PR 0 promises. Reassess is refused with 409 for a book
whose working source is not a PDF (decision 21), and for a book without pages or with an
incomplete extraction (above).

**Writers.** Develop already has one per-book writer lease, `withBookWriter`
(`packages/storage/src/book-writer.ts:514`). Stage runs, tasks and the CLI DAG take it, and
`bookWriterMiddleware` (`apps/api/src/middleware/book-writer.ts`) takes it for every non-GET
`/books/:label` route. Every write of this node runs inside it:
- the `extract` write, inside the stage run or the CLI DAG;
- Reassess, through the route, and `assess-source`, which takes it itself and first recovers
  a pending sectioning transition, as `runFullPipeline` does (`pipeline-dag.ts:200`);
- the `settings-change` hook, inside `PUT config`, `PUT metadata` and the `metadata` step's
  stage run;
- the `spreads-reapply` version, inside the same lease, where the middleware's per-book
  queue serialises spread applies (`spreadApplies`,
  `apps/api/src/middleware/book-writer.ts:42-56`), after the splice and its
  `withSourceGenerationTracking` writes. The route is not atomic, so the append is
  best-effort: a failure is logged and does not change the route's answer. Nothing has to be
  recorded at that moment for the failure to be visible afterwards, because readers detect
  it from the pages themselves (below).

So no assessment write races an extraction or another assessment. The extraction admission
runs under the same lease.

**Pages changed after the assessment (decision 35).** The spreads route commits its page
changes one by one (`pages.ts:1467-1487` adds the new pages, `pages.ts:1519-1521` deletes the
old ones), and the append comes last. Two failures therefore leave a latest version that
describes pages the book no longer has: the append fails after a complete splice, or the
route stops half way, with some pages added or deleted, and never reaches the append.
`assessedExtraction` cannot show this, because the route does not update the manifest and
the `attemptId` stays the same. "Assessed with different settings" cannot either, because it
compares downstream settings. A flag written when the failure happens would not be reliable:
the failing process may be the one that would write it.

The state is therefore derived on read, from data the book already holds:

- **What is compared.** Each `SourcePageRollup` records `evidenceHash`, a fingerprint of
  what extraction stored for the page when the version was written. It is the hash of these
  values, in this order:
  1. the page row: `page_number` and `text`;
  2. the page's `images` rows with `source IN ('page', 'extract')`, ordered by `image_id`:
     `image_id`, `source`, `hash`, `width`, `height`, `render_method` and the four bounds.
     The page render (`<pageId>_page`) is one of these rows, so a changed render changes the
     fingerprint;
  3. the data of the page's `positioned-text` version and of its `extraction-debug` version,
     the versions `pageInputFromStorage` reads, or a marker for a node the page does not
     have. The data is hashed as the text storage holds, without parsing it (OQ11).
     Extraction writes one key order, so equal data is equal text; the same data stored in
     another key order reads as `"pages-changed"`.

  These are the stored inputs `pageInputFromStorage` builds a page from, and nothing else.
  Left out, as AC-34 requires: image rows with any other source (crops, segments, uploads,
  translated images), every classification node (`image-filtering`, `image-meaningfulness`
  and the later passes), and the node's own `signals`. Only extraction and the spreads route
  write the included rows and nodes (`pdf-extraction.ts:221-233`, `pages.ts:1469-1472`); no
  later step updates them. One function, `pageEvidenceHashes(storage)` in
  `packages/pipeline`, computes the fingerprints for writers and readers alike. The pure
  function `sourceAssessmentFreshness(latest.pages, storagePages)` returns `"current"` when
  the version's pairs of page id and fingerprint equal the pairs in storage, as sets, and
  `"pages-changed"` otherwise. A page added, a page removed and a page with another
  fingerprint under the same id all give `"pages-changed"`.
- **Why not the render hash alone.** The spreads route gives a merged pair a new page id
  (`pg004005`), so most changes show in the ids alone. Un-applying a spread brings the pages
  back under their old ids, and they are extracted again with the settings saved at that
  time. The page render is produced and hashed before figure grouping and before the covered
  rasters are filtered out (`packages/pdf/src/extract.ts:1016-1076`), so the same render can
  come with another image inventory, other figure geometry and another debug record, for
  example after `figure_extraction_mode` was saved without an extraction. An equal render
  hash therefore does not show that the assessed evidence is still there, and the
  fingerprint covers every stored input instead. The same holds for `signals`: `rasters` and
  `occludedRasters` name image ids, so they depend on the inventory and not only on the PDF
  page. The rule for reuse is the conservative one: any change of the fingerprint drops the
  page's `signals`. No signal is tracked against the part of the evidence it depends on.
  Nothing is lost by this, because such a page was extracted again and its signals were
  produced, and lost, in that request.
- **Same settings, same page.** A page extracted again with unchanged settings is expected
  to store the same rows and so to keep its fingerprint. This spec does not depend on that.
  Where two extractions of one page differ in any stored input, the version reads as
  `"pages-changed"`, which is the accurate answer.
- **What readers do.** Every surface reads the state through that one function, so they
  agree. When it is `"pages-changed"`:
  - `GET source-assessment` still returns the version and the node, with `freshness:
    "pages-changed"`, so the history stays inspectable;
  - `GET step-status` does not append the derived `source-assessment` warning with its
    counts. It appends `{ kind: "source-assessment-outdated" }` instead, so the `extract`
    pill is amber and its popover says "The pages changed after the source assessment.
    Reassess to update it" (§Step warnings);
  - `PageSummary.sourceFindings` and `PageDetail`'s findings are absent, as for a book with
    no node, so no page badge and no evidence link points at a page or an image that may be
    gone;
  - `BookSummary.sourceReadiness` is absent;
  - the panel shows "The pages changed after this assessment" with the date of that
    version and Reassess, and renders no grade, counts or finding rows. The sidebar shows no
    count, and a marker with the same sentence as its tooltip;
  - `extract-report` prints the same sentence with the `assess-source` command, falls back
    to the recomputed profile as for a pre-spec book, and does not take its exit code from
    that version. `--json` carries `freshness`.
- **How it is repaired.** Reassess and `assess-source` append a version built from storage.
  So does every other writer that builds from storage: the next successful spreads
  re-apply, and a settings-change hook, which also appends when the latest version is
  `"pages-changed"`. All of them use `reusableSignals(latest, storage)`: a page keeps its
  `signals` only when its fingerprint is unchanged, the spreads route adds the fresh signals
  of the pages it extracted in that request, and every other page gets `signals: null`,
  which reads as `no-signals` (decision 20). A repaired book may therefore be partially
  assessed. That is accurate: the signals of a re-extracted page were lost with the failed
  request, and only an extraction can produce them again.
- **History.** No version is deleted, rewritten or marked. The out-of-date version stays in
  the node's history exactly as it was written, and the new version follows it.
- **The round trip.** Pages `pg004` and `pg005` are assessed, merged with a failed append,
  `figure_extraction_mode` is saved without an extraction and without a successful append,
  and the spread is un-applied with another failed append. The assessed version is still the
  latest one. The page ids and the render hashes are its own again, and the extracted images
  are not. The fingerprints differ, so every reader
  reports `"pages-changed"`, the old version stays in the history, and a Reassess gives both
  pages `signals: null` (AC-43 (g)). The extraction manifest and the spreads route are not
  changed for this: the comparison uses the rows the book already holds.
- **Cost.** A read no longer costs one query and a set comparison. It reads each page's
  row, its extraction-written image rows and its two nodes, and hashes them, so the cost
  grows with the stored size of `positioned-text` and `extraction-debug`. A prototype of the
  read (plain SQL and SHA-256 on copies of 11 local books, 1,404 pages, 2026-12-07, one
  machine, warm file cache) took 0.06 to 0.18 ms per page: 8 ms for qa784 (100 pages) and
  56 ms for a 364-page text book, where the render-hash query took under 0.5 ms. Computed
  once after a fresh extraction, it was 0.02 to 0.04 % of the extraction time (1.3 ms of
  3.6 s on raven, 11 ms of 48 s on qa784, 69 ms of 195 s on the 364-page book), far inside
  AC-18's bound. `GET step-status` already makes a read of this kind for an Extract-only
  book, the content token over every Extract node
  (`packages/storage/src/extract-only.ts:159-169`), which took about twice as long on the
  same books, and skips it while a run is active
  (`packages/pipeline/src/extraction-rerun.ts:87-89`). The books list is the surface where
  it adds up: 170 ms for those 11 books together. PR 4a repeats the measurement through the
  API for `GET source-assessment`, `GET step-status` and the books list (OQ11). If a surface
  cannot afford it, that surface may compute it less often or drop its field, as
  `BookSummary.sourceReadiness` already may (OQ5, #996). No surface may compare less than
  the fingerprint and call the result current. The read calls no provider.

  Measured in PR 4a (OQ11, 2026-12-09, copies of 11 local books, 1,791 pages). Written
  with the storage's per-page reads (three queries per page, a parse of both nodes and a
  hash of their canonical form), the read cost 0.8 to 1.4 ms per page, ten times the
  prototype: 366 to 427 ms for a 364-page book, and 2.9 s instead of 0.3 s for the books
  list. `pageEvidenceHashes` therefore reads the whole book in four reads (the page rows,
  the extraction-written image rows, and each of the two nodes' current rows) and hashes
  the nodes' stored text: 0.15 to 0.2 ms per page, 15 ms for qa784 and 67 ms for the
  364-page book. The API also remembers the result of the comparison per state of the
  book's database (`bookStateKey`, the key of the Storyboard read model), so a surface
  compares once after a write to the book. The books list never compares: it serves
  `sourceReadiness` from a remembered comparison and leaves the field out until one exists.

No released app writes this node, so `evidenceHash` is required from the first version and
`schemaVersion` stays 1.

### Snapshot and current settings

The rules read two kinds of settings, recorded in the node's `settings`:

- **Extraction inputs**: `figure_extraction_mode`, `remove_watermarks`, spread mode and pairs,
  page range. They produced the inventory, so the snapshot stays true for the life of the
  extraction. Saving a different value without running Extract does not change it: the
  snapshot still describes the extraction the pages came from. Changing one for real means
  extracting again, by a Replace while the book holds only Extract output (SPEC-0003 RAC-23),
  which writes a new assessment, and as a new book otherwise (SPEC-0010). For a `setting`
  recommendation that names `figure_extraction_mode` or `remove_watermarks`, the panel says
  which of these applies (decision 33). The spreads re-apply route is the one in-place operation on them
  today; how SPEC-0010 classifies it is SPEC-0010's decision, and this spec only appends a
  version when it runs. The route does not update the extraction manifest, so a later
  admission rejects the book as changed. The assessment history is kept either way.
- **Downstream settings**: `editing_language` (`script-mismatch`) and
  `image_filters.segmentation` (the `whole-page-figure` recommendation). They change in place
  on an existing book and do not touch the extraction. When `PUT /books/:label/config`
  (`apps/api/src/routes/books.ts:520`) changes either one on a book that has a node, the route
  appends a reassessed version (`trigger: "settings-change"`). Every Studio save goes through
  that route, including the Save without a run that the Extract re-run work adds to the
  Extract settings (SPEC-0003 RAC-24), so no save path needs a hook of its own. "Save &
  Re-run" saves through it too, after Studio has checked that the re-run is still offered,
  and sends the run request next. The version the hook appends in between does not change
  the content token (decision 34), so it cannot make that request stale; if the run is a
  Replace, the reset deletes the version with the others and the new attempt assesses with
  the saved settings. The effective `editing_language`
  falls back to the book's `language_code` when the config sets none (`books.ts:617-619`), so
  `PUT /books/:label/metadata` (`books.ts:566`) runs the same hook when it changes the
  effective editing language. This is pure and takes milliseconds. A downstream setting change is never treated as a changed extraction input,
  and it never triggers SPEC-0010's new-book rule. A `setting` recommendation that names one
  of them is therefore applied by saving it, on any book: Extract-only, with Sectioning or
  later output, or a part. The panel never answers it with Replace, with the book a part was
  split from or with a new book (decision 33). On a part, `editing_language` is not in the
  identity that must match the book it was split from (`EXTRACTION_CONFIG_KEYS`,
  `packages/types/src/fingerprint.ts:39-46`). It is one of the differences the merge asks the
  user to accept (`semanticsMatch`). Saving `image_filters.segmentation` changes the
  assessment's recommendation and nothing else: the images already extracted are not
  segmented by the save, and this spec adds no way to run the image passes again on their
  own.

The hooks run after the configuration or metadata write has returned, never inside it:
`updateBookConfig` (`apps/api/src/services/book-service.ts:502-533`) writes a file or a
sectioning transition journal, not a database row. A hook compares the latest node's
`settings` with the new effective values and appends a version when they differ, so it also
repairs an earlier miss. It appends as well when the latest version is out of date because
the pages changed (§Lifecycle, decision 35), since the version it writes is built from
storage. The hooks are best-effort. A failure is logged and never fails or
rolls back the save, and the panel's "Assessed with different settings" state covers it. They
do nothing for a book without a database, a node, a PDF working source or a readable
extraction, so they never create rows in a book that has not been extracted.

The `metadata` step is a third trigger (decision 31). When Extract runs, the effective editing
language is usually unknown: extraction sets no `language_code`, and the wizard stores an
editing language only when the user chose one. The `metadata` step then sets the book
language. When that step changes the effective editing language of a book that has a node,
its runner (the API stage runner and the CLI DAG) runs the same hook, with its own trigger
(`trigger: "metadata"`): the user changed no setting. `script-mismatch` is then evaluated against the real language, and the
panel does not open on "Assessed with different settings" (AC-40).

The panel header reads "Assessed <date> · <trigger>". If the node's `settings` disagree with
the book's current downstream settings (changed by a path that does not run the hook, for
example an older app or a CLI override), the panel says "Assessed with different settings"
and offers Reassess. It does not show stale advice as current.

### Step warnings

A step that completes but leaves something for the user to check carries **typed warnings**.
On develop the only such channel is free text: `"Completed — N page(s) skipped"`, persisted in
`step_runs.message` and never shown for a finished step. #1013 first surfaced that text in
Studio. Two problems follow: it is server English, so every non-English locale sees it
untranslated, and Studio detects a warning by matching the `"Completed —"` prefix, a literal
copied in three places. The fix is the pattern `packaging-warning.ts` already uses:
warnings are data, and Studio owns the wording.

New `packages/types/src/step-warning.ts`, exported from the index:

```ts
export const StepWarning = z.discriminatedUnion("kind", [
  // A page-processing step finished after the user chose to skip pages that failed.
  // `pageIds` names the skipped pages in page order; absent for a skip adapted from an older app's message.
  z.object({ kind: z.literal("pages-skipped"), count: z.number().int().positive(), pageIds: z.array(z.string()).optional() }),
  // Image Segmentation or Image Cropping: the model call failed for these pages, which kept
  // their extracted images (#1012). `error` is one line, at most 120 code points.
  z.object({
    kind: z.literal("pages-unchanged"),
    pages: z.array(z.object({ pageId: z.string(), error: z.string() })).min(1),
  }),
  // Book Summary: the model call failed and no summary was stored (#1014, PR #1015).
  z.object({ kind: z.literal("summary-missing"), error: z.string() }),
  // Page Sectioning: these input pages could not be read, so they were not sectioned (#884).
  // `pageIds` holds at most 20 ids in page order; `total` counts every unreadable page.
  z.object({ kind: z.literal("sectioning-unreadable"), pageIds: z.array(z.string()).max(20), total: z.number().int().positive() }),
  // Extract: the source assessment found warnings or criticals, or could not evaluate every
  // check (this spec, PR 2c). Derived from
  // the latest source-assessment node on read; never written to step_runs.
  // Present when warnings or criticals exist or coverage is partial; incompletePages > 0 marks partial coverage.
  z.object({ kind: z.literal("source-assessment"), warning: z.number().int(), critical: z.number().int(), incompletePages: z.number().int() }),
  // Extract: the book's pages are no longer the pages the latest source assessment describes
  // (decision 35). Derived on read in place of `source-assessment`; never written to step_runs.
  z.object({ kind: z.literal("source-assessment-outdated") }),
])
// Read model only, never written: elements of a stored array that this app cannot parse
// (a kind from a newer app, or a malformed element).
export const UnrecognizedStepWarning = z.object({ kind: z.literal("unrecognized"), count: z.number().int().positive() })
export const StepWarningView = z.union([StepWarning, UnrecognizedStepWarning])
// What step_runs.warnings holds: the warnings stamped with the completion they belong to.
// `items` is the warning evidence; `legacyParts` is provenance only (decision 24): the number of
// parts of an assembled book whose completion was legacy, so their warnings may be incomplete.
export const StoredStepWarnings = z.object({
  completedAt: z.string(),
  items: z.array(z.unknown()),
  legacyParts: z.number().int().positive().optional(),
})
```

Adding a kind is a change to this contract and goes through this spec.

- **Event.** `step-complete` in `ProgressEvent` (`packages/types/src/progress.ts`) gains
  `warnings?: StepWarning[]`. `message` stays, and for a step with warnings it is their English
  rendering, `formatStepWarnings(warnings)` in `packages/pipeline`. That rendering never
  equals either frozen legacy literal (below). For example, a skip reads "Completed with 3
  page(s) skipped.", and unreadable sectioning input reads "Completed with unreadable
  sectioning input. SECTIONING_INPUT_UNREADABLE: pg004, pg007; total=2", which contains the
  released text and does not match the anchored pattern. So only text an older app wrote can
  be adapted. The CLI, the server log
  and an older Studio read only `message`. The `message` written to `step_runs` renders the
  persisted warnings only. The derived `source-assessment` warning appears in the event's
  `message` but is never written, so no persisted text carries a count that a later version
  could make stale.
- **Storage.** `step_runs` gains `warnings TEXT`, holding a `StoredStepWarnings` envelope.
  `markStepCompleted(step, message?, warnings?)` writes `completed_at` and the envelope in the
  same statement, with `envelope.completedAt` equal to that `completed_at`. It always writes
  an envelope, with `items: []` for a clean completion, so this app's clean completion is
  recorded evidence rather than an absence. It also always sets `message`, to NULL for a clean
  completion: develop's `markStepCompleted` without a message keeps the previous one
  (`book-storage.ts:520-534`), and steps that routes complete directly, without a start, would
  otherwise carry a stale message forward. The part merge (`part-service.ts:907-915`), which today
  copies only `status`, copies `completed_at`, `message` and the envelope together from the
  part row, so a recorded part stays recorded in the assembled book. When parts disagree, it
  writes a fresh `completed_at` with an envelope stamped to it. The envelope keeps the warning
  evidence apart from its provenance (decision 24). Its `items` hold every part's warnings as
  the reader would return them: a recorded part's items, and a legacy part's adapted warnings
  (the skip literal gives `pages-skipped` without `pageIds`, the unreadable-input literal
  gives `sectioning-unreadable`; any other legacy message gives none). Its `legacyParts` counts the parts that read as legacy, and is absent when there are
  none. `message` is `formatStepWarnings(items)`. A legacy part therefore neither discards a
  recorded part's warnings nor lets the merged row pass as fully recorded. This app's
  `markStepStarted`, `markStepSkipped` and `recordStepError` also clear the column. Every one
  of these writes goes through `telemetryRun` (`book-storage.ts:80-86`), like develop's step
  writers, so a step event does not change the book's content identity. An older
  app does not know the column, so its writes leave the envelope in place. The stamp is what
  keeps such an envelope from being read as current: an older start sets `completed_at = NULL`,
  an older complete or skip writes a new timestamp, and an older error sets `status = 'error'`.
  For a done step the reader tells two cases apart:
  - **Recorded**: `envelope.completedAt` equals the row's `completed_at`. The warnings are the
    envelope's items. When `legacyParts` is set, the step reads as `"mixed"`: the typed
    warnings are current, and Studio adds "N part(s) of this book were completed by an older
    version of ADT Studio; they may not have recorded every warning" to the popover. N is the
    envelope's `legacyParts`, which the API returns in `stepWarningLegacyParts` (API, below).
    Like the legacy line, that disclosure does not turn the pill amber; the typed warnings
    do.
  - **Legacy completion**: there is no envelope, or its stamp does not match. The step was
    last completed by an app that does not write the column, so there is no current
    structured evidence. A stale envelope is never revived. A bounded adapter reads the two
    warning-bearing outcomes that released writers record on a done row, and nothing else:
    - the skip message from `skipMessage` (`apps/api/src/services/stage-runner.ts:385-391`).
      A `message` that matches exactly `^Completed — ([1-9]\d*) page\(s\) skipped$` reads as
      `{ kind: "pages-skipped", count }`;
    - the unreadable-input message that v0.11.0 writes for `page-sectioning` (below). On a
      `page-sectioning` row, a `message` that matches exactly
      `^SECTIONING_INPUT_UNREADABLE: (.+); total=([1-9]\d*)$` reads as `{ kind:
      "sectioning-unreadable", pageIds, total }`. The ids are the first group split on `", "`.
      The match holds only for 1 to 20 ids, none of them empty or containing a comma, a
      semicolon or whitespace, and a total that is at least the number of ids. On any other
      step, or when one of these conditions fails, the message adapts to nothing.

    The adapter is frozen to these two literals and gains no further pattern: newer outcomes
    are typed from the start, and this is a compatibility reading of two released strings, not
    a message parser. Any other message gives no warnings, and the step is marked as a legacy
    completion (`stepWarningSources`, §API). Studio shows "Completed by an older version of
    ADT Studio; it may not have recorded every warning" in the popover. Among a legacy
    completion's stored outcomes, only these two adapt and turn the pill amber. A legacy
    `extract` step still gets the derived `source-assessment` warning, which comes from the
    node, not from `step_runs` (§API). Every step of a pre-spec book is a legacy completion
    until it is rerun. The `extract` step of an existing book runs again only through a retry
    or a replace (§Lifecycle), and a resume skips it because it is done. So a pre-spec book's
    `extract` step keeps the legacy line until the book is replaced. That is accurate,
    because an older app completed it, and the line sits in the popover only: it does not
    turn the pill amber.

  A step that is not `done` returns no warnings. New books get the column from `SCHEMA_SQL`. An existing book gains it when this
  app opens it (`initSchema` also runs for reads, and the change follows #884's
  `initHistoryEvidence`, `packages/storage/src/history-schema.ts:85-107`), through `ALTER TABLE step_runs ADD COLUMN warnings TEXT` when
  `PRAGMA table_info` lacks it, **without bumping `SCHEMA_VERSION`**. A bump would make every
  older app refuse the book ("Schema version mismatch", `db.ts`). An older app names its
  columns explicitly, so it reads and writes the book unchanged and ignores the column.
  `getStepRuns` parses the envelope, then each element of `items` on its own with
  `StepWarning.safeParse`: recognised elements are kept, and the rest are counted into one
  `{ kind: "unrecognized", count }`. A newer kind next to a known one therefore keeps the known
  one and still marks the step as having warnings. An envelope that does not parse at all
  reads as `[{ kind: "unrecognized", count: 1 }]`, not as no warnings. A future read-only open (PR 0's
  `openBookDbReadOnly`) must tolerate the column's absence.
- **API.** `GET /books/:label/step-status` adds `stepWarnings: Record<string, StepWarningView[]> |
  null` for done steps, as storage parsed them (adapted for a legacy completion), and
  `stepWarningSources: Record<string, "recorded" | "legacy" | "mixed">` for the same steps
  (`"mixed"`: a recorded envelope with `legacyParts`). For each `"mixed"` step it also returns
  the envelope's count in `stepWarningLegacyParts: Record<string, number> | null`, so Studio
  can state the number of parts; a step that is not `"mixed"` has no entry. For a done `extract` step it appends
  `sourceAssessmentWarning(latest node)`, computed on read, so the pill, the panel, the page
  badges, the sidebar, `GET source-assessment` and `extract-report` all count from one node,
  whichever trigger wrote it (§Lifecycle). When the book's pages are no longer the pages that
  node describes, it appends `{ kind: "source-assessment-outdated" }` instead, and no count
  from that node (§Lifecycle, Pages changed after the assessment). `stepMessages` is unchanged. The live stream
  forwards the event. Persisted warnings in the event equal those from `GET step-status`. The
  derived `source-assessment` warning is computed from the version the step wrote, so the
  event and `GET` agree while that version is the latest. After a later version (a settings
  change, a spreads re-apply or a Reassess), `GET` follows the latest version, and the
  historical event intentionally differs.
- **Studio.** `apps/studio/src/lib/step-warnings.ts` (beside `packaging-warnings.ts`) maps each
  kind to Lingui `msg` descriptors with plurals. A unit test proves every kind has an entry, and
  the strings go into all five catalogs. `useBookRun()` exposes `stepWarnings(step)`. A done
  pill is amber with a warning triangle exactly when its step has warnings, and its popover
  header says so. The popover lists each warning translated. An `unrecognized` entry reads
  "N warning(s) this version of ADT Studio can't show; open the book in a newer version" and
  keeps the pill amber. A `source-assessment` warning shows the translated counts and, when
  `incompletePages > 0`, "Not fully assessed on N pages". With zero findings, that line alone
  is why the pill is amber. A `source-assessment-outdated` warning shows "The pages changed
  after the source assessment. Reassess to update it" and no counts. For `pages-skipped` it shows the count and up to five of the
  skipped page ids and "and N more". The popover is a hover tooltip, so it names the pages
  rather than linking to them, and the ids come from the stored warning, so they survive a
  reload. SPEC-0013's per-page recovery records stay the source of truth, and OutputReview
  lists them once SPEC-0013 lands. For `pages-unchanged` it shows up to five page ids and "and N more",
  each with a translated "the model call failed" line. Once SPEC-0017 lands, its classified,
  localized wording replaces that line. For `pages-unchanged` and `summary-missing`, the
  provider's `error` text is not in the summary line. Until SPEC-0017 lands it is shown
  unchanged on a line of its own under a translated "Technical details" label; that is
  interim. SPEC-0017 defines the technical-details disclosure that replaces the line, and
  this spec does not build one. The contract keeps `error` as data, and how it is shown
  follows SPEC-0017. Stage cards show the first warning. Studio does not show a finished
  step's free-text `message` (for example `"13 headings"`), as on develop before #1013;
  `step-notes.ts` and its prefix test are not added.
- **Unreadable sectioning input (#884).** Since #884 `page-sectioning` can finish with the
  message `SECTIONING_INPUT_UNREADABLE: <page ids>; total=N` (`stage-runner.ts:1537`). For a
  done step this is the typed `sectioning-unreadable` warning (decision 30). Its English
  rendering contains that literal after a leading sentence (Event, above), so text that an
  older Studio or a script finds by searching for the code is unchanged
  (`apps/studio/src/lib/sectioning-error.ts:90` searches, it does not anchor).
  `finishPageStep` (`stage-runner.ts:396-417`) keeps only one of the two messages today when
  pages were also skipped. With typed warnings the step carries both. A **skipped** step keeps
  the free-text message in `step_runs.message`, as on develop: a step that is not `done`
  returns no warnings, so `markStepSkipped(step, message?)` keeps its message parameter and
  `stepMessages` keeps returning it.

  A released app writes this message. v0.11.0, published on 2026-11-28, contains #884 and not
  #1013, and so does the beta before it (v0.10.1-beta.1). It builds the text (`stage-runner.ts:1446` at that tag: at most 20 ids joined with
  `", "`, then `; total=N`), passes it to the completion, and stores it in the `message` of a
  done `page-sectioning` row. Every book that v0.11.0 or a later release without #1013
  sectioned with unreadable input pages holds such a row, and nothing on it is typed. Since
  Studio no longer shows a finished step's free text, reading that row as a clean legacy
  completion would hide the warning behind a green pill. The legacy adapter therefore reads
  this literal now, as its second and last pattern (above), and the upgraded book shows the
  typed warning with its total and page ids, an amber pill, and the older-version line.
  v0.11.0 keeps only the unreadable text when pages were also skipped
  (`message: warning ?? skipMessage(…)`), so the skip count of such a run was never stored
  and cannot be adapted. The older-version line says so in general terms. A legacy row whose
  step is `skipped` adapts to nothing, like every step that is not `done`, and keeps the
  text in `stepMessages`.
- **CLI.** The console sinks print `<step>: <message>` (#1013), unchanged. The CLI DAG has
  persisted `step_runs` since #884 (`pipeline-dag.ts:1436-1441`), but an executor cannot attach
  anything to `step-complete` today: `dag.ts:137` emits a bare event, and `progressOnly`
  (`pipeline-dag.ts:149-157`) drops the one `extractPDF` emits. A `StepExecutor` may therefore
  return `{ message?, warnings? }`, and the DAG puts them on the event. The CLI and the API
  runner persist a completion through one shared helper, which writes the envelope and leaves
  out derived kinds. Otherwise every CLI completion would be recorded as clean.

### Studio

Under `apps/studio/src/components/pipeline/stages/extract/`:

- `components/SourceQualityPanel.tsx`, rendered in `ExtractView.tsx` above the page grid: a
  readiness summary (tone green `ready` / amber `degraded` / red `poor`, the problems of each
  severity with the pages they name — a problem is a row below, so one problem on 32 pages
  counts once, "1 · on 32 pages"; `summary.counts` counts findings and is not shown —
  `pagesWithText/pageCount`, text profile), then one row per group of findings: severity chip,
  translated title and description with `params`, page links into `ExtractPageDetail`, and a
  recommendation line. A group is the findings that share kind, severity and recommendation
  (`groupFindings` in `lib/source-assessment-view.ts`); a rule that reports once per page
  would otherwise fill the panel with one row per page. A group of one finding shows that
  finding's own description and page links. A group of several shows the number of pages it
  names, one sentence about the pages together (the optional `summary` of the kind's message
  entry), then one line per finding with its page link and its own description: the first
  three, and the rest behind "Show all *n*", in a list that scrolls on its own. The
  recommendation and its note appear once per group. The rows are sorted by severity, and
  each of the three severity counts that has rows is a button: it brings the first row of
  its severity into view and moves the keyboard focus to that row (without animation when
  the system asks for reduced motion). A count without rows is plain text. A `setting`
  recommendation renders as "Set *<control label>* to
  **<value>**" using the same label the control shows on `ExtractLandingPage` /
  `ExtractSettings` (value-less: "Check *<control label>*"), with a note on how to apply it.
  The note is chosen by the setting key first, and only then by the book (decision 33,
  AC-41):
  - **An extraction setting** (`figure_extraction_mode`, `remove_watermarks`) takes effect
    only when the book is extracted again. The note follows `extractRerun` in `GET
    step-status` (SPEC-0003 RAC-24), in this order:
    1. `replace` is offered: the book can be extracted again with the new setting. The note
       links to the setting's own control in the Extract settings (`figure_extraction_mode`
       and `remove_watermarks` are switches on the Overview tab, which saves them at once and
       offers "Extract again"; the General tab has neither, as the 2026-12-14 manual test
       found), where Replace keeps its own confirmation.
    2. The book is a part (`BookSummary.part`, whichever reason step status reports for it:
       `part-book`, `run-active` or `downstream-output`): the setting is fixed by the book
       the part was split from and is changed there, before the parts are made. Both settings are part of the identity a part must
       share with that book.
    3. `blockedReason` is `run-active`: a run is in progress, and the note says that it will
       tell whether the book can be extracted again when the run finishes. This refusal is
       temporary and says nothing about the book, so the note neither asks for a new book
       nor promises a Replace. Step status is read again when the run ends, and the note
       then follows the new answer.
    4. Anything else (the book has Sectioning or later output, it has exported parts, or
       its content is not recognised): a changed extraction setting needs a new book.
  - **A downstream setting** (`editing_language`, `image_filters.segmentation`) is saved in
    place. Its note is the same on every book, whatever `extractRerun` reports: an
    Extract-only book, a book with Sectioning or later output, and a part. It says that the
    setting is changed in the settings and that the assessment updates when it is saved
    (§Snapshot and current settings), and it links to the control. It never shows note 1, 2
    or 4, and it is not held back while a run is active. For `image_filters.segmentation`
    the note adds, in plain words, what saving does not do: "Saving this updates the
    assessment. It does not segment the images that were already extracted."

  The panel never
  starts a run. Actions link where a target exists:
  `mark-spreads` scrolls to `SpreadReview`; `figure-cleanup` reaches the page detail
  (SPEC-0020's entry point) through the row's page buttons, and adds its own "Open <page>"
  for the first evidence page only when the finding lists no page (a second button for a
  page the row already shows read as a duplicate in the 2026-12-14 manual test); `get-text-pdf`, `trim-page-range` and
  `normalise-pages` are text only. Nothing is applied automatically.
- `SummaryCard`, `SeverityLabel` and `FindingPageLinks` are lifted out of
  `components/validation/AccessibilityValidationTabs.tsx:35-186` into
  `components/validation/shared/` and reused.
- `apps/studio/src/lib/source-assessment-messages.ts`: `Record<SourceFindingKind, { title, description }>`
  plus `RECOMMENDATION_MESSAGES` keyed by setting key and action, with Lingui `msg`
  descriptors and `params` placeholders; a unit test proves every enum member has an entry.
  New entries in all five `.po` catalogs.
- Page cards: a severity dot from `PageSummary.sourceFindings.severity` with the kinds in
  the tooltip, distinct from the existing amber triangle (which now reads "confirmed").
- `ExtractPageDetail`: a "Source findings" list beside the pruned-image list, so a pruned
  overlay finally shows "drawn over `pgNNN_imMMM`" next to its prune reason. The list sits
  next to the page's existing "Add image → Crop from page" control (#1104), which is where a
  user acts on a `whole-page-figure` or `raster-overlay-split` finding today. Adding or
  cropping an image there does not change the findings (decision 22).
- A book whose working source is not a PDF shows no panel, badge or pill warning, because its
  Extract stage is marked not needed (`StageSidebar.tsx:252`, decision 21).
- `StageSidebar`: the Extract badge becomes `counts.warning + counts.critical`. When
  `summary.coverage` is `"partial"`, it adds a partial marker with the tooltip "Not fully
  assessed on N pages", including when the count is zero (§Work budget). When the assessment
  is out of date (`"pages-changed"`), it shows no count and a marker with the tooltip "The
  pages changed after the source assessment".
- Panel states besides the assessment itself: "Not assessed" (no node) with Reassess;
  "Assessed with older rules" or "Assessed with different settings" with Reassess (§Lifecycle,
  §Snapshot and current settings); "Not fully assessed on N pages" listing the kinds from
  `summary.incomplete` (§Work budget). The header always reads "Assessed <date> · <trigger>".
  One state replaces the assessment instead of annotating it: "The pages changed after this
  assessment" (`freshness: "pages-changed"`), with that version's date and Reassess, and no
  grade, counts or finding rows (§Lifecycle, decision 35).
- Nothing is disabled or gated. Panel collapse state is local UI; no persisted dismissal.

### API

- `apps/api/src/routes/source-assessment.ts`: `GET /books/:label/source-assessment` →
  `{ version: number | null, assessment: SourceAssessment | null, freshness: "current" |
  "pages-changed" | null }`, `safeParse` on read like `debug.ts:250-256`. `freshness` is null
  when there is no node, and otherwise the result of `sourceAssessmentFreshness` (§Lifecycle,
  Pages changed after the assessment). A user-facing route, not `/debug/*`.
- `PageSummary` (`pages.ts:157`) gains `sourceFindings: { kinds: SourceFindingKind[];
  severity: SourceSeverity | null }` from one node read per request; `PageDetail` gains the
  page's `SourceFinding[]`. Both are absent when `freshness` is `"pages-changed"`.
- The spreads re-apply route (`pages.ts:1407-1529`) reads the previous node before it splices
  the pages, rebuilds the input with `pageInputFromStorage` (previous `signals` for the pages
  whose fingerprint is unchanged, fresh ones from `extractPages` for the pages extracted in
  this request, null for any other page) and appends a version with
  `trigger: "spreads-reapply"`, after the delete loop and before the response, best-effort
  (§Lifecycle, Writers). When the append fails, or the route stops before it, the book reads
  as `"pages-changed"` until a later write succeeds; the route records nothing for that. No
  step warning needs updating, because the `extract` pill derives its warning from the
  latest node and the pages (§Step warnings).
- `POST /books/:label/source-assessment/reassess` appends a version from storage
  (`trigger: "reassess"`, §Lifecycle) under the per-book writer lease and returns it like the
  GET. It returns 409 for a book whose working source is not a PDF (decision 21), and 409
  `EXTRACTION_INCOMPLETE` for a book without pages or with an incomplete extraction
  (§Lifecycle).
  `PUT /books/:label/config` appends a `settings-change` version when `editing_language`
  or `image_filters.segmentation` changes on a book that has a node, and `PUT
  /books/:label/metadata` does the same when a `language_code` change moves the effective
  editing language, and so does the `metadata` step (§Snapshot and current settings).
- `BookSummary` (`packages/types/src/book.ts`) gains optional `sourceReadiness: { readiness,
  coverage }`, dropped if the books-list benchmark (#996) regresses. It never carries the
  grade without the coverage, and it is absent for a book whose working source is not a PDF,
  whose data cannot be read (`readUnavailable`), or whose assessment is out of date
  (`"pages-changed"`).

### CLI

- `pipeline run` prints the note: on develop the console sink prints only `Completed ${step}`
  (`packages/pipeline/src/progress.ts:27-28`); #1013 makes it print `event.message`, the English
  rendering of the step warnings.
- `extract-report` (PR 0) gains a "source" section printed from the node by an
  English formatter in `packages/pipeline`; `--json` embeds the node; `--compare` diffs
  `summary.counts` and `settings`; a pre-spec book falls back to the recomputed profile.
  Exit code 1 when `counts.warning + counts.critical > 0`, consistent with PR 0's findings exit.
  Exit code 0 means "no warning or critical among the evaluated checks", not "fully
  assessed". A partial assessment with no findings exits 0, prints "Not fully assessed on N
  pages" with the kinds and reasons, and `--json` carries `summary.coverage`. A script that
  needs full coverage checks that field. A pre-spec book, which can only be assessed without
  signals, does not fail a CI check because of that. When the assessment is out of date
  (`"pages-changed"`), the source section prints "The pages changed after this assessment;
  run `pnpm pipeline assess-source`", the report falls back to the recomputed profile, the
  exit code is not taken from that version, and `--json` carries `freshness` beside the node.

## Impact map

- `packages/types`: `source-assessment.ts`, index export, registry rows in
  `pipeline-effects.ts` (`PipelineNodeName`, `EXTRA_STAGE_OUTPUT_NODES.extract`,
  `NODE_CACHE_RESOURCES["source-assessment"] = ["books", "book", "pages"]`, as for `extract`,
  because `BookSummary.sourceReadiness` reads it; no code derives Studio's query invalidation
  from this registry today, so each writer of the node invalidates those queries itself),
  `BookSummary` field, `MIN_TEXT_LAYER_CHARS`
  and `TextProfile` moved from `extract-report.ts`.
- `packages/pdf`: `ExtractedPage.sourceSignals`, the pixmap pass (`pixmap-signals.ts`) and
  the render restructure, counters at the warn and drop sites (including the recorder's
  `ignoreText`), the occlusion pass over recorded ops, page-box (TrimBox included), annotation
  and colour-space / mask reads, `needsPassword`/`hasPermission`, the catalog reads behind
  `source.structure`, always-on text-watermark detection with its per-page count in
  `signals.textWatermarkSignatures`, and the render paths
  (`renderPageForExtraction`, `renderPageFiltered`, `renderPageWithoutRasterWatermark`)
  returning the pixmap. No change to grouping or to any extraction output.
- `packages/pipeline`: `source-assessment.ts`, `pdf-extraction.ts` (collect, aggregate,
  write, note, use the pixmap edge samples instead of `samplePageEdges`, the guarded write
  after the manifest is complete), `assessmentSettings` and the step-warning return of
  executors in the CLI DAG (`pipeline-dag.ts`, `dag.ts`), the `EXTRACTION_PASSWORD_REQUIRED`
  mapping in admission and `assertSourcePdfNotLocked` (`extraction-admission.ts`),
  `sourceAssessmentFreshness` and `reusableSignals` (`source-assessment.ts`), the `assess-source` subcommand (`cli.ts`), `extract-report.ts`
  and the rest of PR 0 (#1009: `book-inspection.ts`, `cli.ts`, `cli-args.ts`), plus
  `packages/llm/src/pricing.ts` and `openBookDbReadOnly` in `packages/storage` from PR 0.
- `packages/storage`: none for the node (`node_data` is generic and every write appends a
  version, §Lifecycle). The additive `step_runs.warnings` column for step warnings (§Step warnings, #1013), holding the completion-stamped envelope. The `EXTRACTION_PASSWORD_REQUIRED` reason text (`extraction-error.ts`). The
  `clearExtractedRows` fix an earlier revision listed is not needed: since #884 the clear runs
  in `makeBeforeRun`, before the `extract` step starts, so the API's `extract` row keeps its
  `started_at`.
- `apps/api`: the `source-assessment` route (GET and reassess) and tests,
  `PageSummary`/`PageDetail`/`BookSummary`, the derived `source-assessment` or
  `source-assessment-outdated` entry in `GET step-status`, the pre-start password check in
  `POST stages/run` (`stages.ts`) and in `GET source-pdf/info` (`books.ts`), the `settings-change` hook in `PUT config` and `PUT metadata` (`books.ts`) and in the
  `metadata` step (`stage-runner.ts`),
  the spreads re-apply recompute (`pages.ts`),
  `assessmentSettings` passed by `stage-runner.ts` (PR 2d), and the step-warning part merge
  in `part-service.ts` (#1013).
- `apps/studio`: panel, messages map, page badges, page detail, sidebar count, shared
  validation components, five catalogs.
- Docs: `docs/specs/INDEX.md`; `docs/ARCHITECTURE.md` Extract outputs list (with PR 2d).
- Invariants: entity versioning (every trigger appends a version, none is overwritten; the
  node is derived from the extraction inventory and never part of it, §Lifecycle); the layer rule
  (Studio imports only constants from `@adt/types`). No new invariant and no new dependency. No
  schema version bump: `step_runs.warnings` is added in place, and older apps ignore it
  (§Step warnings).
- Concurrent work: SPEC-0010 (#886: the node stays **out** of the extraction manifest's
  inventory; verified reuse writes no version; reassessment takes its writer gate;
  `assessedExtraction` records the manifest's `attemptId`, §Lifecycle), SPEC-0013 (#889: its per-page
  recovery records stay the source of truth for skipped pages), SPEC-0017 (#950: disclosure of
  provider error text in step warnings), SPEC-0020 (#993: recommendation target; R-h is a
  proposed extension), SPEC-0016 (#932: a future consumer of the node, not a dependency: its
  first slice runs before Create, this node after extraction); §Prerequisites and related work for #1009 (adopted),
  #1013 (implements §Step warnings), #1015 (adds the `summary-missing` kind), and the merged
  #1011, #1104, #1106, #803 and #884 that this spec now accounts for.

## Acceptance criteria

- [x] AC-1: After `extract` completes, exactly one `source-assessment` node (item `book`)
  exists for that run, parses with `SourceAssessment`, and `pages.length === pageCount`
  (`tests/fixtures/raven.pdf`). The node is not listed in `extraction.json`, and its
  `assessedExtraction` equals the manifest's `attemptId`.
- [x] AC-2: `text-layer-empty` grades the corpus as: qa784 critical with
  `textProfile: image-only` (100/100 empty); cuaderno4 critical (31/38); Uruguay_Ceibal
  `warning` (8/25, which is 32 %, over the 30 % line of a weak text layer);
  `prac_math_vol2` no finding.
  - Amended 2026-12-23, accepted by the spec approver on
    [#1016](https://github.com/unicef/adt-studio/issues/1016#issuecomment-8000879382). The
    expectation for Uruguay_Ceibal was `info` (5/25), an October measurement that is kept
    here as superseded history. The current result is for the local copy
    (`Uruguay_Ceibal_1930-el-viaje.pdf`, 224 pages, 9,944,614 bytes, SHA-256
    `e2dab073d9f9da8a56d984a1f62a4c2cd4f35bd55c6255e03a0e2fb7b1c3efbe`), pages 1 to 25,
    figure extraction and segmentation off: pages 1, 2, 3, 5, 8, 12, 16 and 18 are under
    `MIN_TEXT_LAYER_CHARS`. Pages 1, 3 and 5 hold only a site address, 19 non-whitespace
    characters (21 with its two line breaks); the other five hold 0 to 2.
  - A plausible explanation of the older figure, not a proof: counting the raw length of
    the stored text, whitespace included, gives exactly 5/25. How the October figure was
    measured, and from which copy of the PDF, is not known. No rule or threshold changes.
  - The per-page counts and the tested commit are in `docs/verification/spec-0021.md`.
- [x] AC-3: `raster-overlay-split` is reported on ≥ 25 cuaderno4 pages with evidence
  `[body, overlay]`, severity `warning` and recommendation `{ setting:
  figure_extraction_mode, value: auto }` under `figure_extraction_mode: off`; under `auto` a
  pair merged by grouping (either raster in `coveredRasterImageIds`) yields no finding and an
  unmerged pair yields `warning` with action `figure-cleanup`; an overlay drawn under an opaque
  body (lower `streamSeqno`) is `critical`, and the same overlay under a soft-masked or
  `opacity < 1` body is `warning`; cuaderno3 `pg009` is flagged.
- [x] AC-4: `figure-render-holes` is reported for cuaderno4 `pg012` with the `groupIndex` of
  `pg012_im012` and the covered raster image ids in evidence.
- [x] AC-5: `whole-page-figure` is `warning` when ≥ 25 % of pages have a raster covering
  ≥ 85 % of the page, `info` below that, absent at 0 (synthetic bounds; the #901 image-only
  PNLD book when available).
- [x] AC-6: `duplicate-images` is reported with `params.duplicates` and `params.extracted`
  when ≥ 10 % of extracted images share a hash across pages (qa784: 219 / 1,049) and is absent
  below 10 %.
  - The 219 is this rule's count (decision 26). `extract-report` counts 288 copies in the
    same book (§Evidence): 268 across pages and 20 repeats within a page, with no minimum
    number of pages and with figure images included. Measured on `qa784.pdf` (30,492,774
    bytes, SHA-256 `590c00db1b7584bf2df054b0789c1e91320ebd8603af6ab8ce79c207ca8d209b`),
    pages 1 to 100, extracted with figure extraction `all` and segmentation on, on book
    schema 14 and without `signals`; assessed with `pnpm pipeline assess-source` and read with
    `pnpm pipeline extract-report --json`. The figure fixes the example's wording; it does
    not tick this criterion.
- [x] AC-7: `page-geometry` is `warning` when any page deviates > 2 % from the modal size,
  mixes orientation or has `/Rotate ≠ 0` (two-size fixture), and `info` when only
  `CropBox ≠ MediaBox` or `TrimBox ≠ CropBox` (a bleed fixture with a TrimBox 9 pt inside the
  CropBox).
- [x] AC-8: `spreads-unmarked` is reported iff `spread-suggestions` is non-empty and spread
  mode is off. The positive example is `Uruguay_Ceibal_1930-el-viaje` extracted in single-page
  mode (one stored suggestion); cuaderno3 is the empty comparison (no suggestion, no finding).
  Spread mode on, and an empty suggestion list, raise no finding.
- [x] AC-9: `image-decode-failed` counts the content-dropping sites only; a fixture with one
  corrupt image XObject yields `params.images = 1` and extraction still completes; an
  unsupported orientation increments `signals.orientationNotApplied` and raises no finding.
- [x] AC-10: A password-required fixture is refused with the code
  `EXTRACTION_PASSWORD_REQUIRED` through the API, the CLI and a direct `extractPDF` call. No
  manifest, no `extract` row and no node are written, and Studio shows the localised message.
  At the HTTP boundary: `POST /books/:label/stages/run` from Extract answers 409 with that
  code, for a first extraction and for a retry or a replace. Afterwards no run is active or
  queued for the book, `step_runs` has no `extract` row that the request wrote, and the pages,
  the images and `extraction.json` are as they were before the request. `GET
  /books/:label/source-pdf/info` answers 409 with the same code, not 500. When the PDF is
  replaced by a password-required one after the route's check, the worker's admission refuses
  it, and the outcome follows the book's extraction record. (i) A book without a record (a
  first extraction): the run fails with `EXTRACTION_PASSWORD_REQUIRED`, and no manifest and
  no node are written. (ii) A book with a readable record, for a retry (the record is not
  complete) and for a replace (the record is complete): the run fails with
  `EXTRACTION_SOURCE_CHANGED`, the existing precedence. It makes no extraction write, and
  `extraction.json`, the pages, the images, the Extract nodes and every assessment version
  are byte for byte as before the request (AC-31). (iii) A retry on a book whose record
  cannot be read: the run fails with `EXTRACTION_PASSWORD_REQUIRED`, and the book is equally
  untouched. None of the three cases asserts an `extract` step row for the failed run.
  Every HTTP case uses an action that step status offers for that book, with its
  `attemptId` and content token. The guards in front of the worker stay as they are: a run
  from Extract without an `extraction` action on a book that has pages still answers 409
  `SECTIONING_REGENERATION_BLOCKED`, and a replace on an unreadable record still answers
  `EXTRACTION_RERUN_STALE`, and neither is one of these cases. (iv) At the pipeline
  boundary, a direct `extractPDF` call on a book with a complete record and a
  password-required PDF in place of the recorded one fails with `EXTRACTION_SOURCE_CHANGED`,
  and the book is untouched.
  A fixture with an owner password
  and restricted permissions extracts normally and yields `pdf-encrypted` info with
  `params.copy`, `params.accessibility`, `params.print`.
- [x] AC-11: The `extract` step completes with a `source-assessment` step warning iff
  `counts.warning + counts.critical > 0` or `summary.coverage` is `"partial"` (AC-32):
  `prac_math_vol2` produces none and a plain green
  pill; cuaderno4 produces the amber "Completed with a warning" pill whose popover carries the
  translated counts. The step warning's `warning` and `critical` count problems, not
  findings: findings of one kind, severity and recommendation are one problem, as the panel
  shows them in one row (2026-12-14 manual test: "64 issues" for two rows read as alarming).
  `summary.counts` still counts findings.
- [x] AC-12: `GET /books/:label/source-assessment` returns the latest version, returns
  `{ version: null, assessment: null, freshness: null }` for a book without one, and
  `PageSummary.sourceFindings` equals the node's per-page rollup; after the spreads re-apply
  route runs, a new node version exists and its untouched pages keep their previous `signals`.
- [x] AC-13: `assessSource` run twice on identical input (including `generatedAt`) yields
  deep-equal output, and
  `packages/pipeline/src/source-assessment.ts` imports nothing from `@adt/llm`.
- [x] AC-14: The Source quality panel renders one row per group of findings that share kind,
  severity and recommendation, with translated title, description and recommendation, and
  page links that open `ExtractPageDetail`. A group of several findings shows its page count,
  a sentence about the pages together and the recommendation once, lists the first three
  findings each with its own description, and shows every other finding of the group on
  request; a group of one shows that finding's own description. Each severity card counts
  the rows of its severity and names the pages they cover. A severity count that has
  rows is a button that brings the first row of its severity into view and moves the focus
  to it. Every `SourceFindingKind` has
  a message entry, every kind that a rule reports once per page has a group sentence, and all
  five catalogs contain the ids with no empty `msgstr`.
- [x] AC-15: Page cards show a severity badge for every page listed in `pages[].kinds`, and
  the StageSidebar Extract badge equals the warning and critical problems (the panel's rows of
  those severities, as the step warning counts them; not `counts.warning + counts.critical`,
  which counts findings) (cuaderno4), with
  the partial marker exactly when `summary.coverage` is `"partial"`.
- [x] AC-16: With readiness `poor` (qa784), Sectioning runs and export prepares; no control is
  disabled because of the assessment.
- [x] AC-17: `extract-report` prints the persisted findings, exits 1 when warnings or
  criticals exist and 0 otherwise, including for a partial assessment with no findings
  (AC-32), embeds the node in `--json`, and falls back to its recomputed profile for a
  book without the node.
- [x] AC-18: False-positive and cost bounds: `prac_math_vol2` has zero critical and ≤ 2
  warning findings; extract wall time on `prac_math_vol2` and qa784 is within +5 % of the
  pre-spec run on develop at or after 42f25a21c (#884, which added hashing, flushing and
  verification to the step, and contains #1106), with the same `remove_watermarks`
  value in both runs, because the wizard turns removal on by default and image-watermark
  learning then dominates an image-only book's time (same machine, three runs each
  through the API, measured from the `extract` row's `step_runs.started_at / completed_at`;
  the CLI does not record the step's start). Spread suggestions on cuaderno3 (empty) and
  on `Uruguay_Ceibal_1930-el-viaje` (non-empty) are deep-equal before and after the pixmap
  pass; the PDF hashes, page ranges, settings, compared commits and the suggestions
  themselves are recorded with the result.
- [x] AC-19: `raster-tiles` is reported for a synthetic page whose figure is four abutting
  tiles (2 × 2, gaps ≤ 1 pt, equal native ppi) with all four in evidence, `warning`; two
  rasters side by side whose union is not a rectangle, and two abutting rasters with native
  ppi 150 and 300, produce no finding.
- [x] AC-20: On a synthetic page with a full-page raster and render-mode-3 text (an OCR layer),
  `signals.invisibleGlyphs` equals the hidden glyph count, `hidden-text-layer` is `warning`,
  the page counts as empty for `text-layer-empty` and its `pageType` is `scanned` (corroborated
  by the OCR layer); the same hidden text on a page with visible body text and no full-page
  raster yields `info`.
- [x] AC-21: A fixture with `/OCProperties` (two layers, one off by default) yields
  `optional-content` warning with `params.layers = 2, params.off = 1` and both names in
  `params.names`; a portfolio fixture
  (`/Collection`) and a `/NeedsRendering true` XFA fixture each yield `pdf-container`
  critical, and attachments alone yield info.
- [x] AC-22: `raster-occluded` is reported as `info` for a raster with an opaque rectangle
  painted after it over ≥ 10 % of its bounds, with `params.coveredRatio` and
  `params.byKind = "fill"`; the same rectangle painted *before* the raster, at alpha 0.5, or
  clipped to < 10 % produces no finding; live text over the raster, a full-page plate under a
  white panel, and an overlay pair already reported as `raster-overlay-split` produce none.
  Neither does a fill in a blended group, a fill or image that shapes a soft mask or is drawn
  through one, a placed graphic that the frame around it crops away from the raster, or, in a
  spread, what the other page paints past its own edge (decision 36).
  The finding means possible occlusion: `params.coveredRatio` is the share counted on the
  coverage grid, with each clip read as its bounding box, so a fill clipped to a circle is
  counted over the corners of that box, and an image with a colour-key mask counts as opaque.
  The criterion does not require that a reported raster is in fact hidden from the reader.
  `prac_math_vol2` yields ≤ 3 pages with the finding (recorded with AC-18).
- [x] AC-23: `mixed-page-types` is reported on a two-kind synthetic book (text pages plus
  ≥ 50 % image-only pages) with the scanned pages in `pageIds`; it is absent on
  `prac_math_vol2` and qa784 (all digital, all scanned) and on a synthetic digital book with
  10 % full-bleed photo pages and no OCR layer.
- [x] AC-24: Every remaining kind fires at its threshold and not just below it, in one
  table-driven test over synthetic `SourceAssessmentInput`s: `ink-without-text`,
  `blank-page` (with `trim-page-range` at the ends of the range only), `text-unmapped-glyphs`
  (2 % boundary), `script-mismatch` (Latin text, `editing_language` with a non-Latin script),
  `low-resolution-raster` (100 dpi; `params.uniform`), `needs-convert-colorspace`,
  `layered-artwork` (blend, opacity, clip, stencil, soft mask), `watermark-detected` (warning
  for text-layer signatures while `remove_watermarks` is off; with removal on, info with
  `params.removedText` and `params.removedImage` from a debug record that holds text signatures
  and `cleanedImageStrengths`, which `SourceFinding.parse` accepts; with removal on and nothing
  removed, no finding), `book-scale` (300 pages / 500 Mpx; warning) and
  `shape-flood` (1,500 shapes / 60 rasters; info). A book whose only finding is `shape-flood`
  stays `ready`; beside a warning the book is `degraded` and both are reported; and the
  finding never clears `summary.incomplete` or turns partial coverage into complete.
- [x] AC-25: A step that completes with warnings persists them typed, except the derived
  `source-assessment` warning, which is never persisted. `GET step-status` returns them under
  `stepWarnings` for the done step, with `stepWarningSources` set to `"recorded"`. The live
  `step-complete` event carries the same persisted warnings, and `message` is their English
  rendering. For `extract`, the event's `source-assessment` entry equals the one from `GET`
  while the version the step wrote is still the latest. After a Reassess, `GET` follows the
  new version and the event does not. Starting, skipping or failing the step again clears the
  warnings. A step this app completes without warnings has an empty envelope and no
  `stepWarnings` entry.
- [x] AC-26: Studio renders every `StepWarning` kind through Lingui in all supported locales
  (currently six: en, es, fr, pt-BR, sq, uk). A done
  pill is amber exactly when its step has warnings, and its popover header agrees. A finished
  step's free-text `message` is not shown. With the Studio locale set to `es`, a
  `pages-unchanged` warning reads in Spanish apart from the page ids and the provider error
  text, which is shown unchanged under a translated "Technical details" label until
  SPEC-0017's disclosure replaces that line. A step whose warnings are only `unrecognized` is
  amber, and its popover shows the "can't show" line.
  - Amended 2026-12-23, accepted by the spec approver on
    [#1016](https://github.com/unicef/adt-studio/issues/1016#issuecomment-8000879382): the
    inline line is interim, and the disclosure is SPEC-0017's work, outstanding and not
    implemented here. The tick rests on rendering evidence with a replaced `step-status`
    answer (`docs/verification/spec-0021.md`). It does not cover how a provider error is
    produced, persisted or served.
- [x] AC-27: Compatibility, as semantic round trips through an older writer. The older
  writer's statements are copied verbatim from develop's `markStepStarted`,
  `markStepCompleted`, `markStepSkipped` and `recordStepError` into the test.
  (a) A book whose `step_runs` lacks the column opens and gains the column with
  `SCHEMA_VERSION` unchanged. Its done rows read as `"legacy"`, with no warnings, except a row
  whose message is the skip literal, which reads as `pages-skipped`, and a `page-sectioning`
  row whose message is the released unreadable-input text
  (`"SECTIONING_INPUT_UNREADABLE: pg004, pg007; total=2"`, written by the statements copied
  from v0.11.0), which reads as `{ kind: "sectioning-unreadable", pageIds: ["pg004", "pg007"],
  total: 2 }`. With 20 ids and `total=23` it keeps the 20 ids and the total of 23. The same
  text on another step, with 21 ids, with an empty id, with `total=0`, with a total below the
  number of ids, or with text before or after it, adapts to no warnings.
  (b) After this app completes a step with warnings, an older start then a clean older
  complete leave the column in place. The step reads with **no** warnings because the stamp no
  longer matches, and `stepWarningSources` is `"legacy"`. When the older complete records a
  **new** skip instead (`"Completed — 3 page(s) skipped"`), the step reads as
  `[{ kind: "pages-skipped", count: 3 }]`, `"legacy"`, with an amber pill. The stale envelope's
  warnings appear in neither case. A message that merely contains the skip text, or any other
  message, adapts to no warnings, and so does `"Completed — 0 page(s) skipped"`. After this
  app records a skip (its own rendering, not the literal), an older direct complete without a
  message reads as `"legacy"` with **no** warnings: neither the stale envelope nor this app's
  message revives the skip. The same holds after this app records `sectioning-unreadable`:
  its own rendering does not match the anchored pattern, so the older direct complete reads
  with no warnings. A book assembled from parts this app completed reads as
  `"recorded"`.
  (c) After this app's warnings, an older error leaves the step `error` with no warnings
  returned, and an older skip leaves it `skipped` with none.
  (d) A stored `[known, unknown kind, malformed]` reads as the known warning plus
  `{ kind: "unrecognized", count: 2 }`; an envelope that is not valid JSON reads as
  `{ kind: "unrecognized", count: 1 }`.
- [x] AC-28: One count everywhere. On cuaderno4, after each of (i) an `editing_language` change
  that adds or removes `script-mismatch`, (ii) a segmentation toggle that changes the
  `whole-page-figure` recommendation, (iii) a spreads re-apply, and (iv) a Reassess: a new
  version exists with the matching `trigger`, and the panel counts, the page badges, the
  sidebar count, the `extract` pill warning from `GET step-status`, `GET source-assessment`
  and `extract-report` all agree. A downstream-setting change does not trigger SPEC-0010's
  changed-extraction-input path. A book with no node returns `{ version: null, assessment:
  null, freshness: null }`, shows "Not assessed", and has no `source-assessment` pill warning. A node with
  `rulesVersion` below the current one shows "Assessed with older rules". Under a verified
  reuse (AC-31 (c)), no version is written.
- [x] AC-29: Work budget. A synthetic page with 20,000 opaque fills and 201 rasters (one above
  the pairwise cap, so the pairwise rules are skipped) completes
  the occlusion pass and the pairwise rules within the budget's time bound (≤ 50 ms per page on
  the CI runner, recorded with AC-18). It records `truncated` and `summary.incomplete` with
  `reason: "budget"` for `raster-occluded` and the three pairwise kinds, and the panel and
  `extract-report` show "Not fully assessed". With 200 rasters and fills below the occlusion
  limits, the same page shape yields no `incomplete` entry. A legacy book reassessed without
  `signals` lists the signal-fed kinds with `reason: "no-signals"`.
- [ ] AC-30: Skipped pages stay discoverable. After a run that skips pages (SPEC-0013) and a
  reload, the `pages-skipped` popover names them (`pageIds`, up to five and "and N more"), and
  OutputReview lists the same pages from SPEC-0013's recovery records. The OutputReview half
  depends on SPEC-0013 (#889) landing; until then only the popover half is asserted, and the AC
  stays open.
- [x] AC-31: The assessment follows its extraction. A book with assessment v1 (`extract`) and
  v2 (`reassess`) gets an extraction rerun through each entry point and each Extract re-run
  action. In outcomes (a) to (d), v1, v2, the pages, the images and `extraction.json` are all
  still present and unchanged.
  (a) An API run from Extract (`fromStage: "extract"`) that names no re-run action is refused
  with 409 `SECTIONING_REGENERATION_BLOCKED` before anything is cleared. A request that names
  one is refused the same way on a book that is not Extract-only, and with 409
  `EXTRACTION_RERUN_STALE` when its action, its `attemptId` or, for a retry or a replace, its
  content token no longer matches the book.
  (b) The CLI DAG refuses with `UNSAFE_RESUME_UNAVAILABLE` when the PDF bytes and the effective
  extraction inputs are identical, and with the admission's mismatch code when the source or
  an extraction setting changed.
  (c) A direct `extractPDF` call with identical bytes and inputs over the intact extraction
  returns `"reused"`. It emits no step event and writes no extraction entity and no assessment
  version, so the latest version stays current (as in AC-28). With a changed source or
  setting, or on a book whose manifest is missing, failed or damaged, it throws the
  admission's typed error before any write.
  (d) A resume (SPEC-0003 RAC-21) runs no extraction and writes no version with `trigger:
  "extract"`.
  (e) A retry or a replace (RAC-22, RAC-23) that is refused before its reset, for a missing or
  changed PDF, an invalid page window, a password-required PDF (AC-10) or a part whose
  extraction settings no longer match its coordinator (`EXTRACTION_PART_SETTINGS_CHANGED`),
  leaves everything as in (a). An admitted one deletes
  v1 and v2 together with the pages and the images. When the new attempt completes, the node
  has exactly one version, with `trigger: "extract"` and `assessedExtraction` equal to the new
  `attemptId`. When the new attempt fails, the book has no node and can be retried.
  All five are asserted in PR 2d, which builds on the Extract re-run PRs (#1216, #1218,
  #1219, #1220, all merged).
- [x] AC-32: Partial coverage with zero findings. A synthetic book with no warning or critical
  finding of any kind, reassessed without `signals` (so `incomplete` lists the signal-fed
  kinds with `no-signals`) gives:
  - readiness `ready`, `coverage: "partial"` and the right `incompletePages`;
  - an amber `extract` pill whose popover says "Not fully assessed on N pages";
  - a sidebar badge of 0 with the partial marker;
  - if the field ships (OQ5), `BookSummary.sourceReadiness` equal to `{ readiness: "ready",
    coverage: "partial" }`;
  - `extract-report` printing the line, exiting 0, with `summary.coverage` in `--json`.

  The same book with `signals` present gives `coverage: "complete"`, a green pill, no marker
  and exit 0.
- [x] AC-33: Missing input on a fresh extraction. An `extract` write with `signals: null` on
  every page and `source.structure` and `source.permissions` null lists every signal-fed kind
  per page and every document kind (`pdf-encrypted`, `optional-content`, `pdf-container`)
  book-scoped with `pageIds: []`, all with `reason: "no-signals"`. It gives `coverage:
  "partial"` and `incompletePages` equal to the page count. It is identical to a Reassess of
  the same storage, and `page-geometry`'s size half and `layered-artwork`'s blend half are
  still evaluated.
- [x] AC-34: Images added later do not move the assessment. On cuaderno4, after an image is
  added to a page by upload, by picking an image from another page and by "Crop from page"
  (#1104), no new version exists. A Reassess then gives the same findings and counts as before
  the additions, because `pageInputFromStorage` reads only `source IN ('page', 'extract')`.
- [x] AC-35: Books with no PDF source are not assessed. For a book imported from an ADT bundle
  (#803): no `source-assessment` node exists, `GET source-assessment` returns `{ version: null,
  assessment: null, freshness: null }`, `POST …/reassess` and `pnpm pipeline assess-source` are refused (409 /
  non-zero exit) and write nothing, `BookSummary.sourceReadiness` is absent, and `PUT config` or
  `PUT metadata` writes no version.
- [x] AC-36: Mixed parts keep their typed warnings. A book is assembled from part A, which this
  app completed with a `pages-unchanged` warning, and part B, which an older writer completed
  (statements copied as in AC-27). (i) When B's message is the skip literal
  (`"Completed — 2 page(s) skipped"`), the assembled step reads as `pages-unchanged` plus
  `{ kind: "pages-skipped", count: 2 }`. (ii) When B's message is any other text, it reads as
  `pages-unchanged` alone. (iii) For `page-sectioning`, when B's message is the released
  unreadable-input text, the assembled step also carries B's `sectioning-unreadable` with its
  page ids and total. The part merge carries only the Extract-stage steps other than
  `book-outline` (`MERGE_AUTHORITATIVE_STEPS`, `part-service.ts`), so `page-sectioning` does
  not pass through it today, and (iii) is asserted on `mergeStepCompletion`, the function the
  merge calls for each step. In all three cases the envelope's `completedAt` matches the fresh
  `completed_at`, `legacyParts` is 1, `stepWarningSources` is `"mixed"`,
  `stepWarningLegacyParts` is 1, the pill is amber, and the popover lists the typed warnings
  and the older-version disclosure line with that number. A book assembled
  only from clean legacy parts and recorded parts with no warnings reads as `"mixed"` with no
  warnings and a pill that is not amber.
- [x] AC-37: The source duplicate count does not follow later pruning. A synthetic book has
  one hash on three pages and no figure ids in the extraction debug. The assessment reports
  `duplicate-images` with those copies. After Image Filtering or Image Meaningfulness's dedup
  marks copies pruned in the classification, a Reassess built from storage reports the same
  finding with the same counts. An image whose id the extraction debug ties to a figure is
  left out both times.
- [x] AC-38: The assessment cannot fail an extraction. (i) When a `packages/pdf` signal pass
  throws on a page, that page has `signals: null`, its signal-fed kinds are listed as
  `no-signals`, and extraction completes with the same pages, images and text as without the
  pass. (ii) When collecting a page input or writing the node throws, `extraction.json` is
  `complete`, the `extract` step is done, and the book has no node (`GET source-assessment`
  returns nulls). The same holds for the attempt that a retry or a replace starts.
  (iii) Extracting the same PDF with and without PRs 3a to 3c gives identical
  page, image and asset hashes in the manifest.
- [x] AC-39: Unreadable sectioning input is a typed warning. A `page-sectioning` step that
  completes with unreadable input pages persists `{ kind: "sectioning-unreadable", pageIds,
  total }`. `GET step-status` returns it, the pill is amber, the popover names up to five
  pages, and `message` still contains `SECTIONING_INPUT_UNREADABLE: …; total=N`. When pages
  were also skipped, the step carries both warnings. A `page-sectioning` step that is skipped
  for the same reason has no warnings and keeps the message in `stepMessages`.
  Upgrade: a book in which v0.11.0 completed `page-sectioning` with unreadable input (its
  statements and its message, copied into the test) opens in this app with `stepWarnings`
  holding `sectioning-unreadable` with the same page ids and total, `stepWarningSources`
  `"legacy"`, an amber done pill, and a popover that names up to five pages, shows the total
  and adds the older-version line. A v0.11.0 row with the same message and status `skipped`
  has no warnings, no amber pill, and keeps the message in `stepMessages`.
- [x] AC-40: The metadata step refreshes the assessment. A book is extracted with no editing
  language, so its node records `editingLanguage: null`. The `metadata` step sets the book
  language, and a new version with `trigger: "metadata"` records it. `script-mismatch`
  is evaluated against that language, and the panel does not show "Assessed with different
  settings". When the step leaves the effective editing language unchanged, no version is
  written. A failing hook does not fail the step.
- [x] AC-41: The note on a `setting` recommendation follows the setting, then the book. Each
  of the four keys is rendered on three books: an Extract-only book for which `GET
  step-status` offers `replace`, a book with Sectioning output (`blockedReason:
  "downstream-output"`), and a part book.
  (a) Extraction settings (`figure_extraction_mode`, `remove_watermarks`): on the Extract-only
  book the note says that the book can be extracted again with the new setting and links to
  the Extract settings. On the part it says that the setting is fixed by the book the part
  was split from and is changed there. On the book with Sectioning output it says that a
  changed extraction setting needs a new book.
  (b) Downstream settings (`editing_language`, `image_filters.segmentation`): on all three
  books the note says that the setting is changed in the settings and that the assessment
  updates when it is saved. None of the three notes of (a) is shown, on any of the books. The
  segmentation note also says that saving does not segment the images already extracted.
  Saving the setting through `PUT config` appends a `settings-change` version on each of the
  three books (as in AC-28), and starts no run.
  (c) While a run is active (`blockedReason: "run-active"`), an extraction-setting note on
  the Extract-only book says that the answer is known when the run finishes. It names
  neither a new book nor Replace. On the part it still shows the part note. When the run
  ends, the note follows the new step status. A downstream-setting note is the same during
  the run.
  The panel starts no run, and every note is in the five catalogs.
- [x] AC-42: An assessment write never refuses a re-run. On an Extract-only book with a
  node, the `contentToken` that `GET step-status` reports is the same before and after a
  Reassess, and before and after a `PUT config` whose hook appends a `settings-change`
  version. A replace built before a `PUT config` that changes `editing_language`, and sent
  after it, is accepted: this is the order "Save & Re-run" uses. The edits that change the
  book still change the token: a metadata edit (whose hook also appends a version), an image
  decision, an upload and a spreads re-apply.
- [x] AC-43: An assessment whose pages changed is never shown as current. A book has the
  separate pages `pg004` and `pg005` and assessment v1, with `signals` on every page.
  (a) Failed append. The spreads route merges the two pages into `pg004005`, and the
  assessment append is made to throw. The route answers as it does today. After the book is
  opened again: `GET source-assessment` returns v1 with `freshness: "pages-changed"`; `GET
  step-status` carries `source-assessment-outdated` for `extract` and no `source-assessment`
  entry; `PageSummary.sourceFindings` is absent on every page; `BookSummary.sourceReadiness`
  is absent; the panel shows "The pages changed after this assessment" with Reassess and no
  grade, counts or finding rows; the sidebar shows no count; the `extract` pill is amber;
  `extract-report` prints the out-of-date line and does not take its exit code from v1.
  (b) Partial splice. The route is made to throw after it wrote `pg004005` and before it
  deleted `pg004`, and, as a second case, after it deleted `pg004` and before `pg005`. Each
  gives the same reads as (a).
  (c) Reassess after (a) and after each case of (b) appends v2 for the pages now in storage.
  A page whose fingerprint is unchanged keeps its `signals`. `pg004005`, which v1 did not
  assess, has `signals: null`, and its signal-fed kinds are listed with `reason:
  "no-signals"`. `freshness` is `"current"`, every surface of (a) shows v2, and v1 is still
  in the history, byte for byte.
  (d) Same id, other evidence. A page gives `"pages-changed"`, and a Reassess does not reuse
  its `signals`, when any one stored input differs from what v1 recorded for that page id,
  each tested alone with the others equal: the page text, the render row's hash, an
  extraction-written image row added, removed, or changed in hash, size, render method or
  bounds, the `positioned-text` data, and the `extraction-debug` data.
  (e) No false alarm. After a successful spreads re-apply the new version reads as
  `"current"`. Adding a crop, a segment, an upload or a translated image to a page, pruning
  an image, a new `image-filtering` or `image-meaningfulness` version, and a Reassess leave
  it `"current"` (AC-34).
  (f) A `PUT config` that changes `editing_language` on the book of (a) appends a version
  built from storage, which reads as `"current"`.
  (g) Round trip with the same ids and renders. From v1 with `figure_extraction_mode: off`:
  the spreads route merges `pg004` and `pg005` and the append is made to throw;
  `figure_extraction_mode: auto` is saved without an extraction, and the hook of that save
  is made to throw too, so v1 stays the latest version; the spread is un-applied and the
  append is made to throw again. The fixture is a pair of pages whose extracted images
  differ between the two modes. `pg004` and `pg005` are back, and their render rows have the
  hashes v1 recorded. Every surface of (a) still reports `"pages-changed"`, and none shows
  v1's grade, counts, findings or page badges. v1 is still in the history, byte for byte. A
  Reassess appends v2 in which `pg004` and `pg005` have `signals: null` and their signal-fed
  kinds are listed with `reason: "no-signals"`, every other page keeps its `signals`, and no
  evidence reference in v2 names an image id that storage does not hold.
- [x] AC-44: Text-layer stamps are reported without removal, and a Reassess still reports
  them. A fixture PDF with the same diagonal line of text stamped at the same place on four of
  its six pages (the share of pages and the shape that detection needs) is extracted with `remove_watermarks` off.
  (a) The four stamped pages have `signals.textWatermarkSignatures: 1` and the other two have
  `0`. `watermark-detected` is `warning` with those four pages in `pageIds`, `params.pages =
  4` and the recommendation `remove_watermarks: true`.
  (b) Nothing is removed. The extraction is the same as one made before this criterion's code
  existed: page text, page renders, images, positioned text and the debug record, which holds
  no `watermarks` entry.
  (c) A Reassess of the book appends a version with the same finding and the same field on
  every page, without opening the PDF.
  (d) A version whose pages carry `signals` without the field, as one written before PR 3c
  does, parses, and a Reassess of it lists `watermark-detected` with `reason: "no-signals"`
  for those pages.
  (e) The same fixture extracted with `remove_watermarks` on: no page's signals have the
  field, and the finding is `info` with `params.removedText`, as before.
  (f) When the detection throws, no page has the field, the kind is listed with `reason:
  "no-signals"`, and the extraction completes unchanged (AC-38).

## Test plan

Rule: `packages/pdf` tests assert signals only (`@adt/pdf` cannot import `@adt/pipeline`);
findings are asserted in `packages/pipeline` tests.


| AC | Level | Test file | Test title |
|----|-------|-----------|------------|
| AC-1 | integration | `packages/pipeline/src/__tests__/pdf-extraction.source-assessment.test.ts` | `AC-1: writes one valid source-assessment node per extract run` |
| AC-2 | unit | `packages/pipeline/src/__tests__/source-assessment.test.ts` | `AC-2: grades text-layer-empty by the empty-page ratio` |
| AC-3 | unit + integration | `packages/pipeline/src/__tests__/source-assessment.test.ts` (synthetic inputs, PR 2b; the visible bounds, #1437). cuaderno4 and cuaderno3 are local PDFs and have no automated test: their results are recorded in `docs/verification/spec-0021.md` | `AC-3: reports raster-overlay-split for nested rasters with mode-aware severity` and the other tests named `AC-3:` |
| AC-4 | unit + integration | `packages/pipeline/src/__tests__/source-assessment.test.ts` (PR 2b). cuaderno4 `pg012` is a local PDF and has no automated test: its result is recorded in `docs/verification/spec-0021.md` | `AC-4: reports figure-render-holes for a vector group over excluded rasters` |
| AC-5 | unit | `packages/pipeline/src/__tests__/source-assessment.test.ts` | `AC-5: reports whole-page-figure at 85 % page coverage` |
| AC-6 | unit | `packages/pipeline/src/__tests__/source-assessment.test.ts` | `AC-6: reports duplicate-images at 10 % shared hashes` |
| AC-7 | unit + integration | `packages/pipeline/src/__tests__/source-assessment.test.ts` (rule), `packages/pdf/src/__tests__/page-signals.test.ts` and `packages/pdf/src/__tests__/occlusion.test.ts` (box and rotate signals only, PR 3b) | `AC-7: reports page-geometry beyond 2 % deviation, rotation or differing page boxes` |
| AC-8 | unit | `packages/pipeline/src/__tests__/source-assessment.test.ts` | `AC-8: reports spreads-unmarked only with suggestions and spread mode off` |
| AC-9 | integration | `packages/pdf/src/__tests__/page-signals.test.ts` (counters, PR 3b), `packages/pipeline/src/__tests__/source-assessment.test.ts` (finding) | `AC-9: counts image decode failures without aborting extraction` |
| AC-10 | integration | `packages/pdf/src/__tests__/source-document.test.ts` (typed error wherever the extractor opens a PDF, permissions read), `packages/pipeline/src/__tests__/source-document-reads.test.ts` (the admission code, `assertSourcePdfNotLocked`, the CLI pre-check, the direct `extractPDF` call, and on a book with a complete record: source hash before page count) and `cli-invalid-pdf.test.ts` (the CLI), `apps/api/src/services/extract-password.test.ts` (`POST stages/run`: the 409, no run, no `extract` row, nothing cleared; the file replaced after the check on a fresh book, for an offered and bound retry and replace on a book with a readable record, and for an offered and bound retry on a book with an unreadable record; the two guard refusals unchanged) and `apps/api/src/routes/books.test.ts` (`GET source-pdf/info`: the 409), `apps/studio/src/lib/sectioning-error.test.ts` (the message, and the page's reading of it from an API error), `apps/studio/src/components/pipeline/stages/extract/ExtractLandingPage.rerun.test.tsx` (the Extract page says it from `GET source-pdf/info`, keeps saying it, and Run stays off), `packages/pipeline/src/__tests__/source-assessment.test.ts` (`pdf-encrypted` finding) | `AC-10: fails clearly on a password-required PDF and reports pdf-encrypted on restricted permissions` |
| AC-11 | unit + integration + browser | `packages/pipeline/src/__tests__/source-assessment.test.ts` (`sourceAssessmentWarning`, PR 2c), `packages/pipeline/src/__tests__/pdf-extraction.source-assessment.test.ts` (the `extract` event) and `apps/api/src/routes/stages.test.ts` (`GET step-status`) (PR 4c), `apps/studio/src/components/pipeline/components/SubStepPillRow.test.tsx` (PR 5b, after #1013) | `AC-11: extract step warning appears only with warning or critical findings or partial coverage` |
| AC-12 | integration | `apps/api/src/routes/source-assessment.test.ts` (the route and the page rollups), `apps/api/src/routes/source-assessment-writers.test.ts` (the spreads re-apply) | `AC-12: returns the latest assessment, nulls when absent, and page rollups`, `AC-28: every surface counts from the latest assessment after each trigger: a spreads re-apply` |
| AC-13 | unit | `packages/pipeline/src/__tests__/source-assessment.test.ts` | `AC-13: assessment is deterministic and provider-free` |
| AC-14 | unit + browser | `apps/studio/src/lib/source-assessment-messages.test.ts`, `apps/studio/src/components/pipeline/stages/extract/components/SourceQualityPanel.test.tsx` | `AC-14: every finding kind has a translated title, description and recommendation`, `AC-14: every kind the rules report once per page has a sentence for the whole group`, `AC-14: they are one row, with a few pages shown and every page's detail on request`, `a card with findings is a button that moves the view and the focus to the first row of its severity` (also `apps/studio/src/lib/source-assessment-view.test.ts`: `AC-14: findings of one kind, severity and recommendation make one group, with every page they name`) |
| AC-15 | browser | `apps/studio/src/components/pipeline/stages/extract/ExtractView.source-assessment.test.tsx`, `apps/studio/src/components/pipeline/StageSidebar.test.tsx` | `AC-15: page badges and the sidebar count follow the assessment` |
| AC-16 | integration + browser | `apps/api/src/routes/stages.test.ts` (PR 4a), `apps/studio/src/components/pipeline/stages/extract/ExtractView.source-assessment.test.tsx` (PR 5b) | `AC-16: poor readiness never disables run or export` |
| AC-17 | unit + integration | `packages/pipeline/src/__tests__/extract-report.test.ts` (exists from PR 0) | `AC-17: extract-report prints persisted findings and sets the exit code` |
| AC-18 | corpus + integration | `docs/verification/spec-0021.md` (recorded), `packages/pdf/src/__tests__/source-signals.test.ts` | `AC-18: false-positive bound on prac_math_vol2 and extract wall time within +5 %`; `AC-18: pixmap edge samples equal samplePageEdges of the PNG` |
| AC-19 | unit | `packages/pipeline/src/__tests__/source-assessment.test.ts` | `AC-19: reports raster-tiles for abutting rasters that union to a rectangle` |
| AC-20 | unit + integration | `packages/pipeline/src/__tests__/source-assessment.test.ts` (rule, PR 2c), `packages/pdf/src/__tests__/page-signals.test.ts` (`invisibleGlyphs`, PR 3b) | `AC-20: counts invisible glyphs and grades an OCR layer as a scan` |
| AC-21 | unit + integration | `packages/pipeline/src/__tests__/source-assessment.test.ts` (rules, PR 2c), `packages/pdf/src/__tests__/source-document.test.ts` (`source.structure` reads) and `packages/pipeline/src/__tests__/source-document-reads.test.ts` (the findings of a real extraction), PR 3c | `AC-21: reports optional-content layers and pdf-container forms and portfolios` |
| AC-22 | unit + integration | `packages/pipeline/src/__tests__/source-assessment.test.ts` (rule, PR 2c), `packages/pdf/src/__tests__/occlusion.test.ts` and `packages/pdf/src/__tests__/page-signals.test.ts` (`occludedRasters`, PR 3b) | `AC-22: reports raster-occluded for opaque content painted over a raster` |
| AC-23 | unit | `packages/pipeline/src/__tests__/source-assessment.test.ts` | `AC-23: reports mixed-page-types only when digital and scanned pages coexist` |
| AC-24 | unit | `packages/pipeline/src/__tests__/source-assessment.test.ts` | `AC-24: every remaining kind fires at its threshold and not below` |
| AC-25 | unit + integration | `packages/storage/src/__tests__/step-warnings.test.ts`, `packages/pipeline/src/__tests__/step-warnings.test.ts` (the shared persist helper), `apps/api/src/routes/books.test.ts` (`GET step-status`), `apps/api/src/services/sectioning-existing-book.test.ts` (the live event) (#1013); the `extract` event-versus-GET equality in `apps/api/src/services/extract-replace.test.ts` (a real Extract run) and its divergence after a later version in `apps/api/src/routes/stages.test.ts` (PR 4c) | `AC-25: step warnings are persisted typed, returned for done steps and cleared on restart` |
| AC-26 | unit + component + browser | `apps/studio/src/lib/step-warnings.test.ts`, `apps/studio/src/components/pipeline/components/SubStepPillRow.test.tsx` (#1013); the `es` rendering is checked in a browser, because Studio unit tests stub the Lingui macros, and the CI i18n job enforces complete catalogs | `AC-26: every step warning kind renders a translated summary`; `AC-26: a done pill is amber with a warning only when its step has warnings` |
| AC-27 | integration + component | `packages/storage/src/__tests__/step-warnings.test.ts`, `apps/api/src/services/part-service.test.ts` (part merge), `apps/studio/src/components/pipeline/components/SubStepPillRow.test.tsx` (amber pill and legacy line) (#1013) | `AC-27: older-writer round trips never revive stale warnings, adapt only the two released literals, and unknown kinds stay visible` |
| AC-28 | integration + browser | `apps/api/src/routes/source-assessment-writers.test.ts` (PR 4b), `apps/studio/src/components/pipeline/stages/extract/ExtractView.source-assessment.test.tsx` (PR 5b), `packages/pipeline/src/__tests__/extract-report.test.ts` (PR 6) | `AC-28: every surface counts from the latest assessment after each trigger` |
| AC-29 | unit + integration + browser | `packages/pdf/src/__tests__/occlusion.test.ts` (occlusion budget, PR 3b), `packages/pipeline/src/__tests__/source-assessment.test.ts` (pairwise cap and `incomplete`, PR 2b), `SourceQualityPanel.test.tsx` (the panel line, PR 5b), `packages/pipeline/src/__tests__/extract-report.test.ts` (the printed line, PR 6) | `AC-29: geometry passes stay within budget and report truncation` |
| AC-30 | component + browser | `apps/studio/src/components/pipeline/components/SubStepPillRow.test.tsx` and `packages/pipeline/src/__tests__/step-warnings.test.ts` (the named pages, #1013); the reload and OutputReview half in a browser check once SPEC-0013 lands, recorded in `docs/verification/spec-0021.md` | `AC-30: skipped pages stay discoverable after reload` |
| AC-31 | integration | `packages/pipeline/src/__tests__/pdf-extraction.source-assessment.test.ts` (direct `extractPDF`), `apps/api/src/routes/stages.test.ts` (API), `packages/pipeline/src/__tests__/extraction-admission.test.ts` (CLI DAG), and `apps/api/src/services/extract-resume.test.ts`, `extract-retry.test.ts` and `extract-replace.test.ts` (the re-run actions), all PR 2d | `AC-31: a refused rerun and a resume keep every assessment version (a direct call)` and `AC-31 (SPEC-0021): … (resume)`; `AC-31 (SPEC-0021): a retry or a replace starts the assessment again with the new extraction (retry)` and `(replace)`. In `stages.test.ts` and `extraction-admission.test.ts` the checks sit inside tests of the refusal and of the CLI run, marked by a `SPEC-0021` comment |
| AC-32 | unit + integration + browser | `packages/pipeline/src/__tests__/source-assessment.test.ts` (coverage, PR 2b; `sourceAssessmentWarning`, PR 2c), `apps/api/src/routes/source-assessment.test.ts` (`BookSummary`, PR 4a), `packages/pipeline/src/__tests__/extract-report.test.ts` (exit code, PR 6), `apps/studio/src/components/pipeline/StageSidebar.test.tsx` and `SubStepPillRow.test.tsx` (PR 5b) | `AC-32: partial coverage with zero findings is amber everywhere and exits 0` |
| AC-33 | unit + integration | `packages/pipeline/src/__tests__/source-assessment.test.ts` (rules, PR 2c), `packages/pipeline/src/__tests__/pdf-extraction.source-assessment.test.ts` (extract write equals Reassess, PR 2d) | `AC-33: an extraction without signals reports the missing checks as incomplete` |
| AC-34 | integration | `apps/api/src/routes/source-assessment-writers.test.ts` (PR 4b) | `AC-34: images added after extraction write no version and do not enter a Reassess` |
| AC-35 | integration | `apps/api/src/routes/source-assessment-writers.test.ts` (PR 4b), `packages/pipeline/src/__tests__/assess-source.test.ts` (`assess-source`, PR 6) | `AC-35: an imported ADT book is never assessed` |
| AC-36 | integration + component | `apps/api/src/services/part-service.test.ts` (part merge, cases (i) and (ii)), `packages/storage/src/__tests__/step-warnings.test.ts` (`mergeStepCompletion`, all three cases), `apps/api/src/routes/books.test.ts` (`"mixed"`), `apps/studio/src/components/pipeline/components/SubStepPillRow.test.tsx` (#1013) | `AC-36: merging recorded and legacy parts keeps typed warnings and reads as mixed` |
| AC-37 | unit | `packages/pipeline/src/__tests__/source-assessment.test.ts` | `AC-37: duplicate-images membership ignores later pruning` |
| AC-38 | integration | `packages/pdf/src/__tests__/source-signals.test.ts` (a failing pixel scan, PR 3a), `packages/pdf/src/__tests__/page-signals.test.ts` and `packages/pdf/src/__tests__/occlusion.test.ts` (a failing signal pass, PR 3b), `packages/pdf/src/__tests__/source-document.test.ts` and `text-watermark-signals.test.ts` (a failing document read or text-watermark detection, PR 3c), `packages/pipeline/src/__tests__/pdf-extraction.source-assessment.test.ts` (a failing collect or write, and the manifest hashes, PR 2d) | `AC-38: a failing assessment never fails or changes an extraction` |
| AC-39 | unit + integration + component | `packages/storage/src/__tests__/step-warnings.test.ts`, `packages/pipeline/src/__tests__/step-warnings.test.ts` (the rendering), `apps/api/src/services/sectioning-existing-book.test.ts` (a run), `apps/api/src/routes/books.test.ts` (the upgrade), `apps/studio/src/lib/step-warnings.test.ts`, `apps/studio/src/components/pipeline/components/SubStepPillRow.test.tsx` (#1013) | `AC-39: unreadable sectioning input is a typed warning on a done step only`, `AC-39: a v0.11.0 unreadable-input completion reads as the typed warning after upgrade` |
| AC-40 | unit + integration | `packages/pipeline/src/__tests__/source-reassess.test.ts` (the hook), `apps/api/src/services/extract-replace.test.ts` (the API runner, on a real Extract run) and `packages/pipeline/src/__tests__/pipeline-dag-metadata-assessment.test.ts` (the CLI DAG runner), all PR 4b | `AC-40: the metadata step appends a settings-change version`, once per runner |
| AC-41 | component | `apps/studio/src/components/pipeline/stages/extract/components/SourceQualityPanel.test.tsx` (PR 5b) | `AC-41: an extraction setting names Replace, the part's book or a new book`, `AC-41: a downstream setting is saved in place on every book`, `AC-41: an active run is a wait, not a new book`; the save half of (b) in `apps/api/src/routes/source-assessment-writers.test.ts` (PR 4b) |
| AC-42 | integration | `apps/api/src/routes/step-status-extract-rerun.test.ts` (PR 1: the token ignores the node), `apps/api/src/routes/source-assessment-writers.test.ts` and `apps/api/src/services/extract-replace.test.ts` (PR 4b: Reassess, the `PUT config` hook, and the save-then-replace order) | `AC-42: a new assessment version does not change the content token`, `AC-42: a replace sent after the settings save it was built before is accepted` |
| AC-43 | unit + integration + component | `packages/types/src/__tests__/source-assessment.test.ts` (`evidenceHash`, the `source-assessment-outdated` kind, PR 1), `packages/pipeline/src/__tests__/source-assessment.test.ts` (`sourceAssessmentFreshness` and `pageEvidenceHashes` with each input of (d) and each exclusion of (e), PR 2a; `reusableSignals`, PR 2d), `apps/api/src/routes/source-assessment.test.ts` (the reads, PR 4a), `packages/pipeline/src/__tests__/source-reassess.test.ts` (what a from-storage version reuses, PR 4b), `apps/api/src/routes/source-assessment-writers.test.ts` (fault injection in the spreads route: the failed append, both partial splices and the round trip of (g); the reads after each, Reassess and the config hook, PR 4b), `apps/api/src/routes/stages.test.ts` (the derived step warning, PR 4c), `SourceQualityPanel.test.tsx` and `StageSidebar.test.tsx` (PR 5b), `packages/pipeline/src/__tests__/extract-report.test.ts` (PR 6) | `AC-43: an assessment of pages the book no longer has is never shown as current`, `AC-43: a Reassess reuses signals only for unchanged pages`, `AC-43: a page back under its id with the same render and other images is out of date` |
| AC-44 | unit + integration | `packages/types/src/__tests__/source-assessment.test.ts` (the optional field), `packages/pdf/src/__tests__/text-watermark-signals.test.ts` (the count per page and per spread, nothing removed, a failing detection), `packages/pipeline/src/__tests__/source-document-reads.test.ts` (the finding with removal on and off, a Reassess with and without the field), `pdf-extraction.source-assessment.test.ts` (a fresh extraction evaluates every kind), all PR 3c | `AC-44: text-layer stamps are reported without removal and after a Reassess` |

Fixtures: cuaderno4 pages 1, 6 and 12 and cuaderno3 page 9 extracted in the test (the
PDFs are local corpus files, listed in `docs/verification/spec-0021.md`, not committed);
synthetic PDFs from `packages/pdf/src/__tests__/create-test-pdf.ts` (which today builds
fonts, images and clips only) extended with a `/Rotate 90` page, a CropBox ≠ MediaBox page, a
TrimBox page, an image XObject with a corrupt JPEG 2000 stream (mupdf decodes a truncated DCT
or a broken Flate image as a blank image and copies an RGB JPEG without decoding it, so
neither reaches a counted site), a 2 × 2 tiled image, an opaque rectangle over a raster,
a render-mode-3 text layer over a full-page image, an `/OCProperties` catalog with two
layers, a `/Collection` portfolio and a `/NeedsRendering` XFA stub (all raw content streams
and catalog objects, which `PDFDocument.addObject` builds; the Tr 3 page is already proven by
the 2026-10-29 probe), and an owner-password file if mupdf's `save({ encrypt })` supports it
in the pinned build — otherwise a tiny committed fixture with its provenance recorded;
`tests/fixtures/raven.pdf` for AC-1 and the pixmap-vs-PNG equality.

Corpus matrix: the taxonomy's five three-page samples (§11 of the document) become the
verification matrix in `docs/verification/spec-0021.md`, each row listing the kinds it must
trigger — print-ready InDesign export (`raster-tiles`, `page-geometry` TrimBox,
`needs-convert-colorspace`, `optional-content`, pasteboard content); picture book
(`whole-page-figure` with `liveTextOverlap`, `layered-artwork` soft masks, `raster-occluded`);
science or maths textbook (`figure-render-holes`, composite figures); scanned or mixed book
(`text-layer-empty`, `hidden-text-layer`, `mixed-page-types`); non-Latin script book
(`text-unmapped-glyphs`, `script-mismatch`, `watermark-detected`, `spreads-unmarked`). The
samples are requested from @Elias; they are committed only if small and rights-free,
otherwise kept as local corpus files like cuaderno4.

## Rollout

No feature flag: the assessment is additive, free and deterministic. An absent node means
no findings, badges or pill warning; the panel shows only its "Not assessed" state with
Reassess (§Lifecycle). Thresholds are exported constants so SPEC-0005 can tune them with corpus
evidence. Each PR is revertable on its own. Reverting PR 2d removes the node. The
extraction admission stays, and every consumer tolerates the node's absence.

**Release rule (decision 20).** PR 2d ships in the same release as PRs 3a and 3b (and 3c, unless
3c lands first). They may merge to develop in the order below, but no release is cut between
them, so no released build reports every new book as partially assessed.

Implementation PRs in dependency order, each within the SDD review budget (about 1,000 changed
lines, #1060). The first value-bearing PR after PR 0 touches no extractor code. Every kind is
named in exactly one rules PR, and every PR is opened as a draft until this spec is `approved`
on develop.

0. **#1009, adopted**: the read-only `extract-report` CLI (#1008) — text profile, image
   counts and duplicates, pruning, Extract LLM cost and cache attribution, `--compare`,
   `--csv`, `--json`. It is the baseline that measures every later PR (AC-2, AC-6, AC-18) and
   it defines `MIN_TEXT_LAYER_CHARS` and `TextProfile`. Already open at ≈ 745 lines across 13
   files, within the review budget; reviewed as one self-contained, read-only PR.
1. `packages/types`: schema, constants (moving `MIN_TEXT_LAYER_CHARS` and `TextProfile` from
   PR 0), registry rows, `BookSummary` field, and the node left out of the content token
   (`readExtractContentToken`, one list and one test; the token half of AC-42). Also
   `evidenceHash` on the page rollup and the `source-assessment-outdated` warning, typed beside
   `SourceAssessmentStepWarning` (the schema half of AC-43) (≈ 240).
   Builds on #1216 (merged), which added that function.
2. `packages/pipeline`:
   a) the skeleton that both later rule PRs register into (`PageAssessmentInput`,
   `SourceAssessmentInput`, `assessSource` with its rule registry, aggregation, readiness,
   `summary.incomplete`, `coverage` and `incompletePages`), `pageEvidenceHashes` and the pure
   `sourceAssessmentFreshness`, which the read side needs (the comparison half of AC-43),
   then the text and page-type rules:
   `text-layer-empty`, `script-mismatch`, `pageType`,
   `mixed-page-types`, `whole-page-figure`, `duplicate-images`, `spreads-unmarked`,
   `shape-flood`, `book-scale`; AC-2, AC-5, AC-6, AC-8, AC-13, AC-23, AC-37 (≈ 340);
   b) figure-geometry rules: `raster-overlay-split`, `raster-tiles`, `figure-render-holes`,
   `low-resolution-raster`, `layered-artwork`; the 200-raster pairwise cap; AC-3, AC-4, AC-19, the rule half of
   AC-29 and the coverage half of AC-32 on synthetic inputs (≈ 330);
   c) signal-fed and document rules, each recorded in `summary.incomplete` with `reason:
   "no-signals"` (book-scoped for the document kinds) while its input is null, never
   dropped: `ink-without-text`, `blank-page`, `text-unmapped-glyphs`, `hidden-text-layer`,
   `raster-occluded`, `image-decode-failed`, `needs-convert-colorspace`, `page-geometry`,
   `watermark-detected`, `pdf-encrypted`, `optional-content`, `pdf-container`; rollups and
   `sourceAssessmentWarning`, typed by `SourceAssessmentStepWarning` from PR 1, so that this PR
   does not wait for #1013 and PRs 2b and 2c can be reviewed side by side; the rule halves of AC-7, AC-9, AC-10, AC-11,
   AC-20, AC-21, AC-22, AC-24 and AC-33 (≈ 380);
   d) the write: `pdf-extraction.ts` (the collector, and the guarded write after the manifest
   is complete), `assessmentSettings` from both callers (the CLI DAG and
   `apps/api/src/services/stage-runner.ts`), `pageInputFromStorage` (extraction-written images
   only), and `reusableSignals` (the reuse half of AC-43). The write goes in the attempt body that #1219 shares between a first extraction and
   a reset, so this PR builds on the Extract re-run PRs (#1216, #1218, #1219, #1220, merged). No
   guard is added to `extractPDF`, the CLI DAG or `makeBeforeRun` (§Lifecycle); AC-1, the
   corpus halves of AC-3 and AC-4, AC-31, the write half of AC-33, AC-38 (ii) (≈ 330). Ships
   in the same release as PRs 3a and 3b (release rule above).
3. `packages/pdf` (signals only; reverting any of these degrades — its kinds become
   `incomplete` with `no-signals`, the pngjs call returns — rather than removing the node;
   every pass is failure-isolated and changes no extraction output, AC-38 (i) and (iii)):
   a) the pixmap pass: `renderPageForExtraction` and its three paths (the image-watermark
   render, `renderPageFiltered` and the plain render) return the pixmap alongside the cleaned
   rasters, and the spread path does the same; `inkFraction`, edge samples,
   `pdf-extraction.ts` switched to them; AC-18 (≈ 300);
   b) page counters and reads: glyph and `ignoreText` counters, failure counters, the
   occlusion pass with its work budget and `truncated`, page boxes, annotations, per-raster
   colour class and masks; fixtures; AC-9, the signal halves of AC-7, AC-20, AC-22 and AC-29
   (≈ 370);
   c) document reads: permissions, `PdfPasswordRequiredError` and its
   `EXTRACTION_PASSWORD_REQUIRED` mapping through admission, `assertSourcePdfNotLocked` and
   its two callers in the API (`POST stages/run` before a run is created, `GET
   source-pdf/info`), the Studio message, `source.structure`,
   `producerFamily`, always-on text-watermark detection with its per-page count in the
   optional `SourcePageSignals.textWatermarkSignatures` (the one addition to PR 1's contract,
   decision 37), and the removed-watermark record for `watermark-detected`; fixtures; AC-10
   with its HTTP-boundary tests, the signal half of AC-21, AC-44 (≈ 300).
4. `apps/api`, in three PRs so that only the last one waits for #1013:
   a) the read side: the GET route with `freshness`, the `PageSummary` and `PageDetail`
   fields, `BookSummary.sourceReadiness` with coverage, all three withheld when the pages
   changed; AC-12, the API halves of AC-16 and AC-32, the read half of AC-43 (≈ 220). Needs
   PR 1 and PR 2a;
   b) the writers: the reassess route (refused for imported books and unreadable
   extractions), the spreads re-apply recompute, the `PUT config`, `PUT metadata` and
   metadata-step hooks in both runners, every one of them building from storage with
   `reusableSignals`; AC-34, AC-35, AC-40, the trigger half of AC-42, the API half of
   AC-28, the save half of AC-41 (b), and the fault-injection and repair halves of AC-43
   (≈ 340). Needs PR 2d;
   c) the derived `source-assessment` entry in `GET step-status` and on the `extract`
   `step-complete` event, and `source-assessment-outdated` in its place when the pages
   changed; the API halves of AC-11 and AC-25, the step-status half of AC-43 (≈ 120). Needs
   #1013 and PR 2c.
5. `apps/studio` a) shared validation components, messages map, hook, catalogs (≈ 320);
   b) panel (with the not-assessed, outdated, pages-changed and incomplete states and the
   Reassess button), page badges, page detail, sidebar with the partial and pages-changed
   markers, and the note on how to apply a `setting` recommendation, chosen by setting key;
   AC-14, AC-15, AC-41, the pill half of AC-11, the Studio half of AC-43, the browser halves
   of AC-16, AC-28, AC-29 and AC-32 (≈ 500). Needs #1013 and, for AC-41, #1216. The panel
   starts no run of its own: a Replace goes through the Extract settings and their
   confirmation (#1220).

6. CLI: `extract-report` source section on top of PR 0 (still read-only) with the incomplete
   line, the documented exit code and `summary.coverage` in `--json`; the `assess-source`
   subcommand (refused for imported books), and the out-of-date line; AC-17 and the CLI
   halves of AC-28, AC-29, AC-32, AC-35 and AC-43 (≈ 250).

**#1013 implements §Step warnings** (its original fix, #1012, the image passes naming the
pages left unchanged, moved to #1141, which is stacked on it): `StepWarning`, the event field, the column, the API field, the
Studio rendering, AC-25 to AC-27 and AC-30 (≈ 600 lines with tests and catalogs). The
2026-11-04 revision changes what it implements: the completion-stamped envelope, parsing each
element on its own with `unrecognized`, the `source-assessment` kind never persisted, and the
SPEC-0017 disclosure for provider text. The 2026-11-13 revision adds:
- an envelope on every completion (`items: []` when clean);
- the legacy-completion adapter for the skip message, with `stepWarningSources`;
- `message` always set (NULL when clean), an English rendering that differs from the legacy
  literal, and a part merge that carries `completed_at`, `message` and the envelope;
- `incompletePages` on the `source-assessment` kind;
- the narrowed AC-25 equality and the new-skip case of AC-27(b);
- the `unrecognized` popover line ("N warning(s) this version of ADT Studio can't show") and
  `pageIds` on `pages-skipped` and AC-30's popover naming the skipped pages;
- `step_runs.message` holding only the rendering of persisted warnings.

The 2026-11-17 revision adds the mixed-part merge: `legacyParts` on the envelope, legacy
parts' adapted warnings combined into `items`, `"mixed"` in `stepWarningSources`, the
older-version disclosure line for a mixed step, and AC-36.

The 2026-11-23 revision adds: the `sectioning-unreadable` kind and AC-39; every `step_runs`
write through `telemetryRun`; `markStepSkipped` keeping its message; the executor return and
the shared persist helper for the CLI DAG. It also set the rule that #1013 ships in the
first release that contains #884. v0.11.0 overtook that rule, and the next revision replaces
it.

The 2026-12-04 revision adds: the second frozen pattern of the legacy adapter, for the
unreadable-input message that v0.11.0 writes, with its bounds; an English rendering of
`sectioning-unreadable` that contains the released text and does not match the anchored
pattern; the upgrade cases of AC-27 (a) and (b), AC-36 (iii) and AC-39; and the
`source-assessment-outdated` kind in the union and in the Studio messages, derived and never
persisted, like `source-assessment`.

#1013 adopts these before it leaves draft. #1141 is stacked on it, and #1015, stacked on
#1141, then emits `summary-missing`.

### Prerequisites and related work

| PR | Relation | What this spec takes from it |
|---|---|---|
| #1009 `extract-report` CLI (#1008) | **Adopted as PR 0**, owned by this spec | The baseline report, `MIN_TEXT_LAYER_CHARS`, `TextProfile`, the exit-code convention, the `--compare` / `--json` surfaces PR 6 extends |
| #1013 image-pass failures (#1012) | **Implements §Step warnings**; hard prerequisite of PR 4c, PR 5b and AC-11. PR 2c and PRs 4a and 4b do not wait for it (§Rollout) | The typed step-warning channel: `StepWarning`, the `step-complete` field, `step_runs.warnings`, `stepWarnings` in `GET step-status`, the translated amber pill, and the console sink printing `event.message` |
| #1141 image-pass pages unchanged (#1012) | Stacked on #1013 | Emits the `pages-unchanged` step warning |
| #884 SPEC-0003 sectioning lifecycle | Merged (42f25a21c), released in v0.11.0 (2026-11-28) without #1013 | The extraction manifest and the admission in `extractPDF` and the CLI DAG, which are the common boundary of the history guarantee (§Lifecycle, AC-31); `attemptId` for `assessedExtraction`; `telemetryRun`; the `sectioning-unreadable` outcome, and the released free-text form of it that the legacy adapter reads |
| SPEC-0003 Extract re-run amendment (#1214; amendment #1215, merged 2026-11-27; PRs #1216, #1218, #1219, #1220, merged 2026-11-30 to 2026-12-02) | **Prerequisite of this amendment's re-run passages, of PR 1 (#1216), of PR 2d (#1219) and of AC-41 and AC-42** | Resume, retry and replace on an Extract-only book; the attempt body shared by a first extraction and a reset, where the node is written; `extractRerun` in `GET step-status`, which the panel reads; the Extract-owned node list that makes the reset delete the node and the Extract-only check accept it; the content token, which leaves the node out; the part-settings refusal (decisions 32 to 34, AC-31) |
| "Save & Re-run" as one server operation (#1254) | Related, not a prerequisite | Today Studio checks, saves and then sends the run. If the server later saves the settings and admits the run in one operation, the `PUT config` hook runs inside it; decision 34 holds either way |
| SPEC-0010 safe reruns (#886, in review) | Related, no longer a prerequisite: #884 landed the admission this spec needed | The node stays out of the manifest inventory, and verified reuse writes nothing. If SPEC-0010 later admits reruns of a book with downstream work through the API, its outcomes replace the `prepareSectioningRun` refusal |
| SPEC-0013 page-failure recovery (#889, in review) | Owner of skipped-page records; AC-30's OutputReview half depends on it | `pages-skipped` is a count that links to SPEC-0013's per-page recovery records and OutputReview; it never replaces them (AC-30) |
| SPEC-0017 connectivity handling (#950, in review) | Owner of error disclosure | Provider error text in `pages-unchanged` and `summary-missing` is shown through its technical-details disclosure once it lands (outstanding; until then Studio shows the text on a labelled line, see AC-26); its classified wording replaces the generic line once it lands |
| SPEC-0020 figure cleanup (#993, in review) | Recommendation target; shares `ExtractPageDetail` | `figure-cleanup` opens its entry point; an accepted cleanup writes no assessment version (§Lifecycle); R-h is a proposed extension that needs its owner's agreement |
| SPEC-0016 AI setup recommender (#932) | Future consumer | None today: its first slice is pre-Create; consuming the node later is an integration, not a dependency |
| #1011 identical images judged once (#1010) | Merged (725632947) | `duplicate-images` recommends `none` because #1011 already judges exact duplicates once. Its membership is built from extraction-time evidence and is independent of `planHashDedup`'s pruning-dependent count (decision 26) |
| #1015 book summary for scanned books | Related; stacked on #1141 | Emits the `summary-missing` step warning (§Step warnings) when the summary call fails; it consumes page renders the same way a later vision text-recovery spec would route `text-layer-empty` pages |
| #1106 image-watermark removal (#1105) | Merged (8f34af99b) | The render paths PR 3a restructures; the cleaned images the checks measure; `watermark-detected`'s removal-on record; AC-18's baseline (decision 23) |
| #1104 add images in Extract | Merged (8b454f658) | Images with `source` `crop`/`upload` are not inventory (decision 22); the page detail's "Crop from page" control next to the findings list |
| #803 round-trip ADT import (#705) | Merged (38977d14e) | Imported books are not assessed (decision 21) |

Verification record: `docs/verification/spec-0021.md` with the corpus table (books,
findings, counts, wall time) before the status moves to `implemented`.

### Experiments scheduled by this spec (experiment lane, ≤ 2 weeks each, `docs/experiments/`)

| Exp | Question | Data | Freezes |
|---|---|---|---|
| E1 | `text-like-structure` precision and recall | qa784 (30 hand-labelled pages), cuaderno4 empty pages; PNLD pages as negatives | band height range, minimum bands, coefficient of variation |
| E2 | `outlined-text` thresholds | synthetic fixture via `create-test-pdf.ts`; any customer PDF with outlined text | fill count, row count |
| E3 | `garbage-text` bounds | FM Sinhala fixture before remapping (`fm-sinhala.test.ts`); PNLD and cuaderno text as negatives; the taxonomy's non-Latin sample | vowel-ratio bounds, PUA rate, Arabic presentation-form rate (U+FB50–U+FDFF, U+FE70–U+FEFF), space ratio (glyph-by-glyph text with no U+0020) |
| E4 | `crop-cuts-ink` thresholds | #901 crops (21 pages), cuaderno4 overlay bounds | band width, continuation ratio |
| E5 | effective-DPI, colour-space and layered-artwork distributions | every raster in the corpus | info/warning cut-offs; the taxonomy flags < 150 ppi, the draft rule < 100 dpi — E5 picks between them |
| E6 | render-byte stability | 5 processes × 20 pages | whether `ExtractedImage.hash` and the LLM cache key should hash pixmap pixels instead of PNG bytes |
| E7 | deterministic-skip rules for meaningfulness (O1 below) | qa784 baseline verdicts | agreement floor (≥ 95 %), token saving (target −30 % calls) |
| E8 | stacked-raster composite audit (R-a below) | 30 random `raster-overlay-split` pairs across the corpus, manual review | default on or off |
| E9 | RAM and page limits for `book-scale` (#957) | a synthetic 500-page PDF, RSS over time | warning thresholds |
| E10 | render-vs-raw diff on directly decoded rasters (the taxonomy's "match what the page shows"): warp the decoded raster by its placement and clip, diff against the page render | the taxonomy's picture-book and InDesign samples, cuaderno4 | cost per raster, diff threshold, and whether it should replace the structural `raster-occluded` rule in v2 |
| E11 | inverted CMYK JPEGs (Adobe APP14 transform, `/Decode [1 0 …]`): does mupdf decode them correctly in `classifyImageColorSpace`'s path | a synthetic APP14 CMYK JPEG and one with an inverting `/Decode` | promote to a warning kind if any comes out as a negative; otherwise nothing |

### Follow-ups this spec references but does not own

Remedies, each gated by a measurable criterion and triaged on its own (fast lane unless
the triage says spec):

- **R-a Composite stacked rasters regardless of `figure_extraction_mode`** behind a new
  config `composite_stacked_rasters` (default on; added to `EXTRACTION_CONFIG_KEYS` in
  `packages/types/src/fingerprint.ts`): one page-crop over the union of the pair's bounds via
  `cropFigureFromPageRender` (`extract.ts:3892`), members added to `coveredRasterHashes`.
  Gate: cuaderno4 yields ≥ 25 owl composites and 0 "narrow cropped fragment" prunes;
  `prac_math_vol2` image count unchanged; E8 audit. Changes extraction output, so triage
  decides between fast lane and its own spec.
- **R-b Prune guard for a contained overlay** in `off` and `all` modes (extend the auto-only
  guard at `image-meaningfulness.ts:303-326`): with R-a off, 0 overlay prunes on cuaderno4.
- **R-c No holes**: a vector group overlapping excluded rasters renders as `page-crop`
  (decision at `extract.ts:4140-4152`); `pg012_im012` contains the photos; ≤ 3 % of PNLD
  vector figures flip render method.
- **R-d** Crop padding by an ink test and ink-adjacency group merge (after E4).
- (R-e and R-f are not used; the ids are not reassigned.)
- **R-g** Align the background-split comment with the code (`extract.ts:2247-2251` vs
  4031-4037).
- **R-h Describe what the page shows**: alt text, captions and meaningfulness verdicts for a
  raster flagged `raster-occluded` are generated from its page-crop, never from the raw
  raster, so labels hidden under answer boxes cannot leak into them. **A proposed extension of
  SPEC-0020 (#993) that needs its owner's agreement.** SPEC-0020's current scope covers
  user-directed candidate generation and acceptance, not automatic input selection for
  captions or meaningfulness. R-h is about which input those calls read, not about
  regenerating anything automatically. Until SPEC-0020's owner accepts it, R-h is unowned, and
  this spec only supplies the `raster-occluded` signal it would key on. The taxonomy's
  remediation design goes to SPEC-0020 as input either way.
- **R-i Annotations in renders**: decide whether `toPixmap` should pass `showExtras = false`
  (review stamps and notes are drawn into page renders and page-crop figures today), gated on
  `annotations-present` counts from the corpus. Changes extraction output.

Optimisations the assessment enables:

- **O1** Deterministic verdicts skip the meaningfulness call: exact duplicates (done by #1011),
  small decorations repeated on ≥ 5 pages, standalones replaced by an R-a composite, a
  full-page raster on an image-only page (E7 gate).
- **O2** Downscale sub-images for classification (roadmap experiment).
- **O3** Stable render hashes (E6) for fewer cache misses.
- **O4** Bound `extraction-debug` (≤ 200 groups per page, ≤ 20 shapes per group, 0.1 pt
  rounding) and give it a zod schema and registry row — separate fast-lane PR.
- **O5** One pixel pass per page shared by the ink signals, the edge samples (done by this
  spec) and the page-crop decodes (`cropPng` decodes the whole page PNG once per page-crop
  figure, `extract.ts:3892-3930`; `stitchPngsHorizontally` decodes both halves of a spread).
- **O6** Compute `grayscaleStdDev` while the raster is still a pixmap so
  `classifyPageImages` skips a decode.
- **O7** Opt-in vision spot check on ≤ 5 flagged pages with the cheapest model, cached — v2.

## Open questions

1. Post-image-pass enrichment ("and the overlay was then pruned", "whole-page figure kept")
   as a read-time join against `image-filtering` in the API — yes or no. Owner:
   @gbergengruen, by spec approval.
2. Thresholds for `low-resolution-raster`, `text-unmapped-glyphs`, `whole-page-figure`
   (85 % / 25 %) are frozen after E5 and the corpus run in PR 3a. Who signs off: the product
   reviewer of this spec, before PR 3a merges.
3. Persisted acknowledgement ("Mark checked", a new node version with `acknowledgedAt`) —
   product call, not blocking. Owner: product reviewer, by spec approval.
4. `outlined-text` as a v1 proxy (0 chars plus a high `totalVectorShapes`) or wait for E2.
   Owner: @gbergengruen, by spec approval; default: wait for E2.
5. `BookSummary.sourceReadiness` in the books list — keep if the list benchmark (#996)
   holds, otherwise read on demand. Owner: @gbergengruen, decided in PR 4.
6. Resolved 2026-10-29: in spread mode `spread-suggestions` is always `[]`
   (`pdf-extraction.ts:256-258`), so `spreads-unmarked` disappears once spreads are marked; no
   subtraction is needed.
7. R-a: fast lane or its own spec — triage. Owner: the maintainer who triages R-a, after E8.
8. `figure-render-holes` is defined on the figure's `bounds` joined by `imageId`, not on
   `extractionDebug.groups[].groupBbox` (which lacks the spread `xOffset`), and keys on
   `renderMethod: "vector"` plus an uncovered raster overlap ≥ 50 %, not on `hasImages`
   (SVG `<image>` elements set it in `off` mode too, `extract.ts:3149-3189`). Confirm on
   cuaderno4 `pg012` in PR 2d; if the join misses, PR 3b records `overlappedRasterImageIds`
   at the render decision as originally drafted. Owner: @gbergengruen, in PR 2d.
9. `optional-content`: is naming the layers enough, or should a later setting choose the
   language layer to extract (the taxonomy's "ask which language layer")? That setting would be
   an `EXTRACTION_CONFIG_KEYS` entry and a new `SourceRecommendation` key. Product call; v1
   names the layers only. Owner: product reviewer, not blocking.
10. `mixed-page-types` threshold (minority ≥ 5 % of pages for a warning) and the 50 %
    scanned-book corroboration are first guesses, frozen with the corpus matrix run in PR 3a.
    Owner: product reviewer, with OQ2.
11. Resolved 2026-12-09 (PR 4a): the freshness read (decision 35) cost 0.8 to 1.4 ms per
    page through the storage's per-page reads, ten times the prototype. The owner's
    decision: make the fingerprint cheap. `pageEvidenceHashes` reads the book in four reads
    and hashes the two nodes as stored text (0.15 to 0.2 ms per page), and the API remembers
    the comparison per state of the book's database (§Lifecycle, Cost). No surface compares
    less than the fingerprint. The books list serves the grade from a remembered comparison
    only; whether it keeps the field at all stays with OQ5.
