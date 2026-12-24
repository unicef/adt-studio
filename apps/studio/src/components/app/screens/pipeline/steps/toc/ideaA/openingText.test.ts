import { expect, it } from "vitest"
import { openingText, textsBySection } from "./openingText"

const at = (sectionId: string, role = "span") => [{ pageId: sectionId.slice(0, 5), sectionId, role }]
const texts = textsBySection([
  { id: "a0", text: "Spoken", locations: at("pg001_sec001", "element-audio") },
  { id: "a1", text: "1", locations: at("pg001_sec001") },
  { id: "a2", text: "Chapter  ONE", locations: at("pg001_sec001") },
  { id: "a3", text: "", locations: at("pg001_sec001") },
  { id: "b1", text: "Two", locations: at("pg002_sec001") },
  { id: "word", text: "no place" },
])
const entry = { sectionId: "pg001_sec001", chapterId: "a2", title: "Renamed" }

it("frames the heading the entry was made from, whatever the entry says now", () => {
  expect(openingText(entry, texts)).toBe("a2")
})

it("once pointed at another section, frames the text with its title, else the first one", () => {
  expect(openingText({ ...entry, chapterId: "b1", title: "Chapter one" }, texts)).toBe("a2")
  expect(openingText({ ...entry, chapterId: "b1" }, texts)).toBe("a1")
  expect(openingText({ ...entry, sectionId: "pg002_sec001" }, texts)).toBe("b1")
})

it("frames nothing in a section with no text, or for an entry with no page", () => {
  expect(openingText({ ...entry, sectionId: "pg003_sec001" }, texts)).toBeNull()
  expect(openingText({ ...entry, sectionId: "" }, texts)).toBeNull()
})
