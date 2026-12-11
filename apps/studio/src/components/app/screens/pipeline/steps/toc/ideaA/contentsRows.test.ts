import { describe, expect, it } from "vitest"
import type { TocEntry } from "@/api/client"
import { entriesByPage, entryPageNumber, firstSectionOn, visibleEntries } from "./contentsRows"

const entry = (id: string, title: string, sectionId = "", level = 1): TocEntry => ({ id, title, sectionId, href: "", chapterId: "", level })
const entries = [entry("a", "LIVRO DO ESTUDANTE", "pg003_sec001"), entry("b", "CARO ESTUDANTE", "pg004_sec001", 2), entry("c", "GLOSSÁRIO"), entry("d", "Gone", "pg099_sec001", 2)]
const sectionPages = new Map([
  ["pg003_sec001", 3],
  ["pg004_sec001", 4],
  ["pg004_sec002", 4],
])
const hasPage = (e: TocEntry) => entryPageNumber(e, sectionPages) != null

describe("contents rows", () => {
  it("knows where an entry opens", () => {
    expect(entryPageNumber(entries[0], sectionPages)).toBe(3)
    expect(entryPageNumber(entries[2], sectionPages)).toBeNull()
    expect(entryPageNumber(entries[3], sectionPages)).toBeNull()
    expect(entryPageNumber(entries[0], null)).toBeUndefined()
  })
  it("filters by chip and search", () => {
    const isEdited = (e: TocEntry) => e.id === "b"
    expect(visibleEntries(entries, { chip: null, search: "", isEdited, hasPage }).length).toBe(4)
    expect(visibleEntries(entries, { chip: "edited", search: "", isEdited, hasPage }).map((e) => e.id)).toEqual(["b"])
    expect(visibleEntries(entries, { chip: "nopage", search: "", isEdited, hasPage }).map((e) => e.id)).toEqual(["c", "d"])
    expect(visibleEntries(entries, { chip: null, search: "estudante", isEdited, hasPage }).map((e) => e.id)).toEqual(["a", "b"])
  })
  it("points an entry at a page's first section", () => {
    const sections = [...sectionPages].map(([sectionId, pageNumber]) => ({ sectionId, pageNumber, href: "", title: "" }))
    expect(firstSectionOn(4, sections)?.sectionId).toBe("pg004_sec001")
    expect(firstSectionOn(5, sections)).toBeNull()
  })
  it("groups entries by the page they open on", () => {
    const byPage = entriesByPage(entries, sectionPages)
    expect([...byPage.keys()]).toEqual([3, 4])
    expect(byPage.get(4)?.map((e) => e.id)).toEqual(["b"])
  })
})
