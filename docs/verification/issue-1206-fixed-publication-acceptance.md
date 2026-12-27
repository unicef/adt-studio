# #1206 — Fixed-layout publication ownership and semantic-save preservation: route acceptance (2026-12-27)

Bounded acceptance evidence for part of [#1206](https://github.com/unicef/adt-studio/issues/1206).
It adds one API test file and changes no application code. It does **not** close #1206, and it
makes no claim about the fixed-layout Storyboard UI. That UI is still open (see the last section).

- **Base:** `develop` at `3a200ccf9`.
- **Added:** `apps/api/src/routes/storyboard-fixed-publication-acceptance.test.ts` (3 cases) and this note.

## Identity contract under test

On a fixed-layout book, a page's published output is owned by its **positioned** tree
(`fixed-layout-sectioning`, one `<page>_sec001` section whose leaves are positioned text IDs). It is
not owned by the semantic `page-sectioning` tree. Rendering, reading order, preview and packaging all
take that owner from `getRenderSectioningSelection`. Semantic saves version Sectioning only.

The fixture deliberately keeps the two trees apart:

- `pg001`'s semantic sections are `pg001_sec002` and `pg001_sec003`, with leaves `pg001_gpNNN_tx001`.
  No semantic ID, leaf or index lines up with the positioned owner `pg001_sec001` (leaves `pg001_p001`–`p003`).
- `pg002` is the **collision control**: its semantic tree has a `pg002_sec001` that shares the
  positioned owner's ID, followed by `pg002_sec002`.

No test locates a section by guessed index. Every owner, version and data-id is asserted exactly.

## What the tests exercise

The suite uses the actual Hono routes (`stages`, `pages`, `adt-preview`, `package`) and book storage.
A real Storyboard stage run goes through the stage service and uses the deterministic fixed-layout
renderer, with no LLM or provider. Only the screenshot renderer is stubbed. No network, credentials or
real books are used. Packaging runs against a temporary copy of the prebuilt `assets/adt` runtime
bundles. The source tree's digest is checked unchanged after the suite.

| Case | Observed through | Asserted behavior |
|---|---|---|
| Output ownership | `POST /stages/run`, storage, `GET /adt-preview`, `POST /package-adt` | After one real Storyboard run, each page has exactly one positioned tree and one rendering, both v1. The rendering records `renderTreeVersion: 1`, owner `<page>_sec001` at index 0 and the tree's leaves as data-ids, and the selection node is `fixed-layout-sectioning`. `pg001`'s output contains no semantic ID. Reading order is exactly `pg001_sec001`, `pg002_sec001`. Preview serves exactly those two owners, including `pg001_p003` text, and returns 404 for `pg001_sec002`, `pg001_sec003` and `pg002_sec002`. The package reports no changed pages, lists exactly the two owners, contains exactly their two page files, and `pg001`'s data-ids are `pg001_p001`–`p003`. |
| Semantic-save preservation | `PUT /pages/:id/storyboard` (text, prune), `PUT /pages/:id/sectioning` (role), `POST /versions/page-sectioning/:id/restore`, `POST /stages/run` | The semantic text save, the role save, the prune of `pg001_sec003` and the prune of the colliding `pg002_sec001` each add exactly one Sectioning version: `pg001` (text, then prune) and `pg002` (role, then prune) each end at versions 1–3 with v3 selected. Neither page's positioned tree, rendering, positioned text or image filtering gains a version or moves its selection. No source change is reported. Preview still serves both owners, and the package is byte-identical to the one built before the saves. Identical Sectioning and Storyboard saves add +0. A Storyboard rerun leaves both pages’ four asserted render/input nodes and pg001 Sectioning unchanged. Restoring `pg001` Sectioning to v1 and back to v3 moves only the selection. |
| Positioned change and rerun | storage write of `positioned-text`, `GET /step-status`, `POST /package-adt`, `POST /stages/run` | Changing `pg002`'s positioned text reports `storyboard` and package `changedPages: ["pg002"]`. The actual rerun produces `pg002` positioned tree v2 and rendering v2 (both selected), with `renderTreeVersion: 2`, owner `pg002_sec001` and data-ids `pg002_p001`, `p002`. `pg001`'s pair and both pages' Sectioning are unchanged. The flag clears, and the package carries the new text with the same two owners. |

## Commands and results (final candidate)

| Command | Result |
|---|---|
| `vitest run --maxWorkers=2 apps/api/src/routes/storyboard-fixed-publication-acceptance.test.ts` | exit 0, 3/3 passed (also 3/3 after the mutation runs) |
| `vitest run --maxWorkers=2 apps/api/src/routes/storyboard-source-sync-acceptance.test.ts apps/api/src/routes/rendered-ownership.integration.test.ts apps/api/src/routes/storyboard-stage-operation.integration.test.ts` | exit 0, 3 files, 101/101 passed |
| `tsc -p <temporary config extending apps/api/tsconfig.json, including only the new test, noEmit>` | exit 0. `strict: true` is inherited, and `--listFiles` confirms the file was included. `apps/api` excludes `*.test.ts` from `tsc --build`. The first attempt failed with TS2345 because the fixture's extracted page was missing `positionedText`. The fixture was corrected, not cast. |
| `tsc --build` (the body of `pnpm typecheck`) | exit 0 |
| `git diff --check` | exit 0 |

**Mutation checks.** Each was applied to one location in the built `packages/pipeline/dist`, then the
whole file was run and the change restored. Each restored file's SHA-256 was verified equal to its
pre-mutation value.

- **Selection prefers the semantic tree** (`render-sectioning.js`): 3/3 fail.
  - `expected 'page-sectioning' to be 'fixed-layout-sectioning'`.
  - Preview after the prunes is empty.
  - The positioned change is not reported.
- **Reading order reads the semantic tree** (`reading-order.js`): 3/3 fail.
  - Reading order keeps only the coincidental `pg002_sec001`.
  - Preview after the prunes is empty.
  - The package after the rerun lists one owner.
- **Prune filter also honors a semantic section with the owner's ID** (`reading-order.js`): 1 fails,
  2 pass. Only the collision-control check fails: after the semantic prune of `pg002_sec001`, preview
  lists one owner instead of two. This ownership filter is caught only by the collision control.

## What is not verified

- **Studio UI:** no claims are made. Sidebar, overview, editor and banners are not exercised.
- **Positioned edits through a route:** the positioned change is written through storage, because no
  route edits positioned text.
- **Step status:** these tests do not assert the reset after semantic saves with `renderingInSync: false`. Current routes clear Storyboard step runs; a subsequent rerun can restore completion without applying the semantic edit to positioned output. Version preservation does not imply unchanged execution status.
- **Preview styling:** the temporary assets copy lacks the runtime source directory used for additional preview CSS inputs. CSS fidelity is not asserted.
- **Screenshots** are stubbed. **Runtime bundles** are prebuilt, so packaging does not rebuild them.
- Strategy switches between semantic and fixed layout, mixed books, and malformed rendered HTML are
  not covered.
- **Full `pnpm test`** was not run, and neither were broad owning suites beyond the three files above.

## Outside this slice (remaining #1206 scope)

- The fixed-layout Storyboard sidebar, overview and editor list semantic sections and resolve rendered
  entries by index. This produces false "No rendered content" rows, unavailable comment targets and
  404 overview previews. The approved follow-up uses positioned owners in Storyboard and moves semantic editing to Sectioning, with an explanation and link; this slice does not implement that UI.
- When a semantic edit cannot change positioned output, nothing explains this. A prune on a page
  whose semantic ID collides with the owner shows a misleading "pruned from flow" banner. The approved follow-up disables unsupported positioned structural actions with an explanation; whole-page exclusion is deferred. Neither change is implemented here.
- An inline edit of positioned text in the editor was observed being dropped (console:
  "Text edit dropped"). It is not investigated here.
