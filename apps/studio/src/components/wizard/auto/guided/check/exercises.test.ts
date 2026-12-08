import { describe, expect, it, vi } from "vitest"
import { setupFactsKey, type SetupFact, type SetupRecommendation } from "@adt/types"

// The macros aren't compiled under vitest; the engine's modules use them.
vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray) => ({ id: s.join("") }) }))
const { exercisesYesNo } = await import("./exercises")

// The Lingui macros are compile-time; the root vitest config does not load the
// plugin, so stand them in the way the other studio unit tests do.
vi.mock("@lingui/core/macro", () => ({
  msg(strings: TemplateStringsArray, ...values: unknown[]) {
    let text = ""
    for (let i = 0; i < strings.length; i += 1) {
      text += strings[i]
      if (i < values.length) text += String(values[i])
    }
    return { id: text }
  },
}))

const base = { genre: "textbook", composition: "text-mostly", diagrams: "none" }
const row = (activities: boolean) => ({ activitiesGenerator: { value: activities, rule: "x" } })

function rec(someOn: boolean, preset = "textbook"): SetupRecommendation {
  const on = (v: boolean) => (preset === "textbook" ? v : false)
  return {
    settings: row(false),
    settingsByFacts: {
      [setupFactsKey({ ...base, exercises: "none" })]: row(false),
      [setupFactsKey({ ...base, exercises: "some" })]: row(on(someOn)),
      [setupFactsKey({ ...base, exercises: "many" })]: row(on(true)),
    },
  } as unknown as SetupRecommendation
}
const fact = (value: string) => ({ id: "exercises", value }) as SetupFact

describe("exercisesYesNo", () => {
  it("shows the engine's 'some' (activities off) as No, recommended", () => {
    expect(exercisesYesNo(rec(false), fact("some"), { ...base, exercises: "some" })).toEqual({ order: ["many", "none"], chosen: "none", guess: "none" })
  })

  it("a person's Yes turns activities on even when the engine's 'some' wouldn't", () => {
    const r = exercisesYesNo(rec(false), fact("some"), { ...base, exercises: "many" })
    expect(r.chosen).toBe("many")
    expect(r.guess).toBe("none")
  })

  it("keeps the engine's own answer as Yes when it already turns activities on", () => {
    expect(exercisesYesNo(rec(true), fact("some"), { ...base, exercises: "some" })).toEqual({ order: ["some", "none"], chosen: "some", guess: "some" })
  })

  it("No is 'none'", () => {
    expect(exercisesYesNo(rec(true), fact("many"), { ...base, exercises: "none" })).toEqual({ order: ["many", "none"], chosen: "none", guess: "many" })
  })

  it("switching Yes back to No when the engine said 'many': No is picked, the guess stays Yes, the order stays put", () => {
    const yes = exercisesYesNo(rec(true), fact("many"), { ...base, exercises: "many" })
    const no = exercisesYesNo(rec(true), fact("many"), { ...base, exercises: "none" })
    expect(yes).toEqual({ order: ["many", "none"], chosen: "many", guess: "many" })
    expect(no).toEqual({ order: ["many", "none"], chosen: "none", guess: "many" })
  })

  it("for a kind of book that makes no activities, Yes and No only say whether there are exercises", () => {
    const r = exercisesYesNo(rec(false, "storybook"), fact("some"), { ...base, exercises: "some" })
    expect(r).toEqual({ order: ["some", "none"], chosen: "some", guess: "some" })
  })
})
