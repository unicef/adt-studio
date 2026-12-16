// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
vi.mock("@lingui/core/macro", () => ({ msg: (parts: TemplateStringsArray) => ({ id: parts.join("") }) }))
vi.mock("@lingui/core", () => ({ i18n: { _: (d: { id: string }) => d.id } }))
const { suggestLabel, suggestUniqueLabel } = await import("./bookName")
const { createProjectLabelSchema } = await import("./projectLabelSchema")

const pdf = (name: string) => new File(["%PDF"], name, { type: "application/pdf" })

describe("the book name filled in from a PDF", () => {
  it("adds a number when a book already has the name, ignoring case", () => {
    expect(suggestUniqueLabel(pdf("story.pdf"), ["story"])).toBe("story-2")
    expect(suggestUniqueLabel(pdf("Story.pdf"), ["story"])).toBe("Story-2")
    expect(suggestUniqueLabel(pdf("Story.pdf"), ["story", "STORY-2"])).toBe("Story-3")
    expect(suggestUniqueLabel(pdf("other.pdf"), ["story"])).toBe("other")
  })

  it("is never empty: a name with nothing usable becomes book", () => {
    expect(suggestUniqueLabel(pdf("故事.pdf"), [])).toBe("book")
    expect(suggestUniqueLabel(pdf("故事.pdf"), ["Book"])).toBe("book-2")
  })

  it("drops accents instead of turning them into dashes", () => {
    expect(suggestLabel(pdf("Lição de casa.pdf"))).toBe("Licao-de-casa")
  })

  it("always passes the name field's check", () => {
    const existing = ["story", "book"]
    for (const name of ["story.pdf", "Story.pdf", "故事.pdf", "_x.pdf", "Lição.pdf", `${"a".repeat(300)}.pdf`]) {
      expect(createProjectLabelSchema(existing).safeParse(suggestUniqueLabel(pdf(name), existing)).success, name).toBe(true)
    }
  })
})

describe("the name field's check", () => {
  it("refuses more than 255 characters, the server's limit", () => {
    expect(createProjectLabelSchema([]).safeParse("a".repeat(255)).success).toBe(true)
    expect(createProjectLabelSchema([]).safeParse("a".repeat(256)).success).toBe(false)
  })
})

describe("a filled-in name ending in dots", () => {
  it("drops them, so it can't be another book's folder on Windows", () => {
    expect(suggestLabel(pdf("story..pdf"))).toBe("story")
  })
})
