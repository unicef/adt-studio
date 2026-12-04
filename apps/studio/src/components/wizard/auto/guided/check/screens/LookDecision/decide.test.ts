import { describe, expect, it, vi } from "vitest"

// The macros aren't compiled under vitest; MethodTag's module uses them.
vi.mock("@lingui/react/macro", () => ({ Trans: () => null, useLingui: () => ({ t: (s: TemplateStringsArray) => s.join("") }) }))
vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray) => ({ id: s.join("") }) }))

const { decided, fits, questionsFor, scoreOf, winnerOf } = await import("./decide")

const side = (strategy: string, count: number) => ({ comp: strategy, strategy, page: 1, count })
const beside = side("two_column_story", 4)
const printed = side("fixed_layout", 3)

describe("questionsFor", () => {
  it("asks only what splits the two layouts", () => {
    // Both made without the AI: no cost question.
    expect(questionsFor("two_column_story", "fixed_layout", false)).toEqual(["page", "phone", "design"])
    // Both adapt to phones and keep no printed page: only where the words sit and the AI's cost split them.
    expect(questionsFor("llm", "two_column_story", false)).toEqual(["page", "cost"])
  })
  it("skips the page question when both readings led to the same layout", () => {
    expect(questionsFor("llm", "llm-overlay", true)).toEqual(["phone", "design"])
  })
})

describe("scoring", () => {
  it("the page counts double, the others once", () => {
    expect(scoreOf([{ q: "page", value: "beside" }], beside, printed).answered).toBe(2)
    expect(scoreOf([{ q: "phone", value: "big" }], beside, printed).answered).toBe(-1)
    expect(fits("fixed_layout", "design", "same")).toBe(true)
    expect(fits("two_column_story", "cost", "free")).toBe(true)
  })
  it("two answers that agree end it, toward either layout", () => {
    const pool = questionsFor(beside.strategy, printed.strategy, false)
    expect(decided([{ q: "page", value: "beside" }, { q: "phone", value: "phone" }], pool, beside, printed)).toBe(true)
    // Toward the side with fewer pages too (the book's lean doesn't hold it back).
    expect(decided([{ q: "page", value: "in-art" }, { q: "phone", value: "big" }], pool, beside, printed)).toBe(true)
    expect(winnerOf([{ q: "page", value: "in-art" }, { q: "phone", value: "big" }], beside, printed)).toBe(printed)
    // Answers that split don't.
    expect(decided([{ q: "page", value: "beside" }, { q: "phone", value: "big" }], pool, beside, printed)).toBe(false)
  })
  it("with nothing to tell them apart, the side with more pages wins", () => {
    const unsure = [{ q: "page" as const, value: "unsure" }, { q: "phone" as const, value: "both" }]
    expect(winnerOf(unsure, beside, printed)).toBe(beside)
    expect(winnerOf(unsure, printed, side("two_column_story", 3))).toBe(printed)
  })
})
