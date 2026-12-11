import { describe, expect, it } from "vitest"
import { rememberLookPages, rememberStatusLine, rememberedLookPages, rememberedStatusLine, shownStatusLine } from "./statusMemory"

function memoryStore() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  }
}

describe("status line memory", () => {
  it("remembers nothing for a book never opened", () => {
    expect(rememberedStatusLine("raven", "extract", memoryStore())).toEqual({})
  })

  it("remembers the to-check and notes counts per stage", () => {
    const store = memoryStore()
    rememberStatusLine("raven", "extract", { toCheck: 2, notes: 1 }, store)
    rememberStatusLine("raven", "sectioning", { toCheck: 1, notes: 1 }, store)
    expect(rememberedStatusLine("raven", "extract", store)).toEqual({ toCheck: 2, notes: 1 })
    expect(rememberedStatusLine("raven", "sectioning", store)).toEqual({ toCheck: 1, notes: 1 })
    expect(rememberedStatusLine("other", "extract", store)).toEqual({})
  })

  it("keeps a remembered value when the new one is not known yet", () => {
    const store = memoryStore()
    rememberStatusLine("raven", "extract", { toCheck: 2, notes: 1 }, store)
    rememberStatusLine("raven", "extract", { toCheck: null, notes: 0 }, store)
    expect(rememberedStatusLine("raven", "extract", store)).toEqual({ toCheck: 2, notes: 0 })
  })

  it("remembers 0 as a real count", () => {
    const store = memoryStore()
    rememberStatusLine("raven", "extract", { toCheck: 0, notes: 0 }, store)
    expect(rememberedStatusLine("raven", "extract", store)).toEqual({ toCheck: 0, notes: 0 })
  })

  it("ignores broken stored values", () => {
    const store = memoryStore()
    store.setItem("adt.status-line.raven", "{not json")
    expect(rememberedStatusLine("raven", "extract", store)).toEqual({})
    store.setItem("adt.status-line.raven", JSON.stringify({ extract: { toCheck: -1, notes: "2" } }))
    expect(rememberedStatusLine("raven", "extract", store)).toEqual({ toCheck: undefined, notes: undefined })
  })
})

describe("shown status line", () => {
  it("shows the live value once known, even 0", () => {
    expect(shownStatusLine({ toCheck: 0, notes: 0 }, { toCheck: 2, notes: 1 })).toEqual({ toCheck: 0, notes: 0 })
  })

  it("shows the remembered value while the live one is unknown", () => {
    expect(shownStatusLine({ toCheck: null, notes: null }, { toCheck: 2, notes: 1 })).toEqual({ toCheck: 2, notes: 1 })
  })

  it("stays unknown (not 0) with nothing known or remembered", () => {
    expect(shownStatusLine({ toCheck: null, notes: null }, {})).toEqual({ toCheck: null, notes: null })
  })

  it("remembers the tagged pages per stage, including none", () => {
    const store = memoryStore()
    expect(rememberedLookPages("raven", "extract", store)).toEqual([])
    rememberLookPages("raven", "extract", ["pg003", "pg001"], store)
    expect(rememberedLookPages("raven", "extract", store)).toEqual(["pg001", "pg003"])
    rememberLookPages("raven", "extract", [], store)
    expect(rememberedLookPages("raven", "extract", store)).toEqual([])
    expect(rememberedLookPages("raven", "sectioning", store)).toEqual([])
  })
})
