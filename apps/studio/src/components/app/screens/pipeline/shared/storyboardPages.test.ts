import { expect, it } from "vitest"
import { storyboardPages } from "./storyboardPages"
import type { PipelinePage } from "./usePipelineState"

const section = (sectionId: string, isPruned = false) => ({ sectionId, sectionIndex: 0, sectionType: "text", isActivity: false, isPruned, textPreview: "" })
const page = (more: Partial<PipelinePage>) => ({ pageId: "p1", isDiscarded: false, sections: [section("a"), section("b")], ...more }) as PipelinePage

it("leaves a book with no fixed-layout page as it is", () => {
  const pages = [page({}), page({ renderOwners: null })]
  expect(storyboardPages(pages)).toBe(pages)
})

it("lists a fixed-layout page's own section in place of Sectioning's", () => {
  const plain = page({})
  const fixed = page({ isDiscarded: true, renderOwners: { status: "positioned", version: 2, sections: [section("fixed")] } })
  const [first, second] = storyboardPages([plain, fixed])
  expect(first).toBe(plain)
  expect(second.sections.map((each) => each.sectionId)).toEqual(["fixed"])
  // Sectioning left out every one of its sections; the page drawn from the PDF is still in the book.
  expect(second.isDiscarded).toBe(false)
})

it("shows nothing for a fixed layout that can't be read, never Sectioning's sections", () => {
  expect(storyboardPages([page({ renderOwners: { status: "unreadable", version: 2 } })])[0]).toMatchObject({ sections: [], isDiscarded: false })
})
