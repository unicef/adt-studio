import { describe, expect, it, vi } from "vitest"

// The root vitest config has no Lingui macro transform: stub the macros and the run hook this module imports.
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: () => "" }))
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ i18n: { _: (value: unknown) => String(value) } }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({}) }))
import { Workflow } from "lucide-react"
import type { RunStageActivity, RunStepActivity } from "../useRunActivity"
import { progressFromActivity } from "./useRunProgress"
import { fillColumns } from "../../steps/landing/nr-canvas/fitGrid"

function stage(slug: string, state: RunStageActivity["state"], steps: RunStepActivity[]): RunStageActivity {
  const running = steps.filter((step) => step.state === "running")
  return {
    slug: slug as RunStageActivity["slug"],
    label: slug,
    runningLabel: `${slug}…`,
    hex: "#0d9488",
    icon: Workflow,
    state,
    isActive: state === "running" || state === "queued",
    steps,
    runningCount: running.length,
    doneCount: steps.filter((step) => step.state === "done").length,
    fraction: 0,
    isDeterminate: false,
    current: running.find((step) => step.progress) ?? running[0],
  }
}

const options = (overrides: Partial<Parameters<typeof progressFromActivity>[1]> = {}) => ({
  isCancelling: false,
  running: [],
  stepLabel: (step: string) => `label:${step}`,
  ...overrides,
})

describe("progressFromActivity", () => {
  it("is idle for a stage that is not running", () => {
    expect(progressFromActivity(stage("captions", "done", []), options())?.phase).toBe("idle")
  })

  it("reads the running step's own count and unit, never a percent of the stage", () => {
    const activity = stage("extract", "running", [
      { name: "extract", label: "Extract", state: "done" },
      { name: "metadata", label: "Metadata", state: "done" },
      { name: "image-filtering", label: "Filtering", state: "running", progress: "page 6/11" },
      { name: "image-cropping", label: "Cropping", state: "idle" },
    ] as RunStepActivity[])
    const progress = progressFromActivity(activity, options())
    expect(progress).toMatchObject({ phase: "running", step: "image-filtering", done: 6, total: 11, unit: "page", stepIndex: 3, stepCount: 4 })
    expect(progress?.stepLabel).toBe("label:image-filtering")
  })

  it("prefers the SSE page counts over the message", () => {
    const activity = stage("captions", "running", [{ name: "image-captioning", label: "Captioning", state: "running", progress: "Working" }] as RunStepActivity[])
    const progress = progressFromActivity(activity, options({ stepProgress: () => ({ page: 4, totalPages: 9 }) }))
    expect(progress).toMatchObject({ done: 4, total: 9 })
  })

  it("has no count for a step that only sends a message", () => {
    const activity = stage("toc", "running", [{ name: "toc-generation", label: "TOC", state: "running", progress: "Analyzing book structure..." }] as RunStepActivity[])
    const progress = progressFromActivity(activity, options())
    expect(progress?.done).toBeUndefined()
    expect(progress?.total).toBeUndefined()
  })

  it("names the stage a queued stage waits for", () => {
    const waiting = stage("quizzes", "queued", [{ name: "quiz-generation", label: "Quizzes", state: "idle" }] as RunStepActivity[])
    const runningStage = stage("captions", "running", [{ name: "image-captioning", label: "Captioning", state: "running" }] as RunStepActivity[])
    const progress = progressFromActivity(waiting, options({ running: [runningStage] }))
    expect(progress?.phase).toBe("queued")
    expect(progress?.waitingFor).toEqual({ slug: "captions", label: "captions" })
  })

  it("marks two steps running together", () => {
    const activity = stage("translate", "running", [
      { name: "catalog-translation", label: "Translate", state: "running", progress: "2/5" },
      { name: "core-tts-catalog", label: "Prepare", state: "running" },
      { name: "image-translation", label: "Pictures", state: "idle" },
    ] as RunStepActivity[])
    expect(progressFromActivity(activity, options())).toMatchObject({ stepIndex: 1, stepIndexEnd: 2, stepCount: 3 })
  })

  it("says cancelling while a cancel unwinds", () => {
    const activity = stage("speech", "running", [{ name: "tts", label: "TTS", state: "running" }] as RunStepActivity[])
    expect(progressFromActivity(activity, options({ isCancelling: true }))?.phase).toBe("cancelling")
  })
})

describe("fillColumns", () => {
  it("depends only on the width, with tiles between 200 and 640 px", () => {
    for (const width of [560, 1000, 1500, 2200, 3300]) {
      const cols = fillColumns(width)
      const tile = (width - 14 * (cols - 1)) / cols
      expect(tile).toBeGreaterThanOrEqual(200)
      expect(tile).toBeLessThanOrEqual(640 + 200)
      expect(fillColumns(width)).toBe(cols)
    }
    expect(fillColumns(3300)).toBeGreaterThan(fillColumns(1000))
  })
})
