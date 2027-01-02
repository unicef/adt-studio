# #1206 — Affected-owner projection and Storyboard notice links (2026-12-27)

Bounded slice of [#1206](https://github.com/unicef/adt-studio/issues/1206) (AC2 owner naming and the
discoverability part of AC3). It does **not** close #1206. Base: `develop` at `edc6ae02c`.

## Contract

- `GET /books/:label/step-status` adds `storyboardSourceDifferences: StoryboardSourceDifference[]`
  (`{ pageId, sectionId, layout: "reflowable" | "fixed" }`, Zod schema in `@adt/types`). It lists the
  stable owners whose selected saved rendering's recorded source proof differs from today's saved
  source, in active page/part order then rendering order; `[]` when none. Older servers omit it and
  Studio treats that as `[]`.
- It is an observation of divergence, not a currentness claim. The comparison is the existing one
  (`storyboardSourceDifferences` in `@adt/pipeline`), unchanged in its rules: no recorded baseline
  (legacy) is unknown, never changed; a recorded layout change counts; the legacy whole-inventory
  fixed proof keeps its original qualification. Pruned, missing, ambiguous and unowned renderings are
  not owners here; they remain coverage/ownership diagnostics.
- `storyboardSourceWarnings` (package warnings) keeps its one-per-page `{ kind, pageId }` shape and is
  derived from the same projection. The `storyboard` entry of `sourceUpdateStages` is set exactly when
  the projection is non-empty.
- The Storyboard read model caches owner differences in the existing per-page facts, so one
  comparison per changed page serves both the owners and the page warning; unchanged polls recompute
  nothing. GET writes nothing and builds no package.

## Studio behaviour

- The existing Storyboard source notice keeps its retained-output sentence and adds a count and the
  owners grouped by source page. An owner gets a link only when its stable ID resolves to exactly one
  current section (`currentSectionLocations`). Links use the current
  `/books/:label/storyboard/:pageId?sectionId=` route and are re-resolved against the page detail on
  arrival. Fixed, missing, blank and duplicated owners are shown by ID without a link, each with its
  own reason (fixed layout; appears more than once; not available in the current pages). The open
  owner is shown as current text, except while the overview grid is shown. Only the summary sentence
  and count form the live region; the owner links and the toggle sit outside it. Preview's notice is
  unchanged.
- `UnsavedChangesGuard` also blocks a dirty same-page Storyboard navigation that changes the
  `sectionId`/`comment`/`section` link. Stay leaves the URL, owner and draft unchanged; nothing
  navigates later. A failed Save & leave stays put. A successful save, or Discard (which now
  clears the editor in place, because a same-page change keeps it mounted), opens exactly the
  requested owner. If a dirty surface cannot discard in place, Discard is not offered for this
  change. A surface can refuse at that moment (the Storyboard editor does while a version restore
  is running), and the guard then stays without navigating. The AI-image confirmation runs before
  any owner link navigates.
- After a section link has been applied, any in-page move to another section (arrows, header
  buttons, the sidebar) removes the stale `sectionId`, and a legacy `section` ordinal with it, from
  the URL (replace). A later link back to that owner is then a real navigation that the guard
  decides, never a same-URL no-op or a confirm-only fallback. Nothing is removed while the link is
  still being applied, and comment links keep theirs.
- An owner link followed from the overview grid leaves the grid and opens exactly that owner, on the
  same page or another. When the target page's detail is already loaded, the arrival happens in the
  same update as the page change, and the book layout's section reset no longer overrides it.
- A stale `sectionId` link without a comment shows "This section is unavailable in the current book."

## Verification

| Boundary | Test |
|---|---|
| Projection: partial/all clear, old-render restore, legacy, layout change, pruned, legacy fixed proof | `packages/pipeline/src/__tests__/storyboard-source-state.test.ts` |
| HTTP: exact owners through edit, targeted clearing, restore and reopen, unchanged by attempt records, active part window, read-only | `apps/api/src/routes/storyboard-source-sync-acceptance.test.ts` |
| Cost: one comparison per changed page, none on an unchanged poll | `apps/api/src/services/storyboard-read-model.test.ts` |
| Mounted real router, guard and notice: same and cross page, reordered and duplicate IDs, Stay, failed and successful save, Discard, stale target, notice transitions with a draft, AI-image confirmation. The stale-URL state (follow A, move to B by arrow or by the sidebar's section-nav control, edit B, open A) is covered clean and dirty: Stay, failed and successful save of B, and Discard. Also covered: a legacy ordinal cleared with the stale owner; overview same-page, same-URL and cross-page links; separate duplicate and missing text; links outside the live region; and refused in-place discard. The test layout includes the book layout's page-change section reset. Each case failed before its fix | `apps/studio/.../storyboard/StoryboardView.owner-links.test.tsx`, `UnsavedChangesGuard.test.tsx` |

Targeted mutations, each restored byte-identically (source and built output): reporting every owner
of a changed page fails 6 exact-ID assertions; not blocking the same-page owner change fails 4
guard tests; skipping the in-place discard fails 2.

Local browser checks used a synthetic two-page reflowable fixture, a local API and the Studio dev
server. No provider calls were made. Chromium and WebKit (Playwright 1.58.2) covered: initial load
and revisit; same-page and cross-page links; Enter on a focused link; dirty Stay, Discard, cross-page
Stay; a version-conflict save and a text-mirror save refusal, both of which kept the draft; a
successful save opening the requested owner; and partial clear, all clear and old-render restore,
with the saved preview shown throughout. The clearing transitions were applied to the fixture with
the storage publication functions between page loads, not through UI re-render.

A second pass covered three more things. First, a fixed positioned owner whose ID matches a
semantic row (`p3_sec001`) is shown as named text with no link. Second, the stale-URL flow: the URL
drops A after the in-page move, and Stay, Discard and a successful save of B go through the guard
dialog. Third, a real source edit: the role of a text node was changed in the editor's role
selector and saved (PUT 200, Sectioning version +1, rendering version unchanged, no run or
re-render request). The notice then named that section, the editor's DOM subtree was kept (no
remount), and the retained saved output stayed in the preview. Text edits in the inline field go
through the Storyboard save (text mirror or manual HTML) path; the role edit is the source-edit
evidence.

A third pass, also in both engines, followed owner A, chose B in the Storyboard sidebar, and clicked
A again. Clean, A opened. With a draft on B, the guard dialog appeared: Stay kept B and its draft,
Discard opened A, and Save & leave saved B (PUT 200) and opened A. From the overview grid, a
same-page link, a cross-page link and a link to the already selected owner each left the grid
and opened that owner. No "(open)" marker was shown while the grid was displayed. The first run of
this pass found that the cross-page overview link opened section 1. That was the layout reset
described above; it is now fixed.

## Limits

- Fixed-layout owners are named without a link until fixed display mapping is decided. Missing
  and duplicated owners are covered by mounted tests only, not in the browser.
- Externally caused changes appear on the next step-status read (save, run or revisit). Idle
  step-status is not polled.
- With the browser's default settings, WebKit's Tab key skips links. This is a platform default;
  Chromium reaches both links in order.
- Observed: the inline field commits its draft on blur, and the "Generated before your latest
  edits" card above the notice then gains a line (`SourceGenerationNotice`, shown while there are
  unsaved changes; that file is not changed here). The notice moves down about 22 px, so a click
  begun on a notice link while the field is still focused can land beside the link. Missed
  clicks on other controls below the card were not measured.
- Discarding is not transactional across surfaces: if one of several dirty surfaces refuses, the
  others are already discarded. Activity sections can register an activity draft alongside the
  section editor: a restore-time refusal can therefore leave the page open after the activity
  draft has been discarded.
- Not covered: native Electron, Windows/Linux, screen readers, and the queued (TaskService)
  re-render path in the browser.

Local validation environment: the first browser pass used process-name matching when stopping its development servers. The commands did not record matched processes, so impact on other local API servers is unknown. The follow-up pass stopped only verified, individually recorded server PIDs.
