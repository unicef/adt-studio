import { describe, expect, it } from "vitest"
import type { GlossaryRow } from "../glossaryRows"
import { chipCounts, visibleWords } from "./visibleWords"
import { wordOrigin } from "./wordSentences"

const row = (word: string, extra: Partial<GlossaryRow> = {}): GlossaryRow => ({ _key: word, id: `gl_${word}`, word, definition: `meaning of ${word}`, variations: [], emojis: [], ...extra })
const rows = [
  row("leitura"),
  row("escrita", { source: "manual" }),
  row("capítulo", { pruned: true }),
  row("cerâmica", { id: "gl_manual_x_1", source: "manual", variations: ["cerâmicas"] }),
]
const originOf = (r: GlossaryRow) => wordOrigin(r)

describe("visibleWords", () => {
  it("keeps hidden words in place without a chip", () => {
    expect(visibleWords(rows, { chip: null, search: "", originOf }).map((r) => r.word)).toEqual(["leitura", "escrita", "capítulo", "cerâmica"])
  })
  it("filters by chip", () => {
    expect(visibleWords(rows, { chip: "edited", search: "", originOf }).map((r) => r.word)).toEqual(["escrita"])
    expect(visibleWords(rows, { chip: "added", search: "", originOf }).map((r) => r.word)).toEqual(["cerâmica"])
    expect(visibleWords(rows, { chip: "hidden", search: "", originOf }).map((r) => r.word)).toEqual(["capítulo"])
  })
  it("searches the word, the meaning and the other forms", () => {
    expect(visibleWords(rows, { chip: null, search: "CERÂMICAS", originOf }).map((r) => r.word)).toEqual(["cerâmica"])
    expect(visibleWords(rows, { chip: null, search: "meaning of leit", originOf }).map((r) => r.word)).toEqual(["leitura"])
  })
  it("counts the chips", () => {
    expect(chipCounts(rows, originOf)).toEqual({ edited: 1, added: 1, hidden: 1 })
  })
})
