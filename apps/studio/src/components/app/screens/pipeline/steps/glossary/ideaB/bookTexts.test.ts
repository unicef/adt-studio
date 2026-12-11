import { describe, expect, it } from "vitest"
import { bookTexts } from "./bookTexts"

const pages = [
  { pageId: "pg001", pageNumber: 1 },
  { pageId: "pg002", pageNumber: 2 },
  { pageId: "pg003", pageNumber: 3 },
]

describe("bookTexts", () => {
  it("takes the page from the first part of the entry id", () => {
    expect(bookTexts([{ id: "pg002_im001", text: "Two" }], pages)).toEqual([{ pageId: "pg002", pageNumber: 2, text: "Two" }])
  })

  it("leaves out entries with no text or no page", () => {
    const entries = [
      { id: "pg001_t001", text: "" },
      { id: "pg001_t002", text: null },
      { id: "gl_manual_1", text: "A glossary entry" },
      { id: "qz001", text: "A quiz" },
      { id: "pg003_t001", text: "Three" },
    ]
    expect(bookTexts(entries, pages)).toEqual([{ pageId: "pg003", pageNumber: 3, text: "Three" }])
  })

  it("sorts by page number and keeps the catalog order within a page", () => {
    const entries = [
      { id: "pg003_t001", text: "c" },
      { id: "pg001_t002", text: "a2" },
      { id: "pg002_t001", text: "b" },
      { id: "pg001_t001", text: "a1" },
    ]
    expect(bookTexts(entries, pages).map((piece) => piece.text)).toEqual(["a2", "a1", "b", "c"])
  })

  it("is empty with no pages", () => {
    expect(bookTexts([{ id: "pg001_t001", text: "x" }], [])).toEqual([])
  })
})
