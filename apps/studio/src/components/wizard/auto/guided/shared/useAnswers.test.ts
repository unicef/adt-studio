// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { SetupRecommendation } from "@adt/types"
import textbook from "../../engine/fixtures/textbook.json"
import { useAnswers } from "./useAnswers"

// The macros aren't compiled under vitest; the preset constants use them.
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }) }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children?: unknown }) => children, useLingui: () => ({ t: (s: TemplateStringsArray) => s.join("") }) }))

const rec = textbook as unknown as SetupRecommendation

afterEach(cleanup)

const value = (r: { current: ReturnType<typeof useAnswers> }, id: keyof SetupRecommendation["settings"]) => r.current.derived!.effective[id]?.value

describe("useAnswers", () => {
  it("starts from the engine's settings", () => {
    const { result } = renderHook(() => useAnswers(rec))
    expect(value(result, "preset")).toBe("textbook")
    expect(value(result, "activitiesGenerator")).toBe(true)
    expect(value(result, "sectioningMode")).toBe("dynamic")
  })

  it("lets a newer answer clear the hand changes it moves, and keeps the others", () => {
    const { result } = renderHook(() => useAnswers(rec))
    act(() => result.current.override("renderStrategy", "two_column"))
    act(() => result.current.override("figureExtraction", "off"))
    expect(result.current.overrides).toEqual({ renderStrategy: "two_column", figureExtraction: "off" })
    expect(result.current.derived!.source("renderStrategy")).toBe("changed")

    // Reference moves the render strategy (to Single Column), but not figure extraction for these answers.
    act(() => result.current.answer("genre", "reference"))
    expect(result.current.overrides.renderStrategy).toBeUndefined()
    expect(value(result, "renderStrategy")).toBe("single_column")
    expect(result.current.overrides.figureExtraction).toBe("off")
    expect(value(result, "figureExtraction")).toBe("off")
  })

  it("treats a hand change of the preset as an answer to the genre, so the rulebook sets the rest", () => {
    const { result } = renderHook(() => useAnswers(rec))
    act(() => result.current.override("preset", "storybook"))
    expect(result.current.answers.genre).toBe("story")
    expect(result.current.overrides.preset).toBeUndefined()
    // A storybook gets the rulebook's story row, not School book settings with a new name.
    expect(value(result, "preset")).toBe("storybook")
    expect(value(result, "activitiesGenerator")).toBe(false)
    expect(value(result, "sectioningMode")).toBe("page")
  })

  it("keeps a preset the rulebook never picks as a hand change, fitted to the preset", () => {
    const { result } = renderHook(() => useAnswers(rec))
    act(() => result.current.override("renderStrategy", "two_column_story"))
    act(() => result.current.override("preset", "reference"))
    // Reference doesn't offer Two Column Story; the guard falls back to the preset's own strategy.
    expect(value(result, "preset")).toBe("reference")
    expect(value(result, "renderStrategy")).not.toBe("two_column_story")
  })

  it("reset forgets every answer and change", () => {
    const { result } = renderHook(() => useAnswers(rec))
    act(() => result.current.override("preset", "storybook"))
    act(() => result.current.override("figureExtraction", "off"))
    act(() => result.current.reset())
    expect(result.current.answers).toEqual({})
    expect(result.current.overrides).toEqual({})
    expect(value(result, "preset")).toBe("textbook")
  })

  it("drops a hand-picked split when a new kind of book moves it, and keeps it when the answer doesn't", () => {
    const { result } = renderHook(() => useAnswers(rec))
    act(() => result.current.override("sectioningMode", "page"))
    expect(value(result, "sectioningMode")).toBe("page")
    act(() => result.current.answer("diagrams", "none"))
    expect(result.current.overrides.sectioningMode).toBe("page")
    act(() => result.current.answer("genre", "story"))
    expect(result.current.overrides.sectioningMode).toBeUndefined()
    act(() => result.current.answer("genre", "textbook"))
    expect(value(result, "sectioningMode")).toBe("dynamic")
  })

  it("applies a hand-picked split only to a School book, where the question shows", () => {
    const { result } = renderHook(() => useAnswers(rec))
    // A School book with no exercises splits by page, like a storybook, so the new genre doesn't move the split.
    act(() => result.current.answer("exercises", "none"))
    expect(value(result, "sectioningMode")).toBe("page")
    act(() => result.current.override("sectioningMode", "dynamic"))
    expect(value(result, "sectioningMode")).toBe("dynamic")
    act(() => result.current.answer("genre", "story"))
    expect(value(result, "preset")).toBe("storybook")
    expect(value(result, "sectioningMode")).toBe("page")
    expect(result.current.derived!.source("sectioningMode")).not.toBe("changed")
  })

  it("counts a confirmed layout only while it is the one the book gets", () => {
    const { result } = renderHook(() => useAnswers(rec))
    act(() => {
      result.current.override("renderStrategy", "two_column_story")
      result.current.confirmRenderStrategy("two_column_story")
    })
    expect(result.current.confirmedRenderStrategy).toBe("two_column_story")
    act(() => result.current.answer("genre", "reference"))
    expect(result.current.confirmedRenderStrategy).toBeNull()
  })

  it("keeps the Look chat's answers and free questions for its reading, and forgets them on reset or another reading", () => {
    const { result, rerender } = renderHook(({ r }) => useAnswers(r), { initialProps: { r: rec } })
    act(() => {
      result.current.setLookChat({ answers: [{ q: "phone", value: "phone" }], choosing: false })
      result.current.updateLookTurns((turns) => [...turns, { question: "Is it slower?", position: 1, response: { reply: "No.", suggestion: null, followUps: [] } }])
    })
    expect(result.current.lookChat.answers).toEqual([{ q: "phone", value: "phone" }])
    expect(result.current.lookTurns).toHaveLength(1)
    rerender({ r: { ...rec, id: "another-reading" } })
    expect(result.current.lookChat.answers).toEqual([])
    expect(result.current.lookTurns).toEqual([])
    rerender({ r: rec })
    expect(result.current.lookTurns).toHaveLength(1)
    act(() => result.current.reset())
    expect(result.current.lookChat.answers).toEqual([])
    expect(result.current.lookTurns).toEqual([])
  })

  it("counts every free question asked toward the limit, even once cleared off screen; a failed one doesn't count", () => {
    const { result } = renderHook(() => useAnswers(rec))
    const turn = (question: string, position: number) => ({ question, position })
    act(() => result.current.updateLookTurns((t) => [...t, turn("a", 1)], { asked: 1 }))
    act(() => result.current.updateLookTurns((t) => [...t, turn("b", 2)], { asked: 1 }))
    act(() => result.current.updateLookTurns((t) => t.filter((x) => x.position <= 1)))
    expect(result.current.lookTurns).toHaveLength(1)
    expect(result.current.lookQuestionsAsked).toBe(2)
    act(() => result.current.updateLookTurns((t) => [...t, turn("c", 1)], { asked: 1 }))
    act(() => result.current.updateLookTurns((t) => t.filter((x) => x.question !== "c"), { asked: -1 }))
    expect(result.current.lookQuestionsAsked).toBe(2)
  })
})
