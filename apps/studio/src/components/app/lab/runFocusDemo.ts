import { getScenario, startScenario } from "./simulate"

/**
 * Lab `runfocus` showcase: picking any Running · Focus option plays a looping demo run where items finish one by
 * one, so each option can be seen without opening a special link. Storyboard plays on the "raven" book, every other
 * stage on Image descriptions in "raven-3" (both never ran there, so the live run view shows). A demo already
 * playing keeps going, so switching options compares the same moment of the run.
 */
const DEMOS = {
  storyboard: { book: "raven", stage: "storyboard", step: "web-rendering", path: "/pipeline/raven/pages/pg001" },
  captions: { book: "raven-3", stage: "captions", step: "image-captioning", path: "/pipeline/raven-3/captions" },
} as const

export function playRunFocusDemo(pathname: string, navigate: (path: string) => void) {
  const onStoryboard = /^\/pipeline\/[^/]+\/(pages|storyboard)(\/|$)/.test(pathname)
  const demo = onStoryboard ? DEMOS.storyboard : DEMOS.captions
  const current = getScenario()
  const playing = current?.kind === "run" && current.progressive && current.book === demo.book && current.stage === demo.stage
  if (!playing) {
    startScenario({
      kind: "run",
      book: demo.book,
      stage: demo.stage,
      step: demo.step,
      total: 21,
      durationMs: 40000,
      progressive: true,
      loop: true,
      startedAt: Date.now(),
    })
  }
  if (!pathname.startsWith(demo.path)) navigate(demo.path)
}
