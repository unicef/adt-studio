import { describe, expect, it } from "vitest"
import { bookTexts } from "./bookTexts"

const pages = [
  { pageId: "pg001", pageNumber: 1 },
  { pageId: "pg002", pageNumber: 2 },
  { pageId: "pg003", pageNumber: 3 },
]

describe("bookTexts", () => {
  it("takes the page from the first part of the entry id", () => {
    expect(bookTexts([{ id: "pg002_im001", text: "Two" }], pages)).toEqual([{ id: "pg002_im001", pageId: "pg002", pageNumber: 2, text: "Two", inPicture: true }])
  })

  it("leaves out entries with no text or no page", () => {
    const entries = [
      { id: "pg001_t001", text: "" },
      { id: "pg001_t002", text: null },
      { id: "gl_manual_1", text: "A glossary entry" },
      { id: "qz001", text: "A quiz" },
      { id: "pg003_t001", text: "Three" },
    ]
    expect(bookTexts(entries, pages)).toEqual([{ id: "pg003_t001", pageId: "pg003", pageNumber: 3, text: "Three", inPicture: false }])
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

  it("leaves out an element's own audio script, as the counts do", () => {
    expect(bookTexts([{ id: "pg001_im001_audio", text: "Two", locations: [{ role: "element-audio" }] }], pages)).toEqual([])
  })

  it("puts a page's printed text before the descriptions of its pictures", () => {
    const entries = [{ id: "pg001_im001", text: "picture" }, { id: "pg001_n0001", text: "printed" }, { id: "pg002_n0001", text: "next" }]
    expect(bookTexts(entries, pages).map((piece) => piece.text)).toEqual(["printed", "picture", "next"])
  })

  it("is empty with no pages", () => {
    expect(bookTexts([{ id: "pg001_t001", text: "x" }], [])).toEqual([])
  })
})
