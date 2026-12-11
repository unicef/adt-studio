/**
 * Moving to another stage cross-fades (120 ms) instead of cutting. The view transition starts at the click,
 * so its "old" picture is the stage being left; the new stage gets up to `HOLD_MS` to load its results
 * (the step route prefetches them) before the fade, so a stage whose data comes quickly fades straight
 * to its results instead of showing its skeleton first. `data-stage-switch` on <html> selects the
 * stage-switch rules in globals.css. With reduced motion, or without view transitions, it just navigates.
 */
export const HOLD_MS = 250

export function stageSwitchMotion(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false
  if (typeof document.startViewTransition !== "function") return false
  // eslint-disable-next-line lingui/no-unlocalized-strings -- a media query, not UI text
  return !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Runs a stage navigation inside one quick cross-fade (or plainly, when motion is off). */
export function switchStage(go: () => Promise<unknown> | void): void {
  if (!stageSwitchMotion()) {
    void go()
    return
  }
  const root = document.documentElement
  root.dataset.stageSwitch = ""
  const transition = document.startViewTransition(async () => {
    await Promise.race([Promise.resolve(go()).catch(() => undefined), wait(HOLD_MS)])
    // Let React commit the new stage (rendering is held during this callback, so no animation frame comes).
    await wait(0)
  })
  void transition.finished.finally(() => {
    delete root.dataset.stageSwitch
  })
}
