import { describe, expect, it, vi } from "vitest"
import { sampleDecision } from "./sample"

// The macros aren't compiled under vitest; the preset constants use them.
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }) }))
// The library query isn't used by the pure rules.
vi.mock("@/hooks/use-books", () => ({ useBooks: () => ({}) }))

describe("sampleDecision", () => {
  it("keeps every page of a big book unless it's the user's first", () => {
    expect(sampleDecision(120, null)).toBe("wait")
    expect(sampleDecision(120, false)).toBeNull()
    expect(sampleDecision(120, true)).toBe("first")
  })
  it("converts a short book whole without waiting", () => {
    expect(sampleDecision(8, null)).toBeNull()
  })
  it("waits for the library only when the first-book rule decides", () => {
    expect(sampleDecision(30, null)).toBe("wait")
    expect(sampleDecision(30, true)).toBe("first")
    expect(sampleDecision(30, false)).toBeNull()
  })
})
