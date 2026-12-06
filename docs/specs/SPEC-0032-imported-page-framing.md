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
   - The reader settings survive. #1198 fixed them (`reader-settings.ts`), and a
     default chosen at export time still overrides the recovered one.
   - **Every reading and activity page loses its `#content` classes.** On `pg019_sec001`,
     `container mx-auto max-w-5xl bg-white rounded-lg px-24 max-lg:px-12 max-sm:px-6
     pt-12 pb-12` becomes `opacity-0`. At 1280×860 the page's box goes from 1024 px
     wide and centred to 1265 px wide at the left edge. Text runs to the window edges and
     the card background and padding are gone. This happens to all 20 content pages,
     with no edit outside Studio. Quiz pages are unchanged: Studio rebuilds them from its
     template either way.
3. Edit the export the way an external agent would (`3-edited.zip`):
   - `pg013` (the full-bleed opening map): `<body class="min-h-screen">` (no vertical
     centring) and `<main class="w-full pt-4">`;
   - `pg015`: the `#content` classes `max-w-4xl p-6 bg-white` become `max-w-2xl px-10
     py-16 bg-amber-50`. `container content mx-auto` is kept.

   Then import and export again (`4-edited-reexport.zip`). Every edit is reverted. The
   import review shows its general "Changed since it was exported" notice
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
  (`apps/api/src/services/adt-import/projection.ts:43`, now 6) re-runs the projection, as
  new versions, for imported books the author hasn't changed since. It keeps the content
  of a book changed after import (`projection.ts:168`).
- Restoring classes after packaging isn't enough. Export builds the reader's CSS by
  scanning the HTML it has written (`packages/pipeline/src/tailwind.ts:50`, called at
  `web.ts:1253`). `finalizePresentation`, where the restore runs, comes later
  (`web.ts:1327`). A class added there would have no CSS rule.

## Goals

- A book exported by Studio and imported again, unedited, exports every reading and
  activity page with the same `#content` framing it had.
- The Storyboard editor, the packaged Preview, section screenshots and export frame an
  imported page in that page's own `#content`, never classes taken from other pages.
- An author can choose to keep the `<body>` and `<main>` framing of imported pages where
  it differs from what Studio writes. The choice is off by default, and turning it off
  later is a new version that can be rolled back.
- Studio stays in charge: its runtime scripts, navigation containers, `<head>` and the
  fade-in class are always Studio's, and a page Studio renders again gets Studio's
  framing.
- The reader-settings part of #1051 (theme, navigation placement, icon size, locks) stays
  fixed. This spec pins the #1198 behaviour with acceptance tests and doesn't change it.

## Non-goals

- **The quiz page's `<section>` and its `<style>` blocks.** SPEC-0030 (#1050, draft)
  owns them.
- **The quiz page's `#content`.** SPEC-0030 hands it to this spec. This spec leaves it
  as Studio's template.
  - **No evidence.** The reproduction shows no quiz framing lost: quiz pages are
    identical from `x1` to `x2`. Quiz pages are treated as frozen output
    (`activity-reconciliation.ts:109`).
  - **Studio's own template has changed over time.** The test fixture at
    `__tests__/fixtures.ts:316` lacks `flex items-center justify-center`. Comparing
    against today's template would offer to keep an old Studio frame on every older
    export, which SPEC-0030 rejects for its theme blocks.

  If a book needs it, it is a follow-up on the same `page-frame` node. Both spec owners
  must agree on this hand-back (OQ-4).
- **`<head>`.** SPEC-0030 hands `<head>` to this spec too. This spec keeps nothing from
  it, and that is a decision, not a gap.
  - Linked stylesheets are already refused by the compatibility check (`html.ts:282`).
  - An inline `<style>` in `<head>` is dropped today. Keeping it would mean keeping
    unscoped CSS that can restyle the reader.

  The import review lists `<head>` styles as not kept (AC-13). Keeping them needs a later
  spec (OQ-2).
- **Inline `style` on `<body>` and `<main>`.** Only class lists are kept there (D3). The
  body background keeps coming from Studio's `data-background-color` path (`web.ts:1772`).
- **Fixed-layout pages.** Their `#content` already carries the pixel viewport and is
  imported by `projectImportedFixedLayoutPage`. Nothing changes for them.
- **EPUB.** It has its own packager (`packages/pipeline/src/packaging/epub.ts`). This spec
  covers the ADT web bundle and the formats built from it (WebPub, SCORM, PNLD).
- **Reader settings beyond #1198's mapping.** Text size (SPEC-0028), per-book reader
  design (#1288) and any setting `assets/config.json` gains later aren't covered here.
- **Root pages outside the reading order** (SPEC-0026, #1244), **catalog strings**
  (#1054) and **grading keys** (#1049).
- **A general page-shell editor.** Studio doesn't gain controls for editing body or main
  classes. The only new controls keep or drop the imported framing.

## Proposed design

### Options considered

| Option | Cost (estimated from the code, no prototype) | Verdict |
|---|---|---|
| **A — Keep each page's `#content` wrapper in its stored rendering**, as Studio's own renders do, and raise the projection version | ~100–150 lines in `html.ts`, the seed, the step-by-step render path and `projection.ts`, plus tests | **Chosen, as D1.** It ships value alone: it fixes the unedited round trip, older unedited imports included |
| **B — A, plus a narrow render-time fallback for imports changed since they were projected, plus an opt-in `page-frame` entity for `<body>` and `<main>`** | A, plus ~300–400 lines in ~11 files: a Zod type, the seed, `renderPageHtml`, the two Preview paths, the editor frame, the import review, one route, i18n, tests. One new node, no data migration | **Chosen, as D2–D8.** It covers the external-edit case in #1051 |
| C — Keep the archive's whole page HTML and put Studio's regenerated section into it at export | ~200 lines, but it keeps stale `<head>` assets, old runtime script tags and navigation markup, and it bypasses the Tailwind scan | Rejected. It conflicts with "keep Studio-generated runtime scripts" in #1051, and with SPEC-0024's direction rewrite |
| D — One book-level framing setting in `config.yaml` (body, main and content classes) | ~150 lines | Rejected. Framing differs per page (the full-bleed cover and the reading pages in the reproduction), and `config.yaml` isn't versioned per page |
| E — Fix the restore step after packaging (`restoreImportedAdtPresentation`) to add the classes | ~80 lines | Rejected. The classes would have no CSS (the Tailwind scan has already run), and the editor would still differ from the export |

### Decisions to ratify

- **D1 — An imported page keeps its own `#content` wrapper, always.**
  - **What is stored.** `projectImportedHtmlSection` returns a `<div id="content">`
    around the projected `<section>`, and the seed stores it as the page's
    `web-rendering` HTML. That is the shape Studio's own renders have.
  - **Always a `<div>`.** Every renderer recognises only a `<div>` wrapper (`web.ts:1749`,
    `screenshot-html.ts:78`, `BookPreviewFrame.tsx:658`), so D1 writes one even when the
    archive's `#content` is another element:
    - for `<main id="content">` (seen in outside bundles, `__tests__/fixtures.ts:123`),
      its classes go on the `<div>`;
    - elements between `#content` and the `<section>` are not kept, as today.
  - **Step-by-step activities.** An enabled step-by-step activity replaces the stored
    HTML when the page renders (`web.ts:647-656`, and the same in `adt-preview.ts`). The
    renderer then wraps the activity's output in the stored wrapper, so the frame stays.
  - **Why no opt-in.** This is how Studio itself stores pages. Making it opt-in would
    mean an unedited Studio export loses its layout by default. The opt-in that #1051
    asks for covers the page shell Studio regenerates (D3–D7), not page content Studio
    already stores (OQ-1).
  - **Attributes kept on the wrapper:**
    - `id="content"`;
    - `class`, after the class rules in D4. The transient `opacity-0`, `invisible` and
      `hidden` are removed as `extractImportedHtmlPresentationAssets` does today
      (`html.ts:356`), and export adds `opacity-0` back (`web.ts:1650`);
    - `style`, only if it passes the existing unsafe-style check (`html.ts:405`) and
      references no URL;
    - `data-background-color`.

    Everything else is dropped: `on*` handlers, other `data-*`, `dir` and `lang` (the
    page direction belongs to SPEC-0024's rewrite at render time), and any other
    attribute. Dropping never fails the import.
  - **A bare wrapper isn't stored.** A wrapper left with only `id` isn't stored, because
    the editor treats a bare wrapper as scaffolding (`iframe-html.ts:56`).
  - **Unchanged pages.** Pages with no `<section>` (`html.ts:432`) and fixed-layout pages
    are unchanged.
  - **Older imports.** PR 1 raises `ADT_IMPORT_PROJECTION_VERSION`. Older imports nobody
    has changed are projected again through the existing path, as new versions, and get
    their wrappers.
- **D2 — Older imports changed since projection: a narrow fallback at render time.**
  - **When it applies.** All three must hold:
    - the book is imported;
    - its projection version is older than D1's;
    - a page's selected `web-rendering` version is still one the import wrote (its
      `reasoning` is the seed's "Imported HTML is the canonical storyboard source.").

    Then the page has either no wrapper or exactly the merged set from #803 (an editor
    save, see Problem).
  - **What happens.** Export, the packaged Preview, the Storyboard editor and screenshots
    frame that page in its own archive page's wrapper. The wrapper is read from the stored
    source archive (`readImportedAdtSourceArchive`) and sanitized as in D1.
  - **Studio's own renders don't get it.** A page Studio has rendered again doesn't meet
    the third condition, so it keeps Studio's framing even when its rendering has no
    wrapper (the LLM wrapper is optional, `web.ts:1746`).
  - **No more merged set.** The editor and screenshots stop using the merged class set.
    The preview endpoint returns wrappers keyed by section id.
  - **Nothing is written.** Export and preview create no versions. When the author saves
    the page in the editor, its wrapper is stored as a normal new version.
  - **Caches.** When D2 applies, the archive's revision id goes into two places:
    - the packaging input hash;
    - the Preview CSS key (`stateKey`, `adt-preview.ts:749`).

    The fallback wrappers also go into the Preview CSS input (`allHtml`,
    `adt-preview.ts:796-818`), so their classes get CSS in Preview.
- **D3 — The page frame, an opt-in entity for what Studio regenerates.**
  - **What it holds.** The class lists of `<body>` and `<main>` of a reading-order page.
    Quiz pages get no frame (see Non-goals).
  - **Where.** A `page-frame` node per page, with the item id set to the page's section
    id. Zod, in `@adt/types`:
    ```ts
    {
      mode: "imported" | "studio",
      body: { classes: string[] },
      main: { classes: string[] },
      source: { revisionId: string, href: string, sha256: string },
    }
    ```
    `sha256` is the hash of the archive page file's bytes, and `revisionId` names the
    stored source archive (`source.ts`).
  - **Kept by stage reruns.** Like `element-audio` (SPEC-0014, invariant row 11), it is
    the author's choice. Stage reruns, invalidation and import projection replays never
    clear it.
  - **Orphans.** A frame whose section id is no longer in the reading order is ignored,
    not deleted. If the section comes back, so does its frame.
  - **What it can change.** It carries only class lists, filtered by D4. It adds no
    elements, ids, scripts or text.
- **D4 — Which pages get a frame, and which classes are allowed.**
  - **Differs.** A page differs when its `<body>` or `<main>` class set differs from what
    Studio writes: `min-h-screen flex items-center justify-center` (`web.ts:1846`) and
    `w-full` (`web.ts:1768`). Both have been the same in every Studio version this spec
    found. Pages that don't differ get no node, and fixed-layout pages are never framed.
  - **Transient classes.** These are removed before comparing, because Studio or the
    reader runtime always adds them:
    - `opacity-0` (added by export, `web.ts:1650`);
    - `opacity-100` and `visible` (added by the reader when it loads, as measured in the
      reproduction).
  - **Class rules**, applied to the D1 wrapper and to frames:
    - the existing token filter (`html.ts:362`);
    - no arbitrary value containing `url(` (a network request) or `content-` (text
      shown on the page);
    - on `<body>` and `<main>` only, none of `hidden`, `invisible`, `sr-only`, `fixed`,
      `absolute` or `z-*`. These can hide the page or cover the reader's navigation.

    A refused class is dropped and listed in the import review (AC-13).
- **D5 — Opt-in at import.**
  - **The choice.** The import review offers "Keep the imported page layout (N pages)"
    when at least one page differs (D4). It is off by default, as #1051 asks.
  - **On a later round trip.** It starts on when the archive's differing pages carry
    `data-adt-page-frame="imported"` on `<body>`, which Studio writes when it exports a
    kept frame (D6). Without that marker, a second round trip would ask again for a
    choice the author already made.
  - **What isn't kept.** The review lists, per page, the framing it can't keep:
    - inline `style` on `<body>` or `<main>`;
    - `<style>` in `<head>`;
    - classes refused by D4.
  - **The same group as SPEC-0030.** It sits next to SPEC-0030's "Keep the imported quiz
    design" choice, in one "Imported design" group (OQ-4).
- **D6 — Applied while rendering, never after packaging.**
  - **Export.** `renderPageHtml` takes an optional `frame` (body and main classes). For a
    page whose frame is in `imported` mode, it writes those classes and
    `data-adt-page-frame="imported"` on `<body>`.
  - **Preview.** Both Preview calls to `renderPageHtml` (`adt-preview.ts:1293`, `:1376`)
    pass the same `frame`.
  - **Right-to-left books.** The frame classes go through SPEC-0024's direction rewrite,
    like the content (`web.ts:1727`). On a right-to-left book, `pl-4` on `<main>` is then
    rewritten as the content's classes are.
  - **CSS.**
    - The Tailwind scan sees the classes (`tailwind.ts:50`).
    - The Preview CSS input (`allHtml`) and its key (`stateKey`) include them.
    - The packaging hash covers the node like every selected node (`web.ts:260`).
  - **Not in the restore step.** `restoreImportedAdtPresentation` gains nothing for
    framing.
- **D7 — Studio always wins.**
  - **Always Studio's.** `#content`'s id and its fade-in class, the
    `#interface-container` and `#nav-container` elements, every runtime script and the
    whole `<head>` (`web.ts:1846`ff.), whatever the frame says.
  - **Rendering a page again.** A page Studio renders again (AI re-render or edit) gets
    the new rendering's wrapper, because D1 data is ordinary rendering data. Its body and
    main frame stays until the author turns it off.
  - **Turning it off.** "Use Studio's page layout" (one action for the book) saves a new
    version of each framed page with `mode: "studio"`. Restoring the earlier versions
    brings the frame back.
  - **Reader settings.** They stay as #1198 left them. The book config holds the
    recovered defaults and locks. A later change to the book's reader settings, or a
    default chosen at export time, overrides them.
- **D8 — The editor shows the frame.** The Storyboard editor's page shell applies the
  page's `<body>` and `<main>` classes when the frame is on, so what the author edits
  matches the export.

### Import review

- The "Imported design" group shows the D5 choice with the count of differing pages, and
  a "What changes" disclosure that lists them.
- New strings go through Lingui in all five locales.
- Nothing is shown for a book whose pages all match Studio's frame. That includes every
  unedited Studio export, whose `#content` framing D1 keeps without asking.

## Impact map

- **Packages and files (expected):**
  - `packages/pipeline/src/adt-round-trip/html.ts`: wrapper projection, class rules (D1,
    D4), and frame extraction.
  - `packages/pipeline/src/packaging/web.ts`:
    - the `frame` option in `renderPageHtml`;
    - the wrapper around step-by-step output;
    - the D2 fallback;
    - frame classes through the direction rewrite.
  - `packages/types`: the `page-frame` schema and node name.
  - `apps/api/src/services/adt-import/`:
    - `seed/storyboard.ts` and `projection.ts` (the version bump);
    - `presentation.ts` and `preview.ts`;
    - a new `page-frame.ts`.
  - `apps/api/src/routes/pages.ts` and `adt-preview.ts`: per-page wrappers in place of the
    merged set, both `renderPageHtml` calls, the CSS input and its key.
  - `apps/studio`:
    - `BookPreviewFrame.tsx` (D2, D8);
    - the import review (D5) and the Storyboard action (D7);
    - the `.po` catalogs.
- **Invariants:**
  - Entity versioning: every frame change is a new `page-frame` version. D1 wrappers are
    ordinary `web-rendering` versions, written by the existing projection upgrade.
  - A new row in `docs/INVARIANTS.md`: stage reruns and invalidation never clear
    `page-frame`. A source-scan test checks it, like row 11's.
  - Stable ids: the frame is bound to the section id and allocates no ids.
  - Layer rule: Studio reaches the frame through the API only.
- **Migration:** no data migration. Older unedited imports are projected again by the
  existing upgrade (D1). Older imports changed since then use the D2 fallback.
- **Docs:**
  - `docs/ARCHITECTURE.md#book-directory-structure` gains the node.
  - The bundle's `AGENTS.md` template (`assets/AGENTS.md.liquid`) says two things: edits
    to `#content` classes survive re-import, and `<body>`/`<main>` edits survive only when
    the author keeps the imported layout.
  - Issue #1051's "Related" note is corrected (operating rule 7): the restore doesn't
    re-add `#content` classes.
- **Collides with:**
  - **SPEC-0030 (#1050).** SPEC-0030 owns the quiz `<section>` and its `<style>`. This
    spec owns `<body>` and `<main>`, and it declines the quiz `#content` and `<head>`
    that SPEC-0030 hands it (Non-goals). Both add an opt-in to the import review, so they
    share one group (OQ-4). SPEC-0030's number is also claimed by a second local draft
    (#1213), so references to it may need renumbering.
  - **SPEC-0029 (#1308)** adds an import/export fidelity suite. AC-2, AC-8 and AC-10 use
    it where it fits, rather than a separate harness.
  - **SPEC-0026 (#1244)** writes kept root pages. It doesn't touch reading-order pages.
  - **SPEC-0024** rewrites direction markup at render time. D1 drops `dir`/`lang` from
    the wrapper, and D6 runs frame classes through the same rewrite.
  - **#1054 and #1049** don't touch the page shell.

## Acceptance criteria

- [ ] AC-1: Importing an unedited Studio export and exporting it again gives every reading
  and activity page the same `#content` class list (transient classes aside), `style` and
  `data-background-color` as the original export. This includes a step-by-step activity
  page.
- [ ] AC-2: For that round trip, at 375 and 1280 px wide, each page's `#content` box (x and
  width) is within 1 px of the original page's. This includes the full-bleed cover page.
- [ ] AC-3: The Storyboard editor, the packaged Preview and section screenshots frame an
  imported page in that page's own wrapper. No class from another page's wrapper appears
  in it.
- [ ] AC-4: Saving an imported page in the editor keeps its wrapper. An AI re-render
  replaces it with the new rendering's wrapper, or with none. The archive wrapper doesn't
  come back.
- [ ] AC-5: The wrapper is sanitized. Dropped: `on*` attributes, `javascript:` and
  `expression()` styles, styles with a URL, `dir`, `lang`, unknown attributes, the
  transient classes, and arbitrary-value classes containing `url(` or `content-`. A
  `<main id="content">` becomes a `<div>` wrapper with its classes. A wrapper with nothing
  left isn't stored. No wrapper attribute makes the import fail.
- [ ] AC-6: An older import nobody changed is projected again with wrappers, as new
  versions.
- [ ] AC-7: An older import changed since projection is framed by the D2 fallback, in
  export, Preview (with CSS for the wrapper classes) and screenshots. It applies only to
  pages whose selected rendering the import wrote, including a page saved with the merged
  set. Export and Preview create no versions. Replacing the stored source archive
  invalidates both caches.
- [ ] AC-8: Without the opt-in, an imported book's `<body>` and `<main>` are exported
  exactly as Studio writes them for a book that isn't imported.
- [ ] AC-9: With the opt-in, the differing pages are framed:
  - each exports its imported `<body>` and `<main>` classes, and `<body>` carries
    `data-adt-page-frame="imported"`;
  - at 375 and 1280 px, each page's `#content` box (x, y and width) is within 1 px of the
    imported page's, including the cover page whose vertical centring was removed;
  - pages that don't differ are unchanged.
- [ ] AC-10: Every kept class has a rule in `content/tailwind_output.css` and in the
  Preview CSS. The fixture uses an arbitrary-value class found nowhere else, such as
  `pt-[13px]`.
- [ ] AC-11: Framed pages keep everything the reader needs:
  - `#content`'s id and its fade-in class;
  - the interface and navigation containers, and every Studio runtime script;
  - in the reader, the page loads, navigation moves to the next page, and read-aloud
    finds the page's text.

  D4's refused classes on `<body>`/`<main>` (`fixed`, `hidden`, `z-*` and the rest) are
  never written.
- [ ] AC-12: Importing an export from an opted-in book starts with the choice on (D5), and
  exporting again gives the same frame.
- [ ] AC-13: The import review shows the choice only when at least one page differs, with
  the count. It lists what it can't keep: inline `style` on `<body>`/`<main>`, `<head>`
  styles and refused classes. All strings exist in `en`, `pt-BR`, `es`, `fr` and `sq`.
- [ ] AC-14: "Use Studio's page layout" saves a `mode: "studio"` version for each framed
  page, and the next export uses Studio's frame. Restoring the earlier versions brings the
  frame back. Each change invalidates the packaging cache.
- [ ] AC-15: Stage reruns, invalidation and import projection replays never clear
  `page-frame` (invariant source scan). A frame whose section left the reading order is
  ignored and comes back with the section.
- [ ] AC-16: With the frame on, the Storyboard editor's page shell shows the frame's
  `<body>` and `<main>` classes.
- [ ] AC-17: On a right-to-left book, the frame's directional classes are rewritten like
  the content's.
- [ ] AC-18 (pins #1198): An imported book keeps the archive's reader defaults and locks:
  theme, dock position, width and alignment, icon size, reduce motion. Both a later change
  to the book's `default_settings`/`locked_settings` and a default chosen at export time
  override the recovered values in `assets/config.json`.
- [ ] AC-19: Fixed-layout imported pages export as they do today.

## Test plan

New test files are marked *(new)*.

| AC | Level | Test file | Test title |
|----|-------|-----------|------------|
| AC-1 | API integration | `apps/api/src/services/adt-import/__tests__/page-framing.integration.test.ts` *(new)* | `AC-1: keeps each page's #content framing through an unedited round trip` |
| AC-2 | e2e, SPEC-0029 fidelity suite (#1308) | the suite's import/export test, or `page-framing.layout.test.ts` *(new)* if it hasn't landed | `AC-2: matches the imported page's content box at 375 and 1280 px` |
| AC-3 | API + component | `apps/api/src/routes/pages.test.ts`, `apps/api/src/routes/adt-preview.test.ts`, `BookPreviewFrame.test.tsx` *(new)* | `AC-3: frames an imported page in its own wrapper` |
| AC-4 | unit | `apps/studio/src/components/pipeline/stages/storyboard/components/iframe-html.test.ts` | `AC-4: keeps an imported wrapper on save` |
| AC-5 | unit | `packages/pipeline/src/__tests__/imported-html.test.ts` | `AC-5: sanitizes the imported #content wrapper` |
| AC-6 | API integration | `page-framing.integration.test.ts` | `AC-6: re-projects an older unchanged import with wrappers` |
| AC-7 | API integration | `page-framing.integration.test.ts` | `AC-7: frames an older changed import from the stored archive without writing versions` |
| AC-8 | API integration | `page-framing.integration.test.ts` | `AC-8: exports Studio's frame without the opt-in` |
| AC-9 | API integration + e2e | `page-framing.integration.test.ts`, the AC-2 suite | `AC-9: exports and lays out the kept body and main framing` |
| AC-10 | pipeline integration | `packages/pipeline/src/__tests__/package-web.test.ts` | `AC-10: builds CSS for kept frame classes` |
| AC-11 | e2e | the AC-2 suite | `AC-11: framed pages keep the reader runtime` |
| AC-12 | API integration | `page-framing.integration.test.ts` | `AC-12: preselects the kept layout on a second round trip` |
| AC-13 | component | `apps/studio/src/components/import/ImportReview/ImportedDesignGroup.test.tsx` *(new)* | `AC-13: offers the page layout choice only when a page differs` |
| AC-14 | API integration | `page-framing.integration.test.ts` | `AC-14: turning the frame off is a new version that can be rolled back` |
| AC-15 | invariant scan + unit | `apps/api/src/services/adt-import/__tests__/page-frame.invariant.test.ts` *(new)* | `AC-15: no clear list contains page-frame` |
| AC-16 | component | `BookPreviewFrame.test.tsx` *(new)* | `AC-16: the editor shell shows the kept frame` |
| AC-17 | unit | `packages/pipeline/src/__tests__/package-web.test.ts` | `AC-17: rewrites frame classes for right-to-left books` |
| AC-18 | API integration | `page-framing.integration.test.ts` | `AC-18: keeps reader defaults and lets later Studio settings win` |
| AC-19 | API integration | the existing fixed-layout round-trip tests, extended | `AC-19: fixed-layout pages are unchanged` |

**Fixture.** A small exported bundle, generated by the test from a seeded book with no LLM
call. It has:
- a full-bleed cover page;
- two reading pages with different `#content` wrappers;
- an activity page and a step-by-step activity page;
- a quiz;
- a page whose `#content` is a `<main>`;
- a page edited the way the reproduction edits `pg013` and `pg015`, including a
  `pt-[13px]` class (AC-10) and a refused `fixed` class (AC-11).

## Rollout

Three PRs, each revertable alone:

1. **D1** (AC-1, AC-2, AC-3 for new imports, AC-4, AC-5, AC-6, AC-18, AC-19).
   - It ships value alone: unedited round trips keep their layout, including older
     unedited imports, through the projection bump.
   - Reverting it returns new imports to today's behaviour. Books projected while it was
     in keep their stored wrappers, which are ordinary renderings.
2. **D2** (AC-3 for older changed imports, AC-7). It replaces the merged class set.
3. **D3–D8** (AC-8 to AC-17).
   - It adds the node, the opt-in and the editor frame.
   - Reverting it leaves `page-frame` rows that nothing reads, and exports go back to
     Studio's frame.

There is no flag: the opt-in is the switch.

## Open questions

- **OQ-1 — What #1051's "explicitly opted-in" covers.**
  - This spec reads it as covering the shell Studio regenerates (D3–D7). The `#content`
    wrapper (D1) is kept without asking, because Studio stores it as page content.
  - The reader settings are also restored without asking: #1198 shipped that, and a
    later change in Studio still wins.

  Owner: reviewer of this spec, by 2026-12-12. Default: keep both as written.
- **OQ-2 — Does the 5B bundle carry framing in a `<head>` `<style>` or in inline styles on
  `<body>`?** If so, the icon-guide shift in #1051 isn't covered here.
  Owner: whoever holds the 5B pilot bundle (#803 round trip), by 2026-12-12. Default:
  non-goal; the review lists the framing it can't keep (AC-13).
- **OQ-3 — Where "Use Studio's page layout" lives.** Owner: @Eliezir, by 2026-12-12.
  Default: the Storyboard stage, next to SPEC-0030's per-quiz action.
- **OQ-4 — The boundary with SPEC-0030.** Two things to agree:
  - one "Imported design" group in the import review;
  - this spec declining the quiz `#content` and `<head>` that SPEC-0030's Non-goals hand
    it.

  Owner: the owners of both specs, before either reaches `approved`. Default: one group;
  the quiz `#content` and `<head>` stay Studio's until a book needs them.
