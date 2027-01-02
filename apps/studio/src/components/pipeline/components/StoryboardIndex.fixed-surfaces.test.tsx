// @vitest-environment jsdom
// #1206 F1: the Storyboard sidebar lists one row per positioned render owner
// on a fixed-layout page (never a semantic "1/2" row), keeps semantic rows on
// reflowable pages, lists nothing for an unreadable positioned tree, and
// selects rows by the owner's own index.
import React from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ pages: [] as unknown[], selected: [] as Array<[string, number]> }))
const describe = (d: { id?: string; message?: string } | string) => typeof d === "string" ? d : d.message ?? d.id ?? ""
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock("@lingui/react", () => ({ useLingui: () => ({ i18n: { _: describe } }) }))
vi.mock("@lingui/core/macro", () => ({
  msg: (s: TemplateStringsArray, ...v: unknown[]) => ({ message: s.reduce((a, x, i) => a + x + (i < v.length ? String(v[i]) : ""), "") }),
  plural: (n: number) => String(n),
}))
vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: ({ count }: { count: number }) => ({
  getTotalSize: () => count * 76, scrollToIndex: () => {}, measureElement: () => {}, scrollOffset: 0, scrollRect: { height: 10_000 },
  getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, start: index * 76, end: index * 76 + 76 })),
}) }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("./storyboard-thumbnails", () => ({ useStoryboardThumbnail: () => ({ enabled: false, finish: () => {} }) }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: state.pages }), usePageImage: () => ({ data: undefined }) }))
vi.mock("@/hooks/use-books", () => ({ useBook: () => ({ data: { hasSourcePdf: false } }) }))
vi.mock("@/hooks/use-quizzes", () => ({ useQuizzes: () => ({ data: undefined }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ skippedPageIds: new Set() }) }))
vi.mock("@/api/client", () => ({ getSectionScreenshotUrl: () => "/shot" }))
vi.mock("../stages/storyboard/components/feedback/use-book-comments", () => ({ useBookComments: () => ({ total: 0, bySection: new Map() }) }))
vi.mock("../stages/storyboard/components/feedback/use-comments-mode", () => ({ useCommentsMode: () => ({ on: false, setOn: () => {}, open: () => {} }) }))
const { StoryboardIndex } = await import("./StoryboardIndex")

afterEach(() => { cleanup(); state.selected = [] })
const row = (sectionId: string, sectionIndex: number, textPreview: string) => ({ sectionId, sectionIndex, sectionType: "text_only", isActivity: false, isPruned: false, textPreview })
const page = (pageId: string, pageNumber: number, sections: ReturnType<typeof row>[], renderOwners: unknown = null) => ({ pageId, pageNumber, hasRendering: true, renderingVersion: 1, sectioningVersion: 2,
  sectionCount: sections.length, sections, renderOwners, storyboardClassification: "ai" })

it("lists positioned owners on fixed pages and semantic sections elsewhere", () => {
  state.pages = [
    page("pg001", 1, [row("pg001_sec002", 0, "Rivers"), row("pg001_sec003", 1, "Mountains")],
      { status: "positioned", version: 1, sections: [{ ...row("pg001_sec001", 0, "Rivers of the North Mountains"), sectionType: "fixed-layout-page" }] }),
    page("pg002", 2, [row("pg002_sec001", 0, "Lakes"), row("pg002_sec002", 1, "Still water")],
      { status: "positioned", version: 1, sections: [{ ...row("pg002_sec001", 0, "Lakes hold still water"), sectionType: "fixed-layout-page" }] }),
    page("pg003", 3, [row("pg003_sec001", 0, "Reflow one"), row("pg003_sec002", 1, "Reflow two")]),
    page("pg004", 4, [row("pg004_sec001", 0, "Semantic only")], { status: "unreadable", version: 2 }),
  ]
  render(<StoryboardIndex bookLabel="book" selectedPageId="pg002" sectionIndex={0} onSelectSection={(pageId, index) => state.selected.push([pageId, index])} />)
  const rows = screen.getAllByRole("button")
  expect(rows.map(button => button.textContent)).toEqual([
    "Rivers of the North Mountainspg 1",
    "Lakes hold still waterpg 2",
    "Reflow onepg 31/2",
    "Reflow twopg 32/2",
  ])
  // Selecting the collision page's row selects its owner by the owner's index.
  fireEvent.click(rows[1])
  expect(state.selected).toEqual([["pg002", 0]])
  expect(rows[1].className).toContain("font-medium")
})
