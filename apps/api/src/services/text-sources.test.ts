import { describe, expect, it } from "vitest"
import { stampTextSources } from "./text-sources.js"

const key = (entry: { id: string }) => entry.id

describe("stampTextSources", () => {
  it("marks a changed text without a source as a person's edit", () => {
    const saved = stampTextSources([{ id: "a", text: "New" }, { id: "b", text: "Same" }], [{ id: "a", text: "Old" }, { id: "b", text: "Same" }], key)
    expect(saved[0].source).toBe("manual")
    expect(saved[1].source).toBeUndefined()
  })

  it("keeps the stored source when the text is back to the stored one", () => {
    const saved = stampTextSources([{ id: "a", text: "Edited", source: "ai" as const }], [{ id: "a", text: "Edited", source: "manual" as const }], key)
    expect(saved[0].source).toBe("manual")
  })

  it("keeps the source the client sent on a changed text (Undo back to the model's text)", () => {
    const saved = stampTextSources([{ id: "a", text: "Model text", source: "ai" as const }], [{ id: "a", text: "Edited", source: "manual" as const }], key)
    expect(saved[0].source).toBe("ai")
  })

  it("treats every text as new when nothing was stored", () => {
    expect(stampTextSources([{ id: "a", text: "x" }], null, key)[0].source).toBe("manual")
  })
})
