---
id: SPEC-0030
title: Keep an imported book's quiz design, opt-in, with content from Studio
status: in-review # draft | in-review | approved | in-progress | implemented | verified | superseded
owner: "@Eliezir" # exactly one human owner
approvers: [] # ≥1 maintainer; + product sign-off when user-facing scope changes
issues: ["#1050"]
prs: []
adr: ""
created: 2026-12-05
updated: 2026-12-06
---

## Problem (with evidence)

An imported ADT whose quizzes were given their own design loses that design on the next
export. Studio rebuilds every quiz page from its own template, so the design is dropped
and nothing says so.

**Found on the 5B pilot book** (#1050, from the #803 round trip). The ADT Agent repaired
the quizzes' borders, spacing, phone proportions and answer text size. After import and
re-export, all three quizzes came back in Studio's template, and the answer text went
from 16px to 20px. The 20px is Studio's book-styled quiz theme, which sets a 20px floor
on answers (`packages/pipeline/src/packaging/web.ts:1952`).

**Reproduced on 2026-12-05** with a copy of a Studio export (*The Little Cloud*, 3 pages
and one quiz `qz001`), run in a sandbox API on `develop` at `3fef21188`. The quiz page's
theme `<style>` block was replaced with one scoped to the quiz, and two elements got new
classes. The result: a framed card, dashed answer borders, 16px answers, and three
answers in a row from 768px up. Elements, data ids, the answer key and the catalog were
left as exported. Measured in Chromium:

| | Imported page | After import and export |
|---|---|---|
| Answer text | 16px at every width | 18px below 768px, 24px from 768px up |
| Answer border | dashed 3px | solid 2px |
| Card frame | double 6px | none |
| Answers from 768px up | one row of three | stacked |
| Horizontal scroll at 320 and 375px | no | yes |

The re-exported quiz `<section>` is byte-identical to the one Studio exported before the
edit. Screenshots: `quiz-<width>-original.png` (the imported page) and
`quiz-<width>-bug.png` (after the round trip) in the report for this spec. The import preview said `quizzes: "recovered"` and nothing about the design.

**Why it happens:**

- **Import keeps only the quiz's data.**
  - `recoverImportedQuiz` (`packages/pipeline/src/adt-round-trip/quiz.ts:145`) reads the
    question, options and explanations from the catalog, and the answer key from the
    page.
  - `recoverImportedQuizzes` (`apps/api/src/services/adt-import/quiz.ts:17`) stores them
    as `quiz-generation`.
  - Nothing about the page's markup or CSS is kept.
- **Export renders every quiz from Studio's template.** `renderQuizHtml`
  (`packages/pipeline/src/packaging/web.ts:1992`, called at `web.ts:608`) uses one of two
  fixed themes:
  - `LEGACY_QUIZ_THEME` (`web.ts:1888`);
  - `bookQuizTheme` (`web.ts:1924`), used when `quiz_generation.match_book_style` is on,
    which is the default.
- **The existing presentation restore doesn't reach quiz pages.**
  - `restoreImportedAdtPresentation`
    (`apps/api/src/services/adt-import/presentation.ts:274`) runs after packaging. It
    re-adds imported stylesheet links and custom-activity scripts, and copies missing
    non-HTML files.
  - It never writes `.html` files from the archive (`presentation.ts:301`).
  - The compatibility check rejects custom stylesheets, so for new imports the link path
    is unreachable too (#1051).
- **The import treats generated quiz pages as frozen output.** The code says "Studio
  regenerates them, they are never edited through the HTML round-trip"
  (`apps/api/src/services/adt-import/activity-reconciliation.ts:109`). So the loss is by
  design, and #1050 asks for an opt-in way out.

**Why the page can't simply be copied back.** The quiz page holds two things that go
stale after an edit in Studio:

- the question, answers and explanations, as text;
- the answer key, in three places: `data-correct-answers`, the `quiz-correct-answers`
  JSON block and `window.correctAnswers`.

Copying the imported page over the export would bring both back. #1050 requires that this
can't happen.

## Goals

- A person can choose to keep the design of an imported book's quizzes. Studio then
  exports and previews those quizzes in that design.
- Studio stays the source of every quiz's content and markup. The question, answers,
  explanations, answer key, translations, identities and accessibility attributes always
  come from the current quiz, the catalog and Studio's renderer. The design adds only CSS
  and classes.
- A design that could show old content, or that reaches outside the quiz, is never kept,
  and Studio says why.
- A regenerated quiz doesn't silently take or lose a design. Studio says what happened
  and offers to apply the design.
- Turning the design off, or back on, is a new version that can be rolled back.

## Non-goals

- **The page around the quiz.** SPEC-0032 (#1051) owns it:
  - `<head>`, `<body>` and `<main>`;
  - the quiz page's `#content` wrapper and its outer frame: padding, vertical centring
    and the fade-in class;
  - reader settings such as theme, navigation and icon size.

  This spec owns only what is inside the quiz `<section>`. The CSS it keeps (D2) may
  only style elements inside that section (D4.3), so a kept design can't reach the
  frame.
- **Catalog text.** SPEC-0031 (#1054) owns Easy Read companions, localized feedback
  strings and the quiz context label: the label's entity, its text and its rendering in
  `renderQuizHtml`. This spec only lets a kept design style the label, through the
  optional `context` slot (D2). A kept design shows whatever text the catalog holds.
- **Grading of other activities.** Answer keys and translated aliases of non-quiz
  activities belong to #1049 (spec in progress). Quiz answer keys are already
  recovered, and this spec does not change how.
- **Pages outside the reading order.** Those belong to SPEC-0026 (#1244).
- **The fidelity test suite itself.** That is SPEC-0029 (#1308). This spec adds its quiz
  probes and turns the `#1050` markers green there (Test plan).
- **Changed quiz markup.** A design that adds, removes or moves elements inside the quiz
  can't be kept. Neither can one that adds attributes other than `class` and `style`.
  Only CSS and classes are kept (decision 1). **The fallback is written down:** such a
  quiz is listed under "Not kept" with the reason "the quiz's elements were changed". The
  quiz keeps Studio's structure and Studio's design. The ADT editing guide asks for
  designs made only of classes, inline styles and scoped CSS, so a repaired bundle can be
  fixed and imported again. OQ-2 checks 5B against this before approval.
- **Editing the design in Studio.** Studio can keep, drop or re-apply an imported design.
  It can't edit it.
- **Designs Studio didn't import.** There is no design upload or design library. A book
  made from a PDF keeps Studio's quiz themes.
- **Other quiz shapes.** Only Studio's quiz is supported: one question, three answers, one
  correct (`packages/types/src/quiz.ts:58`). Recovery already refuses other shapes.
- **CSS that loads anything.** In this version a kept design may not use `url()`,
  `@import` or `@font-face`. So no background images or extra fonts (open question OQ-3).
- **Judging the design.** Studio checks that a design can't show content or escape the
  quiz, and that the quiz still works. It doesn't judge colours, contrast or right-to-left
  behaviour, and it doesn't rewrite the CSS for direction (SPEC-0024).
- **Studio's own template.** Studio's default quiz page also scrolls sideways at 320 and
  375px (measured above). That is a separate issue, not fixed here.
- **EPUB, WebPub, SCORM and PNLD.** These are built from the packaged ADT pages, so they
  get the kept design. They get no tests of their own in this spec.

## Proposed design

### Options

| | What | Rough cost | Verdict |
|---|---|---|---|
| A | Copy the imported quiz page over the exported one after packaging, as `restoreImportedAdtPresentation` does for stylesheets | ~60 lines, 1 file | Rejected. Any edit in Studio would come back with old text and a stale answer key. It fails #1050's third and fourth criteria |
| B | Map the design onto a fixed set of theme settings (border, radius, colours, sizes) on top of Studio's template | ~250 lines, ~5 files, plus a settings schema | Rejected. It can't express layouts such as "three answers in a row from 768px up", or rules per width, and 5B's "phone proportions" are that kind of change |
| C | Keep the imported quiz's own markup as a template: remove its text and identities, then fill it from Studio at every render | ~700–900 lines, ~14 files | Rejected after review. The imported markup would have to be checked against every element and attribute the runtime reads. `applyTranslationsToDOM` fills any `[data-id]` with text (`apps/adt-runtime/src/features/language/runtime/i18n.ts:398`). The runtime finds answers by `.activity-option` (`activity-quiz.ts:249`). Studio's accessibility attributes would need copying back too |
| **C′** | **Keep Studio's markup. Store only (a) the quiz's CSS, scoped to the quiz, and (b) the classes and inline styles on each of Studio's quiz elements. Studio renders as today, swapping its theme classes and CSS for the kept ones** | **~450–600 lines in ~12 files, plus tests. One new node, no migration** | **Chosen.** The reproduction needed exactly this: one `<style>` block and two class changes. Borders, spacing, type and layout per width are all CSS. The design holds no text, no elements and no attributes that the runtime reads, so it can't bring back content. Costs are estimated from reading the code, not from a prototype |

### Design

- **D1 — opt-in.** The first implementation builds the Quizzes stage switch and the D9
  marker. The import review choice below waits for OQ-1.
  - **At import (pending OQ-1).** The import review offers "Keep the imported quiz design (N
    quizzes)" when at least one quiz is keepable (D4) and either:
    - its page differs from what Studio exported, meaning it is listed in
      `ignoredEdits.pageHtmlChanged`
      (`apps/api/src/services/adt-import/bundle-reader.ts:495`), or the archive has no
      page fingerprints; or
    - the bundle asks to keep it (D9).
  - **Default.** The choice is off, unless the bundle asks (D9). A re-exported kept design
    is fingerprinted as unchanged (`packages/pipeline/src/adt-round-trip/manifest.ts:119`),
    so D9's request is what keeps it on a second round trip.
  - **In the Quizzes stage.** An imported book can turn the design on at any time, with
    one switch, "Keep the imported quiz design". Studio reads
    the stored source archive (`readImportedAdtSourceArchive`, `source.ts:88`), so books
    imported before this change, 5B included, don't have to be imported again.
  - **Per quiz.** In the Quizzes stage each kept quiz shows "Imported design" and has a
    "Use Studio's design" action.
- **D2 — what is kept.** The design is read from the quiz page's `<section>` and the
  `<style>` elements in `<main>`.
  - **Elements.** Studio names the elements of its quiz markup as slots:
    - `section`, `outer`, `card` and `header`;
    - `context` (optional, see below), `question` and `body` (`body` only in the
      book-theme markup);
    - `group`, `answer`, `answerText` and `feedback`;
    - inside each answer, the fixed spans `feedbackIcon` (`.feedback-icon`),
      `feedbackText` (`.feedback-text`) and `validationMark` (`.validation-mark`). D4.1
      requires them, and CSS can style them;
    - `submitArea` and `submitTarget`.
  - **The `context` slot.** SPEC-0031 (#1054) adds an optional quiz context label, an
    element with `data-id="<quizId>_ctx"` in the header before the question. When the
    imported page has it, D4.1 accepts it, and its classes and inline style are kept as
    the `context` slot. SPEC-0031 owns the label's entity, text and rendering. Once
    Studio renders the label, `renderQuizHtml` has a third markup form (a header with a
    label), and the `context` slot applies to it. Until then, the slot is stored and
    unused.
  - **What each slot keeps.** Its `class` list and its inline `style`. Studio's
    functional classes (`activity-option`, `option-text`, `feedback-container`,
    `feedback-icon`, `feedback-text`, `validation-mark`, `quiz-context`, `hidden`,
    `sr-only`, and the runtime's state classes such as `selected-option`) are left out,
    because Studio or the runtime always writes them.
  - **Which markup.** Studio records whether the page used the legacy or the book-theme
    markup, since the two differ by one wrapper element.
  - **Styles.** The `<style>` elements in `<main>`, in page order, minus Studio's own:
    - the legacy theme block, matched exactly;
    - the book theme block, matched with any palette values.

    Keeping those would freeze an old Studio theme or fail D4.5, because the legacy
    block's selectors aren't scoped (`web.ts:1889-1907`).
  - **Never kept.** Nothing from `<head>`, `<body>`, `<main>` or `#content` (SPEC-0032's
    scope). No elements, no other attributes, no text, no scripts and no linked
    stylesheets.
- **D3 — stored once, as a versioned entity.** On opt-in, Studio saves a
  `quiz-presentation` node per quiz, with the item id set to the `quizId`.
  - **Why store it.** It isn't read again from the source archive at each export, so it
    can be inspected and versioned, and a projection replay can't change it.
  - **Its shape** (Zod, in `@adt/types`):
    ```ts
    {
      mode: "imported" | "studio",
      markup: "legacy" | "book",
      slots: Partial<Record<QuizSlot, { classes: string[], style?: string }>>,
      styles: string[],             // scoped CSS, in page order
      source: { revisionId: string, href: string, sha256: string, quizId: string },
      anchor: { afterPageId: string },  // where the quiz sat, for D6
    }
    ```
  - **Scope root.** On capture, a `[data-section-id="<quizId>"]` scope root is rewritten
    to `#simple-main`, so the CSS doesn't name a quiz id. The design can then move to a
    regenerated quiz (D6) unchanged.
  - **Never cleared.** Like `element-audio` (SPEC-0014, invariant row 11), it is
    authored content. Quiz runs, stage invalidation and import projection replays never
    clear it.
  - **Turning it off.** "Use Studio's design" saves a new version with `mode: "studio"`.
    Restoring the earlier version brings the design back.
- **D4 — what a design must pass to be kept.** The checks run on the page as it is in
  the archive. Each failure has a named reason, which Studio shows in the import review
  and the Quizzes stage. Any failure means the quiz isn't offered.
  1. **Same markup as Studio's.**
     - The quiz `<section>` has the elements of Studio's legacy or book-theme quiz
       markup, in the same nesting, with the same tag names.
     - Attributes may differ only in `class` and `style`.
     - The `context` element (D2) is the one optional extra element. It is accepted only
       as `[data-id="<quizId>_ctx"]` in the header, before the question.
     - Text nodes must be whitespace, apart from the question, context and answer text
       slots. Their text comes from the catalog anyway.
     - So the answer key, the data ids and the runtime hooks are Studio's by
       construction.
  2. **All three answers look the same.** Each answer must have the same classes and
     inline style on every element. A class on one answer only, for example on the
     correct one, could give away an old answer, so it fails.
  3. **The CSS stays inside the quiz.** The kept CSS is parsed with `postcss`, which
     `@adt/pipeline` and `@adt/api` already depend on. Selectors are checked by a small
     allowlist grammar, about 80 lines, with no new dependency.
     - **Start.** Each selector starts with exactly `#simple-main`, or
       `[data-section-id="<quizId>"]`, followed by a descendant or child combinator, or
       by nothing. The root itself takes no classes or states.
     - **Compound selectors.** After that come only type selectors, class selectors and
       these pseudo-classes: `:hover`, `:focus`, `:focus-visible`, `:focus-within`,
       `:active`, `:checked` and `:disabled`, plus `::before` and `::after`.
     - **Not allowed:**
       - sibling combinators;
       - attribute selectors after the start;
       - position pseudo-classes (`:nth-child`, `:first-child` …), because answers can
         be reordered;
       - `:is`, `:where`, `:not` and `:has`;
       - CSS nesting;
       - ids other than `#simple-main`.
     - **At-rules.** Only `@media`, `@supports` and `@container`, with the same rules
       inside them.
  4. **The CSS can't show text or load anything.** In both the kept CSS and the slots'
     inline styles:
     - no string token, apart from `content: ""`;
     - no `attr()`, `url()`, `image-set()`, `expression()`, `behavior` or
       `-moz-binding`;
     - no `@import`, `@font-face`, `@counter-style`, `@keyframes` or `@property`;
     - `content` only `""`, `none` or `normal` (no counters, which can print a number);
     - no `position: fixed` or `sticky`, which would take the quiz out of its frame and
       could cover the reader's controls.
  5. **Class names can't do what the CSS can't.** Tailwind compiles every class name on
     the page, so a kept class may use only the responsive and state variants (`sm:` to
     `2xl:`, `hover:`, `focus:`, `focus-visible:`, `focus-within:`, `active:`,
     `disabled:`, `before:`, `after:`). Arbitrary variants (`[&_…]:`), `data-*:`,
     `has-*:`, `group-*:`, `first:` and other position variants, arbitrary properties
     (`[prop:value]`), `content-*` and counter utilities, `fixed`, `sticky`, quotes and
     every function refused in D4.4 are refused. An arbitrary variant such as
     `[&[data-explanation*=Correct]]:underline` would otherwise mark the correct answer
     (found by the code review of the implementation).
- **D5 — one renderer, with Studio's markup.** `renderQuizHtml` gains an optional
  `presentation` argument.
  - **Where.** All three places that call it pass it:
    - packaging (`web.ts:608`);
    - the Preview quiz page (`apps/api/src/routes/adt-preview.ts:1287`);
    - the Preview Tailwind scan (`adt-preview.ts:813`), so that classes only the design
      uses are compiled, as packaging does (`buildTailwindCss`, `web.ts:1253`).
  - **With a design.** Studio renders its own markup for the recorded legacy or
    book-theme variant, with these changes:
    - each slot's theme classes are replaced by the kept classes, plus the functional
      classes;
    - the slot's inline style is applied;
    - Studio's theme `<style>` is replaced by `<style data-adt-imported-quiz-presentation>`,
      which holds Studio's base focus and selected-answer rules (D7), then the kept CSS.
  - **Unchanged.** Text, identities, `role`, `aria-*`, `tabindex`, the answer key in its
    three places, the JSON blocks and `window.correctAnswers` (`buildQuizAnswers`) are
    rendered exactly as today.
  - **Studio's own theme block is never kept.** Capture drops it (D2), so an unedited
    Studio export has no design to keep.
  - **Checked again at every render.** The stored design passes through the D4 checks
    again first. A book is a shareable folder, so a stored row may have been edited by
    hand or saved under older checks. If the check fails, Studio uses its template and
    adds a packaging warning.
- **D6 — identity, and what happens when a quiz changes.**
  - **Bound to the quiz id.** The design applies to the quiz with that `quizId`.
  - **These keep the design:** editing the question, answers or explanations,
    translating, changing the correct answer and reordering answers.
  - **New answer ids keep it too.** An edit can give answers new ids (`quiz-ids.ts:136`).
    The design keeps applying, because D4.2 and D4.3 ensure it holds nothing specific to
    one answer or one position. This is #1050's "documented fallback" for changed option
    identities.
  - **Regenerating the quiz.** Generate-one replace, or a full rerun, saves a new quiz
    with a new `quizId` (`docs/QUIZ_IDENTITY.md`). The new quiz has no design, as
    already ruled for translations and recordings. When a quiz with a design leaves the
    active set and a new quiz takes its place (the same `afterPageId` as the design's
    `anchor`), Studio does three
    things:
    - adds a packaging warning (shown in the export and kept in `.build-warnings`):
      "qz001's imported quiz design isn't used: the quiz was regenerated as qz004";
    - shows a notice on the new quiz in the Quizzes stage, with "Apply the imported
      design";
    - saves a new `quiz-presentation` version for the new id when that is chosen.

    This is #1050's "review" path.
- **D7 — a kept design replaces Studio's quiz theme.**
  - For that quiz, the palette from `match_book_style` and the 20px answer floor don't
    apply.
  - Studio always writes two base rules first, scoped to `#simple-main`: the visible
    focus outline and the selected-answer state, as in `web.ts:1889-1907`. The kept CSS
    comes after them and can restyle both, so a design that drops Studio's theme block
    still has keyboard focus and selection.
  - Reader settings that the runtime applies, such as text size and theme, still apply
    as on any page.
- **D8 — the import preview says what it will do.**
  - The preview response gains `quizPresentation`:
    ```ts
    {
      keepable: string[],
      notKeepable: Array<{ quizId: string, reason: string }>,
      differsFromStudio: string[],
      requested: string[],
    }
    ```
  - The import request gains `keepQuizPresentation: boolean`.
  - The import review lists the quizzes it can't keep, with their reasons, next to the
    choice.
  - `featureRecovery.quizzes` keeps its meaning: whether the quiz content came back.
- **D9 — a bundle can ask for it.** A quiz `<section>` may carry
  `data-adt-presentation="keep"`.
  - **At import, the attribute keeps the design.** It records an opt-in that was already
    made, in Studio before an earlier export or by the ADT Agent following the editing
    guide. The design still has to pass D4, and the import preview lists those quizzes
    (D8). Once OQ-1 adds the import review choice, the attribute pre-selects it instead.
  - The ADT editing guide (`packages/pipeline/src/adt-round-trip/agent-guide.ts`, and the
    repair guide the import builds) tells the ADT Agent two things:
    - to add the attribute to any quiz whose design it changed;
    - that only classes, inline styles and scoped CSS can be changed (D4).
  - Export writes the attribute on every kept quiz. Importing the re-export pre-selects
    the design again, and the quiz page comes out unchanged.
  - The attribute is the one non-`class`/`style` attribute D4.1 allows on the section.
- **D10 — nothing changes without the opt-in.** A book that doesn't opt in exports quiz
  pages byte-identical to the same commit without this change.
- **D11 — an author can see the kept design.** Since the kept CSS shapes the export, it
  is inspectable (core principle 4). The Quizzes stage shows it read-only under "Show
  the kept design", with each element's kept classes. `GET
  /books/:label/quiz-presentations` returns the same data.

### Decisions to ratify

1. **Option C′.** Only CSS and per-element classes and inline styles are kept, and
   Studio's markup is always used. A design that changed the quiz's elements can't be
   kept. It is listed under "Not kept", and the quiz keeps Studio's structure and design
   (non-goal). OQ-2 checks 5B against this before approval.
2. **Opt-in only (D1, D10).** It is off by default, even when a quiz page differs from
   Studio's. Only the bundle's own request (D9) pre-selects it.
3. **Stored as a versioned `quiz-presentation` entity (D3)**, not re-read from
   `source.zip` at each export. Quiz runs and invalidation never clear it. It is checked
   again at every render (D5).
4. **The D4 checks**, in particular three of them:
   - all three answers must look the same (D4.2);
   - the strict selector allowlist, with no position pseudo-classes and no attribute
     selectors (D4.3);
   - no strings in the CSS apart from `content: ""` (D4.4).
5. **New answer ids keep the design; a regenerated quiz doesn't take it on its own.**
   Studio warns and offers "Apply the imported design" instead (D6).
6. **The kept design replaces `match_book_style` for that quiz, on top of Studio's base
   focus and selection rules (D7).**
7. **`data-adt-presentation="keep"` (D9)**, documented in the ADT editing guide and
   written on export. At import it keeps the design, as an opt-in already made.

## Impact map

- **Files (expected):**
  - `packages/types/src/quiz-presentation.ts` (new): the schema, the slot names and the
    node name.
  - `packages/pipeline/src/adt-round-trip/quiz-presentation.ts` (new): reading the
    design, the D4 checks and the selector grammar.
  - `packages/pipeline/src/packaging/web.ts`: `renderQuizHtml`, its call at `:608`, and
    the warnings.
  - `packages/pipeline/src/adt-round-trip/agent-guide.ts`: D9.
  - `apps/api/src/services/adt-import/quiz.ts`, `preview.ts`, `project-import.ts` and
    `seed/features.ts`: D1, D3 and D8.
  - `apps/api/src/routes/books.ts` (`/books/import-adt`) and `routes/quizzes.ts`: turning
    the design on or off, and applying it to a regenerated quiz.
  - `apps/api/src/routes/adt-preview.ts`, at `:813` and `:1287`.
  - `apps/studio/src/components/import/ImportProject/`: the choice and the reasons.
  - `apps/studio/src/components/pipeline/stages/quizzes/`: the badge, the notice and the
    actions.
  - `apps/studio/src/locales/*.po`.
- **Invariants:**
  - Entity versioning: every change is a new `quiz-presentation` version.
  - A new row in `docs/INVARIANTS.md` says that quiz runs and invalidation never clear
    `quiz-presentation`. It is checked like row 11 (`element-audio.invariant.test.ts`).
  - Stable ids: the design is bound to `quizId` and allocates no ids.
  - Layer rule: Studio reaches everything through the API.
- **Freshness.** The design is a packaging input, and both caches already cover it:
  - the packaging cache hashes every selected node version and its content
    (`computePackagingInputHash`, `web.ts:262`);
  - the Preview CSS hash covers the HTML it compiles (`adt-preview.ts:822`), which
    includes the kept classes once D5 passes the design to the scan at `:813`.

  A test pins both (AC-12).
- **Migration:** none. Books without the node behave as today.
- **Docs:**
  - `docs/ARCHITECTURE.md#book-directory-structure` gains the node.
  - `docs/QUIZ_IDENTITY.md` gets a line saying that a design follows the quiz id.
- **Collides with:**
  - **SPEC-0032 / #1051** (page framing). It owns the quiz page's `#content` wrapper and
    its outer frame, and everything outside them. This spec owns only what is inside
    the quiz `<section>`, and the CSS that styles it.
  - **SPEC-0031 / #1054** (catalog strings). It owns the quiz context label (entity,
    text, rendering). This spec adds the `context` slot so a kept design can style it.
    Both edit `renderQuizHtml`, and whichever lands second rebases.
  - **SPEC-0034 / #1049** (grading keys). It touches `adt-round-trip/quiz.ts` (`readAnswerKeyAs`),
    which this spec doesn't change.
  - **SPEC-0029 / #1308** (fidelity suite).
    - The browser criteria here are written as its probes, on its "restyled quiz"
      fixture (Test plan).
    - This spec asks it for 320 and 768px as well (its open question 2).
  - **SPEC-0026 / #1244.** It also adds an imported-content entity and an import review
    notice. The two notices should share wording.

## Acceptance criteria

- [ ] AC-1: Without the opt-in, an imported book's quiz pages export byte-identical to the
      same commit without this change (D10).
- [ ] AC-2: With the opt-in, the fixture quiz in the reader matches the imported page at
      320, 375, 768 and 1280px. Compared: the answer font size, the answer and card
      borders, the card padding, and whether the answers sit in a row or a column. The
      re-export doesn't scroll sideways at any width where the imported page doesn't.
- [ ] AC-3: After the question, an answer and an explanation are edited in Studio, the
      export shows the new text in the kept design in every output language. No old text
      appears anywhere in the page's HTML.
- [ ] AC-4: After the correct answer is changed in Studio, `data-correct-answers`,
      `quiz-correct-answers` and `window.correctAnswers` name the new answer. The reader
      marks the new answer correct and the old one incorrect.
- [ ] AC-5: Each D4 check refuses a fixture made to fail it, with that check's reason.
      Each of these is refused:
      - an added wrapper element;
      - an added attribute;
      - text outside the slots;
      - answers that differ;
      - an unscoped selector, `#simple-mainx`, `#simple-main ~ *`, `:is(body, #simple-main)`
        or nesting;
      - `:nth-child`;
      - an attribute selector;
      - `content: attr(…)`, a `list-style-type` string or `url()`;
      - `@import`, `@keyframes` or `@counter-style`;
      - the same values in an inline style.
      - a class with an arbitrary variant, a `data-*:`, `has-*:` or `first:` variant, an
        arbitrary property, `content-*`, `fixed`, or a refused function;
      - `content: counter(…)` and `position: fixed`;

      And one case is accepted: a design whose header has the SPEC-0031 context label
      (`data-id="<quizId>_ctx"`) keeps the label's classes as the `context` slot.
- [ ] AC-6: A `quiz-presentation` row edited to hold markup, a script, an event handler, an
      unscoped selector or a `url()` is refused at render, as are rows saved under older
      checks. Studio uses its template and adds a packaging warning.
- [ ] AC-7: When an answer edit gives a kept quiz new option ids, the design still
      applies. The export's answer key and texts are the current ones.
- [ ] AC-8: Reordering a kept quiz's answers keeps the design and renders the answers in
      the new order.
- [ ] AC-9: When a kept quiz is regenerated, the new quiz uses Studio's template. The D6
      warning appears in the packaging warnings and `.build-warnings`, and the Quizzes
      stage shows the notice. "Apply the imported design" saves a version for the new
      id, and the export then uses the design. The old quiz's versions stay in history.
- [ ] AC-10: "Use Studio's design" saves a `mode: "studio"` version, and the export uses
      Studio's template. Restoring the earlier version brings the design back.
- [ ] AC-11: For a kept quiz, Preview's quiz page and the exported quiz page have the same
      `<section>` markup.
- [ ] AC-12: A Tailwind class that only the kept design uses is in the export's
      `content/tailwind_output.css` and in Preview's CSS.
- [ ] AC-13: The preview response lists `keepable`, `notKeepable` with reasons,
      `differsFromStudio` and `requested`. Once OQ-1 adds the import review choice, it
      appears when a quiz is keepable and either differs or is requested, and it lists
      the quizzes it can't keep.
- [ ] AC-14: A book imported without the opt-in can turn it on in the Quizzes stage, from
      the stored source archive, with the same result as at import.
- [ ] AC-15: Export writes `data-adt-presentation="keep"` on kept quizzes. Importing the
      re-export keeps the design, and exporting again leaves the quiz page unchanged.
- [ ] AC-16: Quiz runs, stage invalidation and import projection replays never clear
      `quiz-presentation`. A source scan of the clear lists checks this, like row 11's.
- [ ] AC-17: In the reader, at 320 and 1280px, a kept fixture quiz:
      - can be answered and submitted with the keyboard;
      - shows a visible focus indicator;
      - keeps its named radio group and `aria-live` feedback;
      - gets no axe-core violation the imported page didn't already have.
- [ ] AC-18: Every new Studio string is translated in `en`, `pt-BR`, `es`, `fr` and `sq`.
- [ ] AC-19 (5B, manual): on the 5B pilot book, all three quizzes keep their approved
      design at 320, 375, 768 and 1280px after import and export. Each can be answered
      and grades correctly at every width. The book isn't in the repository, so the owner
      records the screenshots and widths under `docs/verification/`.
- [ ] AC-20: The Quizzes stage shows a kept quiz's CSS and per-element classes read-only,
      and `GET /books/:label/quiz-presentations` returns them (D11).

## Test plan

| AC | Level | Test file | Test title |
|----|-------|-----------|------------|
| AC-1 | API integration | `apps/api/src/services/adt-import/__tests__/reexport.integration.test.ts` | `AC-1: exports quiz pages unchanged without the opt-in` |
| AC-2 | e2e (Chromium) | `apps/api/src/services/adt-import/__tests__/fidelity/quiz-presentation.fidelity.test.ts` (new, in SPEC-0029's suite) | `AC-2: keeps the imported quiz design at 320, 375, 768 and 1280px` |
| AC-3 | API integration | `reexport.integration.test.ts` | `AC-3: shows edited quiz text in the kept design, with no old text` |
| AC-4 | API integration + e2e | `reexport.integration.test.ts`, `quiz-presentation.fidelity.test.ts` | `AC-4: grades the answer chosen in Studio, not the imported one` |
| AC-5 | unit | `packages/pipeline/src/adt-round-trip/quiz-presentation.test.ts` (new) | `AC-5: refuses a design with <case>` (one per case) |
| AC-6 | unit + API | `quiz-presentation.test.ts`, `packages/pipeline/src/__tests__/package-web.test.ts` | `AC-6: refuses a stored design that fails the checks, at render` |
| AC-7 | API integration | `apps/api/src/routes/quizzes.test.ts` | `AC-7: keeps the design when answers get new ids` |
| AC-8 | unit | `packages/pipeline/src/__tests__/quiz-presentation-render.test.ts` (new) | `AC-8: renders kept answers in the current order` |
| AC-9 | API integration | `apps/api/src/routes/quizzes.test.ts` | `AC-9: warns and offers the design when a kept quiz is regenerated` |
| AC-10 | API integration | `apps/api/src/routes/quizzes.test.ts` | `AC-10: Studio's design is a new version that can be rolled back` |
| AC-11 | API integration | `apps/api/src/routes/adt-preview.test.ts` | `AC-11: Preview renders a kept quiz as the export does` |
| AC-12 | API integration | `apps/api/src/routes/adt-preview-css-cache.test.ts`, `reexport.integration.test.ts` | `AC-12: compiles classes used only by a kept design` |
| AC-13 | API + Studio | `apps/api/src/routes/books.test.ts`, `apps/studio/src/components/import/ImportProject/ImportProject.test.tsx` | `AC-13: offers to keep the quiz design and lists the quizzes it can't keep` |
| AC-14 | API integration | `apps/api/src/routes/quizzes.test.ts` | `AC-14: turns the design on for a book already imported` |
| AC-15 | API integration | `reexport.integration.test.ts` | `AC-15: a kept design survives a second round trip unchanged` |
| AC-16 | invariant | `apps/api/src/routes/quiz-presentation.invariant.test.ts` (new) | `AC-16: nothing clears quiz-presentation` |
| AC-17 | e2e (Chromium) | `quiz-presentation.fidelity.test.ts` | `AC-17: a kept quiz works by keyboard, shows focus and adds no axe violation` |
| AC-18 | CI | `i18n` job (`pnpm --filter @adt/studio extract`, no empty `msgstr`) | — |
| AC-19 | manual | `docs/verification/spec-0030-5b.md` (new) | — |
| AC-20 | API + Studio | `apps/api/src/routes/quiz-presentations.test.ts` (new), `apps/studio/src/components/pipeline/stages/quizzes/QuizPresentationPanel.test.tsx` (new) | `AC-20: shows the kept design read-only` |

**Fixture.** The fixture is SPEC-0029's "restyled quiz" bundle, if that lands first.
Otherwise it is a copy of an existing test bundle (`fixtures.ts`), whose quiz page gets a
generated scoped `<style>` block and class changes, as in the reproduction above. Either
way it contains no textbook material.

**Without SPEC-0029.** If its suite hasn't landed when PR 3 is ready, AC-2, AC-4 and
AC-17 run as a standalone Chromium test that follows its D1–D3. They move into the suite
when it lands.

## Rollout

Four independently revertable PRs:

1. **Read and check** (D2, the D3 schema, D4). Pipeline only: pure functions and their
   unit tests (AC-5, and the unit half of AC-6). Nothing calls them yet, so this PR
   ships no behaviour on its own.
2. **Render** (D5, the D6 warnings, D7, D10) in packaging and Preview. AC-1, AC-6, AC-8,
   AC-11 and AC-12. Only a book with a stored `quiz-presentation` sees a change, and no
   book has one yet.
3. **Opt-in** (D1, D8, D9, D11): the Quizzes stage switch, the D9 marker, the routes, the
   editing guide and the strings. The import review choice follows if OQ-1 asks for it. AC-2–4, AC-7, AC-9, AC-10 and AC-13–18. This PR ships the
   feature to people.
4. **5B acceptance** (AC-19): evidence only.

There is no flag: the opt-in is the switch.

- Reverting PR 3 hides the choice. Books that already kept a design keep exporting it.
- Reverting PR 2 as well makes them export Studio's template. The stored versions stay
  for a later return.

## Open questions

- **OQ-1 — where to choose.** Is the import review choice needed, or is the Quizzes stage
  enough? The first implementation builds the Quizzes stage switch and the D9 marker
  only. Default: add the import review choice in a follow-up PR if product wants it.
  Owner: product sign-off (Elias), at approval.
- **OQ-2 — markup changes (gate before approval).** Does 5B's repaired design change only
  CSS and classes? Run the D4 check on 5B's three quiz pages before this spec is
  approved. The 5B bundle isn't on the author's machine.
  - **If a quiz moved or added elements,** the fallback above applies: the quiz is listed
    under "Not kept" with its reason, and it keeps Studio's structure and design.
  - **Then either** the ADT Agent re-expresses the design as classes and CSS, following
    the editing guide, or the spec is amended toward Option C for that case.
  - Owner: @Eliezir, before approval.
- **OQ-3 — images and fonts in the CSS.** Should `url()` to the book's own `images/`, or
  `@font-face` for an approved book font, be allowed? Default: no, in this version.
  Owner: @Eliezir, after AC-19 on 5B.
- **OQ-4 — spec number. Resolved.** The batch was renumbered: #1050 = SPEC-0030,
  #1054 = SPEC-0031, #1051 = SPEC-0032, #1213 = SPEC-0033, #1049 = SPEC-0034.
