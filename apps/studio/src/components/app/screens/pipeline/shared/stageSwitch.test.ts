import { describe, expect, it } from "vitest"
import { plainStageSwitch } from "./stageSwitch"

describe("stage switch between screen families", () => {
  it("swaps Extract and Sectioning with no fade, both ways", () => {
    expect(plainStageSwitch("extract", "sectioning")).toBe(true)
    expect(plainStageSwitch("sectioning", "extract")).toBe(true)
  })

  it("fades between stages of different screens", () => {
    expect(plainStageSwitch("sectioning", "captions")).toBe(false)
    expect(plainStageSwitch("toc", "extract")).toBe(false)
    expect(plainStageSwitch("glossary", "toc")).toBe(false)
  })

  it("fades when the stage being left is unknown or the same", () => {
    expect(plainStageSwitch(null, "extract")).toBe(false)
    expect(plainStageSwitch(undefined, "sectioning")).toBe(false)
    expect(plainStageSwitch("extract", "extract")).toBe(false)
  })
})
