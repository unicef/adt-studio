# Issue #1204: Storyboard header fit at the 1280px desktop minimum (2026-12-31)

At the desktop app's minimum window (1280×720, `apps/desktop/src/main/windows/main.ts`), the Storyboard step header needed more than its width:
- "Page N" wrapped onto two lines;
- the stage icon and the prune toggle were squeezed to half width (12×24 and 14×28);
- the trailing controls left the window. Without an agent model that was the settings gear. With one, it was Book outline, previous, next and the gear.

The fix keeps the existing one-row header and every existing control, label, action, accessible name and Tab stop. It is spacing and flex sizing only:
- **`StoryboardSectionDetail.tsx`:** the header controls portalled into the step header are one flex row with a 2px gap (`gap-0.5`). Before, each control was a separate item of the bar at 12px. The prune toggle no longer shrinks.
- **`StepViewRouter.tsx`:**
  - The Storyboard step header passes `gap-2` to `StepHeaderBar`. `cn` uses `twMerge`, so it replaces the bar's `gap-3` for this step only. Padding, and `pr-0` beside Windows/Linux window controls, are untouched.
  - The shared stage icon no longer shrinks.
- **`StoryboardView.tsx`:** "Page N" does not wrap or shrink.

No strings changed.

## Regression check

`scripts/verification/storyboard-header-fit-1204/` (`seed.mjs`, `run.mjs`, `process-owner.mjs`, `process-owner.test.mjs`):

```bash
pnpm install && pnpm build
node scripts/verification/storyboard-header-fit-1204/run.mjs <fresh-out-dir>
pnpm exec vitest run --project main-scripts   # cleanup controls (process-owner.test.mjs) with the other script tests
```

**What it runs:**
- It seeds two synthetic books into a temp directory. p1 is a manual edit over a generated version, and p2 predates edit tracking. The second book's config names an agent model on the local Ollama provider, which is never started, so the existing Mirror layout and Generate activity buttons render.
- It starts the actual API (tsx) and Studio (Vite) from the checkout, and drives headless Chromium with the Playwright already installed for `packages/pipeline`.
- It spawns both servers with Node directly (not the `node_modules/.bin` shell shims, which `exec`), each in its own process group, and stops them by recorded identity (`process-owner.mjs`):
  - **Identity:** each leader's pid, parent (the harness), start time and command are recorded once the child has exec'd. While a leader still re-validates, its descendants are recorded by parent links.
  - **Descendants:** this includes the Chromium the API launches for screenshots. Playwright starts that Chromium in its own session, so a group signal never reaches it.
  - **Before every signal:** the target's identity is read again.
    - A pid with another start time is a reused pid. It is refused and never signalled.
    - A pid with the same start time but another command can't be proven ours. It is refused and reported "unverified".
    - A group is signalled as a group only while its validated leader still leads it. Otherwise each recorded identity is signalled on its own, and a group member that was never recorded is refused.
  - **Stopping:** TERM, poll, KILL for survivors, then poll until every recorded identity is gone.
  - **Exit:** if any recorded identity is not verified gone, the run fails with exit 2.
  - **Failures:** a spawn error, or a server exiting during startup, ends the run through the same cleanup.
  - **Interrupts:** SIGINT or SIGTERM to the harness runs the same cleanup. It closes the harness's own browser first, then stops the servers, saves `interrupted` in `result.json`, and exits 130. Chromium is launched with `handleSIGINT: false` and `handleSIGTERM: false`, so Playwright's own handler cannot exit the process before the servers are stopped.
  - **Interrupt evidence:** one interrupted run was verified. SIGINT was sent during the browser phase, after the first browser state was recorded. Result: `interrupted: "SIGINT"`, browser closed, both stop reports `ok: true`, all 6 recorded identities gone, and the temp directory removed. SIGTERM was not exercised.
- It removes the temp directory.
- No provider is called. Non-local requests and any POST that could render, restore, run or start an agent are aborted and recorded; none occurred. Header controls are measured, never clicked.

**Exit codes:** 0 only if every check passes and cleanup is verified; 1 if any check fails; 2 on a harness error or unverified cleanup.

**Cleanup controls** (`process-owner.test.mjs`, Vitest `main-scripts` project, 9 tests):
- **Mocked process table:** no signal is ever sent.
  - A reused pid, or a changed command, is refused and never signalled.
  - When the leader has exited, recorded members are signalled individually and an unrecorded member is refused.
  - A zombie of our process counts as exited.
- **Synthetic node children only:** each carries a unique marker.
  - An ordinary stop: one group TERM, then KILL for a TERM-ignoring member, and a separately signalled own-session grandchild. Every identity is verified gone.
  - A failed spawn after another child started: the error reaches the caller and the started child is stopped.
  - A leader that exits on its own: its recorded child is stopped by identity, without any group signal.

**Checks:** each of the 8 states covers p1 and p2, with and without an agent model, at 1280×720 and 1440×900.
- **Wrapping:** no text node wraps, by client rects grouped per text node. "Page N" is one line high.
- **Bounds:** every control, the stage icon and "Page N" lie inside the bar's content box (inside its padding) and inside the viewport. Neither the bar nor the document overflows horizontally.
- **Sizes:** fixed-size controls keep their declared box: icon 24×24, `w-7 h-7` buttons 28×28, `h-6` toggles 24 high, section buttons at least 20×20. No control's content is clipped, and everything shares one vertical centre.
- **Ask AI:** the field is at least its existing 100px minimum.
- **Focus:** every enabled control takes focus and stays inside the bar while focused, and Tab walks the enabled controls in DOM order.
- **Version menu:**
  - p1's "Revert to last generated version" appears only inside the version menu, and is enabled;
  - p2's menu has no Revert;
  - the header is unchanged while the menu is open;
  - "Edited manually" markers appear only on page 1 rows.
- **Re-run dialog:** the Storyboard Re-run dialog still discloses pages made before edits were tracked (checked once, at 1280).
- **Consistency:** the control inventory is the same at both widths, and there are no aborted requests or console errors.

## Result

Source base `develop` @ `ac2679e16`, Node 22.23.2, Chromium 145.0.7632.6 headless, macOS arm64.

Runs below are from the same harness before the identity-checked cleanup was added. The final run with it (this change) again passed all 8 states and 154 checks, with identical geometry. Cleanup recorded 6 identities: Vite; tsx, the API process and the API's Chromium with two helpers. All were verified gone, Chromium after an individual TERM and the tsx group after KILL.

| Source | Exit | Failing |
|---|---|---|
| this change | 0 | none (8 states, 154 checks) |
| `develop` @ `ac2679e16` | 1 | all four 1280 states: bar overflow, "Page N" wraps, icon 12×24, prune 14×28, trailing controls outside the window |
| inner `gap-0.5` alone, no Storyboard bar gap | 1 | agent model at 1280: the gear ends 9.1px inside the bar's right padding (content box exceeded) |

**Ask AI widths with this change:**

| | 1280 | 1440 |
|---|---|---|
| no agent model | 166.9 px | 326.9 px |
| agent model | 102.9 px | 262.9 px |

The control inventory (role, accessible name, disabled, pressed), the Tab order and the version-menu results are identical to `develop` in all 8 states.

## Bounds

- **Fixture:** measured only on this two-section, single-digit-page synthetic book, in English, with the Desktop preview active and the "v1"/"v2" version labels.
- **Section count:** each further section button needs about 22px. With an agent model, 2.9px remains at 1280, so a page with more sections can still overflow there. That limit of an unbounded section list predates this change.
- **Not measured:**
  - other locales and longer labels;
  - Windows/Linux window controls, and the Electron shell;
  - quiz routes and fixed-layout pages;
  - the Storyboard overview, book outline and run-card header states (the bar's `gap-2` applies to them too);
  - the Preview and Languages headers (only the shared stage icon's `shrink-0` reaches them).
- **API crash mid-run:** descendants are recorded after readiness and at stop time, only while the API leader re-validates. If the API crashed mid-run, a Chromium it had launched in its own session would be unrecorded, and so neither signalled nor reported. Such a run already fails its checks.
- **Drag area:** in the Electron shell, the few pixels between header controls are now inside the new wrapper, which `.drag-region *` makes no-drag. That spare width was already taken by no-drag items before. Not measured in Electron.
- **Ask AI placeholder:** at its 100px minimum the placeholder text is cut off. That was already the case at 1280 on `develop`.
- **Unnamed controls:** previous, next and the settings gear have no accessible name on `develop` either. Unchanged.
