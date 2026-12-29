# #1206 — Fixed-layout Storyboard surfaces follow the positioned render owner (2026-12-27)

Bounded F1 slice of [#1206](https://github.com/unicef/adt-studio/issues/1206). It links to #1206 and does
**not** close it.

- **Base:** reconciled onto `develop` at `beac008157ed6996e2b3146f67ac28ee39cd31de` after #1492 merged.
  The F1 executable patch and all reviewed source/test hashes are unchanged. Reconciliation checks pass: 166 F1/guard tests, 15 runtime dock tests, workspace and runtime typechecks. Earlier browser and mutation evidence was not rerun; the added base change touches only runtime dock labels and their tests.
- **Product decisions applied:**
  - P1: on fixed pages, semantic editing stays in Sectioning. Storyboard explains this and links to it.
  - P2: structural actions on a positioned owner are disabled with a reason. Whole-page exclusion is deferred.

## Contract

On a modern fixed-layout book, the render owner is the positioned `fixed-layout-sectioning` tree
(SPEC-0003). Reading order, the catalog, preview and export already use it through
`getRenderSectioningSelection`. This slice makes the Storyboard surfaces use it as well:

- **API.** It is additive and read-only.
  - `GET /books/:label/pages` adds `renderOwners`.
  - `GET /books/:label/pages/:id` adds `renderTree`.
  - Both are typed Zod schemas in `@adt/types` (`page-render-owners.ts`).
  - The list does **one** bounded read of the current `fixed-layout-sectioning` rows. The detail reads one row.
  - Selection matches `getRenderSectioningSelection`:
    - a missing row, SQL NULL or JSON `null` gives `null` (the page renders from semantic);
    - unparseable or invalid JSON gives `{ status: "unreadable" }`, with no owners and **no** semantic fallback;
    - legacy books keep `null`, because their positioned tree lives in `page-sectioning`.
  - `sections`, `sectionCount` and `prunedSections` are unchanged for Sectioning.
- **Storyboard** (`lib/render-owners.ts` selects the owner):
  - **Sidebar, comment locations and stable-ID navigation** use the positioned owners. Semantic indexes and
    ID coincidences are never compared across the two trees.
  - **Semantic `?sectionId` on a fixed page** shows a fixed-specific status with links to Sectioning and to
    the fixed page, not the comment-missing message.
  - **The editor** resolves the owner by `sectionId`. Its rendered entry, the pruned banner and inline save
    handlers use that owner. A positioned save writes rendering only and never maps HTML back onto the
    semantic tree.
  - **The CONTENT panel** shows the explanation and link (`FixedLayoutContentPanel`,
    `FixedLayoutSectioningNote`) instead of the semantic tree editor.
  - **The overview** gets a `surface` prop. Only the Storyboard mount lists owners: previews load by owner
    ID, and merge, split, duplicate, delete and exclude are disabled with a reason. The Sectioning mount
    stays semantic.
- **Sectioning** shows a persistent note on fixed pages (`FixedLayoutBoundaryNote`). Edits are kept but
  don't change the fixed page, Preview or export, and re-running Storyboard won't apply them. A re-run is
  not offered as the cure.

#1492's dirty guard, stale-ID handling, overview/parent reset and fixed affected-owner naming are unchanged.

## Tests (focused; no full suite)

| File | Cases | What they assert |
|---|---|---|
| `apps/api/src/routes/page-render-owners.test.ts` (new) | 6 | Real fixed stage run; screenshots stubbed. It asserts: <ul><li>distinct IDs (`pg001_sec002/003` against owner `pg001_sec001`) and the collision page (`pg002_sec001`);</li><li>owners equal the preview `pages.json`, and semantic rows are unchanged;</li><li>semantic reorder and prune leave the owners unchanged;</li><li>a JSON-null row falls back to semantic, a legacy book gives `null`, and an unreadable row has no owners;</li><li>list and detail GETs write no versions, and the list reads only the current positioned rows.</li></ul> |
| `StoryboardIndex.fixed-surfaces.test.tsx` (new) | 1 | Sidebar row count equals the positioned owners; reflowable pages are unchanged. |
| `StoryboardView.fixed-surfaces.test.tsx` (new) | 9 | <ul><li>`?sectionId=<owner>` opens it.</li><li>A semantic ID shows the honest status and links, not the comment message or "No rendered content".</li><li>The collision ID opens the whole page.</li><li>An unreadable tree shows a status.</li><li>The CONTENT panel link targets Sectioning.</li></ul> |
| `SectioningOverview.fixed-surfaces.test.tsx` (new) | 3 | <ul><li>The Storyboard surface lists owners, and their previews use owner IDs.</li><li>Actions are disabled with the reason.</li><li>The Sectioning surface stays semantic.</li></ul> |
| `StoryboardSectionDetail.test.tsx` (+5 `#1206`) | 5 | <ul><li>The preview follows the owner even when semantic sections are reordered, and the explanation is shown.</li><li>The pruned banner follows the owner and offers no Restore.</li><li>An inline edit saves rendering only; source, pairing and history are preserved.</li><li>A positioned element delete is rendering-only.</li><li>B1: on a positioned owner, the header prune/restore toggle is disabled with the reason, and the toolbar offers no prune or text-role action; Delete stays.</li></ul> |

## Commands and results (final candidate)

Run with Node 22.23.2 and pnpm 10.32.1, after `pnpm install --offline --frozen-lockfile` (exit 0).

| Command | Result |
|---|---|
| `vitest run` on the 4 new test files | exit 0, 19/19 |
| `vitest run --project studio StoryboardSectionDetail.test.tsx` | exit 0, 115/115 (after B1; 114/114 before it) |
| API neighbours: `pages.test.ts`, `page-render-owners`, `storyboard-source-sync-acceptance`, `rendered-ownership.integration` | exit 0, 4 files, 223 passed |
| Studio neighbours: Sectioning, dashboard, feedback, owner links, overview preservation, SectionEditPanel | exit 0, 16 files, 147 passed |
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0: 0 errors, 2 warnings in untouched files |
| `pnpm --filter @adt/studio extract`, then `lingui compile --strict` | exit 0. 11 new messages, translated in all six locales; no missing translations. |

**B1 (from the independent review): positioned owners no longer offer silent no-op controls.**

On a positioned owner:
- **Header prune/restore toggle:** disabled. Its title is the existing translated fixed-layout reason, so no
  new message was added and the catalogs are byte-identical.
- **Element toolbar:** it no longer receives `onTogglePrune` or `onChangeTextType`, so Prune element and the
  text-role picker aren't shown.
- **Unchanged:** Delete element and other rendering edits, and their draft, save and discard flows.

Evidence:

| Check | Result |
|---|---|
| New mounted test `#1206 B1` (unpruned and pruned owner; real header button and real toolbar props) | Failed before the fix: exit 1, an enabled "Prune section from flow" button. After the fix: `StoryboardSectionDetail.test.tsx` 115/115. |
| Mutants | 3 of 3 killed: header enabled, toolbar prune offered, toolbar role offered |
| Chromium and WebKit, real controls on a fresh fixture | 11/11 each: <ul><li>the header toggle is disabled with the reason, and clicking it makes no draft;</li><li>no Prune element and no role picker;</li><li>Delete element still makes a draft, and Discard restores the page;</li><li>no writes; database unchanged.</li></ul> |
| Same Chromium check, B1 hunks reverted in place | 7/11, exit 1: the enabled header toggle, Prune element and the role picker are all back |

After the fix, `pnpm typecheck` and `pnpm lint` exit 0, and extraction adds no messages.

**Strict compile of the test files.** `pnpm typecheck` excludes `*.test.ts(x)`, so the test files were
compiled with `tsc -p` against temporary configs. Each config extends the app's own `tsconfig.json`
(`strict: true`) with `noEmit`, and only the listed test files plus their imports are included.

| Files compiled | First run | Fix | Final |
|---|---|---|---|
| `page-render-owners.test.ts` | exit 2, TS2322: the fixture's `kind: "paragraph"` was widened to `string` | `as const` on that literal | exit 0. The include names only this file, so an exit 0 means it was compiled; no file list was saved. |
| The 3 new Studio test files | — | — | exit 0 |
| The 3 new Studio test files plus `StoryboardSectionDetail.test.tsx` | exit 2, 38 errors | Removed the invalid `exact` option from `getByRole` in the two new `#1206` cases | exit 2, 36 errors |

This compile was re-run after B1 and gave the same result. The 36 errors that remain are exactly the errors the unmodified base copy of `StoryboardSectionDetail.test.tsx`
produces when compiled the same way (same file, codes and messages; line offsets differ). They predate this
slice and are left alone. After the fixes, the 4 new files plus `StoryboardSectionDetail.test.tsx` passed
133/133 (exit 0), and `pnpm lint` exited 0.

**Narrow mutants: 7 of 7 killed (plus 3 of 3 for B1, above).** Each file was restored and its hash checked.

1. Unreadable falls back to semantic.
2. The list drops owners.
3. The sidebar uses semantic rows.
4. The semantic-write gate is removed.
5. The editor maps by index.
6. The overview ignores the surface.
7. The Sectioning explanation is removed.

## Real browser run (Chromium and WebKit, Playwright 1.58.2)

**Setup.** A synthetic two-page fixed book (the #1206 fixed audit fixture) ran through the real fixed
renderer. It made no paid or LLM calls and used temporary storage only.

**Both engines passed:**

- **Sidebar:** two rows, one per positioned owner.
- **Editor:** the preview is the owner, and there is no "No rendered content".
- **CONTENT panel:** shows the explanation; structural actions are `aria-disabled` and show the reason; the
  link opens Sectioning.
- **Sectioning:** shows the persistent note, has no re-run cure, and semantic editing still works.
- **Navigation:**
  - a semantic ID gets the honest status and link;
  - the collision page shows the whole positioned page.
- **Overview:** lists owners only, and their previews return HTTP 200.
- **Navigation side effects:** no writes and no page errors.
- **Database:** the dump was byte-identical before and after the browser session.

**Semantic save.** It went through `PUT /pages/pg001/sectioning` ("sea" → "ocean").

- Versions: `page-sectioning` 1→2, fixed tree +0, rendering +0, no source warning.
- An identical resave added +0.
- After the save, both engines show the fixed page unchanged, the note persisting and Sectioning showing "ocean".

**Export.** `POST /package-adt` completed. `pages.json` is byte-identical to the audit export, with the same
positioned IDs, and the exported HTML contains no "ocean".

**Limits:**

- The semantic save was made through the API, not a UI click.
- Export HTML hashes differ from the audit's export. The positioned IDs and text match.
- Desktop/Electron, screen readers and a full app restart were not exercised.

## Real browser run: unsaved draft on a fixed page (Chromium and WebKit)

**Setup.** One fresh synthetic book per engine, run through the real fixed renderer.

**The draft.** A real Storyboard edit: select a positioned element in the preview, then
**Delete element**. An inline text edit can't be used, because on fixed pages it is dropped before any
draft exists (the out-of-scope bug below).

**Two leave paths:**
- The **unsaved-changes dialog** from #1492, reached through the new link to Sectioning in the fixed
  CONTENT panel.
- The **Storyboard sidebar**, which uses its own native `window.confirm`.

**Both engines passed 19/19:**

| Step | Observed |
|---|---|
| Stay | Still on pg001 with the draft. No later navigation, no writes. |
| Save & leave, save fails | The 500 is injected by the browser driver for that one PUT. One PUT was sent without a semantic tree, the dialog stays open and there is no navigation. After Stay the draft is still pending, and the database is unchanged. |
| Save & leave, save succeeds | One PUT to `/pages/pg001/storyboard` with a rendering-only body (`rendering`, `baseVersion`, `renderingBaseVersion`), then Sectioning pg001 opens. pg001 versions: rendering +1, semantic +0, fixed tree +0. pg002 is unchanged. The saved fixed page no longer shows the deleted element. |
| Discard & leave | Sectioning pg001 opens. No writes, versions unchanged, and the fixed page still shows its saved text. |
| Sidebar, confirm dismissed | Still pg001 with the draft, no writes. |
| Sidebar, confirm accepted | pg002 opens, nothing written. |
| Whole run | No page errors. |

Both engines ended in the same database state (identical dumps).

**Not counted as writes:** the preview's `convert-math` and `tailwind_output.css` POSTs. Both are stateless
and keep only an in-memory cache.

**Limits:**
- **Sidebar confirm.** The sidebar's confirm has no Save option (`StageSidebar.tsx`, `StoryboardSidebarBridge`).
  That is pre-existing behavior, not changed here.
- **Owner-link change on the same page.** The guard's in-place Discard for this case could not be reached
  on a fixed page. A fixed page has one owner, and #1492 names fixed owners without linking them.
- **Prune element** produced no draft in this run. The cause was the semantic-write gate: on a
  positioned owner `setPendingSectioning` drops every semantic draft, so prune did nothing whatever the
  element's ID was. The transient `_el#` ID was not the cause. Since B1 (above), the control is no longer
  offered on positioned owners.
- **Page thumbnails** returned 500: the API was started with a temporary HOME that has no Playwright
  browser installed. They aren't part of the checks.

## Residuals (source-backed, out of this slice)

- **Legacy fixed books** keep `renderOwners: null`. Their positioned tree is `page-sectioning`, so they
  behave as before; their render tree is the one Sectioning edits.
- **Index-based endpoints.** AI image, layout mirror and activity requests still pass the section index.
  A fixed page has one owner at index 0, so the behaviour is unchanged, but ownership there is still by
  index.
- **AI edit on a fixed page is offered but refused.** The input still appears whenever the section has
  rendered HTML. In the app, which mounts a TaskService, the task's snapshot calls `loadEditableRendering`
  (`pages.ts`). For any page with a valid positioned tree that returns `null`, so the task fails with 409
  "Section ownership is ambiguous". It fails before `aiEditSection` runs: no model call, nothing written.
  This predates F1 and is out of scope.
- **Inline positioned text edit drop.** An inline text edit on a positioned element is dropped. The
  validation probe reproduced it in Chromium: clicking selects the inner text run, which gets a transient
  `_el#` ID; `reconstructHtmlWithEdit` can't find that ID in the stored HTML, and the console logs
  `[adt] Text edit dropped for data-id=_el1` (`BookPreviewFrame.tsx`). Out of scope, not fixed, reported to
  the ledger.
- **Not covered:** the malformed/unmappable HTML notice (AC-1), a full app restart (AC-3), reflowable UI
  breadth, and switching strategy.
- **Possible split if review budget requires:** F1a API projection, F1b sidebar, navigation and editor,
  F1c Storyboard overview.
