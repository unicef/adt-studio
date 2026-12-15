---
id: SPEC-0028
title: Reader text-size setting
status: in-review # draft | in-review | approved | in-progress | implemented | verified | superseded
owner: "@gbergengruen" # exactly one human owner
approvers: [] # ≥1 maintainer; + product sign-off when user-facing scope changes
issues: ["#1212"]
prs: [] # filled in as implementation lands
adr: ""
created: 2026-12-02
updated: 2026-12-15
---

> **Revised 2026-12-14.** The first version (2026-12-02) scaled text by rewriting the
> book stylesheet at packaging, and added an author default and lock. Review found four
> problems with that design (#1285), and it touched the pipeline, the API and Studio for
> a setting that belongs to the person reading the book. This version does the whole job
> inside the reader. The acceptance criteria are renumbered; nothing was implemented
> against the old numbers. "What changed after review" at the end maps each review
> finding to this text.
>
> **Revised 2026-12-15** after a draft implementation (#1379) was run on the corpus. The
> design held. Nine points of this text were wrong or silent; "What changed after the
> draft implementation" at the end lists them. No acceptance criterion was renumbered.

## Problem (with evidence)

The reader has no text-size control. ANEP (Uruguay) asked for one for *Cuaderno para
leer y escribir en cuarto*, so a student can make the text larger from inside the book
(#1212). Browser zoom exists, but it sits outside the reader: the book cannot offer it
or remember it.

This is an accessibility setting for the person reading an ADT. It has to work wherever
an ADT is read, including a book opened from a folder on disk (`file://`), which the
reader supports today (`page-swap.ts:148`, `canSoftNavigate`).

Three facts about today's code:

- `apps/adt-runtime/src/features/settings/hooks/useZoomController.ts` is an empty stub
  that nothing calls.
- The Cuaderno 4 team built the setting in an add-on script (unicef/adt-cuaderno4#7).
  Studio rejects that script on import (`unsupported-script`), so the setting cannot
  travel through Studio.
- Root `config.yaml:465` locks all four existing accessibility settings, and
  `SettingsTab.tsx:42` hides the Accessibility section when all its rows are locked. A
  default export therefore shows no Accessibility section at all.

### Where page text gets its size

Generated pages name their text sizes in several ways:

- `buildTypographyCss` (`packages/pipeline/src/typography.ts:90`) gives the role classes
  `adt-h1` … `adt-body`, `adt-caption` a `font-size` in px inside a `clamp()` with a
  viewport term.
- Pages carry Tailwind utilities (`text-lg`) and arbitrary sizes (`text-[18px]`,
  `text-[0.98rem]`).
- Quiz options are fixed at 20 px in a page-level `<style>`.
- An imported page may carry `style="font-size:…"`; the import contract accepts it.

A mechanism that follows only one of these misses the others. Measured on 2026-12-01
on 471 packaged pages of ten local books, in Chromium, at 200 %: scaling the root font
size reached 46 % of the page text, and multiplying Tailwind's `--text-*` variables and
the body's size, as #1212 proposes, reached 32 %. That corpus and its script were not
kept; the measurement below replaces them.

### What a reader-only mechanism reaches

Two reader-only mechanisms were prototyped on 2026-12-14.

**Rewriting the style rules in the browser.** At start the reader walks the page's
style rules and multiplies every absolute `font-size`. On one book (9 pages, Chromium,
200 %): 100 % of the text over `http://`, but 50.5 % from disk. Chromium refuses to let
a script read a stylesheet loaded from `file://` (`SecurityError` on `cssRules`), so
only text that inherits the body's size grew.

**Sizing each element from its rendered size.** The reader reads the font size each
element is drawn at, which a browser always allows, and sets the scaled size on the
element. On the same book, from disk: 100 % in Chromium, Firefox and WebKit.

The second mechanism was then measured with `scripts/probes/spec-0028-text-scale.mjs`
(committed with this spec) on 12 packaged books, 471 pages, opened from disk
in Chromium, at four sizes and four widths:

| | Result |
|---|---|
| Visible text drawn at its multiple of the 100 % size, or at the cap | 100.00 % |
| … of which held at the cap | 0.60 % |
| Text inside an `<svg>` (not scaled) | 0 % |
| Text that missed its size | 0 % |
| One pass, with the fit step | 6.8 and 12.3 ms on average in two runs, over 65 elements |

Larger text in an unchanged layout makes pages wider than the screen, so they scroll
sideways. The fit step (§Design 2) prevents that. Pages that are wider at a size than
at 100 %, without the fit step / with it, of 471:

| Width | Already scrolling sideways at 100 % | 125 % | 150 % | 175 % | 200 % |
|---|---|---|---|---|---|
| 1366 px | 2 | 1 / 0 | 3 / 0 | 3 / 0 | 3 / 0 |
| 768 px | 3 | 4 / 0 | 10 / 0 | 19 / 0 | 26 / 0 |
| 390 px | 17 | 22 / 0 | 35 / 0 | 47 / 0 | 64 / 0 |
| 320 px | 35 | 49 / 0 | 79 / 0 | 100 / 0 | 136 / 0 |

With the fit step no page is wider at any size than it is at 100 %. What caused the
width, on the pages inspected: a long word or a web address at a large size; an item
of a row that may not shrink or wrap; a text field or table with a fixed minimum
width; a tilted box, which sticks out further when it gets taller.

What the fit step's measured corrections did, at 200 %: it drew a tilted box straight
on 3 pages at 390 px and 5 at 320 px, and let a box of fixed height grow on 2 to 3
pages per width. No page needed the last resort, a smaller size.

Text cut off by a box that hides its overflow, at a size and not at 100 % (pages,
without the fit step / with it, at 200 %): 9 / 3 at 1366 px, 9 / 5 at 768 px, 20 / 5
at 390 px, 40 / 4 at 320 px. Across all sizes and widths that is 8 pages of 471. On
the ones inspected the text is placed at a fixed position over a picture or at the
edge of a section that hides its overflow, and part of it crosses that edge. The fit
step does not solve those; they are listed in §Design 6.

The corpus is the `books/` folder of the owner's checkout. Each book is identified by
the build version its packaging wrote (`adt/.build-version`):

| Book | Pages | Build version |
|---|---|---|
| `Shoqeria-dhe-mjedisi-4-Baze3` | 14 | `20b92707786e22ea` |
| `Somos-Ciudadanos-digitales-digital-1` | 7 | `0f8d125039485dbc` |
| `Uruguay_Ceibal_1930-el-viaje` | 26 | `42a4d1957b0c0e54` |
| `Uruguay_Ceibal_1930-el-viaje-2` | 1 | `80f2fa66fc73a609` |
| `cuaderno3` | 27 | `b58df2dfb94d45cd` |
| `cuaderno4` | 43 | `e15945ee1d967864` |
| `cuaderno4-4` | 19 | `ee185330aa541199` |
| `cuaderno5` | 136 | none recorded (older output) |
| `momo-p001-010` | 7 | `04e16f68ceeedd79` |
| `qa-manual` | 10 | `54f8e579c4ceee1c` |
| `qa784` | 170 | none recorded (older output) |
| `raven` | 11 | none recorded (older output) |

Limits of the measurement: the pass in the probe is a prototype of the rules below, not
the reader's code; the books are local output of different ages; no fixed-layout book
was available; text drawn by a pseudo-element with its own size cannot be seen by the
probe; text that overlaps other text was not measured. The times were taken with four
pages loading at once on a busy machine (the slowest pass took 53 ms in one run and
246 ms in the other), so AC-23 is measured one page at a time.

### What the draft implementation showed

A draft of the reader's code (#1379) was run on 2026-12-15 with the probe's `--reader`
mode, which loads each page with the reader it ships, once at 100 % and once per size,
and compares the two. The books were copies of the corpus above with the draft's reader
installed: 471 pages, from disk, Chromium, four widths and four sizes.

| | Result |
|---|---|
| Visible text drawn at its multiple of the 100 % size, or at the cap | 100.00 % (0.60 % at the cap) |
| Pages wider than at 100 % | 0 at every width and size |
| Pages shown at a smaller size (the last resort) | 0 |
| Pages with anything of the feature left on them at 100 % | 0 |
| Pages with text cut off at a size and not at 100 % | 1 to 3 per width and size |
| Page loads on which an image changed size | 294 of 7,536 |

On 45 pages (four per book) at 1366 and 320 px and 200 %, Firefox and WebKit gave the
same reach and no wider page.

The images are the one result the prototype had not measured. The reader resized none
of them. An image that fills its column (`w-full`) follows the column, and the columns
of a row or a grid share the width differently when the text beside them is larger; one
image grew from 127 to 196 px. Goals, D2 and AC-19 now say this.

One pass took 15 ms on average, but 536 ms at most with five pages loading at once, and
116 ms at most in WebKit. AC-23 is therefore still open.

## Goals

- A reader can choose one of five text sizes (100, 125, 150, 175, 200 %) in Settings →
  Accessibility. The choice is saved like the other settings.
- The setting is offered in every reflowable book whose export carries the reader, and
  it works the same over `http(s)://` and from disk.
- Only the text grows. Spacing, colors and breakpoints do not change, and text re-wraps
  inside the width it has. The reader never resizes an image; an image that fills its
  column may change size with the column.
- A page gets longer, never wider. No page is wider at a larger size than it is at
  100 %, so the reader keeps one scrollbar, the vertical one.
- The setting applies to the page content and to the reader's interface.
- At 100 % the reader changes nothing on the page.
- The change is inside the reader: no pipeline, API or Studio code changes.

## Non-goals

- **No author default and no lock.** The row is shown to every reader. Hiding or
  showing it, and choosing a default, belong to the reader designer (SPEC-0031, #1288,
  "What readers can change") and are added there, not here.
- **No change outside `apps/adt-runtime`** except the reader's translation files and
  the built reader bundle under `assets/adt/`. No config field, no `assets/config.json`
  field, no API route, no Studio control.
- **No text-size setting in WebPub, PNLD or EPUB.** Those exports strip the reader
  (`stripRuntimeBundle`), and the host reading app owns text size. Nothing in them
  scales text, because nothing scales text without the reader's script. Their compiled
  stylesheet may gain unused utility classes, as it does after any change to the
  reader's interface (Tailwind scans the reader bundle, `tailwind.ts:50`).
- **Nothing in fixed-layout books.** Their text is positioned in px and cannot re-wrap.
  The row is not shown and nothing is scaled.
- **No redesign of pages for larger text.** The reader changes a page's layout only as
  far as the fit step needs to keep the page's width (§Design 2). It does not move
  content, change columns or resize images.
- **Nothing in an embedded section preview** (`?embed=1`, the Storyboard's view of one
  section). It shows the section as the author made it; a size chosen in the Preview
  stage must not appear there.
- **No uppercase setting.** That is #1213.
- **No fix for pages that already scroll sideways at 100 %** (17 of 471 at 390 px).
  They do not get wider, and they are not made narrower.
- **No change to `SegmentedRow`'s ARIA or the `Switch`'s dark-theme contrast**, both
  noted in #1212. They get their own issues.
- **No zoom.** The root font size is never changed.
- **No change to stored pages, generated HTML, prompts or the book stylesheet.**
- **No text inside images.** Text inside an `<svg>`, a canvas or an embedded frame is
  part of a picture and keeps its size.

## Proposed design

### Options

| | Mechanism | Where the code lives | Reach (measured) |
|---|---|---|---|
| A | Scale the root font size | reader | 46 %; breakpoints do not react, so pages scroll sideways |
| B | Scale `--text-*` and the body (#1212) | reader | 32 % |
| C | Rewrite the compiled stylesheet at packaging (the first version of this spec) | pipeline, API, reader, Studio types | 99.8 % of stylesheet-sized text; misses inline and page-level sizes; changes every stylesheet consumer (#1285 review) |
| D | Rewrite the style rules in the browser | reader | 100 % over `http://`, 50.5 % from disk |
| E | Size each element from its rendered size | reader | 100 % from disk on 471 pages (Chromium); 100 % in Firefox and WebKit on one book |

**E is proposed.** It is the only option that is both inside the reader and complete
from disk. It also does not depend on how a size is written (a class, an arbitrary
value, a `clamp()`, an inline style, a page-level rule), because it reads the result.

### Design

**1. The pass.** A module in the reader (`features/settings/lib/text-scale.ts`, new)
scales text while a size above 100 is chosen.

- It covers every element under `<body>`, except elements inside an `<svg>`, media and
  embedded elements, and the subtree marked `data-text-scale-skip` (the glyphs of the
  control itself).
- It first reads, for every covered element, the font size and line height the element
  is drawn at, at 100 %. It then writes on each element, as inline `!important`
  declarations:
  - `font-size: min(calc(<size>px * var(--adt-text-scale)), <limit>px)`, where
    `<limit>` is the cap, or the element's own size when that is already above the cap;
  - `line-height: <line height ÷ size>` as a number without unit, unless the line
    height is `normal`. Lines then keep their proportion at every size and under the
    cap.
- The cap is 72 px, and 48 px when the viewport is under 640 px wide. Above that,
  headings split words in half on phones (#1212).
- Every element carries its own final size. A child sized in `em` or `%` is therefore
  not scaled twice, and a child of a capped heading is not held back by it: each text
  element is drawn at its multiple of its 100 % size, or at the cap.
- The chosen size is `--adt-text-scale` and `data-text-size="125"` … `"200"` on
  `<html>`. They go on `<html>` because an in-place page turn overwrites the body's
  `class` and `style` (`page-swap.ts:181`).
- A value an element already had in its own `style` attribute for these two properties
  is remembered and put back when the pass is undone.
- At 100 the reader writes nothing and removes everything it wrote. A page at 100 % is
  the page as it is today.
- Transitions are switched off while a pass runs, by one style element that exists only
  for that task. An element that animates its font size (`transition: all`) otherwise
  reports a size on the way to its final one, and the pass would measure that. A
  transition that is running when a pass starts jumps to its end.

**2. The fit step.** Larger text must make a page longer, never wider. With a size
above 100 the pass also writes the following, on page content only (inside
`#content`), from the computed styles it has already read:

- A long word or a web address may break (`overflow-wrap: anywhere`, in one style
  element that exists only above 100).
- An item of a row or a grid may become narrower than its text (`min-width: 0` where
  it is `auto`). A minimum width the page sets is limited to the container
  (`min(<value>, 100%)`). The same holds for a fieldset and a table cell.
- An item of a row or a grid, a text field, a select, a table and an inline box are
  never wider than their container (`max-width` of 100 % less their own side margins,
  joined by `min()` with a maximum the page sets).
- Text held on one line (`white-space: nowrap`) may wrap, unless it is visually
  hidden.
- An item of a row that may not shrink and holds text may shrink.

After layout the pass makes two corrections that depend on what it measures:

- A tilted or scaled box (`transform`, `rotate`, `scale`) that now sticks out of the
  page is drawn straight.
- A box that hides its overflow and is now too short for its content grows downward:
  its height becomes automatic, with its old height as the minimum.

If the page is still wider than at 100 %, the reader uses the next smaller size on that
page, and the next, until it is not. The chosen size stays chosen and applies again on
the next page. While a smaller size is in use, `--adt-text-scale` holds that size and
`data-text-size` the chosen one. This last resort was needed on no page of the corpus.

"Wider" is measured on the page content (`<main>`: how far it reaches across), not on
the document. A tooltip or a panel of the reader can make the document wider for a
moment; in the draft that dropped a page to 125 %, where it stayed.

Images, colors, spacing and breakpoints are not written to. Every write of the fit step
is `!important`, inline, and undone at 100 like the sizes.

The fit step does not apply to the reader's own interface. Its components are fitted by
hand, with styles that apply only while `data-text-size` is on `<html>` (AC-20):

- a settings row puts its options under its label, and the options share the row's
  width and may wrap (`SegmentedRow`, the text-size row); a switch keeps its size
  beside a label that wraps (`ToggleRow`);
- the content of a scrolling panel keeps the panel's width, so its text wraps instead
  of the panel scrolling sideways (`shared/ui/scroll-area.tsx`);
- the tabs of a panel may wrap and grow (`shared/ui/tabs.tsx`);
- a long word of any interface label may break.

**3. When the pass runs.** After the first pass a change between two sizes above 100
is a change of one variable, after which the two measured corrections and the last
resort are evaluated again. The pass itself runs:

- at boot, in the task that reveals the page content (`showMainContent`,
  `shared/lib/errors.ts:49`), right after the reveal and before the activities bind.
  Nothing is painted in between, so text is never seen at one size and then another.
  From disk every page turn is a full load, so this is also what covers a page turn
  there;
- after an in-place page turn, on the new content, in the task that shows it;
- when the viewport's width changes, after the resize settles, because sizes at 100 %
  depend on the width (`clamp()` with a viewport term, breakpoints) and so does the
  cap. A change of height alone starts no pass: on a phone the address bar changes the
  height while the reader scrolls;
- for elements added to the page later (activity feedback, an opened panel, a toast,
  wrapped words of read-aloud highlighting), in the same task, before they are painted;
- when text is replaced without a new element (a language change, Easy Read): the two
  measured corrections and the last resort are evaluated again;
- for an element whose `class` changes: the element and everything under it, once per
  frame, because what is under it may inherit the new size;
- for an element whose `style` changes, once per frame, only when the change replaced
  a declaration the pass wrote. A style change that leaves them in place (a drag, a
  popover being positioned) starts nothing.

The pass's own writes start no pass.

One limit: the pass needs the book's configuration, which says whether the book is
fixed-layout. If the configuration has not arrived after 2 seconds, the reader's
existing fallback shows the page, at 100 %, and the pass runs when the configuration
arrives.

To read 100 % sizes while a size is active, the pass sets the variable to 1, removes
its own declarations from the elements it is about to measure, reads, writes, and
restores the variable, all in one task. Nothing is painted in between.

After a change of size the reader dispatches one `resize` event, so the glossary
popover, the audio badges and the comment pins re-measure. Its own resize listener
ignores that event.

**4. State.** A persisted `textSize` setting holds one of the five values, default 100
(`ui.atoms.ts`, beside `iconSize`). A value outside the five, from storage, is read as
100. In a Studio preview it is stored per book: `textSize` joins `READER_SETTING_KEYS`
(`persist.ts:69`), so one book's preview does not change another's. It is not among the
settings the preview reports to Studio, so a size chosen in a preview does not travel
to an export. The hook that applies the setting replaces `useZoomController.ts`, which
is deleted.

In a fixed-layout book the pass never runs, whatever is stored. Packaging already
writes `fixedLayout: true` into `assets/config.json` (`web.ts:1212`); the reader does
not read it today and starts to (`config.atoms.ts`). The pass also never runs in an
embedded section preview (`?embed=1`). In both cases the stored choice is kept.

**5. The control.** One row, "Text size", first in the existing Accessibility section:
five "A"s, each drawn larger than the last.

- It is a `radiogroup` named by its label, with five `radio` buttons named
  "Size 3 of 5". It has one tab stop, on the chosen size; arrow keys, Home and End move
  the choice and the focus.
- The glyphs keep a fixed size (`data-text-scale-skip`), so the control does not change
  shape when the setting changes. Each target is at least 44 px. The chosen option is
  drawn with inverted colors.
- Each choice is tracked like the other settings (`TextSize:150`).
- The row cannot be locked. Because of that the Accessibility section is shown in every
  reflowable book, including a default export where its four other rows are locked.
- In a fixed-layout book the row is not rendered; the section is hidden when it has no
  row.
- The glyphs are 14 to 28 px. At 200 % they are smaller than the interface text beside
  them (32 px); that is accepted so the control keeps its shape.
- In a right-to-left language the row is mirrored, and so are the left and right arrow
  keys.

A row of sizes is used instead of a stepper because every size is one tap away, the
current one is visible, and there is no number for a nine-year-old to read (#1212).

**6. What the pass cannot reach.** These keep their size, and the PR that implements
the pass lists any it finds on the corpus:

- text drawn by `::before`, `::after` or `::placeholder` when a rule gives that
  pseudo-element its own absolute size (otherwise it follows its element, and so does a
  list marker);
- text inside an `<svg>`, a canvas or an embedded frame.

A third limit is about layout, not size. Text placed at a fixed position over a
picture, or at the edge of a section that hides its overflow, can cross that edge and
be partly cut off, or overlap other text, when it grows. This happened on 8 of 471
pages. The reader cannot repair such a page in general; the pages are named in the
acceptance run and filed (AC-19).

**7. The reader designer (SPEC-0031, #1288).** The designer lets an author set the size
of the reader's interface text (`text_size`). That is the interface's size at 100 %;
this setting multiplies it for the person reading. The two do not conflict. When the
designer gains "what readers can change", this row is listed there with the others.

### Decisions to ratify

- **D1.** The text is scaled inside the reader, element by element, from rendered
  sizes. Nothing is rewritten at packaging.
- **D2.** Font size and line height change, and the fit step changes what it must to
  keep the page's width. The root font size, spacing and breakpoints never change. The
  reader never resizes an image; an image that fills its column may change size with
  it.
- **D3.** Five fixed steps, 100 to 200 %, default 100, stored as a number.
- **D4.** The setting ships wherever the reader ships: the web export, SCORM (the same
  bundle, wrapped) and the Studio Preview stage. No export format is changed for it.
- **D5.** Fixed-layout books get no row and no scaling.
- **D6.** The row lives in the existing Accessibility section and cannot be locked or
  hidden by this spec. (The first version proposed its own "Text" section.)
- **D7.** The reader's interface text scales with the page text, to the same size.
  Its components are fitted by hand for that (§Design 2).
- **D8.** A page gets longer, never wider. No page is wider at a larger size than at
  100 %, measured on the page content. When the fit step cannot achieve that on a page,
  that page is shown at the largest size at which it fits.
- **D9.** Text is capped at 72 px, 48 px under 640 px wide, each element on its own.
- **D10.** The two new strings are translated in all 69 reader locales. The
  neighbouring settings strings exist in six.
- **D11.** The setting works from disk exactly as it does over `http(s)://`: one
  mechanism, no weaker fallback.
- **D12.** An embedded section preview is never scaled.

## Impact map

- **Packages and files.** `apps/adt-runtime` only: the pass and its hook (new), the
  row component (new), `SettingsTab.tsx`, `ui.atoms.ts`, `config.atoms.ts`,
  `persist.ts`, `ChromeRoot.tsx`, the page-binding step that boot and a page turn share
  (`lifecycle.ts`), and the deletion of `useZoomController.ts`. Fitted by hand:
  `SegmentedRow.tsx`, `ToggleRow.tsx`, `shared/ui/scroll-area.tsx`, `shared/ui/tabs.tsx`.
  Plus `assets/adt/interface_translations/*` (69 files) and the rebuilt reader bundle.
  `scripts/probes/spec-0028-text-scale.mjs` gains a mode that drives the real reader.
  Size of the draft (#1379), without the translation files: about 700 lines of reader
  code, 600 of tests and 120 in the probe.
- **Not touched.** `packages/pipeline`, `packages/types`, `apps/api`, `apps/studio`,
  `config.yaml`, `docs/WEBPUB_EXPORT.md`, the book stylesheet's source
  (`globals.css`).
- **Invariants.** None of the rows in `docs/INVARIANTS.md` is affected. No entity, ID,
  staleness rule or prompt contract changes.
- **Data.** One key in the reader's own storage (the browser's, per origin; per book in
  a Studio preview). Nothing in the book directory.
- **Caches.** No LLM input changes. The reader's assets are inputs of the packaging
  hash, so every cached `adt/` directory is rebuilt once after the upgrade, as after any
  reader change.
- **Concurrent work.**
  - #1288 (reader designer, SPEC-0031) edits `SettingsTab.tsx`, `SegmentedRow.tsx`,
    `ui.atoms.ts` and `lifecycle.ts`. Whichever lands second rebases. The scroll area
    and the tabs are shared by every panel of the reader.
  - #1213 (uppercase) shares the attribute on `<html>`.
  - #1134 (dock accessible names) and #1251 (quiz radio semantics) touch reader
    components this change also styles.
  - #1077 and SPEC-0004 change `typography.ts`. The pass reads rendered sizes, so it
    does not depend on how that file writes them.

## Acceptance criteria

The pass (unit tests give the pass each element's rendered size through an injected
reader, because the test DOM does not lay out)

- [ ] AC-1: At a size above 100 every covered element gets a `font-size` of its 100 %
      size times the scale, limited by the cap, and an element already above the cap
      keeps its size. Elements inside an `<svg>`, media elements and the
      `data-text-scale-skip` subtree get nothing.
- [ ] AC-2: An element with a line height other than `normal` gets a unitless
      `line-height` equal to its line height divided by its size; one with `normal`
      gets none.
- [ ] AC-3: With a 40 px heading that holds a child at half its size, at 200 % and a
      48 px cap, the heading is 48 px and the child 40 px. The same holds for a child
      sized in `%` and for one that inherits.
- [ ] AC-4: Choosing 100 removes every declaration and the style element the pass
      wrote, those of the fit step included, and puts back any value the element had
      in its own `style` attribute for a property the pass wrote.
      Running the pass twice gives the same result as running it once.
- [ ] AC-5: After the first pass, a change between two sizes above 100 writes the
      variable and the attribute on `<html>`, and nothing on an element except a
      measured correction of the fit step.
- [ ] AC-6: An element added later, an element whose `class` changes, an element whose
      `style` change replaced a declaration of the pass, and a viewport whose width
      changed are measured again at their 100 % size, not at the scaled one. The pass's
      own writes do not start another pass.
- [ ] AC-7: A change of size dispatches one `resize` event, and that event does not
      start another pass.
- [ ] AC-8: At a size above 100, inside `#content`: an item of a flex or grid
      container with `min-width: auto` gets `min-width: 0`; a `min-width` in px gets
      `min(<value>, 100%)`; such an item, a text field, a select, a table and an inline
      box get a `max-width` of 100 % less their side margins, joined with a maximum
      they had; an element with `white-space: nowrap` that is not visually hidden gets
      `normal`; a flex item with `flex-shrink: 0` that holds text gets `1`. An element
      outside `#content` gets none of these.
- [ ] AC-9: Given injected measurements: a tilted box that sticks out of the page gets
      `transform`, `rotate` and `scale` of `none`, and one that fits keeps them; a box
      that hides its overflow and is too short gets an automatic height with its old
      height as minimum; a page still wider than at 100 % is set to the next smaller
      size until it fits, while the stored choice and `data-text-size` are unchanged; a
      page that is already wider than the viewport at 100 % is compared with its own
      width at 100 %. The width is that of the page content, not of the document.

The setting

- [ ] AC-10: Choosing a size sets `data-text-size` and `--adt-text-scale` on `<html>`,
      and choosing 100 removes them. The choice survives an in-place page turn and a
      reload.
- [ ] AC-11: In a Studio preview the choice is stored per book, and it is not among the
      settings the preview reports to Studio.
- [ ] AC-12: A stored value outside the five sizes is read as 100.
- [ ] AC-13: In a fixed-layout book the row is not rendered and nothing is scaled,
      whatever is stored. Nothing is scaled in an embedded section preview either.
- [ ] AC-14: The control is a `radiogroup` named by its label. Its five radios are named
      "Size n of 5" and expose `aria-checked`. Only the chosen one is in the tab order.
      Arrow keys, Home and End move the choice and the focus.
- [ ] AC-15: With all four existing accessibility settings locked, a reflowable book
      shows the Accessibility section with the text-size row alone.
- [ ] AC-16: `text-size-label` and `text-size-option` (with `${n}` and `${m}`) are
      present in every reader locale.

Measured (acceptance run by the owner with `scripts/probes/spec-0028-text-scale.mjs`
driving the real reader, on books exported with it, opened from disk and over
`http://`, in Chromium, Firefox and WebKit; the command, the books with their build
versions, and the numbers are recorded in the PR)

- [ ] AC-17: At 100 %, no element of the page carries a declaration, attribute or style
      element from this feature, and every text node has the computed font size and
      line height it has without it.
- [ ] AC-18: At each size above 100, every visible text node outside images is drawn at
      that multiple of its 100 % size, or at the cap, in the page content and in the
      open Settings, Contents, Glossary and Language panels. This includes a value
      typed into a field, activity feedback shown after an answer, and the page after a
      language change. The glyphs of the text-size control are the one exception. The
      results from disk and over `http://` are the same.
- [ ] AC-19: At each of the five sizes, at 1366, 768, 390 and 320 px wide, no page of
      the corpus is wider than it is at 100 %: none gains a sideways scrollbar, and one
      that has it at 100 % does not scroll further. No image carries a declaration from
      this feature. Recorded in the PR: the number of page loads on which an image
      changed size with its column, the pages where a tilted box was drawn straight,
      where a box grew, and where a smaller size was used, each of the last with its
      cause.
      A page where text is cut off or overlaps other text at a larger size and not at
      100 % is named with its cause and filed.
- [ ] AC-20: At 200 % and 320 px wide, in the light and the dark theme, every control
      of the dock and of the Settings, Contents, Glossary and Language panels is
      visible and can be operated, and the control's glyphs and shape are the same as
      at 100 %.
- [ ] AC-21: Each option of the control is at least 44 px in both directions, and the
      chosen option has a contrast of at least 3:1 against the others in both themes.
- [ ] AC-22: On load with a stored size, from disk and over `http://`, the page content
      is never shown at 100 % first, checked frame by frame. (Not required when the
      book's configuration takes more than 2 seconds to arrive: §Design 3.)
- [ ] AC-23: On the corpus, one pass at boot takes under 50 ms on the page with the
      most elements, in each of the three browsers, measured with one page loading at a
      time on an otherwise idle machine. The reader records the time of its last pass
      over the page as a User Timing measure, which the probe reads.

## Test plan

| AC | Level | Test file | Test title |
|----|-------|-----------|------------|
| AC-1 | unit | `apps/adt-runtime/src/features/settings/lib/text-scale.test.ts` (new) | `AC-1: writes each element's scaled size, limited by the cap` |
| AC-2 | unit | same | `AC-2: keeps the line height in proportion` |
| AC-3 | unit | same | `AC-3: a child of a capped heading reaches its own size` |
| AC-4 | unit | same | `AC-4: 100 % undoes the pass and restores inline sizes` |
| AC-5 | unit | same | `AC-5: a change between sizes writes only the variable` |
| AC-6 | unit | same | `AC-6: new, changed and resized elements are measured at 100 %` |
| AC-7 | unit | `text-scale.test.ts` (new) | `AC-7: a change of size dispatches one resize, which does not start another pass` |
| AC-8 | unit | `text-scale.test.ts` (new) | `AC-8: lets content boxes shrink to their container` |
| AC-9 | unit | same | `AC-9: straightens, grows and steps down from measurements` |
| AC-10 | unit | same, and `features/navigation/lib/page-swap.test.ts` | `AC-10: the size follows the choice and survives a page turn` |
| AC-11 | unit | `apps/adt-runtime/src/shared/state/persist.test.ts` | `AC-11: a preview stores the text size per book and does not report it` |
| AC-12, AC-13 | unit | `apps/adt-runtime/src/features/settings/hooks/useTextSizeSync.test.ts` (new) | `AC-12: …`, `AC-13: …` |
| AC-14 | component | `apps/adt-runtime/src/features/settings/components/TextSizeRow.test.tsx` (new) | `AC-14: is a radio group with one tab stop and arrow keys` |
| AC-15 | component | `SettingsTab` test (new) | `AC-15: the text-size row keeps the Accessibility section visible` |
| AC-16 | unit | reader locale test (new) | `AC-16: every locale has the text-size strings` |
| AC-17 – AC-23 | measured | acceptance run with the probe, recorded in the PR that closes them | — |

The unit tests cover the pass's rules with injected sizes. What a browser really draws
is covered by the measured criteria: CI has no browser (the existing Playwright tests
mock it), so those are an acceptance run by the owner, as SPEC-0021 does for its
measured criteria. The probe is committed, takes any folder of packaged books, prints
each book's build version, and is read-only, so another reviewer can repeat the run.

## Rollout

Two PRs, each revertable alone in reverse order:

1. **The pass and the setting** (AC-1 to AC-15, AC-17 to AC-23): the pass with its
   fit step, its triggers, the state and the row, with English strings. The probe gains its
   real-reader mode.
2. **Translations** (AC-16): the two strings in 69 locales.

No flag and no migration. A book exported earlier keeps working unchanged and gains the
setting when it is exported again. #1213 can start after PR 1.

## Accessibility claims

- The setting serves WCAG 1.4.4 (Resize Text). Text held at the cap does not reach
  200 %; for that text the claim rests on browser zoom, which keeps working. At 200 %
  the cap holds back only text that is larger than 36 px at 100 % (24 px under 640 px
  wide).
- The setting is not claimed as conformance with WCAG 1.4.10 (Reflow). It adds no
  sideways scrolling at any size (AC-19), 320 CSS px included. But 35 of 471 pages
  already scroll sideways at 320 px at 100 %, and on a few pages text placed over a
  picture is cut off at the larger sizes (§Design 6). Browser zoom remains the path for
  that criterion.

## Open questions

1. **Should the dock's own labels scale (D7)?** Decided on 2026-12-15: yes. In the
   draft, at 200 % and 320 px, no element of the dock or of the Settings, Contents and
   Language panels reached outside the screen once the components were fitted by hand.
   — @gbergengruen
2. **All 69 locales or the six that have the neighbouring strings (D10)?** Default: all.
   — @gbergengruen

## What changed after review (#1285, 2026-12-02)

| Review finding | In this version |
|---|---|
| 1. The value grammar missed `vw` terms and absolute keywords | No grammar. The pass reads the size the browser computed, however it was written (§Design 1). |
| 2. Inline and page-level sizes bypass a stylesheet transform | They are read like any other size. An inline size the pass overwrites is restored at 100 % (AC-4). |
| 3. A capped ancestor held back `em` and `%` children | Each element carries its own final size, so a child reaches its own multiple or the cap (AC-3). |
| 4. The Preview stylesheet also serves Storyboard; byte-identity could not hold | No stylesheet is transformed and no rule is added to the book stylesheet. The promise is now "at 100 % the reader changes nothing" (AC-17). |
| Keep the measurement script and the corpus identity | `scripts/probes/spec-0028-text-scale.mjs` is committed and prints each book's build version. |
| Typed input, activity feedback, language change, late configuration, boot with a stored size | AC-6, AC-18 and AC-22. Default and locked sizes no longer exist. |
| WCAG wording: 320 px, the table exception, capped text | §Accessibility claims. Reflow is not claimed as conformance. There is no table exception: tables are fitted like other boxes. AC-19 and AC-20 measure at 320 px. |

## What changed after the draft implementation (#1379, 2026-12-15)

| What the draft showed | In this version |
|---|---|
| 1. An image that fills its column changed size on 294 of 7,536 page loads | The promise is that the reader never resizes an image (Goals, D2). AC-19 records the count. |
| 2. A tooltip of the reader made the document wider, and the page dropped to 125 % | "Wider" is measured on the page content (§Design 2, D8, AC-9). |
| 3. At 200 % and 320 px the Settings drawer scrolled sideways and the Contents tabs overlapped | The components fitted by hand are named (§Design 2, D7, Impact map). Open question 1 is decided. |
| 4. Whether a book is fixed-layout is known only from its configuration | AC-22 no longer covers a configuration that is more than 2 seconds late (§Design 3). |
| 5. An element with `transition: all` reports a size on the way to its final one | Transitions are off during a pass (§Design 1). |
| 6. A changed class reaches the elements under it; a drag changes `style` every frame; a phone's address bar changes the height | The triggers are stated more exactly (§Design 3, AC-6). |
| 7. Nothing said what happens in an embedded section preview | It is never scaled (Non-goals, §Design 4, D12, AC-13). |
| 8. The control's glyphs are smaller than the interface text at 200 % | Accepted and stated (§Design 5). |
| 9. One pass took up to 536 ms with five pages loading at once | AC-23 says how the time is measured. The 50 ms bar is unchanged and still to be shown. |
