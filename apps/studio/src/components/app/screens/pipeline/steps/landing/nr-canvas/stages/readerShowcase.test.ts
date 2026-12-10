import { describe, expect, it } from "vitest"
import { onePerPage, sampleTerms, splitTerms, uniqueTitles } from "./readerShowcase"

describe("sampleTerms", () => {
  it("picks the longest words, once each, in text order", () => {
    expect(sampleTerms("The extraordinary raven met an unbelievably tired hyena. Extraordinary!")).toEqual(["extraordinary", "unbelievably"])
  })
  it("skips names and capitalised words", () => {
    expect(sampleTerms("Policarpo Quaresma was a determined dreamer")).toEqual(["determined"])
  })
  it("reads accented letters as letters", () => {
    expect(sampleTerms("Policarpo, ingênuo e sonhador, admirável", 1)).toEqual(["admirável"])
  })
  it("falls back to 7-letter words when none has 9", () => {
    expect(sampleTerms("Em conversa com Adelaide, declarou urgente")).toEqual(["conversa", "declarou"])
  })
  it("gives nothing for a text of short words", () => {
    expect(sampleTerms("A cat sat on the mat.")).toEqual([])
  })
})

describe("splitTerms", () => {
  it("puts whole-word matches at the odd indexes, any case", () => {
    expect(splitTerms("Raven saw the raven, not ravens.", ["raven"])).toEqual(["", "Raven", " saw the ", "raven", ", not ravens."])
  })
  it("escapes the terms", () => {
    expect(splitTerms("a (b) c", ["(b)"])).toEqual(["a ", "(b)", " c"])
  })
})

describe("onePerPage", () => {
  it("keeps the first item of each page, sorted by page", () => {
    const items = [{ pageId: "b", pageNumber: 2, k: 1 }, { pageId: "a", pageNumber: 1, k: 2 }, { pageId: "b", pageNumber: 2, k: 3 }]
    expect(onePerPage(items).map((item) => item.k)).toEqual([2, 1])
  })
})

describe("uniqueTitles", () => {
  it("keeps the first of each title, any case or spacing", () => {
    expect(uniqueTitles([{ title: "Triste fim", k: 1 }, { title: " TRISTE FIM ", k: 2 }, { title: "Parte II", k: 3 }]).map((row) => row.k)).toEqual([1, 3])
  })
  it("drops the same title with more words after it", () => {
    expect(uniqueTitles([{ title: "TRISTE FIM EM CORDEL" }, { title: "TRISTE FIM EM CORDEL lima barreto" }, { title: "Triste fimbria" }]).map((row) => row.title)).toEqual(["TRISTE FIM EM CORDEL", "Triste fimbria"])
  })
})
