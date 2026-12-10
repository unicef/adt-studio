import { describe, expect, it } from "vitest"
import { findPageByNumber, pageQueryMatcher } from "./pageJump"

const pages = [
  { pageId: "pg001", pageNumber: 1 },
  { pageId: "pg008009", pageNumber: 8 },
  { pageId: "pg010011", pageNumber: 10 },
]

describe("findPageByNumber", () => {
  it("finds a page by either side of a spread", () => {
    expect(findPageByNumber(pages, "8")?.pageId).toBe("pg008009")
    expect(findPageByNumber(pages, "9")?.pageId).toBe("pg008009")
    expect(findPageByNumber(pages, " 1 ")?.pageId).toBe("pg001")
  })

  it("returns nothing for pages that aren't in the list", () => {
    expect(findPageByNumber(pages, "4")).toBeNull()
    expect(findPageByNumber(pages, "abc")).toBeNull()
  })
})

describe("pageQueryMatcher", () => {
  const book = [
    { pageId: "pg006007", pageNumber: 6, text: "Raven flew" },
    { pageId: "pg008", pageNumber: 8, text: "the end 7" },
    { pageId: "pg009", pageNumber: 9, text: "page 2019 year" },
  ]
  const ids = (query: string) => book.filter(pageQueryMatcher(book, query, (page) => page.text)).map((page) => page.pageId)

  it("finds joined pages by their second number", () => {
    expect(ids("7")).toEqual(["pg006007"])
  })
  it("does not match printed numbers in the text when a page has that number", () => {
    expect(ids("8")).toEqual(["pg008"])
  })
  it("falls back to the text for a number no page has", () => {
    expect(ids("2019")).toEqual(["pg009"])
  })
  it("searches the text for words", () => {
    expect(ids("raven")).toEqual(["pg006007"])
  })
})
