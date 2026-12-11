/**
 * Moving to another stage cross-fades (120 ms) instead of cutting, from the stage being left straight to the one
 * frame the new stage settles on. The view transition starts at the click, so its "old" picture is the stage being
 * left; while it is held, the new stage commits and loads behind it, and the "new" picture is taken as soon as no
 * skeleton is left on screen, or after `HOLD_MS`. A stage whose data comes quickly fades straight to its content;
 * a slower one fades to its one placeholder (already in the final screen's shape, `stageShape`), which its content
 * then replaces in place. `data-stage-switch` on <html> selects the stage-switch rules in globals.css. With reduced
 * motion, or without view transitions, it just navigates (plain cuts, the same frames).
 */
export const HOLD_MS = 250

/** The step routes never show a pending component on a stage change (only the book route does, at boot). */
export const STEP_PENDING_MS = 60_000

/** Checked every few ms while the picture is held. Skeletons mark their root with `data-skeleton`. */
const POLL_MS = 16
const PLACEHOLDER = "[data-skeleton]"

export function stageSwitchMotion(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false
  if (typeof document.startViewTransition !== "function") return false
  // eslint-disable-next-line lingui/no-unlocalized-strings -- a media query, not UI text
  return !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Whether the screen still shows a placeholder (a skeleton). */
export function showsPlaceholder(root: ParentNode = document): boolean {
  return root.querySelector(PLACEHOLDER) !== null
}

/** Runs a stage navigation inside one quick cross-fade (or plainly, when motion is off). */
export function switchStage(go: () => Promise<unknown> | void): void {
  if (!stageSwitchMotion()) {
    void go()
    return
  }
  const root = document.documentElement
  root.dataset.stageSwitch = ""
  const start = performance.now()
  const transition = document.startViewTransition(async () => {
    await Promise.race([Promise.resolve(go()).catch(() => undefined), wait(HOLD_MS)])
    // Let React commit the new stage (rendering is held during this callback, so no animation frame comes),
    // then keep the old picture while the new stage still shows a placeholder.
    await wait(0)
    while (showsPlaceholder() && performance.now() - start < HOLD_MS) await wait(POLL_MS)
  })
  void transition.finished.finally(() => {
    delete root.dataset.stageSwitch
  })
}
