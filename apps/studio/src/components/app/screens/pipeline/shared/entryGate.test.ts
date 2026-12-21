import { describe, expect, it } from "vitest"
import { consumeEntryGateSkip, entryStage, skipEntryGateOnce } from "./entryGate"

describe("entryStage — where a book opens", () => {
  it("a new book (nothing run) opens on Extract", () => {
    expect(entryStage({ extract: "idle", sectioning: "idle", storyboard: "idle" })).toBe("extract")
  })

  it("a book whose Extract failed or is still running opens on Extract", () => {
    expect(entryStage({ extract: "error" })).toBe("extract")
    expect(entryStage({ extract: "running" })).toBe("extract")
    expect(entryStage({})).toBe("extract")
  })

  it("a book whose Sectioning has not finished opens on Sectioning", () => {
    expect(entryStage({ extract: "done", sectioning: "idle", storyboard: "idle" })).toBe("sectioning")
    expect(entryStage({ extract: "done", sectioning: "error" })).toBe("sectioning")
    expect(entryStage({ extract: "done" })).toBe("sectioning")
  })

  it("once both are done the book opens on the storyboard, built or not", () => {
    expect(entryStage({ extract: "done", sectioning: "done", storyboard: "idle" })).toBeNull()
    expect(entryStage({ extract: "done", sectioning: "done", storyboard: "done" })).toBeNull()
  })
})

describe("skipEntryGateOnce", () => {
  it("lets one entry through (the dock's Storyboard, a close) and only one", () => {
    skipEntryGateOnce()
    expect(consumeEntryGateSkip()).toBe(true)
    expect(consumeEntryGateSkip()).toBe(false)
  })
})
