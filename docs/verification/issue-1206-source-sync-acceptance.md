# #1206 — Storyboard source-divergence lifecycle and single-save versioning: route acceptance (2026-12-27)

Bounded acceptance evidence for part of [#1206](https://github.com/unicef/adt-studio/issues/1206).
It adds one API test file and changes no application code. It does **not** close #1206.

- **Base:** `develop` at `fb1d64773`.
- **Added:** `apps/api/src/routes/storyboard-source-sync-acceptance.test.ts` (5 cases) and this note.

## What the tests exercise

The suite uses the actual Hono routes (`books`, `pages`, `package`, `stages`), book storage and
writer admission. Its rendering cases also exercise the LLM client, the renderer and page
publication. Only the structured-text provider backend is replaced, by an in-process registry
entry, and screenshots are stubbed. No network, credentials or real books are used.

The page routes are mounted **without a TaskService**, so `POST /re-render` runs inline and returns
its outcome in the response. This is route validation, not the queued workflow the app uses: the app
mounts a TaskService, the request returns a submitted task, and a provider failure fails that task
later.

The fixture is an older book with two pages and two sections each, saved Sectioning and HTML, and
no recorded source evidence.

| Case | Observed through | Asserted behavior |
|---|---|---|
| Legacy observation and attempts | `PUT /pages/:id/sectioning`, `GET /step-status`, `POST /package-adt` | An unobserved legacy book is not reported as changed. A source edit first records the pre-edit observation, then reports exactly the edited pages (`p1`, `p2`) while coverage stays complete. Recording `web-rendering` as error, clearing it, or marking it done neither creates nor clears the report. |
| Owner-scoped clearing | Inline `POST /pages/:id/re-render?sectionIndex=` with section consent | Re-rendering `p2`'s changed owner clears only `p2` (package warning list); `p1` history, pointers, evidence and media are unchanged. Re-rendering one of `p1`'s two changed owners leaves the stage flagged, and `GET /step-status` `storyboardSourceDifferences` names exactly the remaining owner (`p1_sec002`); see [issue-1206-owner-links.md](issue-1206-owner-links.md). Re-rendering the last owner clears the flag. |
| Restore and reopen | `POST /versions/web-rendering/:id/restore` with restore consent; a lock-free copy of the book under a new books root | Selecting the pre-edit rendering reports `p1` again by moving only the selected pointer: no new rendering, source or evidence versions, and media unchanged. A cold Library listing returns `storyboardVerificationPending` without `storyboardNeedsReview` (the existing peek-only limit); after `GET /books/:label` the Library and package report `p1` again. |
| Single-save versioning | `PUT /pages/:id/storyboard` | Server text mirror: +1 Sectioning, +1 rendering, no report. Repeating it, or pairing the selected HTML with the unchanged tree: +0/+0. A paired edit whose HTML carries the new leaf text: +1/+1, no report. Prune and unprune with retained HTML: +1 Sectioning only, no report, coverage complete. `renderingInSync: true` with unchanged HTML: +1 Sectioning, +0 rendering, reported (the stage flag, with the other page unchanged and never flagged). Structural edit with `renderingInSync: false`: +1 Sectioning only, reported. The other page's full history, pointers, evidence and media are unchanged. |
| Unprune without HTML | `PUT /pages/:id/storyboard`, then Studio's unprune request body `{ origin: { kind: "unprune", scope: "section" }, targetSectionId }` on inline `POST /re-render` | After the save, coverage reports the section missing. On this inline path a provider failure returns 500. An identical-tree save with `renderingInSync: false` then writes no version, and only after that failure is it asserted that the section is not reported as a source change. That save stands in for Studio's fallback payload, which Studio sends only when the submission itself is rejected, not when a queued task fails. A successful render then adds one rendering version containing both owners and completes coverage. |

## Commands and results (final candidate)

| Command | Result |
|---|---|
| `vitest run --maxWorkers=2 apps/api/src/routes/storyboard-source-sync-acceptance.test.ts` | exit 0, 5/5 passed |
| `vitest run --maxWorkers=2 packages/pipeline/src/__tests__/storyboard-source-state.test.ts apps/api/src/routes/storyboard-source-review.test.ts` | exit 0, 2 files, 35/35 passed |
| `tsc -p <temporary config extending apps/api/tsconfig.json, including only the new test, noEmit>` | exit 0, 0 errors. `strict: true` is inherited, and `--listFiles` confirms the file was included. `apps/api` excludes `*.test.ts` from `tsc --build`. |
| `tsc --build` (the body of `pnpm typecheck`) | exit 0 |

After those runs, only comments in the test file were corrected; its executable code is unchanged
and was not rerun.

**Mutation checks.** Each was applied to one location, run against only the relevant case, then
restored; the file's SHA-256 was verified equal to its pre-mutation value.

- Targeted publication refreshing every owner (`packages/pipeline/dist/storyboard-source-state.js`):
  the owner-scoped clearing case fails with `expected false to be true`, because the stage was
  reported clean after only one of `p1`'s two changed owners was updated.
- No-op save guard removed (`apps/api/src/routes/pages.ts`): the unprune case fails with
  `expected { sectioning: 1, rendering: +0 } to deeply equal { sectioning: +0, rendering: +0 }`.

Two earlier mutation runs against an earlier layout of this file also detected a removed
paired-save leaf-text check and a removed legacy observation. Their saved logs record only pass/fail
counts, so they are not cited as assertion evidence.

## Earlier runs and what is not verified

- **Earlier candidate layouts timed out.** A nine-file focused/owning run had 5 failures, all
  timeouts: the three cases of this file's then-current layout and one existing case each in
  `storyboard-settings-client.bridge.test.ts` and `storyboard-read-model.test.ts` (4 at 20 s, 1 at
  60 s). A later run of this file alone had one case time out at 20 s. The file was then split into
  smaller cases with no timeout changed. No cause is asserted for these timeouts, and they are not
  claimed to be unrelated to this change.
- **Full `pnpm test`:** one attempt was intentionally interrupted (SIGINT, exit 130) before it
  completed. Before the interruption it had recorded failures in many files, including this one,
  and produced no summary. None of its results are claimed either way.
- **Broad owning suites:** not rerun to completion for the final candidate.
- **`pnpm typecheck` through the package manager:** on the rerun host it resolved to a different
  pnpm major version, which aborted in its dependency-status check (exit 1) before running the
  script. `tsc --build` was run directly instead.
- **Packaging cost:** page identities come from the package route (the only route that returns live
  `storyboard-source-changed` entries), so these cases trigger real bundle builds.
- **The queued app workflow:** task submission and task failure for re-render are not exercised.
  Neither is Studio's rejected-submission fallback.
- **Studio UI:** no claims are made. These are API tests.

## Outside this slice (remaining #1206 scope)

- The Storyboard notice still names no affected pages or sections, and nothing links to them.
  `storyboardSourceWarnings` returns page identities only; the stage status exposes a single flag.
- The fixed-layout editor resolves rendered entries by index while the sidebar lists semantic sections.
  The [fixed-layout reproduction and API acceptance](issue-1206-fixed-publication-acceptance.md) records
  the ownership mismatch. The approved follow-up uses positioned Storyboard owners and keeps semantic
  editing in Sectioning with an explanation/link; that UI change is not implemented by these tests.
- The fixed-layout explanation when a semantic edit cannot change positioned output.
