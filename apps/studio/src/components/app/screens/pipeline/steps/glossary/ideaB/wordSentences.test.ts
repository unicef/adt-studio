import { describe, expect, it } from "vitest"
import { findWordSentences, sentenceParts, wordOrigin } from "./wordSentences"

const texts = [
  { pageId: "pg001", pageNumber: 1, text: "Práticas de Alfabetização e de Matemática, Volume II" },
  { pageId: "pg003", pageNumber: 3, text: "Este volume reúne práticas de alfabetização para as turmas. Outra frase sem nada." },
  { pageId: "pg008", pageNumber: 8, text: "Quem já está alfabetizado também aprende. A alfabetização e a alfabetização de novo!" },
]

describe("findWordSentences", () => {
  it("finds every sentence with the word or another form, case-insensitive, in book order", () => {
    const found = findWordSentences(texts, ["alfabetização", "alfabetizado"], "pt-BR")
    expect(found.sentences.map((s) => s.pageNumber)).toEqual([1, 3, 8, 8])
    expect(found.count).toBe(5)
    expect(found.pages).toBe(3)
    expect(found.sentences[0].sentence).toBe("Práticas de Alfabetização e de Matemática, Volume II")
    expect(found.sentences[1].sentence).toBe("Este volume reúne práticas de alfabetização para as turmas.")
  })

  it("matches whole words only", () => {
    expect(findWordSentences([{ pageId: "p", pageNumber: 1, text: "analfabetização" }], ["alfabetização"]).count).toBe(0)
  })

  it("has nothing for a word with no forms", () => {
    expect(findWordSentences(texts, ["  "]).sentences).toEqual([])
  })

  it("splits a sentence into the parts to underline", () => {
    const last = findWordSentences(texts, ["alfabetização"], "pt-BR").sentences.at(-1)!
    expect(sentenceParts(last).filter((part) => part.match).map((part) => part.text)).toEqual(["alfabetização", "alfabetização"])
    expect(sentenceParts(last).map((part) => part.text).join("")).toBe(last.sentence)
  })
})

describe("wordOrigin", () => {
  it("tells added, edited and AI words apart", () => {
    expect(wordOrigin({ id: "gl_manual_abc_123", source: "manual" })).toBe("added")
    expect(wordOrigin({ id: "gl004", source: "manual" })).toBe("edited")
    expect(wordOrigin({ id: "gl004", source: "ai" })).toBe("ai")
    expect(wordOrigin({ id: "gl004" }, true)).toBe("edited")
    // An AI word without an id, edited and saved: still "edited", not "added".
    expect(wordOrigin({ source: "manual" })).toBe("edited")
  })
})
