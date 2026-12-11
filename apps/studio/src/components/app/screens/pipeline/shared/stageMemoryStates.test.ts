// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { rememberStageStates, withRememberedStates } from "./stageMemory"

const live = (stage: string) => (stage === "extract" ? "done" : "idle")

describe("stage states while the status loads", () => {
  afterEach(() => localStorage.clear())

  it("uses the live states once the status is known", () => {
    rememberStageStates("raven", { extract: "running", sectioning: "done" })
    const state = withRememberedStates("raven", live, false)
    expect(state("extract")).toBe("done")
    expect(state("sectioning")).toBe("idle")
  })

  it("uses the remembered states while it loads, and the live ones for stages never remembered", () => {
    rememberStageStates("raven", { sectioning: "done", storyboard: "done", glossary: "bogus" })
    const state = withRememberedStates("raven", live, true)
    expect(state("sectioning")).toBe("done")
    expect(state("storyboard")).toBe("done")
    expect(state("glossary")).toBe("idle")
    expect(state("extract")).toBe("done")
  })

  it("falls back to the live states for a book never seen", () => {
    expect(withRememberedStates("new-book", live, true)("sectioning")).toBe("idle")
  })
})
