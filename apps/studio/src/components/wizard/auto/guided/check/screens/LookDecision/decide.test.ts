import { describe, expect, it, vi } from "vitest"

// The macros aren't compiled under vitest; the engine's modules use them.
vi.mock("@lingui/react/macro", () => ({ Trans: () => null, useLingui: () => ({ t: (s: TemplateStringsArray) => s.join("") }) }))
vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray) => ({ id: s.join("") }) }))

const { decided, fits, layoutAsked, QUESTIONS, questionsFor, scoreOf, sidesOf, winnerOf } = await import("./decide")
const { QUESTION_WORDS } = await import("./questionWords")
const { proposedAnswers } = await import("../../../../engine/answers")
const twoQuestions = (await import("../../../../engine/fixtures/two-questions.json")).default as unknown as import("@adt/types").SetupRecommendation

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

describe("when the Look step is the chat", () => {
  // A story whose readings split on where the words sit: mostly words (rebuilt by the AI) or beside the picture.
  const current = proposedAnswers(twoQuestions)
  it("asks while where the words sit decides the layout", () => {
    expect(layoutAsked(twoQuestions, current)).toBe(true)
  })
  it("doesn't once the book's kind fixes the layout", () => {
    expect(layoutAsked(twoQuestions, { ...current, genre: "textbook" })).toBe(false)
    expect(layoutAsked(twoQuestions, { ...current, genre: "reference" })).toBe(false)
  })
  it("compares the two layouts the readings lead to", () => {
    const { sides, comparison } = sidesOf(twoQuestions, current, "storybook")
    expect(comparison).toBe(false)
    expect(sides.map((s) => s.strategy).sort()).toEqual(["llm", "two_column_story"])
  })
})

describe("when both readings lead to the same layout", () => {
  // The second reading agrees on where the words sit, so both lead to one layout: the chat compares it with another.
  const fact = twoQuestions.facts.find((f) => f.id === "composition")!
  const agreeing = { ...twoQuestions, facts: twoQuestions.facts.map((f) => (f.id === "composition" ? { ...f, secondOpinion: f.value } : f)) }
  const current = proposedAnswers(agreeing)
  it("compares it with the closest layout on the other side of the printed-page question", () => {
    const { sides, comparison } = sidesOf(agreeing, current, "storybook")
    expect(comparison).toBe(true)
    expect(sides[0].comp).toBe(fact.value)
    expect(sides[0].strategy).toBe("llm")
    // The rebuilt layout keeps no printed page; the other side is the first allowed layout that does
    // (the printed page with its words rebuilt on top), and no pages were read as it.
    expect(sides[1].strategy).toBe("llm-overlay")
    expect(sides[1].count).toBe(0)
  })
  it("doesn't ask about the page, which can't tell them apart", () => {
    expect(questionsFor("llm", "fixed_layout", true)).not.toContain("page")
    expect(questionsFor("llm", "fixed_layout", false)).toContain("page")
  })
  it("has heard enough at once when no question splits them", () => {
    expect(decided([], [], beside, printed)).toBe(true)
  })
})

describe("the questions' words", () => {
  it("label every answer, on screen and for the AI", () => {
    for (const [q, options] of Object.entries(QUESTIONS) as [keyof typeof QUESTIONS, (typeof QUESTIONS)["page"]][]) {
      expect(Object.keys(QUESTION_WORDS[q].labels).sort()).toEqual(options.map((o) => o.value).sort())
      for (const o of options) {
        expect(QUESTION_WORDS[q].labels[o.value]!.ui.id).toBeTruthy()
        expect(QUESTION_WORDS[q].labels[o.value]!.en).toBeTruthy()
      }
      expect(QUESTION_WORDS[q].en(7)).toBeTruthy()
    }
  })
})
