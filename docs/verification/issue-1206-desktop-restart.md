# #1206: Storyboard source notices across a restart of the unpacked macOS desktop app (2026-12-30)

Bounded evidence for the restart part of #1206 acceptance criterion 3 ("Revisit/restart/legacy loading retain the right notices"), in the actual Electron application. Related #1206; it extends the API-process restart in `issue-1206-api-restart.md` and changes no application code.

- **Artifact:** an unsigned, unpacked macOS arm64 build (`ADT-Studio-Beta.app`, version 0.11.1-beta.1, Electron 41.1.1) built from `develop` at `640d5ea26`, which contains #1521. The repository was later at `8b5d6805a`; the artifact was not rebuilt.
- **Scope:** two launches of that application on one machine, with the same isolated user-data directory. Not an installer, signed or notarized release, update path, Gatekeeper, Windows, Linux or Docker result.

## Setup
- **Book:** the synthetic reflowable book from the API-restart note (two pages, two sections each, saved Sectioning and HTML v1, no recorded source evidence), seeded into `<userData>/books`. No real books, credentials or provider calls.
- **Isolation:** `--user-data-dir=<fresh temp>/userdata` (the app derives its books directory from userData). The app ran under a macOS kernel sandbox profile that denies outbound IP except loopback, all writes under the user's home, reads of private/credential locations and of the original fixture checkout, and execution of provider CLIs and the keychain tool. Environment cleared to `PATH` plus two provider-executable overrides pointing at nonexistent paths. Chromium's own sandbox cannot initialise inside that profile, so the app ran with `--no-sandbox` and `--use-mock-keychain`.
- **UI observation:** Chromium's `--remote-debugging-port` on `127.0.0.1`. The DevTools endpoint reported `Electron/41.1.1`, and its only page target was the main window at `app://adt.studio/`. Through it, the main window was navigated to the Storyboard page, the notice was read from the DOM, and the window was screenshotted.

## Flow and results
| Step | Observed |
|---|---|
| Launch 1 | Main and API utility processes start; the main window opens (onboarding pre-marked complete in the temp userData) |
| Public API on the app's own port: two `PUT /pages/:id/sectioning` (text of `p1_sec002`, `p2_sec001`), `baseVersion` 1 | 200, Sectioning v2 each; `step-status` lists exactly `p1/p1_sec002` and `p2/p2_sec001` (reflowable), Storyboard flagged, coverage complete; Library `storyboardVerificationPending` → `storyboardNeedsReview` |
| Rendered main window, Storyboard page 1 | "Source content changed after some Storyboard output was saved", "Affected sections: 2", links with accessible names "Page 1, section 2" and "Page 2, section 1" carrying `sectionId`; both edited texts in the section list |
| App stopped (SIGTERM to the verified main process) | API utility logs "exited (code=0)"; main and all helpers gone; ports closed |
| Persisted state while nothing runs | Sectioning +1 on each page; rendering and image classification unchanged |
| Launch 2 (new main and API PIDs, new API port, same userData) | Renderer's first API request is `GET /api/books` |
| Rendered main window, same page | Notice text, owner links, URL and page requests identical to launch 1 |
| Public API read in launch 2 | Same owners, flag and coverage; `storyboardNeedsReview`; edited texts at Sectioning v2, rendering v1 |
| Persisted state after launch 2 | SQLite node-state dump byte-identical to the one after launch 1 |

During each rendered observation the only non-GET API requests were the page's `POST /adt-preview/convert-math` (and its CORS preflight), which returns converted HTML and writes nothing; no API response was ≥ 500 and no page exception was recorded. No version was added in launch 2 and no generation was attempted.

## Limits
- One synthetic reflowable book. Fixed-layout owners across a restart are not claimed.
- Unsigned, unpacked local artifact from `640d5ea26`; no installer, signing, notarization, Gatekeeper, update, other-platform or Docker claim. The build's runtime externals (jsdom, esbuild, Tailwind, PostCSS) were resolved by caret range from the public registry rather than the lockfile; Playwright is not part of the packaged runtime (section thumbnails used the Electron screenshot bridge and returned 200).
- The kernel profile is allow-by-default with explicit denies. DNS lookups may still leave the machine; the beta update-catalog check runs when the main window opens and its outbound connection is blocked. Chromium's internal sandbox was disabled.
- The window was navigated over the DevTools protocol, not by clicking; the UI was read from the DOM and a screenshot.
- Launch 1 created an `.adt-project.json` and four section-thumbnail cache files in the book directory; these are outside the SQLite comparison, and launch 2 modified neither them nor the database file.
- The app made a Library-first request on launch 2, but its response body and the Home card state were not captured; that result remains unobserved.
- Not a repository test; run once as an evidence harness.
