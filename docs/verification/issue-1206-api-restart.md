# #1206 — Storyboard source divergence across a real API process restart (2026-12-29)

Bounded acceptance evidence for the restart part of [#1206](https://github.com/unicef/adt-studio/issues/1206) acceptance criterion 3 ("Revisit/restart/legacy loading retain the right notices"). It changes no application code. Related #1206; this note covers only the restart clause, not the whole issue.

- **Base:** `develop` at `f8cc74021`.
- **Scope:** a restart of the **API server process** only. The Studio dev server stays up. This is not a full desktop-app, Electron, installer or platform restart, and makes no release claim.

## Why this was needed
The existing restart-adjacent evidence reopens book storage inside one process, reloads the browser, or spawns storage, writer, CLI and bundle subprocesses. None of it stops the API server process and starts a new one on the same book directory.

## Setup
- **Book:** a synthetic older reflowable book, the same shape as the fixture in `storyboard-source-sync-acceptance.test.ts`.
  - Two pages, each with two sections and one text leaf per section.
  - Saved Sectioning and HTML (v1 each), and no recorded source evidence.
  - The configured model points at a local provider that is not running, so any generation would fail visibly. No external provider calls, credentials or real books were used.
- **API:** started from the built `apps/api/dist/index.js` with `PORT`, `BOOKS_DIR`, `PROMPTS_DIR` and `CONFIG_PATH` pointing at a temporary root. Each process was stopped with SIGTERM after checking its PID, command, working directory, listener and parent.
- **Studio:** the Vite dev server, proxied to the API port and opened in Chromium (Playwright).

## Flow and results
| Step | Observed |
|---|---|
| API process 1 starts | Listening; the Library reports the book `storyboardVerificationPending` (unobserved legacy book) |
| `GET /books/:label`, then `GET /step-status` | No changed source; coverage complete |
| `PUT /pages/p1/sectioning` (text of `p1_sec002`) and `PUT /pages/p2/sectioning` (text of `p2_sec001`), each with `baseVersion` 1 | 200, Sectioning v2 on each page |
| `GET /step-status` | `sourceUpdateStages: ["storyboard"]`; `storyboardSourceDifferences` is exactly `p1/p1_sec002` and `p2/p2_sec001` (reflowable); coverage complete. The Library reports `storyboardNeedsReview` |
| Studio Storyboard page | The "Sections with changed source" list has links with accessible names "Page 1, section 2" and "Page 2, section 1", linking by `sectionId`; no page script errors |
| API process 1 stopped | Port closed; direct requests are refused |
| Studio while the API is down, page opened in a fresh browser session | Every proxied API request returns 502. On that fresh load the page stays on "Loading pages…", with no source notice, no stale clean state and no write request |
| Persisted state while no process runs | Sectioning +1 on each page; rendering and image classification unchanged |
| API process 2 (new PID, same book directory): **first** request `GET /step-status` | Same exact owners, stage flag and coverage. A Library listing after that `GET /step-status` reports `storyboardNeedsReview`, before any book GET (`step-status` itself reads the book) |
| Process 2 page reads | Edited texts; Sectioning v2, rendering v1 on both pages |
| Studio, the same page against process 2 | Notice text and owner links identical to process 1 |
| Persisted state after process 2 | SQLite node-state dump byte-identical to process 1: every node's version list, selected version and data hash for every page; this does not compare the entire book filesystem |

Process 2 served only read requests from the flow and the page. The page's two `POST /adt-preview/convert-math` calls return converted HTML and write nothing. No version was added, and no generation was attempted (no task, provider call or LLM cache). Process 2 created an empty `.section-renders/` thumbnail-cache directory before its renderer failed; this was a filesystem effect outside the SQLite comparison.

## Limits
- This is one synthetic reflowable book. The fixed-layout positioned owners are not part of this run, and their restart behaviour is not claimed here.
- Only the API process was restarted. The desktop app, Electron's utility process, Docker and the installer were not exercised.
- While the API is unreachable, a Storyboard page loaded by reload or navigation shows a loading state rather than an explicit "API unavailable" message. This is truthful (nothing is shown as clean or saved) but not actionable. It is recorded here; no UX change is proposed by this note.
- Review observations, not part of the original run:
  - A Storyboard page that is already open when the API stops keeps its last pages and notice from the query cache (`staleTime` 5 minutes, `apps/studio/src/main.tsx`); the reviewer saw the notice and both links still shown 12 s after the stop.
  - If a Library listing is process 2's first request, it reports `storyboardVerificationPending`, not `storyboardNeedsReview`. This matches the cold-listing limit the in-process reopen case documents in `storyboard-source-sync-acceptance.test.ts`. The original run sent `GET /step-status` first.
- **Harness artefact:** the API ran with an isolated temporary `HOME`, so its screenshot renderer could not find Playwright's browser.
  - Against process 2, the page's two section-thumbnail requests (`GET /pages/p1/sections/{0,1}/screenshot`) returned 500. Process 1 received no thumbnail requests, so there is no before-and-after thumbnail comparison. The environment attribution rests on the error naming the isolated browser-cache location. Thumbnails are derived and unversioned; the SQLite node-state dump is unchanged.
  - The browser recorder reported no failures; closing before the thumbnail responses completed is consistent with the log order, but response timestamps were not captured.
  - Process 1 also answered `GET /publications` with 412, because no publication service is configured.
- This is not a repository test. It was run once as an evidence harness, because a test that starts the full API server process would be a new test pattern in this repository. CI already starts the built server process through `scripts/check-api-bundle-startup.mjs` (not a Vitest test); that script could host a restart check if this needs to be repeatable. No such check is added here.
