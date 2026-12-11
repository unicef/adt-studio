import { describe, expect, it } from "vitest"
import { consumeEntryGateSkip, entryStage, skipEntryGateOnce } from "./entryGate"

describe("entryStage — where a book opens", () => {
  it("a new book (nothing run) opens on Extract", () => {
    expect(entryStage({ extract: "idle", sectioning: "idle", storyboard: "idle" }, "current")).toBe("extract")
  })

  it("a book whose Extract failed or is still running opens on Extract", () => {
    expect(entryStage({ extract: "error" }, "current")).toBe("extract")
    expect(entryStage({ extract: "running" }, "current")).toBe("extract")
    expect(entryStage({}, "current")).toBe("extract")
  })

  it("once Extract is done the book opens on the storyboard, as before", () => {
    expect(entryStage({ extract: "done", sectioning: "idle" }, "current")).toBeNull()
    expect(entryStage({ extract: "done", sectioning: "done", storyboard: "done" }, "current")).toBeNull()
  })

  it("lab entry=gated also holds the book on Sectioning until it is done", () => {
    expect(entryStage({ extract: "idle" }, "gated")).toBe("extract")
    expect(entryStage({ extract: "done", sectioning: "idle" }, "gated")).toBe("sectioning")
    expect(entryStage({ extract: "done", sectioning: "done" }, "gated")).toBeNull()
  })
})

describe("skipEntryGateOnce", () => {
  it("lets one entry through (the dock's Storyboard, a close) and only one", () => {
    skipEntryGateOnce()
    expect(consumeEntryGateSkip()).toBe(true)
    expect(consumeEntryGateSkip()).toBe(false)
  })
})
