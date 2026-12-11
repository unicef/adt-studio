import { describe, expect, it } from "vitest"
import { bookOfPath, placeholderRows, rememberEntryCount, rememberedEntryCount } from "./entryMemory"

function memoryStore() {
  const data = new Map<string, string>()
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) }
}

describe("contents entry memory", () => {
  it("remembers the entry count per book", () => {
    const store = memoryStore()
    expect(rememberedEntryCount("raven", store)).toBeNull()
    rememberEntryCount("raven", 1, store)
    expect(rememberedEntryCount("raven", store)).toBe(1)
    expect(rememberedEntryCount("other", store)).toBeNull()
  })

  it("draws the remembered number of rows, between 1 and 12, else 3", () => {
    expect(placeholderRows(null)).toBe(3)
    expect(placeholderRows(0)).toBe(1)
    expect(placeholderRows(1)).toBe(1)
    expect(placeholderRows(40)).toBe(12)
  })

  it("reads the book from the path", () => {
    expect(bookOfPath("/pipeline/raven/toc")).toBe("raven")
    expect(bookOfPath("/pipeline/my%20book/toc")).toBe("my book")
  })
})
