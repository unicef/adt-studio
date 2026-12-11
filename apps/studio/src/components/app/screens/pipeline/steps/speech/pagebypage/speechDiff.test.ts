import { describe, expect, it } from "vitest"
import { speechChanges } from "./speechDiff"

describe("speechChanges", () => {
  it("names one replaced word", () => {
    expect(speechChanges("Matemática, volume II", "Matemática, volume dois")).toEqual([{ from: "II", to: "dois" }])
  })

  it("ignores punctuation around a word", () => {
    expect(speechChanges("o mundo do trabalho”.", "o mundo do trabalho”")).toEqual([])
  })

  it("joins a run of changed words and keeps their order", () => {
    expect(speechChanges("Capítulo 1 de 2025 aqui", "Capítulo um de dois mil e vinte e cinco aqui")).toEqual([
      { from: "1", to: "um" },
      { from: "2025", to: "dois mil e vinte e cinco" },
    ])
  })

  it("reports added and removed words", () => {
    expect(speechChanges("a b c", "a c")).toEqual([{ from: "b", to: "" }])
    expect(speechChanges("a c", "a b c")).toEqual([{ from: "", to: "b" }])
  })

  it("gives up on very long texts", () => {
    const long = Array.from({ length: 500 }, (_, index) => `w${index}`).join(" ")
    expect(speechChanges(long, `${long} more`)).toBeNull()
  })
})
