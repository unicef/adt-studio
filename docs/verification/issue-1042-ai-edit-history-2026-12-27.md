# #1042 — AI-edit publication appends Sectioning history only on change: evidence and limits (2026-12-27)

Local evidence for [#1042](https://github.com/unicef/adt-studio/issues/1042), the D4 follow-up of
[SPEC-0002](../specs/SPEC-0002-manual-edit-preservation.md#approval-and-follow-up--2026-11-01)
("identical AI-edit page-sectioning versions"). This records one bounded fix and its regression
suite. It does not close SPEC-0002, change its lifecycle or close the issue.

- **Base:** `develop` at `7f953423b`.
- **Changed:** `apps/api/src/routes/pages.ts` (+5/−2, `saveStoryboardNode` only) and a new test
  file `apps/api/src/routes/ai-edit-publication-history.test.ts`. No UI, type, storage or prompt
  change.

## Defect

The queued `POST /books/:label/pages/:pageId/sections/:sectionIndex/ai-edit` publication stamps the
owning page's Sectioning as manual when the edit changes the rendering (`renderingChanged`). The
Sectioning no-op guard in `saveStoryboardNode` required `!renderingChanged`, so once the page was
already manual, every further changed AI edit appended a Sectioning version identical in tree and
authorship to the selected one. Unchanged AI output and the first stamp were already correct.

## Change

The Sectioning save is a no-op (selected version kept) when the sections are equal and either the
rendering is unchanged or the stamped `source` equals the prior `source`. `renderingChanged` is set
only by the AI-edit route, so every other save path is unaffected. A page marked `ai`, or with no
authorship recorded, still receives exactly one manual-stamped version.

## Harness

The suite drives the real queued route: book writer middleware, page routes, the real task service
and event bus, the real page edit service and storage. Only the model factory is replaced. Each case
awaits the queued job's own `task-complete` or `task-error` event and asserts its result, not just
the submission response. Downstream state is read through the real outputs route
(`GET /books/:label/outputs`), whose freshness comes from current input signatures. The fixture
seeds French translations recorded against their current signatures (`outputEvidence`), the
`catalog-translation` completion row, and an accessibility assessment. Section retirement is spied
by delegating to the real implementation.

## Acceptance → evidence

| Acceptance | Test case | Asserted |
|---|---|---|
| Unchanged AI output appends nothing | unchanged AI output | Sectioning and rendering: selected pointer and every version unchanged; authorship `ai`; Storyboard step rows; catalog; both translations still current; translation history, step row and assessment unchanged |
| Changed output on an AI-owned page makes the owner manual | changed AI output on an AI-owned page | Exactly one new Sectioning version, same tree, `source: "manual"`, selected; new manual rendering version selected with the edited HTML; prior versions intact |
| No duplicate Sectioning when the page is already manual | already-manual page; repeatedly edited page | Sectioning selected pointer and versions unchanged; rendering gains exactly one selected version |
| Downstream freshness after a changed edit | changed cases above | Translation history unchanged and step still `done`; the edited text's translation is kept but reported `current: false, updateNeeded: true`; the neighbouring translation is unchanged and current; the assessment is invalidated by a new empty version, with its earlier version retained |
| Failure before publication | model failure | Both histories, selected rows and all downstream state unchanged |
| Publication gate after asynchronous preparation | source change during model work | A Sectioning write made while the model runs (outside the writer) causes a refusal; only that external version exists; downstream state unchanged |
| Transaction rollback | refused rendering save | A new blank content ID is refused after the manual stamp and the assessment invalidation were written inside the publication; both histories, selected rows, translations and the assessment are as before |
| No invalid retirement | all success cases | Retirement never receives section IDs; the spy is shown to be reached |

## Results

| Check | Exit | Result |
|---|---|---|
| New suite, candidate | 0 | 7/7 passed |
| New suite, base `pages.ts` restored | 1 | 5/7: only the two already-manual cases fail (Sectioning selected 3, expected 2) |
| `catalog-freshness.test.ts` | 0 | 42/42 |
| `pnpm typecheck` | 0 | |
| Strict no-emit compile of the new test | 0 | |

Mutations of `pages.ts`, run one at a time and restored by hash each time, against the final
test file:

| Mutation | Caught by |
|---|---|
| Revert the fix | both already-manual cases |
| Always treat the rendering as changed | unchanged output |
| Never treat it as changed | AI-owned stamp; repeated edit |
| Remove the publication transaction | rollback |
| Remove both publication source guards | source change during model work |
| Skip the assessment invalidation | all three changed cases |
| Invalidate the assessment outside the publication transaction | unchanged output; rollback (downstream assertion) |
| Remove only the in-transaction version recheck | not caught: the check before publication rejects the same change |
| Skip catalog reconciliation in the save | not caught: translation freshness here is derived on read from the selected content |

A combined run of ten neighbouring API suites, using an earlier revision of the new test, passed
365/374. The nine failures were in
`storyboard-stage-operation.integration.test.ts` (8, waiting on run states or the fixed renderer)
and `storyboard-source-review.test.ts` (1, a request expected to return 200 returned 409). Both
files passed 44/44 in isolation, against both the candidate and the base. The cause of those
combined-run failures, including the 409, has not been established.

## Limits

- Narrow, targeted evidence only: no full repository test run, no desktop, browser or packaged-book
  check (no UI change), and no real model call.
- The fixture is a single reflowable page with one section and two text nodes. Other downstream
  outputs (speech, captions, image translation, packaging) are not exercised here.
- The route's synchronous fallback (no task service) does not publish and is untouched.
- History compaction and unrelated Sectioning cleanup are out of scope, as SPEC-0002 requires.
