# #1206: Sectioning Save mirrors ordinary text into the selected Storyboard (route acceptance, 2027-01-01)

Bounded evidence for the Sectioning-stage part of [#1206](https://github.com/unicef/adt-studio/issues/1206)
(the #515 text-edit-to-visible-output intent). This does **not** close #1206.

- **Base:** `develop` at `8934bd029`.
- **Changed:** `apps/api/src/routes/pages.ts`, the `PUT /books/:label/pages/:pageId/sectioning` handler only.
- **Tests:**
  - `apps/api/src/routes/storyboard-source-sync-acceptance.test.ts`: 4 cases added; 2 divergence-stimulus sites changed (the `editBothPages` helper and one case), plus 1 prompt assertion;
  - `apps/api/src/routes/storyboard-source-review.test.ts`: 1 divergence stimulus changed;
  - `apps/api/src/routes/storyboard-source-inputs.integration.test.ts`: 1 divergence stimulus changed (the `sectioning` variant of the page-local capture bound) and 2 paired-save cases added.

## Behavior

A Sectioning Save now runs the same server construction that the Storyboard source-tree command
uses (`sourceTextMirror`). That construction is `constructStoryboardSourceTextMirror` with the
selected originals, inside the Save's existing transaction.

- **The mirror succeeds and something changed:** in one transaction, the Save writes
  - one new `web-rendering` version, with origin `source-carryover`, which retains the stored
    classification;
  - one new `page-sectioning` version (`renderingInSync`);
  - the source evidence, via `publishSynchronizedStoryboardText`, only for the demonstrably
    mirrored reflowable owners.

  The selected Storyboard then shows the saved text, and no difference is reported.
- **The mirror refuses:** the Save behaves exactly as before. It saves the source only, and the
  Storyboard stays reported as out of sync for the affected owners. Refusal covers:
  - a role, structural or prune change anywhere in the same save;
  - a fixed-layout rendering;
  - a missing, duplicate or ambiguous owner or leaf target;
  - a rendered leaf whose visible text no longer equals the old source text;
  - a target that is itself an image, a form control, a script or a style, or that contains
    another owned leaf (`data-id`), an activity item, an image, a form control, a script or a style;
    or section HTML the browser parser cannot round-trip through `body.innerHTML` (head-only
    elements or a doctype).
- **Inline markup inside the edited leaf is not refused.** The mirror replaces the leaf's
  `textContent`, so inline elements inside it (for example `<strong>`) are dropped from the new
  rendering version, and the page is then reported in sync without a warning. This is the same
  behavior as the existing Storyboard source-tree editor (`storyboard-source-state.test.ts`, the
  textContent-parity case). The previous rendering version is kept and can be restored. This change
  adds no new refusal for it.
- **No provider is called.** The Save starts no generation.
- **Unchanged:** the response (`{ version }`), the edit-version guard, the running-pipeline guard,
  and the editable-activity reorder remap.

**Catalog read cost:** a mirrored Save makes two guarded entity writes instead of one, exactly like
the Storyboard `sourceTextMirror` command. Each write keeps its own book-wide text-catalog check
(a snapshot before the write, one after, and a reconciliation), and each of those passes reads the
rendering of every page in the active part window. A mirrored Save therefore costs **twice the
single-write catalog count**:

- **Measured:** on a two-page fixture without element-audio records, the Save reads the other
  page's rendering **6 times instead of 3**.
- **Derived from the source, not measured:** when the book has element-audio records, each pass
  reads each page once more, so the per-page count doubles in both cases (12 instead of 6). The
  count grows linearly with the number of other pages in the active part window.

Storyboard source capture stays page-local: none of those reads comes from it. Source-only Saves
keep the single write and the single-write count.

**Classification:** an automatic page-scope stamp keeps the previous `source`, `imported`, `mergeState`
and `renderTreeVersion` (`stampStoryboardRendering`). A manual rendering stays manual, and an AI or
legacy rendering is not promoted to manual.

## Cases

| Case | Asserted behavior |
|---|---|
| Text mirror, no-op, restore | A text edit adds one Sectioning and one rendering version. The edited section's HTML carries the new text, with its other fields unchanged. The sibling section entry and the classification are byte-identical. Nothing is flagged, and the other page's history, evidence and media are unchanged. Repeating the Save writes +0/+0. Restoring the previous rendering moves only the pointer, shows the old text, and reports exactly `p1_sec001`. |
| Manual rendering and independent text | On a manual rendering, a mirrored edit keeps `source: "manual"` and leaves an independently authored sibling untouched. Editing the sibling, whose visible text no longer equals its old source text, saves the source only (+1/+0). The rendering is byte-identical, and exactly `p1_sec002` is reported. |
| Unsupported fallback, stale and running | A text edit saved together with a role change saves the source only (+1/+0): the rendering is byte-identical and both owners are reported. A stale `baseVersion` and a running pipeline step each return 409, with the page's history, evidence and media unchanged. |
| Catalog cost of a mirrored Save | On a fixture with an unrelated second page, the same text edit is saved through `PUT /storyboard` with `sourceTextMirror` and through `PUT /sectioning`. Each adds +1/+1 versions, keeps earlier history and the other page unchanged, and reads the other page's rendering exactly 6 times, all from the catalog scan (attributed by call stack) and none from Storyboard source capture. The existing page-local bound (`≤ 3`) for a single-write Sectioning Save is kept, with a role-edit stimulus. |
| Failure after the rendering write | A SQLite trigger aborts the `page-sectioning` insert only once this save's mirrored `web-rendering` row exists (the same fault pattern as `storyboard-source-inputs.integration.test.ts`). The Save returns 500. Both pages' full history, selected pointers, evidence and media are unchanged, as are the step runs. The manual classification and the old HTML remain selected. Against the previous handler, the same case returns 200, because no mirrored row is written. |

Six existing cases used a Sectioning text edit as their stimulus: four in the acceptance file (three
through `editBothPages`), one in `storyboard-source-review.test.ts`, and the `sectioning` variant of the
page-local capture bound in `storyboard-source-inputs.integration.test.ts`. That edit was replaced by a role edit in each. The cases' owner,
history, attempt, legacy-observation, restore, reopen, warning, Library and export assertions are
retained. One prompt assertion now names the re-rendered role.

## Commands and results

| Command | Result |
|---|---|
| `vitest run --project api apps/api/src/routes/storyboard-source-sync-acceptance.test.ts` (original handler, new stimuli and cases; an earlier 9-case version of the file, before the failure-after-rendering-write case was added) | exit 1: the 2 mirror cases fail, 7 pass. This run was not repeated on the final 10-case file; an independent review run of the final file against the previous handler reported 3 of 10 failing, consistent with the failure-injection row below. |
| `vitest run --project api` over the acceptance file and `storyboard-source-review.test.ts` (final) | exit 0, 2 files, 15/15 |
| the failure-injection case against the previous handler | exit 1: `expected 200 to be 500` |
| `vitest run --project api` over the other 8 API test files that call `PUT /sectioning` | exit 0 for those 8 files, in the same run as the source-review file before its stimulus change |
| `vitest run --project studio SectioningPageDetail.test.tsx` (unchanged mounted Save test) | exit 0, 8/8 |
| `tsc --noEmit -p apps/api/tsconfig.json` | exit 0 |
| `tsc`, temporary strict config including the two edited test files | acceptance file: 0 errors. `storyboard-source-review.test.ts`: 21 errors, identical to the same check on its unmodified version. |
| `vitest run --project api apps/api/src/routes/storyboard-source-inputs.integration.test.ts` (candidate before this test change) | exit 1: `expected 6 to be less than or equal to 3`, matching CI. The same file at the base: exit 0, 11/11 |
| the same file, final | exit 0, 13/13 |
| the new Sectioning paired case with the previous handler | exit 1: `expected [ 1, +0 ] to deeply equal [ 1, 1 ]` (the Storyboard paired case passes) |
| the new Sectioning paired case with the handler's source tracking widened to the whole book | exit 1: reads of the other page not from the catalog scan |
| `tsc`, temporary strict config including only `storyboard-source-inputs.integration.test.ts` | 2 errors, identical to the same check on its unmodified version |

## Browser walkthrough (one synthetic run)

One Chromium run (Playwright 1.58.2 from the workspace) against the actual Studio dev server (Vite)
and the actual API (`tsx src/index.ts`) of this candidate. The run used a disposable synthetic book
with no provider running, and no responses were stubbed. Requests leaving the local host were aborted,
as were writes other than the Sectioning save and the preview's read-only math and stylesheet compiles.
None were aborted in the passing run.

- **Fixture:** a reflowable page with two sections whose selected rendering is manual
  (`source: "manual"`, with an earlier AI version). Its HTML shows exactly the source text, and a
  second legacy page is unrelated.
- **Steps, in the UI:**
  1. The Storyboard shows "Words 1.1" (version picker v2).
  2. In Sectioning, the leaf is clicked, edited to "Edited 1.1" and committed, and the floating Save
     is clicked.
  3. The existing "Save section changes?" confirmation appears and "Save changes" is clicked. The PUT
     returns 200.
  4. The sidebar link opens the Storyboard. The preview shows "Edited 1.1" and no longer "Words 1.1",
     the sibling's "Words 1.2" remains, the version picker reads v3, and the page's sections are
     still marked "Edited manually".
- **Read through the same API after the run:**
  - one new Sectioning and one new rendering version, selected;
  - prior history rows byte-equal;
  - `source: "manual"` retained, and the sibling section entry byte-identical;
  - the other page's history and both page images unchanged;
  - `storyboardSourceDifferences` empty.

  All 18 checks passed.
- **Earlier run:** one earlier run failed only its own safety check, because its allowlist aborted the
  preview stylesheet compile. Its behavior checks passed.
- **Observed limit:** the pre-Save confirmation still lists Storyboard under "May need attention"
  (the client's downstream-stage list). After a mirrored Save, the Storyboard is not reported out of
  sync.

## Not verified or outside this change

- The first owning-suite inventory searched only for template-literal `PUT /sectioning` URLs and
  missed `storyboard-source-inputs.integration.test.ts`, which builds the URL from an `endpoint`
  parameter. CI found its failure; the file is now run and updated as above.

- Studio UI: no Studio code changed. The browser run covers one page, one text leaf, Chromium and a
  development build only. It does not cover a packaged desktop app, Docker or other platforms, and
  it does not exercise fallback (structural or role) edits, which remain API-tested only.
- Fixed-layout pages, activity sections and real books were not exercised beyond the mirror's
  refusals. Full `pnpm test` was not run.
