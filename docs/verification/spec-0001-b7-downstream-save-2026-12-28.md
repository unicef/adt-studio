# SPEC-0001 B7 — free Storyboard Save downstream acceptance (2026-12-28)

Base: develop `b9229ae39`. Scope: one synthetic acceptance slice for the
[#1205 amendment](../specs/SPEC-0001-per-section-staleness.md#1205-storyboard-amendment)
B7 row and the A6 ledger row for [#131](https://github.com/unicef/adt-studio/issues/131):
"Save starts no generation. Existing needs-update markers and each stage's own update
action are the offer." No production code changed; no UI added.

## Behavior asserted

A free Storyboard editor text Save changes the text of one catalog leaf; the image keeps
its ID. The request is the editor's ordinary paired payload for a text-leaf edit, as
built by `sectioningSaveFromRendering` in Studio when no re-render is needed:
`PUT /books/:label/pages/:pageId/storyboard` with the back-propagated `sectioning`
(the leaf edited by the same `editLeafText` tree operation), `renderingInSync: true`,
`baseVersion`, `renderingBaseVersion` and the edited `rendering`. Both persisted source
nodes then read "Hello again" for the leaf; the neighbouring leaf is unchanged.

| Owner | Before Save | After Save |
|---|---|---|
| French translation of the edited leaf (AI) | current | Out of sync: `usable: true, current: false, missing: false, protected: false, updateNeeded: true`; text retained |
| French translation of the neighboring leaf | current | unchanged read-model row |
| Caption of the unchanged image ID | current | unchanged read-model row |
| French translation of that caption | current | unchanged read-model row |

- `GET /books/:label/outputs`: `summaries.stages.translate.updates` 0 → 1, `missing` 0 → 0;
  captions stage summary identical; section summary differs only by `updates + 1`
  (the section's pre-existing Missing rows, from outputs the fixture never seeded, keep
  the same count and are not relabelled).
- `GET /books/:label/outputs/summary`: translate `updates: 1`; captions and
  `missingStages` unchanged.
- Explicit offer: `selectedForGeneration`, the selector the existing Translate generator
  (`translateCatalog`) applies, picks exactly the edited leaf's identity from the API read
  model when given a `{ kinds: ["translation"], languages: ["fr"] }` selection. With
  `{ kinds: ["caption"] }` it picks nothing. Before Save both are empty. These selections
  are test inputs to that selector, not necessarily the scope the Studio stage action
  sends (a whole-stage run may leave the selection unset).
- Retention: all `image-captioning` and `text-catalog-translation` versions are
  byte-identical; the previous `page-sectioning` and `web-rendering` versions remain and
  exactly one of each is added; the image asset bytes are unchanged. Step-run rows
  (the fixture's only attempts are Captions and Translate) are unchanged, with none
  queued or running. The fixture has no source-generator (glossary/quiz/TOC) attempts,
  which this path may reset; that scope is not asserted.
- Zero work: the LLM client factory, global `fetch` and the page routes' `TaskService.submitTask`
  are throwing spies and are never called.
- Stability: a repeated `GET /outputs` and a freshly constructed route set over the same
  book (reopen) return identical projections and stage summary.

Missing is not used as Out of sync: no output in this fixture is Missing because of the
Save. A new image identity (Missing caption) is not exercised in this slice.

## Commands and results

Node 24.13.0, pnpm 10.32.1 (`pnpm install --offline --frozen-lockfile`), packages built
with `tsc --build` for the API's referenced packages.

| Command | Result |
|---|---|
| `vitest run --project api apps/api/src/routes/catalog-freshness.test.ts -t "AC-2/15 persists only the affected"` (existing fixture, run first) | 2 passed, 40 skipped; exit 0 |
| `vitest run --project api apps/api/src/routes/b7-downstream-save.acceptance.test.ts` (×2, final bytes) | 1 passed; exit 0 |
| `tsc -p <temporary tsconfig extending apps/api/tsconfig.json, files = new test, types = node, noEmit>` | exit 0, no diagnostics (test files are excluded from `tsc --build`). The same check over `catalog-freshness.test.ts` reports pre-existing diagnostics, unchanged here. |

Regression guard on the final test bytes, applied in a temporary worktree and reverted
(production bytes verified by SHA-256 afterwards): `deriveOutputStatus` returning
`updateNeeded: false` (`packages/pipeline/src/output-freshness.ts`) fails the test because
the edited translation is no longer marked for update; the unmutated and restored runs pass.

An earlier revision of this test, which sent a rendering-only Save, also failed when the
Save cleared the `catalog-translation`/`image-captioning` step runs and when it wrote an
empty caption version for the same image ID (`saveStoryboardNode` in
`apps/api/src/routes/pages.ts`). Those two mutations were not rerun against the final
paired-payload test.

Against that earlier revision, a mutation making the Save clear `image-captioning`
through `clearCaptionData` was a no-op: `clearNodesByType` refuses catalog output nodes
in `packages/storage/src/book-storage.ts`, so the test correctly stayed green.

## Limits

- Synthetic one-page book only; no existing or field book, browser or Studio UI run. The
  paired sectioning is built in the test with the same tree operation; the Studio helper
  itself (DOM-based) is not executed.
- The editor's other text-save form, the `sourceTextMirror` command, and saves that need
  a re-render (`renderingInSync: false`) are not exercised.
- The Translate stage was not executed; eligibility is shown with its shared selector,
  not with a stage run. The new test does not cover Speech (audio/preparation/timestamps
  freshness), Easy Read context expansion, manual/protected translations (covered by
  `catalog-freshness.test.ts`), glossary or quiz owners, a same-ID pixel replacement, or new-image Missing captions.
- The zero-call spies cover the LLM client factory, global `fetch` and the page routes'
  `TaskService`; no mutation shows them firing. A provider invoked without those seams
  would not be caught; code inspection finds none on this route.
- Broader affected downstream/group integration (later B7) and B6 generator reuse remain
  deferred under SPEC-0001 A6.
