---
id: SPEC-0032
title: Keep an imported book's page framing through re-export
status: draft
owner: "@Eliezir"
approvers: []
issues: ["#1051"]
prs: []
adr: ""
created: 2026-12-05
updated: 2026-12-06
---

## Problem (with evidence)

An ADT page is a Studio-generated shell around one `<section>`:

```html
<body class="min-h-screen flex items-center justify-center">      <!-- web.ts:1846 -->
  <main class="w-full">                                            <!-- web.ts:1768 -->
    <div id="content" class="container mx-auto max-w-5xl bg-white rounded-lg px-24 … opacity-0">
      <section data-section-id="pg019_sec001" …>…</section>
```

The `#content` element sets the page's width, padding and background. `<body>` centres
the page vertically. The import keeps only the `<section>`, so all of that is lost on the
next export (#1051).

**Reproduction (2026-12-05).** A 20-page Spanish workbook generated in Studio, with
reader defaults (light theme, full bottom dock, large icons) and two locked settings.
Sandboxed API, no app data touched.

1. Export the ADT (`1-original.zip`).
2. Import it untouched and export again (`2-reexport.zip`).
   - The reader settings survive. #1198 fixed them (`reader-settings.ts`), and a default
     chosen at export time still overrides the recovered one.
   - **Every reading and activity page loses its `#content` classes.** On
     `pg019_sec001`, `container mx-auto max-w-5xl bg-white rounded-lg px-24 max-lg:px-12
     max-sm:px-6 pt-12 pb-12` becomes `opacity-0`.
     - At 1280×860 the page's box goes from 1024 px wide and centred to 1265 px wide at
       the left edge.
     - Text runs to the window edges, and the card background and padding are gone.
     - This happens to all 20 content pages, with no edit outside Studio.
   - Quiz pages are unchanged: Studio rebuilds them from its template either way.
3. Edit the export the way an external agent would (`3-edited.zip`):
   - `pg013`, the opening map page: `<body class="min-h-screen">` (no vertical centring)
     and `<main class="w-full pt-4">`. The page is a centred map image about 610 px wide,
     inside an 896 px `#content` column (`max-w-4xl`);
   - `pg015`: the `#content` classes `max-w-4xl p-6 bg-white` become `max-w-2xl px-10
     py-16 bg-amber-50`. `container content mx-auto` is kept.

   Then import and export again (`4-edited-reexport.zip`). Every edit is reverted.
   - On `pg013` the visible change is the width: the 896 px column becomes 1265 px. Both
     the edited page and the round-tripped one are taller than the window, so vertical
     centring makes no visible difference at 1280×860.
   - The import review shows its general "Changed since it was exported" notice
     (`use-review-model.ts:275`), because the edited pages fail their export fingerprints
     (`bundle-reader.ts:495-499`). It says nothing about framing. The compatibility check
     reports no issue.

**Where it is dropped.**

- `projectImportedHtmlSection` serializes only the `<section>`
  (`packages/pipeline/src/adt-round-trip/html.ts:418`). The seed stores that as the page's
  `web-rendering` HTML (`apps/api/src/services/adt-import/seed/storyboard.ts:160`).
- Studio's own renders store the wrapper and the section together. The original book's
  `web-rendering` for `pg019` starts with `<div class="container mx-auto max-w-5xl …"
  id="content">`. Every renderer that frames a page honours a stored `<div>` wrapper:
  - export (`packages/pipeline/src/packaging/web.ts:1749`);
  - the packaged Preview, which calls the same `renderPageHtml`
    (`apps/api/src/routes/adt-preview.ts:1293`, `:1376`);
  - the Storyboard editor (`BookPreviewFrame.tsx:658`). When the editor saves, it keeps
    a wrapper that has attributes (`iframe-html.ts:56`);
  - section screenshots (`packages/pipeline/src/screenshot-html.ts:78`).

  So an imported page is the only kind of page whose stored rendering has no wrapper.
- Quiz pages are rebuilt from quiz data (`web.ts:607`, `skipContentWrapper: true`), with
  the template's fixed `#content` classes (`web.ts:2062`). Nothing an outside edit
  changes on a quiz page's `#content` can survive.
- #803 added a partial workaround. `getImportedAdtPresentationAssets`
  (`apps/api/src/services/adt-import/presentation.ts:45`) collects the `#content`
  classes of **every** archive page into one set. The editor and screenshots wrap each
  imported page in that set (`apps/api/src/routes/pages.ts:1632`,
  `BookPreviewFrame.tsx:659`).
  - **The set contradicts itself.** For this book it is `max-w-4xl max-w-5xl p-0 p-6
    px-24 … min-h-screen flex items-center justify-center`: two widths, three paddings,
    and the quiz pages' vertical centring.
  - **Export ignores it.** `restoreImportedAdtPresentation` re-adds only stylesheets and
    scripts (`presentation.ts:274`). So the editor shows one layout, the export ships
    another, and neither matches the imported page.
  - **Saving bakes it in.** From the code, not run: an editor save stores the merged set
    as the page's real wrapper (`iframe-html.ts:56`), and the next export ships it.

  The issue's "Related" note says this restore re-adds `#content` classes. It doesn't:
  it only collects them.
- The import already re-projects older imports. `ADT_IMPORT_PROJECTION_VERSION`
  (`apps/api/src/services/adt-import/projection.ts:43`, 6 before this spec) re-runs the
  projection, as new versions, for imported books the author hasn't changed since. It
  keeps the content of a book changed after import (`projection.ts:168`).
- Restoring classes after packaging isn't enough. Export builds the reader's CSS by
  scanning the HTML it has written (`packages/pipeline/src/tailwind.ts:50`, called at
  `web.ts:1253`). `finalizePresentation`, where the restore runs, comes later
  (`web.ts:1327`). A class added there would have no CSS rule.

## Goals

- A book exported by Studio and imported again, unedited, exports every reading,
  activity and quiz page with the same `#content` framing it had.
- `#content` framing edited outside Studio survives only when the author asks for it at
  import (OQ-1).
- Studio stays in charge:
  - its runtime scripts, navigation containers, `<head>`, `<body>`, `<main>` and the
    fade-in class are always Studio's in this phase;
  - a page Studio renders again gets Studio's framing.
- The reader-settings part of #1051 (theme, navigation placement, icon size, locks) stays
  fixed. This spec pins the #1198 behaviour with an acceptance test and doesn't change it.
- Later phases, each gated on its own question:
  - frame older imports that were edited after projection (D2);
  - an opt-in for the `<body>`/`<main>` shell, only if the 5B check (OQ-2) shows a real
    book needs it (D3–D8).

## Non-goals

- **The quiz `<section>` and its `<style>` blocks.** SPEC-0030 (#1050) owns what is inside
  the quiz `<section>`. This spec owns the quiz page's `#content` (D1), and SPEC-0030
  doesn't touch it.
- **`<head>`.** Nothing from an imported page's `<head>` is kept.
  - Linked stylesheets are already refused by the compatibility check (`html.ts:282`).
  - An inline `<style>` in `<head>` is dropped today. Keeping it would mean keeping
    unscoped CSS that can restyle the reader. If a book needs it, that is a later spec
    (OQ-2).
- **`<body>` and `<main>` in this phase.** They stay Studio's until phase 3 (D3–D8), which
  waits on OQ-2.
- **Fixed-layout pages.** Their `#content` already carries the pixel viewport and is
  imported by `projectImportedFixedLayoutPage`. Nothing changes for them.
- **EPUB.** It has its own packager (`packages/pipeline/src/packaging/epub.ts`). This spec
  covers the ADT web bundle and the formats built from it (WebPub, SCORM, PNLD).
- **Reader settings beyond #1198's mapping.** Text size (SPEC-0028), per-book reader
  design (#1288) and any setting `assets/config.json` gains later aren't covered.
- **Root pages outside the reading order** (SPEC-0026, #1244), **catalog strings**
  (SPEC-0031, #1054) and **grading keys** (SPEC-0034, #1049).
- **A general page-shell editor.** Studio gains no controls for editing framing.

## Proposed design

### Options considered

| Option | Cost (estimated from the code, no prototype) | Verdict |
|---|---|---|
| **A — Keep each page's `#content` framing with the page, as Studio's own renders do. Edited framing needs an opt-in. Raise the projection version** | ~300–400 lines: framing extraction and fingerprint in `html.ts`, the manifest, the seed, the quiz renderer, the import route and the review's choice, plus tests | **Chosen, as D1. Phase 1.** It ships value alone: it fixes the unedited round trip, older unedited imports included |
| B — A, plus a render-time fallback for imports edited after projection | ~150 lines more | **Phase 2, as D2.** It is useful but separate, and its trigger must not catch Studio's own renders |
| C — A, plus an opt-in `page-frame` entity for `<body>`/`<main>` and a "Use Studio's page layout" action | ~300–400 lines more, one new node | **Phase 3, as D3–D8, gated on OQ-2.** The only evidence is a synthetic edit |
| D — Keep the archive's whole page HTML and put Studio's regenerated section into it | ~200 lines, but it keeps stale `<head>` assets and old runtime scripts, and it bypasses the Tailwind scan | Rejected. It conflicts with "keep Studio-generated runtime scripts" in #1051 |
| E — One book-level framing setting | ~150 lines | Rejected. Framing differs per page, and the book config isn't versioned per page |
| F — Add the classes back after packaging (`restoreImportedAdtPresentation`) | ~80 lines | Rejected. The classes would have no CSS, and the editor would still differ from the export |

### Decisions to ratify

- **D1 — An imported page keeps its `#content` framing. Studio's own framing is kept
  always; edited framing needs an opt-in.**
  - **What the framing is.** The attributes of the archive page's `#content` element,
    whatever element it is (`<div>`, or `<main id="content">` in outside bundles,
    `__tests__/fixtures.ts:123`). It counts only when it wraps the page's `<section>`. A
    `#content` on the section itself, or inside it, is no framing: wrapping the section in
    it would apply it twice. Kept attributes:
    - `class`, after the class rules below. The transient `opacity-0`, `invisible`,
      `hidden`, `opacity-100` and `visible` are removed, since export or the reader adds
      them;
    - `style`, reduced to an allow-list of layout properties (width and height with
      their min/max, margin, padding, `background-color`, `border-radius`,
      `box-sizing`, `text-align`, `gap`). Values with escapes or quotes are dropped, and
      so are functions other than `rgb`/`hsl`/`calc`/`min`/`max`/`clamp`/`var`. Nothing
      can load a URL or hide the page (`display`, `visibility`, `opacity` are not on the
      list);
    - `data-background-color`.

    Everything else is dropped: `on*` handlers, other `data-*`, `dir` and `lang` (the
    page direction belongs to SPEC-0024's rewrite at render time), and any other
    attribute. Elements between `#content` and the `<section>` aren't kept, as today.
    Dropping never fails the import.
  - **Class rules.** Besides the existing token filter (`html.ts:359`), arbitrary values
    containing `url(` or `image` (a network request) or `content` (text shown on the
    page, as in `content-['…']` or `before:[content:attr(x)]`) are refused.
  - **Stricter than the section.** These rules are stricter than the section's
    (`removeExecutableImportedMarkup`), because framing is layout only. They live in one
    helper, `adt-round-trip/content-frame.ts`.
  - **Studio's own framing or an edit.**
    - **New exports.** Export records each page's sanitized framing in the manifest
      (`frozen.contentFrames`, keyed by page href, `null` for none, next to
      `pageHtmlFingerprints`). On import, framing that matches the record is Studio's.
      The record holds the framing itself, not a hash, so a page whose edit isn't kept
      can go back to the framing Studio exported.
    - **The record is outside data too.** An outside editor can change the manifest, so
      a recorded framing goes through the same sanitizing before it is compared or
      stored.
    - **Older exports, without that record.** The framing counts as Studio's when the
      whole page matches its `pageHtmlFingerprints` entry.
    - **Anything else counts as edited.** That covers a page edited in any way on an older
      export, and an export with no fingerprints at all.
  - **What is kept.**
    - **Studio's own framing** is always kept.
    - **Edited framing** is kept only when the author turns on "Keep page layouts edited
      outside Studio (N pages)" in the import review. The choice is off by default, and
      the review lists the pages.
    - **Edited framing not kept.** The page goes back to the framing Studio exported,
      from the manifest record. On an older export without the record that framing is
      unknown, so the page gets Studio's bare wrapper, as before this spec.
    - The choice is recorded with the import. A later projection replay keeps or drops
      the same edits.
  - **Flipping OQ-1.** If OQ-1 is decided the other way, a single constant
    (`EDITED_CONTENT_FRAMES_NEED_OPT_IN` in the import) keeps edited framing without
    asking, and the review choice disappears.
  - **Where it is stored.**
    - **Reading and activity pages:** as a `<div id="content">` around the projected
      `<section>`, in the page's `web-rendering` HTML. That is the shape Studio's own
      renders have, so export, Preview, the editor and screenshots use it unchanged.
    - **Step-by-step activities:** they replace the stored HTML when the page renders
      (`web.ts:647-656`, and the same in `adt-preview.ts`), and Studio exports them with
      a bare wrapper. So an unedited round trip has nothing to keep. Phase 1 doesn't
      keep edited framing on them: rendering them inside a stored wrapper would also
      change books that were never imported.
    - **Quiz pages:** an optional `contentFrame` on the quiz (`Quiz` in `@adt/types`).
      `renderQuizHtml` uses it in place of the template's `#content` classes. Studio's own
      quiz framing is the template, so it is never stored, and an older export never
      freezes an older template. Only edited, opted-in framing is stored. Framing equal
      to the current template never counts as edited.
    - A framing left with no attributes isn't stored, because the editor treats a bare
      wrapper as scaffolding (`iframe-html.ts:56`).
  - **Unchanged pages.** Pages with no `<section>` (`html.ts:432`) and fixed-layout pages
    are unchanged.
  - **Older imports.** Phase 1 raises `ADT_IMPORT_PROJECTION_VERSION` to 7. Older imports
    nobody has changed are projected again through the existing path, as new versions.
    They get Studio's own framing back, and no edited framing, because they have no
    recorded opt-in.
  - **Known limit until phase 2.** A page stored without a wrapper is still shown in the
    Storyboard editor with #803's merged class set. That happens to edited framing the
    author didn't keep, and to older imports changed since projection. Export doesn't
    use that set.
- **D2 — Phase 2: older imports changed since projection.**
  - **What.** Export, the packaged Preview, the editor and screenshots frame those pages
    in their own archive framing, sanitized as in D1. The merged class set is removed.
    Nothing is written.
  - **Trigger.** It doesn't read `reasoning`: editor saves copy that field forward
    (`pages.ts:516`). A page qualifies only when both hold:
    - its selected `web-rendering` version is the one the import wrote, as recorded in
      the import record's `projectedVersions`;
    - its HTML has no wrapper, or exactly #803's merged set.

    A Studio re-render is a newer version, so it never qualifies.
  - **Caches.** The packaging hash and the Preview CSS key (`stateKey`,
    `adt-preview.ts:749`) include the source archive's revision id. The fallback wrappers
    go into the Preview CSS input (`allHtml`, `adt-preview.ts:796-818`).
- **D3–D8 — Phase 3, gated on OQ-2: an opt-in for the `<body>`/`<main>` shell.**
  - **Gate.** Built only if the 5B check shows a real book loses framing there.
  - **The design, kept for that phase:**
    - a versioned `page-frame` node per page holding the `<body>`/`<main>` class lists;
    - an import-review opt-in, and a `data-adt-page-frame` marker that remembers it on a
      later round trip;
    - extra class rules for `<body>`/`<main>`: no `hidden`, `invisible`, `sr-only`,
      `fixed`, `absolute` or `z-*`;
    - the frame applied while rendering, through the right-to-left rewrite, in export and
      both Preview paths;
    - "Use Studio's page layout" as a new version that can be rolled back;
    - the frame shown in the editor.

    These are not ratified by this spec's approval. Phase 3 amends the spec with the
    decisions and acceptance criteria once OQ-2 is answered.

### Import review (phase 1)

- When at least one page's framing was edited outside Studio, the "Import will" panel
  shows "Keep page layouts edited outside Studio (N pages)". It is off by default.
- A "Which pages" disclosure lists those pages.
- Nothing is shown for an unedited Studio export.
- New strings go through Lingui in all five locales.

## Impact map (phase 1)

- **Packages and files:**
  - `packages/pipeline/src/adt-round-trip/content-frame.ts` *(new)*: reading the framing,
    sanitizing it, the fingerprint, and the wrapper.
  - `packages/pipeline/src/adt-round-trip/manifest.ts`: `contentFrames`.
  - `packages/pipeline/src/packaging/web.ts`: `contentFrame` in `renderQuizHtml`.
  - `packages/types`: `ContentFrame`, `Quiz.contentFrame`, and the manifest field.
  - `apps/api/src/services/adt-import/`:
    - `content-frames.ts` *(new)*: which framing is Studio's, which was edited, what is
      kept;
    - the seed (`storyboard.ts`, `features.ts`, `seedImportedAdtProject.ts`);
    - `quiz.ts`, `projection.ts` (version 7), `project-import.ts`, `preview.ts`;
    - the import record (`source.ts`).
  - `apps/api/src/routes/books.ts`: the `keepEditedLayouts` form field.
  - `apps/studio`: the import review choice, its plumbing, and the `.po` catalogs.
- **Invariants:**
  - Entity versioning: framing is ordinary `web-rendering` or `quiz-generation` data, and
    every write is a new version.
  - Stable ids: nothing new allocates ids.
  - Layer rule: Studio sends the choice through the API.
- **Packaging cache:** `PACKAGING_FORMAT_VERSION` goes to 22, so cached bundles are
  rebuilt with the new record.
- **Manifest compatibility:**
  - `frozen` is strict, so an older Studio rejects a manifest with the new field.
    `imageAltFingerprints` was added the same way. The record is small: one class list
    per page.
  - Exports from before this change have no record and use the page-fingerprint rule.
- **Docs:**
  - The bundle's `AGENTS.md` template (`assets/AGENTS.md.liquid`) says that `#content`
    edits survive re-import only when the author keeps them, and that `<body>`/`<main>`
    edits don't survive.
  - Issue #1051's "Related" note is corrected (operating rule 7).
- **Collides with:**
  - **SPEC-0030 (#1050).** It owns what is inside the quiz `<section>`. This spec owns
    the quiz page's `#content`. Both pass data to `renderQuizHtml`: SPEC-0030 the
    section design, this spec `contentFrame`.
  - **SPEC-0029 (#1308)** adds an import/export fidelity suite. The layout checks use it
    once it lands.
  - **SPEC-0026 (#1244)** writes kept root pages and doesn't touch reading-order pages.
  - **SPEC-0024** rewrites direction markup at render time. D1 drops `dir`/`lang`.
  - **#1054 and #1049** don't touch framing.

## Acceptance criteria

Phase 1:

- [ ] AC-1: Importing an unedited Studio export and exporting it again gives every reading,
  activity and quiz page the same `#content` class list (transient classes aside),
  `style` and `data-background-color` as the original export.
- [ ] AC-2: For that round trip, at 1280×860, each page's `#content` box (x and width) is
  within 1 px of the original page's.
- [ ] AC-3: The framing, and any framing recorded in the manifest, is sanitized. A
  `#content` on or inside the section is ignored. These are dropped:
  - `on*` attributes;
  - `javascript:` and `expression()` styles, and styles with a URL;
  - `dir`, `lang` and unknown attributes;
  - style properties outside the allow-list, escapes, and functions that load anything;
  - the transient classes, and arbitrary-value classes containing `url(`, `image` or
    `content`.

  A `<main id="content">` becomes a `<div>` wrapper with its classes. A framing with
  nothing left isn't stored. No framing attribute makes the import fail.
- [ ] AC-4: Export records `frozen.contentFrames` for every page. Import tells
  Studio's framing from an edited one:
  - by that record;
  - without the record, by the page fingerprint;
  - with no fingerprints at all, the framing counts as edited.
- [ ] AC-5: Without the opt-in, an edited `#content` framing isn't kept. A reading page
  goes back to the framing Studio exported, or to Studio's bare wrapper when the export
  didn't record it. A quiz page goes back to the template. The page's content still
  imports.
- [ ] AC-6: With the opt-in, an edited framing is kept on reading, activity and quiz pages,
  and survives export.
- [ ] AC-7: The import review offers the choice only when at least one page's framing was
  edited, with the count and the pages. The import route accepts `keepEditedLayouts`, and
  the choice is recorded with the import. All strings exist in `en`, `pt-BR`, `es`, `fr`
  and `sq`.
- [ ] AC-8: An older import nobody changed is projected again (projection version 7), as
  new versions. It gets Studio's own framing back and no edited framing.
- [ ] AC-9: A quiz's `contentFrame` is part of the quiz schema that the quizzes route
  validates on save, so an edit doesn't strip it.
- [ ] AC-10 (pins #1198): An imported book keeps the archive's reader defaults and locks.
  Both a later change to the book's `default_settings`/`locked_settings` and a default
  chosen at export time override them in `assets/config.json`.
- [ ] AC-11: Fixed-layout imported pages export as they do today.

Phase 2 (D2) and phase 3 (D3–D8) add their criteria when they are amended in.

## Test plan

| AC | Level | Test file | Test title |
|----|-------|-----------|------------|
| AC-1, AC-5, AC-6 | API integration | `apps/api/src/services/adt-import/__tests__/page-framing.test.ts` *(new)*; AC-1 also in `reexport.integration.test.ts` (runs against `develop` too) | `AC-1: …`, `AC-5: …`, `AC-6: …` |
| AC-2 | sandbox reproduction, Playwright at 1280×860; the SPEC-0029 suite once it lands | report evidence | — |
| AC-3 | unit | `packages/pipeline/src/__tests__/imported-content-frame.test.ts` *(new)* | `AC-3: …` |
| AC-4 | unit + API integration | `imported-content-frame.test.ts`, `page-framing.test.ts` | `AC-4: …` |
| AC-7 | API integration + component | `page-framing.test.ts`, `apps/studio/src/components/import/ImportReview/EditedLayoutChoice.test.tsx` *(new)* | `AC-7: …` |
| AC-8 | API integration | `page-framing.test.ts` | `AC-8: …` |
| AC-9 | schema | `page-framing.test.ts` | `AC-9: …` |
| AC-10 | API integration | `page-framing.test.ts` | `AC-10: …` |
| AC-11 | API integration | the existing fixed-layout round-trip tests (unchanged, still green) | — |

## Rollout

1. **Phase 1, D1** (AC-1 to AC-11). One implementation PR after the spec is approved.
   - Reverting it returns new imports to today's behaviour.
   - Books projected while it was in keep their stored wrappers and quiz frames, which
     are ordinary data that the old code renders.
2. **Phase 2, D2.** A spec amendment, then its own PR.
3. **Phase 3, D3–D8.** Only if OQ-2 shows a real book needs it: a spec amendment, then
   its own PR.

There is no flag. The opt-in is the switch, and `EDITED_CONTENT_FRAMES_NEED_OPT_IN`
flips OQ-1.

## Open questions

- **OQ-1 — Is edited `#content` framing kept without asking?**
  - **Reading A (recommended, built):** only Studio's own framing is kept without asking.
    - Edited framing needs the import-review opt-in. That matches #1051's "explicitly
      opted-in", and an outside agent's layout change never ships unnoticed.
    - The cost is one more choice in the review, which appears only when a page's
      framing was edited.
  - **Reading B:** all `#content` framing is kept, because Studio stores it as page
    content.
    - That is one switch less, but a careless outside edit to a page's width ships
      silently.
    - Flipping the constant gives reading B.
  - **Reader settings.** They are restored without asking under either reading: #1198
    shipped that, and a later change in Studio still wins.
  - Owner: @Eliezir, by 2026-12-12.
- **OQ-2 — Does the 5B bundle carry framing on `<body>`/`<main>`, in a `<head>`
  `<style>`, or in inline styles?** The answer gates phase 3. Owner: whoever holds the 5B
  pilot bundle (#803 round trip), by 2026-12-12. Default: no phase 3.
- **OQ-3 — Phase 2's priority.** Older imports changed since projection keep losing their
  framing until D2 ships. Owner: @Eliezir, by 2026-12-12. Default: after phase 1 merges.
