---
id: SPEC-0025
title: Context-aware UI translation, feature map and visual review
status: in-review
owner: "@Eliezir"
approvers: []
issues: ["#937"]
prs: ["#1117"]
adr: "docs/DECISIONS.md#029-ui-strings-are-translated-from-context-in-the-authors-session-not-by-ci"
created: 2026-11-11
updated: 2026-12-21
---

# SPEC-0025 · Context-aware UI translation, feature map and visual review

This proposal covers three capabilities. The [implementation stack](#rollout)
delivers them in reviewable steps after approval. This PR changes documentation only.

| Part | Question | Output |
|---|---|---|
| 1 · Context-aware translation | What does each changed string mean? | Reviewed catalogs and a list of affected render sites |
| 2 · Feature map | How does a user reach each state? | Reusable steps, prerequisites, side effects and visible results |
| 3 · Visual review | Did the intended text appear and fit? | Approved captures, findings and explicit gaps per locale |

**Example.** A change to “Light” leads from `THEME_OPTIONS` to the Appearance
card and the settings search index. The same label can appear in Settings search
and the command palette. The author checks all three entry points. Opening
`/settings/theme` alone proves nothing about either search result.

## Problem (with evidence)

Studio has 5,407 active entries per catalog at `e2927e60a`, including English and
five translations (pt-BR, es, fr, sq and uk since #1317). The catalogs omit origins.
`apps/studio/scripts/translate-missing.ts` sends bare English strings without render
sites, terminology or space constraints. An agent given only empty entries has the
same problem. A button and a heading can need different translations.

After #1386 the CI i18n job runs clean extraction and verbose strict compilation.
On PRs it still allows a failed compile to trigger a check for active gaps, run
`translate:missing` with a model credential and push the result. Even a successful
compile can miss all three classes of defect below.

### What it costs (measured)

- **Wrong meaning.** The theme option "Light" has no `msgctxt` and reads "Ligero" /
  "Léger" / "I lehtë" in es/fr/sq, the review-depth meaning (the review-depth entry
  already has `msgctxt "translation review depth"`). In #803's import strings, 45 of 131
  had to be rewritten to match the pt-BR glossary: "source" had become *fonte*, which
  means typeface in this app, and the stepper's "Review details" (a verb) became
  "Detalhes da revisão" ("details of the review"). Nothing flagged any of them.
- **Broken mechanics.** The script sends the msgid still escaped (`line.slice(7, -1)`)
  and escapes the answer again (`.replace(/"/g, '\\"')`), so the decoded string carries
  a stray backslash that shows on screen. The counts compare ICU argument names
  per message and decoded backslashes before quotes against the English source.

  | Locale | Placeholder renamed (shows blank) | Stray `\` before a quote | Reviewed |
  |---|---|---|---|
  | pt-BR | 0 | 0 | yes (#920) |
  | es | **11**, incl. `Run {stageLabel}` → `Ejecutar {0}` | 5 | no |
  | fr | 0 | 6 | no |
  | sq | 0 | 1 | no |
  | uk | 0 | 0 | pending audit |

- **Fit can only be judged on screen.** Short labels (≤30 characters) already longer
  than 1.5× the English (decoded JS string lengths) number 477 in pt-BR, 599 in es,
  642 in fr, 489 in sq and 637 in uk. Length alone cannot prove a defect.
  The #900 review at 1280×720 found fit issues on 12 of 134 pt-BR screens
  (`line-clamp-2`, a fixed-width span, a 4-column grid).
- **The rules that fixed pt-BR aren't in the repo.** #900's glossary, placeholder check
  and truncation harness live in an archived local workspace.

## Scope and options

For Studio UI strings, require correct meaning at every use, mechanically valid
catalogs and evidence of fit. The feature map and browser checks also support bug
reproduction, accessibility checks and general UI review. The initial map covers
workflows needed for translation verification. Grow it with product changes.

Extending the CI translator with a glossary and origins would take hundreds of lines
plus recurring model calls. It keeps branch credentials and lacks rendered state.
We propose local agent review and deterministic CI checks. Allow roughly 350–1,000
changed lines per tooling PR, with additional documentation and audit work. Split
larger steps again. These estimates replace the old single 2,000-line tooling PR.

**Outside scope.** Book content translation, reader and desktop-shell catalogs,
a full-app CI walk, a native-speaker gate and redesign of layouts already too
tight in English. PR 1 will find or file follow-ups for the desktop catalogs,
segmented control, clamped export descriptions and Notifications tiles.
Electron-only layouts and dark mode need separate manual evidence when affected.

## Part 1 · Context-aware translation

### 1. Trace changes to their uses

The author’s agent follows `docs/I18N_TRANSLATION_QUALITY.md` via `AGENTS.md` or
a thin `translate` skill. Any coding agent can read the same Markdown. Human edits
go through this workflow too. No specific provider or skill loader is required.

1. Run `pnpm --filter @adt/studio extract --clean`. Compare active entries with the
   PR merge base by message ID and context, including translation-only edits.
   Inspect changed render sites even when they reuse an existing message.
2. Keep `origins: false` in committed catalogs. `i18n:origins "<msgid>" [--context <ctx>]`
   extracts into a temporary directory. Trace descriptors through their consumers
   to every control, tooltip, toast and accessible label that uses them.
3. Read adjacent controls and the glossary. Add a Lingui `comment` to explain
   ambiguous meaning or `context` for distinct senses. Give theme “Light” its
   own context and preserve the separate review-depth entry.
4. Discover the source and targets from Studio’s `LOCALES` and Lingui configuration.
   Studio replaces the hand-maintained imports and registration table in
   `apps/studio/src/main.tsx` with build-time discovery of catalogs keyed by
   locale. Register every supported catalog before activation. Use the same loader
   in development and production. CI checks exact agreement between `LOCALES`,
   Lingui config, catalog files, runtime registration and glossary columns.
   Translate every target, rerun clean extraction after source edits, then lint
   and compile. New locales require a glossary column, applicable
   rules and a complete independent review in the same delivery.
5. Request independent review of all changed translations (§9). Use the render
   sites to select map entries and verify the affected states in Part 3. Recheck
   wording changed after review or a fit finding.

### 2. One shared glossary

The hard part of a glossary is the same in every language: what the English means in
this product (Stage vs Step, source vs font, template vs model, activity types, tone).
So there is one file, `apps/studio/i18n/glossary.md`: one row per product term, with its
English meaning, what it must not be confused with, and one column per locale for the
chosen word. pt-BR's column starts from #900's glossary. The others follow each locale's
established UI terminology. Adding a locale adds a column. PR 1 ships it with the core
terms (Stage vs Step, source vs font, template vs model, the theme "Light", the stage
names), with a reason for each choice. Each locale audit extends it as needed.

`apps/studio/i18n/glossary.rules.json` holds the rules the lint enforces: names kept in
English, and forbidden terms per locale, scoped by `msgctxt` or an English pattern. A
forbidden term is added only after it was seen going wrong. One example is
pt-BR *fonte* where the English says "source". PR 1 ships both files, including
scoped rules for the observed theme mistakes. Review depth remains valid.

### 3. Mechanical errors are caught before the PR

`pnpm --filter @adt/studio i18n:lint` runs offline on active entries. It parses with
`@lingui/format-po` and with the ICU parser Lingui itself uses (`@messageformat/parser`,
declared at the version already in the lockfile), so "valid" means what `lingui compile`
means. It **errors** across every catalog on what breaks at runtime or on screen, and
**warns** only on entries changed since `--base` (default `origin/develop`) on what
deserves a look on screen. AC-3 through AC-7 define the checks.

Compare parsed messages recursively. Preserve select keys, source numeric cases,
plural offsets, typed arguments and rich-text tags. Reordering is valid. For
plurals, compare what each language renders **for the same input**. Resolve exact
numeric matches first, then each locale’s cardinal or ordinal rules with the
offset applied, then `other`. A target-only `=1` is valid. Map it to the branch
English selects for 1. Do not assume matching category names cover the same values.

Use the workspace’s pinned Lingui compiler and runtime to check what users
actually see. The parser identifies candidates. It cannot establish that `#`
renders as a number. Compile the source and translation and render representative
inputs for each reachable path, including enclosing arguments, nested selects,
offsets and escaped literals. Compare the numerical information conveyed, allowing
localized formatting and equivalent movement between `{count}` and `#`.
Reject proven loss or a changed offset. Warn on uncertain equivalence in changed
entries and require an independent reviewer’s decision. A missing Git base skips
only diff-based warnings.

For example, English uses “a button” for 1 and “# buttons” for 21. Ukrainian
uses `=1` for “кнопка” and `one` for “21 кнопка”. Both are valid. Include zero
in the probes. French and Brazilian Portuguese can select `one` at zero.
Check the caller’s input constraints before treating a probe as a user-visible
defect. Document exclusions with a source reference. Unknown reachability goes
to review.

### 4. Retire the CI fallback

Run `extract --clean` locally and in CI. Fail if the committed catalogs differ
semantically from clean extraction, including missing entries, stale entries,
contexts or translator notes. Ignore volatile headers, ordering and formatting.
Compare before compilation. An obsolete English entry absent from a newer locale
must never count as an active gap. Explain how to clean and commit stale catalogs.

Keep #1386’s `compile --strict --verbose` and hardcoded-string lint. In PR 1, lint
nonempty entries even during fallback, then lint generated output before any push.
PR 2 removes `continue-on-error`, the active-gap helper (`check-translation-gaps.mjs`),
translation, re-verification, commit and push, the job’s write permission and model credentials. Preserve release
credentials. Point failures to the guide. CI never drives the app or judges meaning.

## Part 2 · Feature map

### 5. Document user journeys once

Maintain an index and per-feature Markdown under `docs/feature-map/`. Each entry
has a stable feature ID, user goal, all relevant entry points, required data and
permissions, actions, observable results, side effects and known pitfalls.
For each state, specify observable proof of the active book, section, tab or
dialog as applicable. For example, the selected Storyboard section must identify
the expected section even if two sections contain the same translated button.
Describe user behavior independently of selectors, translation keys and automation
libraries. Keep executable bindings in the consuming tool. A map entry grants no
permission to run an action.

| Entry point | Prerequisite and action | Observable proof | Side effects |
|---|---|---|---|
| Settings → Appearance | Open the theme section | Light theme card and localized label visible | Selecting a theme changes browser preferences |
| Settings search | Search for the localized option | Theme result under the intended category | Temporary query |
| Command palette | Open palette and search | Theme option visible in the palette | Choosing a result can navigate |

Start with these paths and a book workflow requiring saved stage output. Link
related entries. Review the map for every user-facing PR. Add, revise or remove
affected entries and dependent paths in the same PR under `AGENTS.md` rule 9.
Before the map lands, document affected paths in the PR body. A missing or
stale entry is a coverage gap. Trace the source and verify the corrected steps
before counting it. The map does not infer every consumer of a shared string.

## Part 3 · Screen visual review

### 6. Plan the run and prepare data

`pnpm --filter @adt/studio i18n:screens` uses Playwright against the local web
dev server. A non-translation check can start from a feature ID. For translations,
group render sites by feature, state and locale. Present a plan **before driving
the app** with origin, book, prerequisites, actions, expected targets, allowed
reads, simulated operations, risks and evidence to retain. The developer can
approve a subset, decline or cancel. Bind approval to that plan and session.
No approval means no interaction. Mark declines skipped. Block unexpected actions
and require a revised approval before expanding scope.

**Local development trust boundary.** Reuse the developer’s running localhost
server by default. Confirm the frontend and API destination before navigation.
Include routine library and event requests in the plan. If the checker starts a
server, disclose startup before approval and disable automatic browser opening.

Normal Studio maintenance can change files. Startup can recover interrupted work
and regenerate the tracked route tree. Listing the library can create a missing project identity
or recover interrupted sectioning, even from Settings. Browser interception
cannot prevent these backend effects. Explain them in the plan and offer a mock
library, a separate workspace or skipping the check when preservation matters.
Keep private data out of shared evidence. Neither a dedicated instance nor
mocking every background request is mandatory.

The checker enforces §7 for the actions it initiates. Approval of routine Studio
maintenance never grants permission to save settings, edit an author’s book,
regenerate content or overwrite concurrent work.

When a stage is unavailable, provision a disposable copy of a small, preprocessed
development book after setup approval. Use synthetic or redistributable data,
representative saved outputs for every supported stage and a versioned manifest
with compatibility, checksum and available states. Derive coverage from `PIPELINE`.
Keep the archive outside the product bundle. Verify it before using the existing
project import and compatibility checks. Prepare the disposable copy before
exposing it to the server. Give it both a unique directory label and a fresh
`projectId`. Ordinary imports can keep the archive’s identity after renaming
the directory. Leave the source archive and normal import semantics unchanged.
Never overwrite existing data. Clean up only resources created by that run.
Missing or incompatible data leaves checks unchecked. Do not generate stages or
silently switch to an author’s book.

### 7. Enforce safe interactions

Start each state and locale in a fresh Playwright context. Install interception
before navigation, including popups. Use the approved operation, destination,
method, path, query, book and expected body to match requests. Inspect the effect
of a route even for GET. Deny unexpected redirects, service workers, unapproved
sockets and external traffic. Browser interception cannot undo backend side effects.

| Action | Policy |
|---|---|
| Routine reads, navigation and disposable preferences | Allow within the approved plan. Browser preferences expire with the context. |
| Save or other state needed only for a screenshot | Prefer a mock. Support errors, delays, streams and images. Validate named schemas before navigation. |
| Necessary non-destructive change to a development book or local setting | Warn first. Identify the exact resource, change, persistence and backup recommendation. Offer simulation, skip or cancel. A real change requires separate, explicit approval for that one operation. |
| Scripted edits to author books, deletion, generation, paid calls, publishing or unknown operations | Block during capture. Report the unmet check. General plan approval cannot authorize these actions. |

Block unapproved write requests before they reach the API. A changed request or retry needs fresh
approval. Record any actual persistent change in the report, including after a
partial run. No automatic backup or rollback is promised. Never patch source
files, reset the checkout or restore shared settings over concurrent edits.

### 8. Verify before measuring

Capture English and each configured target at 1280×720. Replace `lang` while
preserving other parameters. After the planned steps, wait a bounded time for the
expected path, effective document language, declared query values (including `tab`
and `sectionId`), visible target and actual localized text **inside that target**.
Check the map’s observable indicators independently of URL and text. A comment
can select a different Storyboard section than `sectionId`, and local selection
can change without navigation. If the active state is wrong or unverifiable,
mark the capture unchecked. Resolve interpolations from known fixture values.
Check accessible names separately for nonvisual strings and record fit as
inapplicable. A matching word elsewhere cannot validate a hidden dialog.

Compare matching elements by stable handle or structural path against English
in the same state. Flag new wrapping, clipping, truncation or overflow. Report
unmatched elements. A missing required match or invalid baseline leaves the
comparison unchecked. Keep measurement separate from pure classification.
The agent inspects findings in context and records corrections or explanations.

| Result | Meaning |
|---|---|
| Passed | Expected state and text confirmed, no new fit issue |
| Finding | State confirmed and a new fit defect detected |
| Unchecked | Blocked operation, unmet prerequisite, timeout, wrong target or invalid baseline |
| Skipped | Developer excluded or cancelled this item |

Return nonzero for findings and incomplete required coverage. Show all results in
the CLI. Optional `--report` writes offline HTML with paired screenshots, crops,
localized strings, mocked states and expected versus actual results. Require it
for audits. Keep artifacts local and gitignored. Share only sanitized evidence,
excluding credentials, private book content and request payloads.

### 9. Review and PR evidence

Every PR changing translations, including PR 1 and later corrections, requires
a second agent independent of the authoring session to check **every changed
translation** for meaning, grammar, naturalness and glossary consistency against
the render sites. Record the reviewed revision, scope, findings and dispositions.
Recheck revised entries. Unresolved objections or unavailable review remain
outstanding. Human PR approval and re-review requirements still apply.

The Translations section records the actual tools and human contributions, locales,
strings, intended meanings for ambiguous entries, render sites, lint, compilation,
independent review and, once available, planned versus verified states, mocks,
approved persistent changes, findings, skips, reasons and a sanitized report link if generated. Claim skill use
only when used. Until PR 5, record manual checks and gaps explicitly.

## Impact map

- Studio tooling under `apps/studio/scripts/i18n/` uses fixture tests. Add script
  typechecking, Vitest collection, package commands, Playwright and the ICU parser
  at workspace versions. Root tooling handles book setup and schema preflight.
- Update Studio catalogs, runtime loader, theme descriptor, locale setup comments, `AGENTS.md`,
  README, language guide, PR template, workflow tests and CI. Track only intended
  skill files under `.claude/`. Ignore local reports and disposable data.
- Keep #1296’s real-catalog publication regression. #803 has already merged.
  No entity, storage, pipeline, API or layer contract changes. No migration.
- Update `.github/workflows/ci.yml`, `scripts/i18n-workflow.test.mjs`, Studio
  package scripts, the lockfile, `vitest.config.ts`, root TypeScript references
  and `.gitignore`. The root mock validator uses `@adt/types` outside Studio.
  Keep `docs/I18N_ADD_LANGUAGE.md` and `.github/pull_request_template.md` current.

## Acceptance criteria

- [ ] AC-1: `translate-missing.ts`, `translate:missing`, the `ai` and `@ai-sdk/openai`
  devDependencies and `LOCALE_NAMES` are gone, and the CI `i18n` job has no step that
  translates, commits or pushes, no model credentials, no gap helper and no
  `contents: write`.
- [ ] AC-2: CI keeps `extract --clean` before `compile --strict --verbose` with no
  `continue-on-error`. An obsolete English entry absent from uk passes. An empty
  active uk translation fails and names both locale and message. Unextracted and
  hardcoded strings still fail.
- [ ] AC-3: Lint accepts reordered arguments and Ukrainian `few` and `many` alongside
  English `one` and `other`. It rejects renamed arguments, a placeholder missing in
  just one branch, changed tags, missing select keys and malformed nested ICU.
  Render 0, 1, 2, 5 and 21 with the installed Lingui version. Cover Ukrainian `=1`
  and `one`, French and pt-BR zero, equivalent placement and ambiguous cases.
  Reject lost counts, changed offsets and incorrect nested substitutions.
  Assert the actual outputs below for `n=8` and `kind=other` in Lingui 6.4.0.
  The second row must fail comparison with the first.

  | Message | Rendered English |
  |---|---|
  | `{n, plural, other {# {kind, select, other {items}}}}` | `8 items` |
  | `{n, plural, other {{kind, select, other {# items}}}}` | `# items` |
  | `{n, plural, other {'#'}}` | `8` |

- [ ] AC-4: `i18n:lint` errors on a backslash in the decoded `msgstr` that the msgid
  doesn't have, and accepts a correctly escaped quote.
- [ ] AC-5: `i18n:lint` errors on a forbidden term only within the rule's `msgctxt` and
  `msgid` scope, using Unicode-aware word boundaries. A synthetic Ukrainian rule
  for `кнопка` matches `«кнопка»` and ignores the substring in `радіокнопка`.
- [ ] AC-6: `i18n:lint` warns, only for changed entries and never failing, on a label of
  ≤30 characters longer than 1.5× the English or a `msgstr` identical to a non-name msgid.
- [ ] AC-7: Without a resolvable base, `i18n:lint` reports that warnings were skipped and
  still runs every error check. Obsolete `#~` entries are ignored.
- [ ] AC-8: CI runs `i18n:lint` on all active Studio catalogs and fails on errors
  alone. During fallback, also lint generated translations before any commit or push.
  No CI job runs the origins or screen commands on the app. Only new translation-tool tests
  must use fixtures. Keep #1296's `use-book-publication.test.tsx` loading shipped
  catalogs and verifying localized `BOOK_BUSY` guidance across a live pt-BR → uk switch.
- [ ] AC-9: The 11 es placeholders, 12 stray-backslash strings and the theme "Light" are
  fixed. The theme option has its own `context` and translation in every locale.
- [ ] AC-10: PR 1 includes the starter terms in §2, English meanings and choices
  for pt-BR, es, fr, sq and uk. Schema validation rejects malformed rules. Fixtures
  enforce protected names and scoped forbidden terms. All catalogs pass lint.
- [ ] AC-11: `i18n:origins "<msgid>"` prints every call site of the msgid, plurals and
  multi-line entries included, and leaves `src/locales/` unchanged.
- [ ] AC-12: The detector flags a locale element that wraps, clips or is cut off when the
  matched English element doesn't, doesn't flag one that behaves like English, and
  reports elements with no English match as unmatched.
- [ ] AC-13: At 1280×720 capture en and every target locale, replacing any existing
  `lang`. After steps reject a redirect to another path, wrong effective locale,
  same-path wrong tab, wrong `sectionId` and missing dialog. Test a valid dialog too.
  Reject the wrong active tab or section even with the expected URL and localized
  text. Missing state indicators also leave the capture unchecked.
  Failed captures and new fit findings return non-zero. Skip comparisons without
  a verified English baseline.
- [ ] AC-14: `--report` writes an offline `index.html` with side-by-side screenshots,
  outlined crops, unmatched elements, changed translations and mocked states.
  Both CLI and report identify unchecked captures and the failed expectation,
  including wrong-tab and missing-dialog cases.
- [ ] AC-15: `vitest.config.ts` collects `apps/studio/scripts/**/*.test.ts`, and the root
  typecheck includes `apps/studio/scripts/tsconfig.json`.
- [ ] AC-16: The guide and skill document the same workflow. AGENTS.md links it.
  At retirement, active contributor instructions and locale setup comments no
  longer recommend the old translator. Preserve Lingui v6 guidance.
- [ ] AC-17: A Save without a mock or specific approval fails with **zero writes**
  observed by a test API. A matching mock succeeds with zero writes. Test blocked
  unknown requests and redirects, permitted reads, and mocked status, body, stream,
  image and delay. Invalid named-schema bodies stop before the first capture.
  Distinguish simulated operations from approved persistent changes in reports.
- [ ] AC-18: Run from clean and dirty checkouts. Modify a source file concurrently
  during capture, then exercise success, failure and interruption. Verify the exact
  concurrent contents, unrelated edits and index survive each run. The checker
  must never edit source files or run Git cleanup commands.
- [ ] AC-19: The template and guide require §9 evidence for every translation PR.
  Demonstrate skill and direct-guide paths, a human correction and a changed entry
  sent back for independent re-review. No submission implies unperformed checks.
- [ ] AC-20: Audit es, fr, sq and uk in one PR. For each locale record the initial
  base SHA, final audited revision, active and reviewed counts (must match),
  render-site meaning, glossary consistency and mechanical results. Reconcile
  against current `develop` and the final PR tree. Recheck additions, changed
  translations, source messages, contexts, glossary rules and affected render
  sites, even when counts match. Drop removed entries. A later relevant change
  reopens only affected evidence. Record SHAs in the PR report outside the commit.
  Compare every affected screen against English at 1280×720. Record screen coverage,
  mocked and unchecked states with reasons, and attach a sanitized HTML report.
  An independent second agent checks **every proposed translation change** against
  the source, render site and glossary. Record reviewer, revision, coverage,
  findings, fixes or justified exceptions and recheck changed proposals. Unresolved
  objections or missing required comparisons keep the audit open. Track completion
  per locale. Close AC-20 only after all four pass.
- [ ] AC-21: Clean extraction detects stale committed entries, missing extracted
  strings and changed context. Metadata-only changes pass. The clean output from
  the obsolete English/uk fixture compiles. Stale input fails synchronization
  separately from active translation errors.
- [ ] AC-22: A new fixture locale participates in lint, translation, review and
  runtime registration without editing loader lists. Activate it and render a
  known translation in development and a production build. Fail CI on missing,
  extra or unregistered catalogs, configuration drift or missing glossary columns.
  Require initial independent review evidence in the PR.
- [ ] AC-23: The map index resolves unique feature IDs. Validate required fields
  and references, including required active-state indicators. Demonstrate adding,
  changing and removing a feature and updating dependent paths in the same PR.
- [ ] AC-24: Follow all three theme paths and a saved-stage path from the map.
  Record the visible outcomes and side effects. Report stale or missing instructions
  instead of claiming coverage.
- [ ] AC-25: Verify the development book against its manifest and stage definitions.
  Exercise clean import, corrupt or incompatible input, simultaneous sessions and
  interrupted cleanup. Two simultaneous copies must have distinct labels and
  `projectId` values, each different from the source. Verify that cleaning up one
  leaves the other, the source and user books intact. No provider calls.
- [ ] AC-26: Before approval or after cancellation, no browser actions run. Partial
  approval limits reads, books and actions. Scope expansion needs fresh approval.
  Test an existing localhost session and optional startup. Show the maintenance
  disclosure before approval, including the legacy-book case. Verify a mocked
  library leaves the real listing handler untouched. Cover approved event reads,
  wrong API destination, declined writes and one explicitly approved local change.
  Verify the warning, reject altered payloads and replays, and confirm that no
  scripted author-book edit or blocked paid operation reaches its handler.
- [ ] AC-27: Plan checks for newly configured locales automatically. Detect hidden,
  untranslated and misplaced changed text even on the correct route. Verify
  interpolated text, accessible-only labels, skipped states and missing baseline
  output in the CLI and offline report.

## Test plan

Tag implementation tests by AC per SDD §5a. Use synthetic catalogs, static pages
and a recording API for tool tests. Record local Chromium runs when CI skips them.
Use the development book for the integrated walkthrough.

| Criteria | Proof |
|---|---|
| AC-1, AC-2, AC-21 | `scripts/i18n-workflow.test.mjs` retains the Node check and Lingui active/obsolete fixture. Exercise synchronization, fallback removal and verbose diagnostics. |
| AC-3 – AC-7, AC-10 | `lint.test.ts` and `glossary.test.ts` assert Lingui-rendered quantities, nested selects, offsets, Unicode boundaries, tags, escapes, scope, warnings and invalid rules. |
| AC-8, AC-9, AC-15 | `ci-config.test.ts`, workflow ordering before and after retirement, unchanged publication test, full lint, typecheck and manual theme walkthrough. |
| AC-11, AC-22 | `origins.test.ts` and `locales.test.ts` check origins and catalog bytes. A Vite fixture proves automatic registration and catches an omitted runtime catalog in dev and build. |
| AC-16, AC-19 | `docs.test.ts` and sample PRs with review records and missing evidence. |
| AC-23, AC-24 | `feature-map.test.ts` and an independent walkthrough using only map instructions. |
| AC-25 | `development-book.test.ts` compares labels and project IDs across concurrent imports, verifies cleanup and records provider calls. |
| AC-17, AC-18, AC-26 | `plan.test.ts` and `mocks.test.ts` cover startup disclosure, a legacy library fixture, approval, forbidden requests, mock validation and concurrent changes in a disposable checkout. |
| AC-12 – AC-14, AC-27 | `detector.test.ts`, `screens.test.ts` and `report.test.ts` compare measured fixtures, verify state failures and open the report offline. |
| AC-20 | One PR with per-locale evidence. Change an existing translation and its render site without changing counts. Verify reconciliation and independent re-review at the final SHA. |

## Rollout

Start after approval on `develop`. Each stack layer gets its own issue, review,
AC evidence and rollback. Review against the immediate parent, land bottom-up,
then retarget and recheck the next layer. The six numbers below are planned
positions, not GitHub IDs. Estimates include tests and docs. Check the actual
diff against the SDD §9 review budget before requesting review.

| Layer | Delivery | Estimated changed lines | Criteria | Rollback |
|---|---|---|---|---|
| 1 | **Mechanical checks.** Glossary, rules, clean sync, lint, CI gate and existing fixes. Keep the fallback. | 600–900 plus catalogs | AC-3 – AC-10, AC-15, AC-21 | Remove the new gate and tooling. Keep verified fixes. |
| 2 | **Translation workflow.** Origins, automatic locale registration, guide, skill, template and independent review. Retire the fallback and update ADR 029 on acceptance. | 600–900 | AC-1, AC-2, AC-11, AC-16, AC-19, AC-22 | Keep clean compilation and lint. Restore local support if needed. Review CI permissions separately. |
| 3 | **Feature map.** Ship the format, index, validation and contributor guidance with working settings and book journeys. | 350–650 | AC-23, AC-24 | Remove the map and validator. Return to PR descriptions. |
| 4 | **Safe browser sessions.** Reuse localhost, provision the development book and test approved reads, simulated Save, explicit local changes and blocked writes. | 800–1,000 | AC-17, AC-18, AC-25, AC-26 | Disable automation and remove only run-owned data. Retain manual recipes. |
| 5 | **Visual review.** Verify the target and locale, detect fit issues and produce the report through the translation workflow. | 700–1,000 | AC-12 – AC-14, AC-27 | Return to manual fit evidence. |
| 6 | **Combined audit.** Review es, fr, sq and uk in one PR. Group changes and evidence by locale, extend the glossary and lint all catalogs. | Depends on findings | AC-20 closes after all four pass | Revert affected locale changes, recheck shared rules and reopen that coverage. |

Layer 1 protects catalogs before layer 2 changes how contributors translate.
Layer 3 tests the map against real journeys immediately. Layer 4 pairs data setup
with access controls so an unsafe browser runner never ships. If that layer grows
past the budget, extract the standalone book provisioner first and keep all browser
safeguards together. Layer 5 can then focus on the quality of the evidence.

Layer 6 stays one PR with one report per locale. Separate catalog churn from
handwritten rules and summarize the actual diff for reviewers. Independent agents
inspect every translation change. Human reviewers assess coverage, glossary
decisions, exceptions and visual evidence without a required line-by-line
translation pass. SDD §9 human approval and green CI still apply.

## Risks

A stale map or unrealistic mock can hide defects. Record which steps were simulated
and reconfirm against representative data when possible. CI cannot prove meaning
or visual fit. Reviewers check the evidence and challenge unexplained gaps.
Before layer 2, identify open PRs with active gaps and point authors to the guide.
