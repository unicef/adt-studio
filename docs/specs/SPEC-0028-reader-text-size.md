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
updated: 2026-12-02
---

## Problem (with evidence)

The reader has no text-size control. ANEP (Uruguay) asked for one for *Cuaderno para
leer y escribir en cuarto*, so a student can make the text larger from inside the book
(#1212). Browser zoom exists, but it sits outside the reader: the book cannot offer it,
remember it, or ship with a larger default. The need is WCAG 1.4.4 (Resize Text) and
1.4.10 (Reflow).

Three facts about today's code:

- `apps/adt-runtime/src/features/settings/hooks/useZoomController.ts` is an empty stub
  that nothing calls.
- The Cuaderno 4 team built the setting in an add-on script (unicef/adt-cuaderno4#7).
  Studio rejects that script on import (`unsupported-script`), so the setting cannot
  travel through Studio.
- Root `config.yaml:417` locks all four existing accessibility settings, so a default
  export shows no Accessibility section at all.

### The approach in #1212 does not reach generated text

#1212 proposes multiplying Tailwind's `--text-*` variables and the body's font size. It
was measured on hand-edited pages. Studio-generated pages size most text differently:

- `buildTypographyCss` (`packages/pipeline/src/typography.ts:90`) gives the role classes
  `adt-h1` … `adt-body`, `adt-caption` a `font-size` in px, inside `clamp()`.
- Pages also carry arbitrary sizes such as `text-[18px]` and `text-[0.98rem]`.
- Quiz options are fixed at 20px in a page-level `<style>`
  (`packages/pipeline/src/packaging/web.ts:1952`).

Measured on 2026-12-01: 471 packaged pages from ten local books, in Chromium, at 200 %.
Each mechanism was applied by injecting prototype CSS into the packaged page.

| Mechanism | Page text that reaches 200 % |
|---|---|
| A. Root font size | 46 % |
| B. `--text-*` variables and the body's size (#1212) | 32 % (0–57 % per book) |
| D. Every absolute `font-size` in the book stylesheet, multiplied by one variable | 99.8 % |

Under B, at least 37 % of the text stayed at its size because it uses an `adt-*` class,
and at least 21 % because it uses an arbitrary size. The 0.2 % D misses is the quiz
options.

### Larger text makes some pages scroll sideways

Pages whose sideways scroll grew over their own 100 % state, of 471, at 200 %:

| Viewport | Already scrolling at 100 % | A | B | D | D + the layout fixes of #1212 |
|---|---|---|---|---|---|
| 1366 px | 2 | 7 | 3 | 3 | 3 |
| 768 px | 3 | 86 | 17 | 27 | 6 |
| 390 px | 27 | 219 | 54 | 86 | 15 |

B scrolls less than D only because it enlarges a third of the text. The fixes are the
list in #1212 (`min-width: 0` on fieldsets and flex children, wrapping label-and-field
rows, releasing `whitespace-nowrap`, capping field widths), applied to everything under
`#content`. What they leave is a long tail with four causes: tables that hold fields,
options of the underline activity, inline fill-in-the-blank fields, and contents rows
marked `shrink-0 whitespace-nowrap`.

Limits of the measurement: prototype CSS, not a build; 200 % only; Chromium only; the
books are local output of different ages; the reader's own interface was not measured;
no fixed-layout book was available; the heading cap and the line-height rule below were
not part of the prototype.

## Goals

- A reader can choose one of five text sizes (100, 125, 150, 175, 200 %) in Settings.
  The choice is saved like the other settings.
- Only the text grows. It re-wraps inside the same layout; images, spacing and
  breakpoints do not change.
- The setting applies to the page content and to the reader's interface.
- An author can set a default size and lock it, like `theme` and `iconSize`.
- A page that fits its viewport at 100 % still fits at every size.
- A book exported before this change, and every surface that has no reader, is
  unaffected.

## Non-goals

- **No text-size setting in WebPub, PNLD or EPUB.** Those exports strip the reader
  (`stripRuntimeBundle`) and the host reading app owns text size. Their stylesheets stay
  byte-identical to today's.
- **Nothing in fixed-layout books.** Their text is positioned in px and cannot re-wrap.
  The control is not shown and no scaling is applied.
- **No uppercase setting.** That is #1213. The layout rules here are written so #1213
  can reuse them.
- **No Studio control for the default.** The size picked in the Studio preview travels
  to the export as `theme` does today. A Studio surface for reader settings is being
  built on `feature/reader-source-customization` and is where an author will check the
  default before shipping.
- **No fix for pages that already scroll sideways at 100 %** (27 of 471 at 390 px).
- **No change to `SegmentedRow`'s ARIA or the `Switch`'s dark-theme contrast**, both
  noted in #1212. They get their own issues.
- **No zoom.** The root font size is never changed.
- **No prompt change and no change to stored pages.** Generated HTML is not edited.

## Proposed design

### Options

| | Mechanism | Rough cost | Reach (measured) |
|---|---|---|---|
| A | Scale the root font size | ~10 lines, reader only | 46 %; 219 pages scroll at 390 px; breakpoints do not react |
| B | Scale `--text-*` and the body (#1212) | ~30 lines, reader only | 32 % |
| C | Write the variable into each source of sizes: the typography builder, the theme variables, the quiz CSS | ~60 lines, 4 files | not measured; cannot reach arbitrary sizes (≥ 21 % of text) |
| D | Transform the compiled stylesheet at packaging | ~80 lines plus tests; 1 new module, 3 call sites | 99.8 % |

**D is proposed.** It is the only option that reaches every way a page can name a size,
including sizes a future prompt or a manual edit introduces.

### Design

**1. The scale hook (packaging).** A pure function in `packages/pipeline` rewrites the
compiled CSS:

- A `font-size` whose value is absolute becomes
  `calc((<value>) * var(--adt-text-scale, 1))`. Absolute means a px, rem or pt length, a
  `var(--text-*)` reference, or a `clamp()`, `calc()`, `min()` or `max()` of those.
- A `line-height` given as an absolute length gets the same wrapper, so lines do not
  overlap when the text grows. Unitless line heights already follow the font size and
  are left alone.
- Relative values (`em`, `%`, keywords, `inherit`, `0`) are left alone, so nothing is
  scaled twice. `!important` is kept. Applying the function twice changes nothing.
- The same wrapper caps the result: text is never drawn above 72 px, or 48 px when the
  viewport is under 640 px wide, unless it was already larger at 100 %. Above that,
  headings split words in half on phones (#1212).

With the variable unset the wrapper returns the original value. It is applied in two
places only: the export stylesheet (`buildTailwindCss`,
`packages/pipeline/src/tailwind.ts:15`, including its prebuilt-copy path and the
typography rules appended to it) and the Preview-stage stylesheet
(`apps/api/src/routes/adt-preview.ts:831`). The quiz option size in `web.ts:1952` is
written with the variable directly. Text with no size of its own inherits the body's,
which the reader scales.

The Storyboard preview and the review screenshots (`screenshot-html.ts`) have no reader
and keep today's stylesheet, so nothing the visual review sees changes.

**2. Exports without a reader.** WebPub, PNLD and EPUB are copies of the `adt/`
directory. `stripRuntimeBundle` already removes the reader from each copy; it also
removes the hook, using the exact inverse of the function above, from the stylesheet and
from page-level `<style>` blocks. The round trip is byte-exact.

**3. Reader state.** A persisted `textSize` setting holds one of the five values,
default 100. A hook mounted beside `useThemeSync` (`ChromeRoot.tsx:35`) sets
`data-text-size="125"` … `"200"` on `<html>` and removes it at 100. It goes on `<html>`
because an in-place page turn overwrites the body's `class` and `style`
(`page-swap.ts:180`). The hook replaces `useZoomController.ts`, which is deleted.

- Rules in `apps/adt-runtime/src/styles/globals.css` map the attribute to
  `--adt-text-scale`, the cap, and the body's font size.
- The attribute is set before the page content is revealed, so the text is never seen
  at one size and then another.
- After a change the hook dispatches a `resize` event, so the glossary popover, the
  audio badges and the comment pins re-measure.
- A value outside the five, from storage or from the book's config, is read as 100.
- In a fixed-layout book (`fixedLayout` in `assets/config.json`) the attribute is never
  set, whatever the default or lock says.
- In a Studio preview the value is stored per book (`READER_SETTING_KEYS`,
  `persist.ts:69`), like the other reader settings.

**4. The control.** A new "Text" section in Settings, after "Reading", holds one row:
five "A"s, each drawn larger than the last.

- It is a `radiogroup` named by its label, with five `radio` buttons named
  "Size 3 of 5". It has one tab stop, on the chosen size; arrow keys, Home and End move
  the choice and the focus.
- The glyphs keep a fixed size, so the control does not change shape when the setting
  changes. Each target is at least 44 px. The chosen option is drawn with inverted
  colors.
- Each choice is tracked like the other settings (`TextSize:150`).
- The row is hidden when `textSize` is locked or the book is fixed-layout. The section
  is hidden when it has no row.

A row of sizes is used instead of a stepper because every size is one tap away, the
current one is visible, and there is no number for a nine-year-old to read (#1212).

**5. Layout rules.** While a size above 100 is set, rules scoped to
`html[data-text-size] #content` make room for wider text: the fixes of #1212, plus one
rule for each cause of the long tail. A table wider than its column scrolls inside its
own box, which WCAG 1.4.10 allows for tables, so the page itself does not scroll.
Boxes sized to hold a few letters grow with the text. The settings panel lets a long
label break so its switch stays in view.

**6. Default and lock.** `default_settings.text_size` (one of the five numbers) and the
lock key `textSize` are added wherever `iconSize` travels today:

| Where | File |
|---|---|
| Book config schema | `packages/types/src/config.ts:394`, `:398` |
| Config → reader config | `packages/pipeline/src/reader-settings.ts:20` |
| `assets/config.json` writer | `packages/pipeline/src/packaging/web.ts:138`, `:141` |
| Export override from the preview | `apps/api/src/services/export-service.ts:68` |
| ADT import | `apps/api/src/services/adt-import/reader-settings.ts:30`, `:50` |
| Studio capture and request types | `apps/studio/src/hooks/use-preview-settings-listener.ts:21`, `apps/studio/src/api/client.ts:2536` |
| Reader config, seeding, preview report | `config.atoms.ts:55`, `lifecycle.ts:140`, `:426` |

The five values are defined once in `@adt/types` and imported by the reader and the
schema. `textSize` is not added to the default lock list in `config.yaml`, so a default
export shows the control.

### Decisions to ratify

- **D1.** The scale is applied by transforming the compiled stylesheet at packaging,
  not by editing each source of sizes and not in the reader alone.
- **D2.** Only font size and absolute line height scale. The root font size, spacing,
  images and breakpoints never do.
- **D3.** Five fixed steps, 100 to 200 %, default 100, stored as a number.
- **D4.** The setting ships where the reader ships: the web export, SCORM (the same
  bundle, wrapped) and the Studio Preview stage. WebPub, PNLD and EPUB stylesheets stay
  byte-identical. Leaving the hook in them would cost nothing to build and would let a
  host reader set the variable, but it would change three export formats nobody asked
  to change and put an undocumented hook in the WebPub data contract.
- **D5.** Fixed-layout books get no control and no scaling.
- **D6.** The setting lives in its own "Text" section, which #1213 will join.
- **D7.** The reader's interface text scales with the page text.
- **D8.** A table too wide for its column scrolls inside its own box.
- **D9.** Text is capped at 72 px, 48 px under 640 px wide.
- **D10.** The three new strings are translated in all 69 reader locales. The
  neighbouring settings strings exist in six.

## Impact map

- **Packages and files.** `packages/pipeline` (new transform module, `tailwind.ts`,
  `packaging/web.ts`, `packaging/strip-runtime-bundle.ts`, `reader-settings.ts`),
  `packages/types` (`config.ts`, the shared size list), `apps/api` (`adt-preview.ts`,
  `export-service.ts`, `adt-import/reader-settings.ts`), `apps/adt-runtime` (settings
  components and hook, `ui.atoms.ts`, `persist.ts`, `config.atoms.ts`, `lifecycle.ts`,
  `globals.css` and its tracked mirror `assets/adt/tailwind_css.css`), `apps/studio`
  (two type declarations), `assets/adt/interface_translations/*` (69 files), `config.yaml`
  and `docs/WEBPUB_EXPORT.md` (the settings examples). Expected size: about 700 lines
  without the translation files.
- **Invariants.** None of the rows in `docs/INVARIANTS.md` is affected. No entity, ID,
  staleness rule or prompt contract changes.
- **Data.** One optional field in the book config and in `assets/config.json`. No
  migration. An older Studio importing a newer export drops the field it does not know.
- **Caches.** No LLM input changes. The reader's assets are inputs of the packaging
  hash, so every cached `adt/` directory is rebuilt once after the upgrade, as after any
  reader change.
- **Concurrent work.**
  - `feature/reader-source-customization` (no PR yet) edits `SettingsTab.tsx`,
    `SegmentedRow.tsx`, `ui.atoms.ts`, `lifecycle.ts`, `globals.css`, `web.ts` and
    `tailwind.ts`. Whichever lands second rebases; the Reader step it adds should list
    `textSize` with the other reader settings.
  - #1213 (uppercase) shares the attribute on `<html>` and the layout rules.
  - #1134 (dock accessible names) and #1251 (quiz radio semantics) touch reader
    components this change also styles.
  - #1077 and SPEC-0004 change `typography.ts`. The transform runs on the compiled
    output, so it does not depend on how that file writes its sizes.

## Acceptance criteria

Packaging

- [ ] AC-1: The transform wraps a `font-size` given as a px, rem or pt length, as
      `var(--text-*)`, or as a `clamp()`, `calc()`, `min()` or `max()` of those, and
      keeps `!important`. It leaves `em`, `%`, keyword, `inherit` and `0` values
      byte-identical.
- [ ] AC-2: The transform wraps a `line-height` given as an absolute length and leaves a
      unitless one byte-identical.
- [ ] AC-3: Applying the transform twice gives the same output as applying it once, and
      removing it gives back the input byte for byte, on the compiled stylesheet of a
      fixture book.
- [ ] AC-4: The export stylesheet of a reflowable book carries the hook on the `adt-*`
      rules, on a `text-*` utility and on an arbitrary size, both when Tailwind runs and
      when the prebuilt stylesheet is copied. The quiz option size carries it.
- [ ] AC-5: The stylesheet and the page-level styles in the WebPub, PNLD and EPUB
      output of a fixture book are byte-identical to the output without the transform.
- [ ] AC-6: The Storyboard preview stylesheet and the review-screenshot HTML are
      byte-identical to today's. The Preview-stage stylesheet carries the hook.

Reader

- [ ] AC-7: Choosing a size sets `data-text-size` on `<html>`, and choosing 100 removes
      it. The choice survives an in-place page turn and a reload.
- [ ] AC-8: In a Studio preview the choice is stored per book.
- [ ] AC-9: A stored or configured value outside the five sizes is read as 100.
- [ ] AC-10: In a fixed-layout book the row is not rendered and the attribute is never
      set, including when the book's config sets or locks a size.
- [ ] AC-11: The control is a `radiogroup` named by its label. Its five radios are named
      "Size n of 5" and expose `aria-checked`. Only the chosen one is in the tab order.
      Arrow keys, Home and End move the choice and the focus.
- [ ] AC-12: A locked `textSize` hides the row and applies the configured size on every
      boot. An unlocked default applies only when the reader has no stored choice. The
      "Text" section is not rendered when it has no row.
- [ ] AC-13: A change of size dispatches one `resize` event.
- [ ] AC-14: `settings-section-text`, `text-size-label` and `text-size-option` (with
      `${n}` and `${m}`) are present in every reader locale.

Default and lock

- [ ] AC-15: The book config accepts `default_settings.text_size` of 100, 125, 150, 175
      or 200 and the lock key `textSize`, and rejects any other size.
- [ ] AC-16: The export writes `defaultSettings.textSize` and the lock into
      `assets/config.json`. A size captured from the preview overrides the book
      config's, as `theme` does.
- [ ] AC-17: Importing an ADT keeps a valid `textSize` default and lock, drops an
      invalid one without failing, and a re-export writes them back.
- [ ] AC-18: With the repository's default `config.yaml`, an exported reflowable book
      shows the text-size control.

Measured (acceptance run by the owner through the real packager, in Chromium, on the
ten books of the 2026-12-01 measurement, results recorded in the PR)

- [ ] AC-19: At 100 %, every text node in `#content` has the computed font size and
      line height it has on `develop`.
- [ ] AC-20: At each size above 100, every text node in `#content` and in the open
      Settings panel is drawn at that multiple of its 100 % size, or at the cap. The
      glyphs of the text-size control are the one exception.
- [ ] AC-21: At each of the five sizes, at 1366, 768 and 390 px wide, no page scrolls
      sideways that does not at 100 %, and no box clips text that it does not clip at
      100 %.
- [ ] AC-22: At 200 % and 390 px wide, in the light and the dark theme, every control
      of the dock and of the Settings, Contents, Glossary and Language panels is
      visible and can be operated, and the control's glyphs and shape are the same as
      at 100 %.
- [ ] AC-23: Each option of the control is at least 44 px in both directions, and the
      chosen option has a contrast of at least 3:1 against the others in both themes.
- [ ] AC-24: On load with a stored size, the page content is never shown at 100 % first.

## Test plan

| AC | Level | Test file | Test title |
|----|-------|-----------|------------|
| AC-1 | unit | `packages/pipeline/src/__tests__/text-scale.test.ts` (new) | `AC-1: wraps absolute font sizes and leaves relative ones` |
| AC-2 | unit | same | `AC-2: wraps absolute line heights only` |
| AC-3 | unit | same | `AC-3: is idempotent and exactly reversible` |
| AC-4 | unit | `packages/pipeline/src/__tests__/package-web.test.ts`, `tailwind-bundle.test.ts` | `AC-4: the export stylesheet carries the text-scale hook` |
| AC-5 | unit | `package-epub.test.ts`, `package-pnld.test.ts`, WebPub packaging test (new) | `AC-5: exports without a reader keep today's stylesheet` |
| AC-6 | unit / API | `packages/pipeline/src/__tests__/tailwind-bundle.test.ts`, `apps/api/src/routes/adt-preview.test.ts` | `AC-6: only the Preview stage's stylesheet carries the hook` |
| AC-7 | unit | `apps/adt-runtime/src/features/settings/hooks/useTextSizeSync.test.ts` (new), `features/navigation/lib/page-swap.test.ts` | `AC-7: the size attribute follows the choice and survives a page turn` |
| AC-8 | unit | `apps/adt-runtime/src/shared/state/persist.test.ts` | `AC-8: a preview stores the text size per book` |
| AC-9, AC-10 | unit | `useTextSizeSync.test.ts` (new) | `AC-9: …`, `AC-10: …` |
| AC-11 | component | `apps/adt-runtime/src/features/settings/components/TextSizeRow.test.tsx` (new) | `AC-11: is a radio group with one tab stop and arrow keys` |
| AC-12 | unit / component | reader lifecycle test (new), `SettingsTab` test (new) | `AC-12: …` |
| AC-13 | unit | `useTextSizeSync.test.ts` (new) | `AC-13: dispatches resize after a change` |
| AC-14 | unit | reader locale test (new) | `AC-14: every locale has the text-size strings` |
| AC-15 | unit | `packages/types/src/__tests__/config.test.ts` | `AC-15: …` |
| AC-16 | unit / API | `package-web.test.ts`, `apps/api/src/services/export-service.test.ts` | `AC-16: …` |
| AC-17 | unit / integration | `apps/api/src/services/adt-import/__tests__/reader-settings.test.ts`, `reexport.integration.test.ts` | `AC-17: …` |
| AC-18 | unit | `package-web.test.ts` | `AC-18: the default config does not lock the text size` |
| AC-19 – AC-24 | measured | acceptance run, recorded in the PR that closes them | — |

The measured criteria reuse the method of the 2026-12-01 measurement: load every
packaged page in Chromium, compare each text node's computed size with its 100 % size,
and compare the page's and each clipping box's overflow with their 100 % state. The
script is not committed; the PR records the command, the books and the numbers.

## Rollout

Three PRs, each revertable alone in reverse order:

1. **The packaging hook** (AC-1 to AC-6, AC-19). No visible change: nothing sets the
   variable yet.
2. **The reader setting** (AC-7 to AC-14, AC-20 to AC-24): state, control, layout rules
   and strings. It reads a default and a lock from `assets/config.json` if present.
3. **Default and lock** (AC-15 to AC-18): schema, export, import, Studio types, and the
   `config.yaml` and `docs/WEBPUB_EXPORT.md` examples.

No flag and no migration. A book exported earlier keeps working unchanged and gains the
setting when it is exported again. #1213 can start after PR 2.

## Open questions

Each has a default that applies if it is still open on 2026-12-07.

1. **Is SCORM in scope (D4)?** Default: yes, since it is the same bundle and excluding
   it needs extra code. — @gbergengruen
2. **Own "Text" section or the existing Accessibility section (D6)?** Default: "Text".
   — product sign-off
3. **All 69 locales or the six that have the neighbouring strings (D10)?** Default: all.
   — @gbergengruen
4. **Should the dock's own labels scale (D7)?** The interface was not measured. Default:
   yes, unless the acceptance run for AC-22 shows the dock cannot hold them, in which
   case this spec is amended to exempt the dock. — @gbergengruen
5. **Is zero the right bar for AC-21?** The prototype left 15 pages at 390 px with only
   the generic fixes. Default: zero on the ten books; a page no general rule can fix is
   named in the PR with its cause and filed, and the criterion is amended to say so.
   — approver
