---
id: SPEC-0033
title: Reader uppercase setting
status: in-review # draft | in-review | approved | in-progress | implemented | verified | superseded
owner: "@Eliezir" # exactly one human owner
approvers: [] # ≥1 maintainer; + product sign-off when user-facing scope changes
issues: ["#1213"]
prs: [] # filled in as implementation lands
adr: ""
created: 2026-12-05
updated: 2026-12-06
---

## Problem (with evidence)

ANEP (Uruguay) asked for a way to show the whole book in capital letters, for students
who read more easily that way (#1213, for *Cuaderno para leer y escribir en cuarto*).
The reader has no such option. The Cuaderno 4 team built it in an add-on script
(unicef/adt-cuaderno4#7), which Studio rejects on import (`unsupported-script`), so the
setting cannot travel through Studio. It is the companion of the text-size setting,
#1212, specified in SPEC-0028 (in review, PR #1285).

Facts from today's code and a prototype run in a sandboxed reader on 2026-12-05
(Chromium, the 13-section "Everyday Math - Grade 4" test book, reader built from
`develop` at `3fef21188`):

- **Built-in grading already ignores case.** Fill-in-the-blank and fill-in-a-table
  compare `value.trim().toLowerCase()`
  (`apps/adt-runtime/src/features/activity/runtime/activity-fill-in-the-blank.ts:232`).
  The open-ended plausibility check lowercases too
  (`features/activity/lib/text-validator.ts:190`), and so do the stepper's typed
  blanks (`features/activity/runtime/stepper-logic.ts:100`, `isBlankCorrect`). No other
  built-in activity grades typed text. In the prototype, "montevideo" and "ANA" typed with the setting on were
  graded correct against "Montevideo" and "Ana".
- **Custom activities grade themselves.** `activity_custom_*` sections register their
  own `validate()` through `window.adtRegisterCustomActivity`
  (`features/activity/runtime/activity-custom.ts:22`). The runtime cannot know whether
  one checks capitals, and the activity has no way to ask whether the setting is on.
  The Cuaderno 4 activities do check capitals; their team relaxed those checks while the
  setting was on.
- **State on `<body>` is lost on a page turn.** An in-place page turn overwrites the
  body's `class` and `style` (`features/navigation/lib/page-swap.ts:180`). In the
  prototype an attribute on `<html>` survived "Next page" and a reload.
- **Form controls do not inherit `text-transform`.** `input`, `textarea`, `select`,
  `button` and `::placeholder` need the rule themselves (#1213).
- **Screen readers receive the capitalized text in Chromium.** #1213 says the text they
  receive is the original. That holds for `textContent`, but Chromium's accessibility
  tree exposes the transformed text: with the setting on, the page heading's accessible
  name was `3.1 COUNTING MONEY`. Some screen readers spell out short all-caps words.
- **Capitals follow the document language.** The reader sets `<html lang>` from the
  chosen language (`app/lifecycle.ts:245`). Chromium then gives `İSTANBUL` for `tr`,
  drops Greek accents for `el` and writes `ß` as `SS`, also when the code is written
  with an underscore (`tr_TR`).
- **Uppercase text is wider.** In the 90-page Cuaderno 4, two pages scrolled sideways
  at 768 px and two at 390 px with the setting on; the layout fixes of #1212 solved
  them (#1213). In the test book above, measured on all 12 pages at 1366, 768 and
  390 px, no page scrolled sideways or clipped text that did not already do so with
  the setting off.
- **Maths is MathML, and its case carries meaning.** The packager turns LaTeX into
  MathML (`packages/pipeline/src/packaging/web.ts:698`). Chromium draws a single-letter
  `<mi>` in italic through `text-transform: math-auto`; an uppercase rule would turn
  `f(x) = 2x` into `F(X) = 2X`.
- **The Storyboard previews run the reader in embed mode** (`?embed=1`,
  `apps/studio/src/components/pipeline/stages/storyboard/components/StoryboardSectionDetail.tsx`),
  under the same per-book storage key as the Preview stage
  (`shared/state/persist.ts:60`). `useThemeSync` runs there too, before `ChromeRoot`'s
  embed return (`app/ChromeRoot.tsx:35-38`).
- **No reader code reads `innerText` or the selection**, so speech, the glossary and
  the word highlight keep reading the original text.

Limits of the measurement: a prototype (one rule appended to the compiled stylesheet,
a switch added to Settings), not the implementation; Chromium only; one book for the
width check; the Cuaderno 4 numbers are from #1213 and were not re-run.

## Goals

- A reader can turn on "Uppercase" in Settings. It is off by default and saved like the
  other settings.
- While it is on, text is drawn in capital letters: the page content, the reader's
  interface, and what the learner types into fields, placeholders included. Maths,
  inline SVG text (diagram labels), code, list markers (`::marker` does not take
  `text-transform`) and text inside images keep their case.
- It is display only. Page text, typed values, saved answers, `speech_texts` and the
  text sent to speech do not change.
- No built-in activity marks an answer wrong for its case, and a custom activity can ask
  whether the setting is on.
- An author can set a default and lock it, like `theme` and `iconSize`.
- A page that fits its viewport with the setting off still fits with it on. The setting
  ships with SPEC-0028's layout rules, not before them.
- It sits next to the text-size setting of SPEC-0028: same section, same element for
  its state, same layout rules.

## Non-goals

- **No change to how built-in activities grade.** They already ignore case.
- **No uppercase in WebPub, PNLD or EPUB.** They carry no reader; the host reading app
  owns display settings (SPEC-0028 D4).
- **Nothing in fixed-layout books.** Their text is positioned in px and cannot re-wrap
  wider letters. The switch is not shown and the attribute is never set (SPEC-0028 D5).
- **No per-element exemption beyond maths, SVG text and code.** An author cannot keep
  any other element in mixed case while the setting is on. Scientific names and units lose their capitalization, and a page
  that asks learners to check their own capitals cannot be done with it on. An author
  who needs mixed case locks the setting off for the book.
- **No grading fix for languages whose capitals lose letters.** Chromium writes `ß` as
  `SS` and drops Greek accents in capitals. A learner who types what they see
  ("STRASSE", "ΑΘΗΝΑ") is marked wrong, because grading only lowercases. Spanish,
  Portuguese and French capitals keep their accents, so ANEP's book is unaffected. Named
  for authors in `config.yaml` (Open question 4).
- **No change to custom activities already generated.** The prompt sentence (D7) only
  reaches activities generated after it lands. A stored custom activity that checks
  capitals still marks a missing capital wrong while the setting is on; the author
  regenerates it or locks the setting off. Named for authors in `config.yaml`.
- **No uppercase in the Storyboard previews or review screenshots.** They show the page
  as generated; embed mode never sets the attribute.
- **No change to any export's stylesheet.** The rule and the layout-rule scope live in
  the reader (design §2 and §4), so the WebPub, PNLD and EPUB copies stay
  byte-identical, as SPEC-0028 requires.
- **No change to grading while the setting is off.** The prompt sentence (D7) applies
  only while `data-uppercase` is set.
- **No change to what screen readers announce.** The transformed text reaches them in
  Chromium (see Problem). Hiding it from them would need a second copy of every text
  node.
- **No general reader-settings API for page scripts.** Custom activities get one
  documented signal for this setting, nothing more.
- **No "small capitals", "sentence case" or other case options.** One switch.
- **No effect in scripts without letter case.** Arabic, Hebrew, Chinese, Japanese, Thai,
  Amharic and other scripts have no capitals; the switch is still shown and translated,
  and changes nothing there.
- **No Studio control for the default.** As in SPEC-0028, the value chosen in the Studio
  preview travels to the export; the Studio surface for reader settings is being built
  on `feature/reader-source-customization`.
- **No new layout rules of its own.** It reuses SPEC-0028's (§5 of that spec).
- **No prompt output-contract change.** The custom-activity prompt gains one grading
  sentence (decision D7), conditional on the setting; the schema and what the validator
  expects stay the same.

## Proposed design

### Options

| | Mechanism | Rough cost | Notes |
|---|---|---|---|
| A | One CSS rule keyed on an attribute on `<html>`, both added by the reader | ~15 lines CSS + ~40 lines hook, reader only | Display only; one rule reaches content, interface, portals and form controls |
| B | Rewrite text nodes and typed values to upper case in JavaScript | ~150 lines, a DOM observer | Changes the text that speech, grading, saved answers and the glossary read; has to undo itself; breaks Principle 4's "what you see is what was generated" |
| C | Bake uppercase into the page at packaging | packaging change, a second set of pages | Not a reader choice; doubles the output |

**A is proposed.** It is the mechanism #1213 asks for and the one the Cuaderno 4 team
shipped, and it leaves every string the reader works with untouched.

### Design

**1. Reader state.** A persisted boolean `uppercase`, default `false`
(`persistedBoolAtom`, beside `reduceMotionAtom` in `shared/state/ui.atoms.ts`). A hook
mounted beside `useThemeSync` (`app/ChromeRoot.tsx:35`) sets `data-uppercase` on
`<html>` when it is on and removes it when off.

- `<html>` is the element SPEC-0028 uses for `data-text-size`, for the same reason: an
  in-place page turn overwrites the body's `class` and `style`.
- The attribute and the rule are applied synchronously in `applyConfiguredSettings`
  (`app/lifecycle.ts:107`), which `bootRuntime` calls before `initializePageContent`
  reveals the page (`:261`, `:280`), so the text is never seen in mixed case first. The
  hook keeps them in step with later changes.
- In embed mode (`embedModeAtom`, the Storyboard previews) the attribute is never set.
- `ChromeRoot` mounts before boot loads the config, so the hook acts only once boot has
  applied it (`configAppliedAtom`); a fixed-layout flag or a lock never loses to the
  stored value, even briefly.
- A lock with no configured value turns the setting off, so a stored "on" the reader
  can no longer change never survives a lock.
- After a change the hook dispatches one `resize` event, so the glossary popover, the
  audio badges and the comment pins re-measure the wider text (as SPEC-0028 §3).
- In a fixed-layout book the attribute is never set, whatever the default or lock says.
  The packager already writes `fixedLayout` into `assets/config.json`
  (`packages/pipeline/src/packaging/web.ts:142`); the reader's `AppConfig`
  (`shared/state/config.atoms.ts`) does not read it yet and gains the field, shared
  with SPEC-0028 D5.
- In a Studio preview the value is stored per book: `uppercase` joins
  `READER_SETTING_KEYS` (`shared/state/persist.ts:69`).

**2. The rule.** The reader adds one `<style id="adt-uppercase">` to `<head>` at boot,
next to the attribute. It carries no page-scope marker, so an in-place page turn keeps
it (`features/navigation/lib/page-swap.ts:53`), as the reader's own style for the
underline activity already does (`activity-underline-text.ts:102`):

```css
html[data-uppercase] body :not(math, math *, svg, svg *, code, code *, pre, pre *, kbd, kbd *, samp, samp *),
html[data-uppercase] body :not(math, math *, svg, svg *, code, code *, pre, pre *, kbd, kbd *, samp, samp *)::placeholder,
html[data-uppercase] body :not(math, math *, svg, svg *, code, code *, pre, pre *, kbd, kbd *, samp, samp *)::before,
html[data-uppercase] body :not(math, math *, svg, svg *, code, code *, pre, pre *, kbd, kbd *, samp, samp *)::after {
  text-transform: uppercase !important;
}
html[data-uppercase] body :is(math, svg, code, pre, kbd, samp) {
  text-transform: none;
}
```

- It covers the whole body: `#content`, the chrome containers, and anything a popover,
  dialog, tooltip or toast portals elsewhere.
- Every element gets the rule itself, so form controls and placeholders are covered
  without a list of tags.
- `!important` lets it win over an element's own `normal-case`, `capitalize` or
  `lowercase` class. Without it those elements would stay in mixed case.
- **Kept in their own case:** MathML, inline SVG (diagram labels such as `x`, `m` and
  `M`), and `code`, `pre`, `kbd` and `samp`. In each, case can carry meaning, as it does
  in maths. Each excluded element is reset to `none`, because it would otherwise inherit
  uppercase from its paragraph and pass it to its children (`<mtext>`, SVG `<text>`).
  MathML's single-letter `<mi>` keeps Chromium's `math-auto` italics.
- The selectors need Selectors Level 4 (`:not()` with complex arguments, `:is()`):
  Chromium 88+, Safari 14+. An older WebView drops the rule and the setting has no
  effect there.
- The rule is not in `globals.css`, so no compiled book stylesheet changes. A
  stylesheet rule would ship, inert, into the WebPub, PNLD and EPUB copies, which
  SPEC-0028 keeps byte-identical. The reader's other attribute rules (`body[icon-size]`,
  `globals.css:189`) predate that requirement and stay where they are.

**3. The control.** A `ToggleRow` (`features/settings/components/ToggleRow.tsx`)
labelled "Uppercase", with the description "Show all text in capital letters." It has
the switch role, name, description and checked state of the other rows (WCAG 4.1.2).

- It sits in the "Text" section of SPEC-0028 (D6), below the text-size row. The section
  is hidden when it has no row.
- The row is hidden when `uppercase` is locked or the book is fixed-layout.
- Each change is tracked like the other switches (`trackToggleEvent("Uppercase", v)`).

**4. Layout rules.** SPEC-0028 §5 scopes its layout rules to
`html[data-text-size] #content` and puts them in `globals.css`. That compiles them into
the WebPub, PNLD and EPUB stylesheets, against SPEC-0028's own byte-identical non-goal.
This spec proposes that SPEC-0028 inject those rules from the reader, in a second
reader-owned `<style>` like the one in §2, scoped to
`:is(html[data-text-size], html[data-uppercase]) #content`. Then the same rules apply
when either setting is on, and no export stylesheet changes for either spec.

If SPEC-0028 keeps the rules in `globals.css`, **SPEC-0028 wins**: the shared scope sits
in its stylesheet, and this spec's non-goal narrows to "this spec adds no rule to any
stylesheet". Either way this spec adds no layout rule of its own. Its reader PR merges
after SPEC-0028's, so the setting never ships without them. Until then, the switch sits
in a self-contained "Text" section component that SPEC-0028's text-size row joins.

**5. Custom activities.** The documented signal is the attribute itself:
`document.documentElement.hasAttribute("data-uppercase")`. A custom activity reads it
inside `validate()`. The custom-activity section of
`packages/agents/src/prompts/activity-generation.ts` (the contract documented next to
`window.adtRegisterCustomActivity`, line 180) gains one rule: when `validate()` compares
text the learner typed, and the attribute is set at that moment, compare without regard
to case, and still check accents and punctuation. With the attribute absent, the
activity compares exactly as it would without this rule, so grading in every book with
the setting off is unchanged. The prompt's list of what the script may do gains reading
that attribute. The guide for outside editors (`assets/AGENTS.md.liquid`) carries the
same rule in one line, for custom activities written outside Studio.

**6. Default and lock.** `default_settings.uppercase` (boolean) and the lock key
`uppercase` are added wherever `reduceMotion` travels today, in the same places as
SPEC-0028 §6:

| Where | File |
|---|---|
| Book config schema | `packages/types/src/config.ts:395`, `:399` |
| Config → reader config | `packages/pipeline/src/reader-settings.ts:21` |
| `assets/config.json` writer | `packages/pipeline/src/packaging/web.ts:139`, `:141` |
| Export override from the preview | `apps/api/src/services/export-service.ts:69` |
| ADT import | `apps/api/src/services/adt-import/reader-settings.ts:30`, `:52` |
| Studio capture and request types | `apps/studio/src/hooks/use-preview-settings-listener.ts:22`, `apps/studio/src/api/client.ts:2537` |
| Reader config, seeding, preview report | `config.atoms.ts:55`, `lifecycle.ts:141`, `:427`, `:442` |

`uppercase` is not added to the default lock list in `config.yaml:417`, so a default
export shows the switch. The `config.yaml` comment for `default_settings` names the
side effects an author should know: scientific names and units, capitalization
exercises, languages whose capitals lose letters, custom activities generated before
D7, and screen readers (non-goals above).

### Decisions to ratify

- **D1.** Display only: one `text-transform` rule. No text, value, saved answer or
  speech input changes.
- **D2.** One boolean, default off, stored as `uppercase` like `reduceMotion`.
- **D3.** The state is an attribute on `<html>`, `data-uppercase`, next to SPEC-0028's
  `data-text-size`.
- **D4.** The rule covers the whole body except MathML, inline SVG and code, with
  `!important`, so authored case classes and portalled interface cannot escape it. The
  reader injects it; no stylesheet in any export changes.
- **D5.** The switch joins SPEC-0028's "Text" section, below text size.
- **D6.** SPEC-0028's layout rules apply when either setting is on, scoped and injected
  from the reader (SPEC-0028 wins if it keeps them in its stylesheet). This setting
  merges after them.
- **D7.** Custom activities read `data-uppercase` on `<html>`. The generation prompt asks
  for case-insensitive comparison of typed text only while it is set.
- **D8.** Same reach as SPEC-0028: the web export, SCORM (the same `adt/` output with a
  manifest) and the Studio Preview stage. Not WebPub, PNLD, EPUB, fixed-layout books or
  the embedded Storyboard previews.
- **D9.** The screen-reader effect is accepted and documented, not worked around.
- **D10.** The new strings are translated in every reader locale, as SPEC-0028 D10.

## Impact map

- **Packages and files.** `apps/adt-runtime` (`ui.atoms.ts`, a new module and sync
  hook, `ChromeRoot.tsx`, `SettingsTab.tsx` and a new "Text" section component,
  `persist.ts`, `config.atoms.ts`, `lifecycle.ts`), `assets/AGENTS.md.liquid`,
  `packages/agents`
  (`activity-generation.ts`), `packages/types` (`config.ts`), `packages/pipeline`
  (`reader-settings.ts`, `packaging/web.ts`), `apps/api` (`export-service.ts`,
  `adt-import/reader-settings.ts`), `apps/studio` (two type declarations), `config.yaml`,
  and the reader locale files
  `assets/adt/interface_translations/*` (69 files). Expected size: about 250 lines
  without the locale files.
- **Invariants.** None of the rows in `docs/INVARIANTS.md` is affected. No entity, ID,
  staleness rule or prompt output contract changes.
- **Data.** One optional field in the book config and in `assets/config.json`. No
  migration. An older Studio importing a newer export drops the field it does not know.
- **Caches.** The prompt sentence (D7) changes the activity-generation prompt, so the
  next generation of an activity misses the LLM cache once; stored pages are not
  regenerated. The reader's assets are inputs of the packaging hash, so every cached
  `adt/` directory is rebuilt once after the upgrade, as after any reader change. No
  stored custom activity changes (see Non-goals).
- **Concurrent work.**
  - SPEC-0028 / #1212 (PR #1285): shares the "Text" section, the `<html>` attribute
    pattern and the layout rules. Whichever reader PR lands second rebases.
  - `feature/reader-source-customization`: edits `SettingsTab.tsx`, `ui.atoms.ts`,
    `lifecycle.ts` and `globals.css`; its Reader step should list `uppercase` with the
    other reader settings.
  - #1134 (dock accessible names) and #1251 (quiz radio semantics) touch reader
    components whose text this setting transforms.

## Acceptance criteria

Reader

- [ ] AC-1: Turning the switch on sets `data-uppercase` on `<html>`, and turning it off
      removes it. The value survives an in-place page turn and a reload.
- [ ] AC-2: In a Studio preview the value is stored per book.
- [ ] AC-3: The injected rule applies `text-transform: uppercase !important` to every
      element under `body` and to its `::placeholder`, `::before` and `::after`; excludes
      `math`, `svg`, `code`, `pre`, `kbd`, `samp` and their descendants; and resets
      `text-transform` to `none` on those elements. The style element is added once and
      survives an in-place page turn.
- [ ] AC-4: With the setting on, `textContent` of the page, the value of a typed field,
      the answer saved for it and the text passed to speech are the same as with it off.
- [ ] AC-5: With the setting on and off, fill-in-the-blank, fill-in-a-table and the
      stepper's typed blanks grade an answer that differs from the expected one only in
      case as correct.
- [ ] AC-6: The switch is a `switch` named by its label followed by its description, as
      the other switch rows are ("Uppercase Show all text in capital letters."). It
      exposes its checked state and Space toggles it. A change is tracked as `Uppercase`.
- [ ] AC-7: A locked `uppercase` hides the row and applies the configured value on every
      boot. An unlocked default applies only when the reader has no stored value. The
      "Text" section is not rendered when it has no row. A lock with no configured value
      turns the setting off.
- [ ] AC-8: In a fixed-layout book the row is not rendered and the attribute is never
      set, including when the book's config sets or locks the value. Before boot has
      applied the config, the reader does not set it either.
- [ ] AC-9: In embed mode the attribute is never set, whatever the stored value, the
      default or the lock.
- [ ] AC-10: A change of the setting dispatches one `resize` event.
- [ ] AC-11: The preview reports `uppercase` to Studio with the other reader settings,
      initially and after each change.
- [ ] AC-12: `settings-section-text`, `uppercase-label` and `uppercase-description` are
      present and non-empty in every reader locale.
- [ ] AC-13: The custom-activity section of the activity-generation prompt names
      `data-uppercase` on `<html>` as the signal and limits case-insensitive comparison
      to while it is set.

Default and lock

- [ ] AC-14: The book config accepts a boolean `default_settings.uppercase` and the lock
      key `uppercase`, and rejects a non-boolean value.
- [ ] AC-15: The export writes `defaultSettings.uppercase` and the lock into
      `assets/config.json`. A value captured from the preview overrides the book
      config's, as `theme` does.
- [ ] AC-16: Importing an ADT keeps a valid `uppercase` default and lock, drops an invalid
      one without failing, and a re-export writes them back.
- [ ] AC-17: With the repository's default `config.yaml`, an exported reflowable book
      shows the switch.

Measured (acceptance run by the owner in Chromium, results recorded in the PR)

- [ ] AC-18: On Cuaderno 4 and the textbook test book, at 1366, 768 and 390 px, with the
      setting on, no page scrolls sideways and no box clips text that does not with it
      off.
- [ ] AC-19: On load with the setting stored on, the page content is never shown in
      mixed case first.
- [ ] AC-20: At 390 px, in the light and the dark theme, with the setting on, every
      control of the dock and of the Settings, Contents, Glossary and Language panels is
      visible and can be operated.
- [ ] AC-21: With the setting on, in Chromium, the computed `text-transform` is
      `uppercase` for page text, an element with a `normal-case` or `capitalize` class,
      an `input` value and its placeholder, a `textarea`, a `select`, a `button`, the
      Settings panel and an open popover. On a test page with real MathML, an inline SVG
      diagram label and a `code` element, those keep their case (a shot is recorded in
      the PR), and a MathML `<mi>` keeps `math-auto`. With the setting off, none of them
      changes from `develop`.

## Test plan

| AC | Level | Test file | Test title |
|----|-------|-----------|------------|
| AC-1 | unit | `apps/adt-runtime/src/features/settings/lib/uppercase.test.tsx` (new), `features/navigation/lib/page-swap.test.ts`, `app/reader-settings-seed.test.ts` (new) | `AC-1: …` (attribute follows the setting, kept across a page turn, set before reveal) |
| AC-2 | unit | `apps/adt-runtime/src/shared/state/persist.test.ts` | `AC-2: a preview stores uppercase per book` |
| AC-3 | unit | `uppercase.test.tsx` (new) | `AC-3: covers the body, placeholders and pseudo-elements with !important`, `AC-3: spares maths, SVG and code…`, `AC-3: adds the reader's rule once…` |
| AC-4 | unit | `uppercase.test.tsx` (new), `features/activity/runtime/activity-fill-in-the-blank.test.ts` | `AC-4: leaves page text and typed values unchanged`, `AC-4: with uppercase on, the typed value and the saved answer keep the learner's case` |
| AC-5 | unit | `activity-fill-in-the-blank.test.ts` (fill-in-a-table runs through the same grader), `features/activity/runtime/stepper-logic.test.ts` | `AC-5: grading ignores case…` |
| AC-6 | component | `features/settings/components/TextSection.test.tsx` (new); Space key in the Chromium run | `AC-6: the uppercase switch has a name, description and state, and is tracked` |
| AC-7 | unit / component | `app/reader-settings-seed.test.ts` (new), `TextSection.test.tsx` (new) | `AC-7: …` (default seeds once, lock applies, lock with no value turns it off, section hidden) |
| AC-8 | unit / component | `uppercase.test.tsx`, `reader-settings-seed.test.ts`, `TextSection.test.tsx` (all new) | `AC-8: …` (fixed layout, before the config is applied) |
| AC-9 | unit | `uppercase.test.tsx`, `reader-settings-seed.test.ts` (new) | `AC-9: …` (embed mode) |
| AC-10 | unit | `uppercase.test.tsx` (new) | `AC-10: dispatches one resize per change, none when boot already applied it` |
| AC-11 | unit | `reader-settings-seed.test.ts` (new) | `AC-11: the preview reports uppercase, initially and after a change` |
| AC-12 | unit | `apps/adt-runtime/src/features/language/interface-catalogs.test.ts` (new) | `AC-12: every locale has the uppercase string …` |
| AC-13 | unit | `packages/agents/src/__tests__/activity-generation-prompt.test.ts` (new) | `AC-13: limits case-insensitive grading to while the reader's uppercase setting is on` |
| AC-14 | unit | `packages/types/src/__tests__/config.test.ts` | `AC-14: …` (accepts a boolean default and lock, rejects a non-boolean) |
| AC-15 | unit | `packages/pipeline/src/__tests__/reader-settings.test.ts` (new), `package-web.test.ts` | `AC-15: maps the uppercase default and lock…`, `AC-15: the export writes the uppercase default and lock` |
| AC-16 | unit | `apps/api/src/services/adt-import/__tests__/reader-settings.test.ts` | `AC-16: import keeps a valid uppercase setting and drops an invalid one` |
| AC-17 | unit | `packages/pipeline/src/__tests__/reader-settings.test.ts` (new) | `AC-17: the default config does not lock uppercase` |
| AC-18 – AC-21 | measured | acceptance run, recorded in the PR that closes them | — |

The measured criteria reuse SPEC-0028's method: load every packaged page in Chromium,
compare the page's and each clipping box's overflow with the setting off and on. The PR
records the command, the books and the numbers.

## Rollout

Two PRs, each revertable alone in reverse order:

1. **The reader setting** (AC-1 to AC-13, AC-18 to AC-21): state, rule, switch,
   strings and the prompt sentence. It reads a default and a lock from
   `assets/config.json` if present. It merges after SPEC-0028's reader PR.
2. **Default and lock** (AC-14 to AC-17): schema, export, import, Studio types, and the
   `config.yaml` example.

The preview override in AC-15 travels through the export service's generic merge of
captured settings (`export-service.ts`), which needs no uppercase-specific code; the
re-export half of AC-16 relies on the existing round-trip path for `defaultSettings`.

No flag and no migration. A book exported earlier gains the setting when it is exported
again.

## Open questions

Each has a default that applies if it is still open on 2026-12-12.

1. **Label: "Uppercase" or "Capital letters"?** A nine-year-old may not know
   "uppercase". Default: "Uppercase", as #1213 names it, with the description saying
   "capital letters". — product sign-off
2. **Should the description mention screen readers?** Default: no; the effect is noted
   for authors in `config.yaml`, and the setting is off by default. — product sign-off
3. **Fixed-layout books (D8).** Fixed-layout pages run an auto-fit pass that shrinks a
   paragraph's text until it fits its box (`assets/adt/auto-fit.js`), which may absorb
   the wider capitals. Default: excluded, as text size is, until a fixed-layout book is
   measured. — @Eliezir
4. **Grade lossy capitals?** Comparing both sides in capitals (`toLocaleUpperCase`)
   would accept "STRASSE" for "straße". Default: no change in this spec; filed when a
   German or Greek book needs it. — @Eliezir
