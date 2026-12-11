// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { chipsWhileLoading, rememberHeader, rememberedHeader } from "./headerMemory"

const loading = [
  { value: "untranslated", count: undefined },
  { value: "edited", count: undefined },
]

describe("headerMemory", () => {
  afterEach(() => localStorage.clear())

  it("keeps the count text and shown chips per book and step", () => {
    expect(rememberedHeader("raven", "translate")).toBeNull()
    rememberHeader("raven", "translate", { count: "108 texts", chips: ["edited"] })
    expect(rememberedHeader("raven", "translate")).toEqual({ count: "108 texts", chips: ["edited"] })
    expect(rememberedHeader("raven", "toc")).toBeNull()
    expect(rememberedHeader("other", "translate")).toBeNull()
  })

  it("ignores a malformed entry", () => {
    localStorage.setItem("adt.pbp-header.raven", JSON.stringify({ translate: { count: 3, chips: "x" } }))
    expect(rememberedHeader("raven", "translate")).toBeNull()
  })

  it("while loading, draws only the chips that showed last time", () => {
    expect(chipsWhileLoading(loading, null, ["edited"]).map((chip) => chip.value)).toEqual(["edited"])
    expect(chipsWhileLoading(loading, null, []).map((chip) => chip.value)).toEqual([])
    // Nothing remembered: every loading chip keeps its placeholder, as before.
    expect(chipsWhileLoading(loading, null, null).map((chip) => chip.value)).toEqual(["untranslated", "edited"])
    // The active chip always shows; loaded chips are left to the usual rule.
    expect(chipsWhileLoading(loading, "untranslated", []).map((chip) => chip.value)).toEqual(["untranslated"])
    expect(chipsWhileLoading([{ value: "edited", count: 0 }], null, []).map((chip) => chip.value)).toEqual(["edited"])
  })
})
