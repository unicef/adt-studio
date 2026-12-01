import { describe, expect, it, vi } from "vitest"
import { sampleDecision } from "./sample"

// The macros aren't compiled under vitest; the preset constants use them.
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }) }))
// The library query isn't used by the pure rules.
vi.mock("@/hooks/use-books", () => ({ useBooks: () => ({}) }))

describe("sampleDecision", () => {
  it("samples a big book without waiting for the library", () => {
    expect(sampleDecision(120, null)).toBe("big")
    expect(sampleDecision(120, false)).toBe("big")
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
