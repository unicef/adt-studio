---
id: SPEC-0029
title: ADT import/export fidelity regression suite
status: in-review # draft | in-review | approved | in-progress | implemented | verified | superseded
owner: "@flamurbeqiraj" # exactly one human owner
approvers: [] # ≥1 maintainer; + product sign-off when user-facing scope changes
issues: ["#1055", "#1049", "#1050", "#1051", "#1054"]
prs: [] # filled in as implementation lands
adr: "" # no standing decision changes
created: 2026-12-05
updated: 2026-12-05
---

**A test suite that imports a synthetic exported ADT with the real importer, packages
it with the normal packager, opens the result in the real reader in a browser, and
compares what the reader does and shows against the same bundle before import. It
reports two results that today are reported as one: whether the import was accepted,
and whether the book still behaves and looks the same.**

This spec adds tests, fixtures and one CI job. It changes no product behaviour, no
schema and no API route.

## Problem (with evidence)

Round-tripping the 5B pilot book through the ADT import (#803, merged 2026-11-16)
produced a re-exported book with broken grading and changed presentation, while the
import preview reported the bundle as compatible. Four issues record what was lost:

- **#1049** — a map activity accepts deliberately wrong answers after re-export; the
  translated answer bindings are gone.
- **#1050** — quizzes are rebuilt from Studio's template: borders, spacing and phone
  proportions change, and answer text goes from 16px to 20px.
- **#1051** — the generated page shell adds padding or vertical centring; the icon
  guide moved; the light theme and navigation defaults were dropped.
- **#1054** — active Easy Read companions, quiz context labels and localized feedback
  are dropped from the exported catalogs.

None of these was caught by a test, for two reasons.

**"Compatible" means "well-formed".** `POST /books/preview-import` reports
`compatibility.supported` and `activityReview.needsReviewCount`. `supported` is
`issues.length === 0` (`apps/api/src/services/adt-import/compatibility.ts:292`), and
every issue it can raise is structural: page order, section and `data-id` contract,
scripts and stylesheets, missing or unsafe assets, duplicate ids
(`collectAdtImportIssues`, `compatibility.ts:60-269`). It does not look at grading
keys, translations, presentation or accessibility, and it is not meant to. The
activity review classifies activity types and does not affect `supported`.

**No test opens the re-exported book in the reader.** The closest test,
`apps/api/src/services/adt-import/__tests__/reexport.integration.test.ts`, imports,
packages and exports, then reads the output as files: the page contains the text, the
quiz id is kept, the fill-in-the-blank key is written back as `window.correctAnswers`,
and a second preview is `supported`. The other round-trip tests
(`routes/books.test.ts`, `services/export-service.test.ts`,
`bundle-reader.integration.test.ts`) assert at the same level. A key that is written
to the page but graded wrongly, a label that reverts to fallback text after a language
switch, or a border that changed, passes all of them.

Supporting facts:

- The existing fixtures (`adt-import/__tests__/fixtures.ts`) are in-memory zips with
  English and Spanish, mostly one page, and three activity kinds (quiz, a
  multiple-choice page with no real controls, fill-in-the-blank). There is no custom
  activity, no translated answer and no styled quiz.
- The only code that opens a packaged page in a real browser is the optional
  post-packaging accessibility audit (`packages/pipeline/src/browser-accessibility-assessment.ts:106-160`),
  over `file://`, and its failure is swallowed. No test uses it; the one Playwright
  test mocks the browser.
- CI runs `pnpm typecheck` and `pnpm test` and installs no browser
  (`.github/workflows/ci.yml`).

## Goals

- **G1** A regression in grading, translated answers, selection, reset or persistence
  after import and re-export fails a test.
- **G2** A change in borders, typography, alignment or selected/found states after
  import and re-export fails a test, in both languages and at phone and desktop widths.
- **G3** Quiz accessibility and custom-activity startup are exercised in the
  re-exported book.
- **G4** The suite states separately whether the import was *accepted* and whether the
  result is *faithful*, so one can never stand in for the other again.
- **G5** The four known losses above are recorded as expected failures tied to their
  issues, so the suite is green today and each fix has a test waiting for it.
- **G6** Fixtures are synthetic and public.

## Non-goals

- **Fixing the losses.** #1049, #1050, #1051 and #1054 keep their own specs and PRs.
  This suite is their acceptance evidence, not their implementation.
- **Changing what preview reports.** `compatibility.supported` keeps its meaning. Adding
  a fidelity signal to the preview response or to Studio would change an API contract
  and needs its own proposal.
- **Pixel screenshots.** No image baselines are stored or compared (see Option C).
- **The 5B book or any real textbook.** Nothing from it is copied, paraphrased or
  reduced into a fixture.
- **Other formats.** EPUB, WebPub and PNLD exports, project backups and part archives
  are out of scope.
- **Every activity type.** The fixture covers the types named in the acceptance
  criteria. Wider coverage is added by later PRs against the same harness.
- **Browsers other than Chromium, and a full WCAG audit.** The accessibility checks are
  the ones listed in AC-9.
- **The general acceptance harness.** SPEC-0005 covers real books across the pipeline;
  this suite covers one synthetic book through import and export.

## Proposed design

### The comparison

The suite never stores an expected value for how a page should look. It builds one
synthetic bundle **S** (the source), produces **E** (the re-export) from it, opens both
in the same browser, and compares them.

```
build S ──► importAdtProject ──► packageAdtWeb ──► exportAdt ──► E
   │                                                              │
   └────────── same probes, same browser, same viewport ──────────┘
```

1. **Build S.** Seed a book in a temporary directory and run the normal packager, as
   `bundle-reader.integration.test.ts` already does, so S is a real export with the real
   built reader assets. Then apply scripted edits of the kind an external editor makes
   and the import contract allows (`assets/AGENTS.md.liquid`, "Supported changes"):
   restyled quiz options, an added custom activity, translated answers, Easy Read
   companions, reader defaults.
2. **Produce E.** `importAdtProject` → `packageAdtWeb` with the imported-presentation
   hook → `exportAdt`, the same calls `POST /books/import-adt` and
   `POST /books/:label/prepare-export` make. No stubbed web assets.
3. **Probe both.** Serve S and E from a `node:http` static server on a free local port,
   open the same page in Chromium, run the same probe, compare the two results.

A probe is a function that drives the page and returns plain data: the feedback state
after typing an answer, the computed `border-width` of an option, the `aria-checked` of
a radio after a click. Fidelity is `probe(E)` deep-equal to `probe(S)`. Each behaviour
probe also asserts the absolute outcome on S (a wrong answer is graded wrong), so a
fixture that is broken at the source cannot pass by being equally broken after import.

### Options considered

| Option | Cost | Covers | Verdict |
|---|---|---|---|
| **A — jsdom only.** Load exported pages in jsdom inside the existing `api` test project. | ~500 lines, no CI change | Grading, reset, persistence, ARIA attributes. No layout: computed widths, alignment and responsive rules are not available. | Rejected: cannot meet G2. |
| **B — Chromium, computed-style probes, S against E.** | ~1,600 lines over 4 PRs, ~12 files, one CI job | All goals. | **Chosen.** |
| **C — Chromium with stored screenshots.** | Similar code, plus image baselines per language and width | All goals, but font rendering differs between Windows, macOS and CI Linux, so baselines either need a tolerance that hides a 16px→20px change or fail per machine. | Rejected. |

### Decisions to ratify

- **D1 — Chromium through the Playwright already in the repo.** `playwright` is a
  dependency of `@adt/pipeline` (`packages/pipeline/package.json:26`). The suite adds
  it as a `devDependency` of `@adt/api` at the same version, so the lockfile gains no
  new package. No `@playwright/test`; the tests are Vitest tests that launch
  `chromium` themselves.
- **D2 — A separate Vitest project, not part of `pnpm test`.** New project `fidelity`
  in the root `vitest.config.ts`, run by a new `pnpm test:fidelity`. `pnpm test` stays
  runnable without a browser. If Chromium is missing, `test:fidelity` fails with the
  install command; it never skips.
- **D3 — A required CI job.** New job `fidelity` in `.github/workflows/ci.yml`:
  install, build, `playwright install --with-deps chromium`, `pnpm test:fidelity`.
- **D4 — Served over HTTP, not `file://`.** The reader fetches
  `content/i18n/<lang>/texts.json`; HTTP is how exported books are actually opened and
  avoids `file://` fetch rules. The server is ~40 lines on `node:http`, bound to
  `127.0.0.1`, serving one directory with a path-traversal check.
- **D5 — Computed styles, not pixels.** Visual probes read
  `getComputedStyle` (border width, style and colour; font family, size, weight and
  line height; text alignment) and `getBoundingClientRect` for alignment, compared
  within 1px. Animations are disabled and fonts awaited before probing.
- **D6 — Two languages, two widths.** English and one translation; 375×667 and
  1280×800. Every visual probe and every grading probe runs in all four combinations.
- **D7 — Known losses are expected failures.** A probe that fails today because of an
  open issue is written with `it.fails` and the issue number in its title. When the
  fix lands the test starts passing, `it.fails` turns red, and the fixing PR removes
  the marker. An expected failure is never deleted or skipped to get green.
- **D8 — Two reports.** The suite writes one JSON file with two top-level keys,
  `compatibility` and `fidelity`, and prints a two-part summary (see below).
- **D9 — Fixtures are code.** S is generated by TypeScript from invented strings and a
  generated one-pixel PNG. The fixture directory holds no archive, image or text file.

### The synthetic book

Invented content about an imaginary garden; reading pages plus:

| Page | Purpose |
|---|---|
| Fill-in-the-blank activity | Wrong and correct answers; an answer with a translated catalog entry (`<sectionId>_ans_<key>`, `packages/types/src/text-catalog.ts:65`) so the accepted answer differs per language; `localStorage` persistence across reload |
| Quiz, restyled by the external edit | Selection, grading, reset; borders, option typography, alignment; ARIA roles and keyboard use |
| Matching activity | The `selected` state (`border-4 border-blue-500`) |
| Custom activity (`activity_custom_*`) with its own registration script | Startup through `adtRegisterCustomActivity`; a `found` state it draws itself (the reader has no built-in one) |
| Reading page with an Easy Read companion and localized feedback | Catalog entries survive in both languages |

"Translated aliases" in the issue maps to the reader's actual mechanism: an item's
accepted answer comes from the active language's catalog entry named by
`window.activityAnswerTextIds`, falling back to the raw key
(`apps/adt-runtime/src/features/activity/runtime/activity-fill-in-the-blank.ts:73-91`).

### The two reports

```
Compatibility (what preview-import reports)
  supported: true   issues: 0   needsReview: 0   import: accepted

Fidelity (S against E)            pass  expected-fail  fail
  grading                           6        2           0
  selection / reset / persistence   5        0           0
  visual  en·375 en·1280 xx·375 xx·1280
                                    9        4           0
  accessibility                     4        0           0
  custom activity startup           2        0           0
```

Compatibility is the parsed `AdtBundleImportPreview` for S and again for E. Fidelity is
the probe results. The JSON is written to the path in `ADT_FIDELITY_REPORT` when set
and uploaded as a CI artifact. A test asserts the two sections are computed from
different inputs: with fidelity probes failing, `compatibility` is unchanged.

## Impact map

- **New** `apps/api/src/services/adt-import/__tests__/fidelity/`: `source-bundle.ts`
  (builds S), `round-trip.ts` (S → E), `serve.ts`, `browser.ts`, `probes/*.ts`,
  `report.ts`, and `*.fidelity.test.ts` files.
- **Changed** `vitest.config.ts` (new `fidelity` project; the `api` project excludes
  `*.fidelity.test.ts`), root `package.json` (`test:fidelity`), `apps/api/package.json`
  (`playwright` devDependency), `.github/workflows/ci.yml` (job), `pnpm-lock.yaml`.
- **Docs** `docs/ARCHITECTURE.md` gains a short "Import/export fidelity suite" section;
  `AGENTS.md` Commands gains `pnpm test:fidelity`.
- **Invariants** none touched. Nothing under `apps/api/src/services/adt-import/*.ts`,
  `packages/pipeline` or `apps/adt-runtime/src` changes, except a test-only export if a
  seeding helper has to be shared.
- **Data/schema migration** none.
- **Concurrent work**
  - #1049, #1050, #1051, #1054: each removes its `it.fails` markers.
  - SPEC-0026 (#1244, root pages outside the reading order): changes what import keeps;
    the fixture has no such pages, so no collision.
  - SPEC-0027 (#1253, #1288): reader designer and accessibility baseline may change
    reader markup. S and E are built from the same reader, so the comparison holds;
    absolute ARIA assertions in AC-9 may need updating with it.
  - SPEC-0005 (draft): the general acceptance harness. If it lands a browser runner
    first, this suite uses it instead of `browser.ts`.

## Acceptance criteria

Each test title starts with its tag.

- [ ] AC-1: The suite produces E from S through `importAdtProject`, `packageAdtWeb` and
      `exportAdt` with the built reader assets, and both S and E load in Chromium over
      HTTP with no uncaught page error and no failed request.
- [ ] AC-2: In S and in E, a wrong answer is graded wrong and a correct answer is
      graded correct, for the fill-in-the-blank activity and the quiz.
- [ ] AC-3: In S and in E, an answer accepted only through its translated catalog entry
      is accepted in that language and not in the other, in both directions.
- [ ] AC-4: In S and in E, selecting an option marks it selected and unmarks the
      previous one; the selected and found states of the matching and custom activities
      are reported identically by their probes.
- [ ] AC-5: In S and in E, reset returns an answered activity to its unanswered state.
- [ ] AC-6: In S and in E, a typed fill-in-the-blank answer is restored after a page
      reload, under the same `localStorage` key in both.
- [ ] AC-7: For the quiz options, the activity inputs and one reading block, the
      computed border, typography and alignment values of E equal those of S (positions
      within 1px), including the selected and found states.
- [ ] AC-8: AC-2, AC-3 and AC-7 hold in both languages and at 375×667 and 1280×800 —
      four combinations, each reported by name.
- [ ] AC-9: In E the quiz exposes a `radiogroup` with a name, options with `role=radio`
      and a correct `aria-checked`, can be answered with the keyboard alone, and
      announces feedback through a live region; an axe run on the page reports no
      violation that S does not also report.
- [ ] AC-10: In E the custom activity registers through `adtRegisterCustomActivity`
      before first interaction, its Submit control calls its `validate` handler, and
      the reader's group role and label are applied to it.
- [ ] AC-11: The suite emits a report with separate `compatibility` and `fidelity`
      sections; `compatibility` holds `supported`, the issue count and
      `needsReviewCount` for S and E; forcing a fidelity probe to fail leaves
      `compatibility` unchanged.
- [ ] AC-12: Every probe that fails on `develop` because of #1049, #1050, #1051 or
      #1054 is an `it.fails` whose title names the issue, and the report counts it as
      `expected-fail`, not `pass`.
- [ ] AC-13: The fixture directory contains only `.ts` files, and S is built without
      reading any file outside the repository's source and built reader assets.
- [ ] AC-14: `pnpm test:fidelity` fails with the Chromium install command when no
      browser is installed; `pnpm test` neither runs nor needs the suite; CI runs it as
      a required job.

## Test plan

All tests live under `apps/api/src/services/adt-import/__tests__/fidelity/` in the
`fidelity` Vitest project. Level is e2e (real importer, packager, reader, Chromium)
unless noted.

| AC | Level | Test file | Test title |
|----|-------|-----------|------------|
| AC-1 | e2e | `round-trip.fidelity.test.ts` | `AC-1: the source and the re-export both load in the reader without errors` |
| AC-2 | e2e | `grading.fidelity.test.ts` | `AC-2: wrong answers stay wrong and correct answers stay correct` |
| AC-3 | e2e | `grading.fidelity.test.ts` | `AC-3: a translated answer is accepted only in its language` |
| AC-4 | e2e | `interaction.fidelity.test.ts` | `AC-4: selected and found states match the source` |
| AC-5 | e2e | `interaction.fidelity.test.ts` | `AC-5: reset returns the activity to unanswered` |
| AC-6 | e2e | `interaction.fidelity.test.ts` | `AC-6: a typed answer survives a reload` |
| AC-7 | e2e | `visual.fidelity.test.ts` | `AC-7: borders, typography and alignment match the source` |
| AC-8 | e2e | `grading.fidelity.test.ts`, `visual.fidelity.test.ts` | `AC-8: … in <lang> at <width>` (one per combination) |
| AC-9 | e2e | `accessibility.fidelity.test.ts` | `AC-9: the re-exported quiz is operable and announced` |
| AC-10 | e2e | `custom-activity.fidelity.test.ts` | `AC-10: the custom activity starts and validates` |
| AC-11 | e2e + unit | `report.fidelity.test.ts` | `AC-11: compatibility and fidelity are reported separately` |
| AC-12 | unit | `report.fidelity.test.ts` | `AC-12: known losses are expected failures tied to an issue` |
| AC-13 | unit | `source-bundle.fidelity.test.ts` | `AC-13: the fixture is generated from code only` |
| AC-14 | unit + CI | `browser.fidelity.test.ts`, `.github/workflows/ci.yml` | `AC-14: a missing browser fails with the install command` |

## Rollout

Four PRs, each within the review budget and each revertable alone. Reverting any of
them removes tests only.

1. **Harness and report** (AC-1, AC-11, AC-13, AC-14): source bundle builder, round
   trip, server, browser launcher, report, the Vitest project, the script and the CI
   job. Ships value alone: it is the first test that opens a re-exported book in the
   reader.
2. **Behaviour** (AC-2 to AC-6, AC-12 for grading): grading, translated answers,
   selection, reset, persistence.
3. **Visual** (AC-7, AC-8, AC-12 for presentation): computed-style probes across
   languages and widths.
4. **Accessibility and custom activities** (AC-9, AC-10), plus the docs.

The CI job is added in PR 1 as non-required and made required once PR 4 has been green
on `develop` for a week, so a flaky probe cannot block unrelated work while the suite
settles.

No config flag, no data migration.

## Open questions

None blocks approval; each has a default.

1. **Which second language?** The 5B report was Albanian and English. Default: `sq` if
   the reader ships interface translations for it, otherwise `es`, which the existing
   fixtures already use. — @flamurbeqiraj, by PR 1.
2. **Should the phone and desktop widths match #1050's four (320, 375, 768, 1280)?**
   Default: 375 and 1280 here, as the issue asks for "desktop/phone"; #1050 adds the
   other two when it lands. — reviewer of this spec, at approval.
3. **Runtime budget for the CI job.** Default: fail the design review of PR 1 if the
   job exceeds 5 minutes; share one browser and one round trip across all files. —
   @flamurbeqiraj, by PR 1.
4. **Does the suite move under SPEC-0005's harness when that exists?** Default: yes,
   keeping the probes and the report format. — owner of SPEC-0005, when it leaves draft.
