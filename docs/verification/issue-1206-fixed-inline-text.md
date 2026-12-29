# #1206 — Fixed-layout inline text edits: text and line breaks save into the original runs and stay visible in EPUB, read-aloud and the web reader; other formatting is held back visibly (2026-12-29)

This is a bounded follow-up to the fixed-surfaces slice of [#1206](https://github.com/unicef/adt-studio/issues/1206) (acceptance criterion 1). It links to #1206 and does **not** close it.

**Base:**
- Integrated on `develop` at `85f3d7c8eec4a7d51201131cab1bb0e69f9b0658`. That commit contains the fixed-surfaces change (#1499), which provides the positioned-owner editor and the rendering-only save this fix relies on.
- Against that base, this change touches the same 20 files with the same content as the reviewed candidate. The only difference is that the 6 locale catalogs also keep `develop`'s own new entries.
- The browser, consumer-render and produced-bundle receipts below were recorded on the candidate stacked on #1499 at `aa8db136e29e4216bfc8b01d99ddc6b024d9ae5e`; "base commit" in the tables means that pin. See "Integrated checks on `develop`" for what was re-run on the integrated tree and why the rest stands.

## Background
On a fixed-layout page each paragraph is a positioned owner whose text sits in styled runs. The fixed renderer (`renderSegmentsToHtml`) writes one `<span style>` per styled segment, or bare text for an unstyled one. It writes the same runs as `data-segments` JSON:

`<p data-id="pg001_p00N" data-segments="[{text, style}…]" style="position:absolute…"><span style="font-size:…">…</span></p>`

EPUB packaging (`wrapWordSpans`), reader read-aloud (`wrapWordsForElement`) and ADT round-trip import (`projectImportedFixedLayoutPage`) rebuild the paragraph's text from `data-segments`.

The packaged web reader also replaces every `[data-id]` paragraph's content with its text from the source language's `texts.json` on boot, not only on a language switch. That catalog is rebuilt at export by `buildTextCatalog` (`exportedElementText`). For a `data-segments` paragraph, the reader keeps the styled runs only when the catalog text matches the joined segment text after collapsing whitespace, and it renders a `"\n"` in either as `<br>` (`applyPlainTextWithLineBreaks`).

## Defects (demonstrated before each fix)
### 1. The edit was dropped
A human click lands on the run, not on the paragraph.
1. The preview script's `findContainer` returned the run.
2. The run has no `data-id`, so it got a transient `_el1`, and editing started on `_el1`.
3. On commit, `reconstructHtmlWithEdit` could not find `_el1` in the stored source. The edit was dropped: a developer-console warning, no draft and no save.

The author got **no on-screen notice**: the typed text simply disappeared.

**Receipts:**
- **Mounted test:** the real-script boundary test fails against the pre-fix script with `expected '_el1' to be 'pg001_p002'`.
- **Browser:** Chromium and WebKit, synthetic fixture, real clicks: `editing: "_el1"`, the drop warning and no draft.

### 2. The saved edit was reverted downstream
With defect 1 fixed, the edit saved, but the paragraph kept its old `data-segments`. The consumers above then restored the old text. The browser-saved paragraph (`…sea. NOW`) came back as `…sea.` from both `wrapWordSpans` and `projectImportedFixedLayoutPage`.

### 3. Run-structure edits kept stale segments
A first correction updated segment text only when the edit kept the renderer's run structure one-to-one. These edits still stored old segment text:
- a Shift+Enter line break;
- deleting or adding a run;
- the browser rewriting a span's style (spacing, `rgb()` colours, nested spans).

Formatting the segments cannot carry (bold, a new colour) was either saved with stale segments or, when the text was unchanged, never reached the parent.

**Receipt:** against that earlier candidate, the new seam tests fail 7 of 27 (stale segments for line break, deletion and normalization; no validator).

### 4. A saved line break collapsed in EPUB and during read-aloud
With line breaks stored as `"\n"`, EPUB `wrapWordSpans` and the reader's read-aloud word wrap rebuilt the paragraph from `data-segments` and emitted the `"\n"` as a text node. Under normal white-space that renders as a space, so the next line moved up.

**Receipt:** the HTML each browser saved was rendered in real Chromium and WebKit, measuring the line position of the words either side of the break, with no whitespace normalization:
- the saved paragraph and the read-aloud teardown keep two lines ("next" 25px below "NOW", one `<br>`);
- the EPUB output and the read-aloud-wrapped paragraph put both words on one line, with no `<br>`;
- 8 of 16 renders kept the break.

No exported or reader stylesheet sets `white-space` on these paragraphs.

### 5. The web reader dropped the saved line break on boot
The export catalog read a paragraph's text with `<br>` contributing nothing, so the saved paragraph's catalog text was `…sea NOWnext line.`. On boot that did not match its segments (`NOW next line.` after collapsing), so the reader fell back to one run in the first style with the catalog text: no `<br>`, and the words joined.

**Receipt:** the real export catalog was built from copies of the two browser-saved books, and the reader's own boot function (`applyTranslationsToDOM`, bundled from runtime source) was applied to the saved page in real Chromium and WebKit. Before the fix:
- the booted paragraph read `…sea NOWnext line.` in one run;
- "next" was on the same line as "NOW";
- 4 of 8 renders kept the break (only the un-booted saved page did).

Two new catalog tests failed.

**Produced-bundle receipt:** both saved books were packaged through the real ADT web export route (`POST /api/books/:label/package-adt`) by the API built with the catalog code from before the fix. The produced `content/i18n/en/texts.json`, and its inlined copy in `assets/offline-preloader.js`, held `…sea NOWnext line.`. Opening each bundle's real `index.html` in Chromium and WebKit, the booted reader showed the paragraph on one line, with no `<br>` and the words joined (0 of 4 renders kept the break).

## Behaviour after the fix
### Supported: text and line-break edits
The editor maps every edited paragraph back onto the paragraph's **original** segment style maps:
1. Each piece of edited text takes the style map whose CSS declarations match it exactly, compared through the browser's CSSOM.
2. Merging spans, dropping empty runs and re-serializing a style therefore change nothing.
3. A line break is stored as `"\n"` in the segment text and as `<br>` in the HTML.
4. Stored HTML is rewritten in the renderer's own form: one span per segment, with the renderer's inline style bytes.
5. `data-segments` is rewritten from the same mapping, so the two cannot disagree.
6. An edit that changes nothing the segments record leaves the paragraph byte-identical.

**Covered edits:**
- typing within a run;
- deleting a whole run;
- typing into an empty position (bare text becomes an unstyled segment, as it renders);
- a pasted copy of an existing run, which becomes a new segment with that run's map;
- Shift+Enter.

**Browser forms accepted:**
- `<span style>` with any spacing or colour notation.
- Nested and bare spans.
- `<br>`.
- WebKit's `<div>` line (an attribute-free or style-only `<div>` is a line break in the run it continues).
- Chromium's `<font color|face>`, written when typing over a deleted run: the deleted run's colour is carried into the new text.
- WebKit's `caret-color` declaration, which colours only the editing caret.

Every declaration other than `caret-color` must still match an original map exactly. No style map is ever created or changed.

The paragraph's geometry (`style`), `data-id`, `data-adt-fit` and other attributes are unchanged, and sibling paragraphs stay byte-identical.

### Unsupported: new or nested formatting is held back, not saved
If any edited fixed paragraph contains formatting no original map describes, the edit cannot be saved. Examples:
- bold or italic;
- a new colour or font size;
- an element with a class;
- a pasted block such as a heading, list or classed `<div>`.

What happens:
- **The draft is kept exactly as typed.** It is not stripped, canonicalized or folded into a map, and its `data-segments` are not rewritten from it. The preview keeps showing it through rerenders and after **Stay**.
- **A visible notice** (amber status banner) explains: *"This fixed-layout page can only save text and line-break edits. Remove the added formatting (such as bold or a new style), or discard the edit."* The string is localized in every current locale.
- **Save is disabled** with the same reason as its tooltip. The unsaved-changes dialog shows the reason and offers only **Discard & leave** and **Stay**.
- **Save paths refuse it.** Both save functions also refuse such a draft with the same message, so a stale-segment save cannot happen.
- **Removing the formatting**, for example toggling bold off, makes the draft valid again, and it saves as a supported edit. **Discard** drops it without writing.
- **Formatting-only edits still count.** A Shift+Enter that only adds a `<br>`, or added formatting with unchanged text, now reaches the parent as an edit; the preview script compares the paragraph's HTML, not just its text.

## Fix
- **`iframe-interactive.ts` (injected preview script):**
  - `findContainer` resolves a run without a `data-id` to its `[data-id][data-segments]` paragraph.
  - `startEditing` skips the identical `__origTexts` swap that moved focus to `<body>`.
  - `finishEditing` treats an innerHTML change of a `data-segments` paragraph as an edit even when its text is unchanged.
- **`fixed-layout-segments.ts` (new):**
  - the mapping onto the original style maps;
  - the renderer-form rewrite (`syncFixedParagraphEdit`);
  - the validator (`unsupportedFixedEdits`, `unsupportedFixedRenderingEdits`);
  - a mirror of the renderer's `styleMapToInline` font fallback. Studio cannot import `packages/*` because of the HTTP-only layer rule.
- **`iframe-html.ts`:** `reconstructHtmlWithEdit` calls `syncFixedParagraphEdit` for a `data-segments` paragraph after splicing the edit.
- **`StoryboardSectionDetail.tsx`:** derives the unsupported state from the pending rendering draft. It drives the notice and the disabled Save reason, which also feeds the leave dialog, and makes both save paths refuse.
- **`packages/pipeline/src/packaging/epub.ts` (`wrapBySegments`) and `apps/adt-runtime/src/features/audio/lib/word-highlight.ts` (`wrapWordsFromSegments`):** each `buildPieces` writes a `"\n"` in a segment slice as `<br>` inside that segment's styled span. This is the contract the reader's translation swap already uses (`applyPlainTextWithLineBreaks`).
  - In practice the break falls in a separator piece, between two word wrappers.
  - Word tokens, word numbering, ids, styles and fit hints are unchanged.
  - Read-aloud teardown still restores the stashed saved HTML.
- **`packages/pipeline/src/text-catalog.ts` (`exportedElementText`):** for a `data-segments` leaf that contains a `<br>` (outside script, style and math), each `<br>` ends a line and the lines are joined with `"\n"`. Within a line the existing rules apply unchanged:
  - whitespace (including non-breaking space) is collapsed;
  - scripts and styles are excluded;
  - in a paragraph with math, only ASCII whitespace is collapsed and math stays as escaped MathML.

  Every other leaf takes the previous code path byte for byte, including fixed paragraphs without a break and all reflowable content. Export (`buildTextCatalog`) and ADT import recovery (`extractTextCatalogEntriesFromHtml`) share this function, so a new export's `texts.json` and its recovery from the page HTML agree.
- **Untouched:**
  - the fixed renderer, round-trip import, the reader runtime's i18n, web packaging (`web.ts`), the API, types and the save endpoint;
  - existing dirty guards and save-failure handling;
  - dependencies.

## Preservation
- **Save scope:** a save writes the owner's **rendering** only (+1 rendering version). The semantic tree and the fixed-layout tree keep their versions, and other pages are not written. This holds when a semantic leaf reuses the positioned paragraph's ID (mounted guard test).
- **History:** every save adds a version; the browser run ends with rendering versions [1,2,3,4].
- **Stored HTML:** no transient `_el` IDs, `data-adt-*` editor state, `contenteditable`, rendered `<math>`, `<b>` or `<i>` reach storage.
- **Dirty guard and failed save:** Stay, Save & leave (failed, injected; and successful), and Discard & leave behave as before. The earlier browser driver was rerun unchanged on fresh books.
- **Downstream:** the HTML each browser actually saved keeps the edited text **and its line breaks**:
  - **EPUB `wrapWordSpans`:** its text, reading each `<br>` as `"\n"`, equals the stored segment text exactly. The XHTML conversion keeps the breaks as `<br />`.
  - **Read-aloud `wrapWordsForElement`:** the same exact text while words are wrapped. Teardown with `unwrapWordsForElement` restores the saved bytes exactly.
  - **Round-trip `projectImportedFixedLayoutPage`:** returns the stored segment text including `"\n"`, unchanged by this correction.
  - **Rendered layout:** "next" renders on the line below "NOW" in the saved, EPUB, read-aloud-wrapped and torn-down paragraphs, in Chromium and WebKit, for both browsers' saves (16 of 16).
  - **Web reader boot:** the export catalog text is `…sea NOW\nnext line.`, equal to the segment text. Booting the reader keeps the paragraph's run and `<br>` byte-identical to the saved HTML, with "next" on the line below "NOW" in Chromium and WebKit for both saves (8 of 8).
    - In both books only that one catalog entry changed.
    - The multi-run paragraph keeps its three original style maps, text and order through boot.
    - **Produced bundle:** packaging the same books through the real ADT web export route now gives `…sea NOW\nnext line.` in `texts.json`. The real reader entry, opened in Chromium and WebKit, boots in the source language and renders the `<br>` with "next" 25px below "NOW" (4 of 4).
      - It requests `content/i18n/en/texts.json?v=<package version>`.
      - It keeps the multi-run paragraph's three runs, their style maps and their text.
      - Between the before and after bundles, the page HTML, reader scripts and config are byte-identical. Only catalog-derived files differ: `texts.json`, `speech_texts.json`, `freshness.json`, the preloader's inlined copies, the manifest's text fingerprints and the bundle ownership hash.

## Verification
| Check | Result |
|---|---|
| Seam tests `iframe-html.test.ts` (text, Shift+Enter incl. WebKit `<div>` lines, deleted/added/bare/empty runs, browser re-serialization, Chromium `<font>` and WebKit `caret-color` carry-over, unsupported bold/colour/class/`<i>`/`<font size>`/pasted blocks retained and flagged, removal → valid, unchanged → byte-identical) + real-script boundary test `iframe-fixed-text-edit.test.ts` | 31/31 after; against the earlier candidate 7 of 27 fail |
| Mutation: Chromium `<font>` mapping removed | caught (exit 1); source restored by hash |
| Boundary tests with the earlier preview script | the 2 new tests (Shift+Enter-only edit; formatting with unchanged text) fail |
| Mounted `StoryboardSectionDetail` tests for the policy (bold draft: notice, Save disabled, leave reason, `canSave` false, survives rerender, removal → one save with updated segments; Discard → no write; line-break save) | pass; with the component wiring reverted, the 2 unsupported tests fail |
| Focused Studio tests: iframe-html, iframe-fixed-text-edit, iframe-interactive, StoryboardSectionDetail, SectioningOverview.fixed-surfaces | 156/156 |
| Chromium, synthetic fixture: real typing and Shift+Enter, real Backspace across runs, bold by Meta+B, the leave dialog, Stay, un-bold, Discard, save/reload | 38/38 checks |
| WebKit (same; bold via `document.execCommand('bold')` in the frame, because the shortcut had no effect) | 38/38 checks |
| Existing inline-edit driver (dirty guard, injected failed save), fresh books | 25/25 in both engines |
| Browser-saved HTML through EPUB `wrapWordSpans` + round-trip import / read-aloud wrap + teardown (exact text, `<br>` read as `"\n"`) | 12/12 / 12/12 |
| Rendered line positions either side of the saved Shift+Enter (saved, EPUB, read-aloud wrap, teardown; both saves; Chromium and WebKit renderers) | before the consumer correction 8/16 keep the break (EPUB and read-aloud wrap collapse it); after, 16/16 |
| Consumer regressions in `package-epub.test.ts` and `word-highlight.test.ts` (break as `<br>` in a styled separator; word numbering unchanged; exact text; XHTML `<br />`; teardown restores the saved bytes) | fail with the consumers at the base commit (2 failed), pass after (25/25) |
| Neighbouring consumer tests: `package-epub`, `fixed-layout-rendering`, runtime audio | 118/118 |
| `pnpm typecheck`, `@adt/runtime` typecheck; the two modified consumer test files compiled alone | exit 0; 0 errors (0 at the base commit too) |
| Web reader boot: real export catalog (`buildTextCatalog`) of the browser-saved books, then the reader's boot `applyTranslationsToDOM`, rendered in Chromium and WebKit | before the catalog correction 4/8 keep the break (booted paragraph `NOWnext`, one line); after, 8/8, booted paragraph byte-identical to the saved one |
| Produced web bundle: both saved books packaged through the real ADT export route (before: the catalog code at the base commit; after: the candidate), served on loopback, real `index.html` entry opened in Chromium and WebKit with no injected script, source language `en` | before 0/4 keep the break (one run, `NOWnext`, same line); after 4/4 (`<br>` kept, "next" 25px below "NOW"); 3 styled runs kept in 8/8; no page errors |
| Catalog regressions in `text-catalog.test.ts` (break as `"\n"` equal to the segment text; spaces around breaks, nested runs, NBSP, script, trailing break; math per line; unchanged fixed paragraph without a break; unchanged reflowable `<br>`; import recovery gives the same `"\n"`) | fail at the base commit (2 failed), pass after (48/48) |
| Neighbouring: catalog users (glossary identity, element audio, EPUB), reader language runtime, ADT import catalog/recovery and bundle reader; web packaging tests that assert `texts.json` | 225/225; 266/266 |
| `text-catalog.test.ts` compiled alone | only a pre-existing `TS2740` (mock storage), identical at the base commit |
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 (2 warnings in files this change does not touch) |
| `lingui extract` (catalogs unchanged, 0 missing in every locale), `lingui compile --strict` | exit 0 |

### Integrated checks on `develop` (`85f3d7c8e`)
| Check | Result |
|---|---|
| Merge tree against `develop` + this change's reviewed patch | identical tree; 14 of the 20 files byte-identical to the reviewed candidate, the 6 locale catalogs differ from it only by `develop`'s two new table-of-contents entries |
| Focused Studio tests: iframe-html, iframe-fixed-text-edit, iframe-interactive, StoryboardSectionDetail, SectioningOverview.fixed-surfaces | 156/156 |
| Catalog and consumer tests: `text-catalog`, `package-epub`, `word-highlight` | 73/73 |
| Tests that `develop` added or changed next to this change (`text-catalog.speech-order`, `storyboard-fixed-publication-acceptance`, `manual-edit-survival`) and the #1499 fixed-surfaces tests (`StoryboardIndex`, `StoryboardView`) | 76/76 |
| `pnpm typecheck`, `@adt/runtime` typecheck | exit 0 |
| `pnpm lint` | exit 0 (2 warnings in files this change does not touch) |
| `lingui extract` (catalogs unchanged, 0 missing in every locale), `lingui compile --strict` | exit 0 |

The browser and produced-bundle runs were not repeated on the integrated tree, for three reasons:
- the changed Studio, runtime and catalog source is byte-identical to what those runs exercised;
- `develop`'s other changes since the pin touch none of the storyboard editor, the reader runtime, the export catalog or EPUB packaging;
- the reader assets are unchanged.

**Strict TypeScript check of the test files** (each compiled alone with a no-emit config extending `apps/studio/tsconfig.json`):
- `iframe-html.test.ts`: 0 errors.
- `iframe-fixed-text-edit.test.ts`: only `TS7016`. `jsdom` has no type declarations; existing test files show the same error, and clearing it needs a new `@types/jsdom` dependency.
- `StoryboardSectionDetail.test.tsx`: 36 errors before and after. The line-normalized lists are identical, and none of the errors is in the added tests.

**Real-browser observations that shaped the mapping:**
- A real Shift+Enter writes `<br>` in Chromium and a `<div>` line in WebKit.
- A real Backspace over a whole run followed by typing makes Chromium carry the deleted run's colour as `<font color>`; WebKit adds a `caret-color` span.
- These were failing browser runs before the mapping covered them.

## Limits
- **Line-break render check:** the check rendered each consumer's actual output as an HTML page in Chromium and WebKit, with the paragraph's inline geometry and no stylesheet. A full `packageEpub` was not run in an EPUB reading system. The exported XHTML keeping `<br />` is covered by a unit test.
- **Fixed renderer:** the fixed renderer (`renderSegmentsToHtml`) still writes segment text as-is. Extraction never produces `"\n"`, and a re-render rebuilds the rendering from the fixed-layout tree rather than from edited segments, so it was not changed.
- **Reflowable `<br>`:** a `<br>` in a reflowable (non-`data-segments`) leaf is still dropped from its catalog text, so the web reader shows that paragraph without the break. This is pre-existing and deliberately not changed here.
  - Changing it would change the catalog text, and with it the translation and speech staleness, of existing books.
  - It would also change what ADT import recovers from bundles exported before the change. For bundles that carry per-entry text fingerprints, the recovered source text would no longer match its fingerprint (`importedSourceTextIsCurrent`), so the archived translations and narration of those entries would not be kept, and the bundle would report source changes.
  - Fixed paragraphs only gain a `<br>` from the line-break edits this change introduces, so the scoped change affects no existing catalog text.
- **Translations:** a translation whose text no longer matches the segments still falls back to one run in the first style (the existing contract). A translated `"\n"` renders as `<br>`.
- **Reader restyle:** when the reader rebuilds runs from segments (boot, language switch), it writes `font-family` without the renderer's bundled fallback. This is pre-existing and the same before and after.
- **Pasted blocks:** a pasted block (heading, list, classed `<div>`) is flagged and kept in the draft. HTML parsing moves it out after the paragraph when the draft is re-rendered, so the author resolves it with **Discard**, not by editing the paragraph.
- **Renderer mirror:** style bytes for a map are taken from the paragraph's own renderer-written runs when they pair one-to-one with its segments; otherwise from a mirror of the renderer's inline-style function. If that function changes, the mirror can drift. The fail-safe is that the edit is reported as unsupported, never saved with stale segments.
- **Math focus edge:** a run whose stored HTML differs from its display (LaTeX stored, MathML shown) still swaps on edit start and can lose focus. This is pre-existing and not exercised.
- **Synthetic mechanisms:**
  - the failed save was injected by intercepting the request;
  - WebKit bold used `document.execCommand('bold')`;
  - in WebKit, End did not collapse the bold selection, so the follow-up typing replaced the selected word. The result is still a supported text edit.
- **Web reader check:** two levels.
  - The earlier check ran the reader's boot function (`applyTranslationsToDOM`, bundled from runtime source) directly on the saved page.
  - The produced-bundle check opened the actual packaged reader. It used the bundle's committed runtime assets, config and catalog, booting from its own entry with nothing injected.
  - In the produced bundle, the generated offline preloader answers the reader's catalog request from its inlined copy of `texts.json`, on HTTP as well as `file://`. The packaged file and the inlined copy carry the same text.
  - The produced-bundle check covers the source-language initial load only.
- **Not run:** EPUB and Webpub packaging (`packageEpub`, `packageWebpub`), audio playback, the full suite, real books, and browser or bundle runs on the integrated `develop` tree (see above).
