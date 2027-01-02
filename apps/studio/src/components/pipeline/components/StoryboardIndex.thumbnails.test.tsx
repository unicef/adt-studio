// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import type { StoryboardClassification } from "@adt/types"
import type { PageSummaryItem, PageSummarySection } from "@/api/client"
import type { CommentedSection } from "../stages/storyboard/components/feedback/use-book-comments"
const mocks = vi.hoisted(() => ({
  image: vi.fn(),
  pages: [] as PageSummaryItem[],
  skipped: new Set<string>(),
  comments: new Map<string, CommentedSection>(),
}))
/** A complete typed page-list row; only `storyboardClassification` carries the server-owned page classification. */
function page(pageId: string, pageNumber: number, storyboardClassification?: StoryboardClassification, sections?: PageSummarySection[]): PageSummaryItem {
  const rows = sections ?? [{ sectionId: `${pageId}_s1`, sectionIndex: 0, sectionType: "text", isActivity: false, isPruned: false, textPreview: `Section of ${pageId}` }]
  return { pageId, pageNumber, hasRendering: true, hasCaptioning: false, textPreview: "", imageCount: 0, wordCount: 0, sectionCount: rows.length, prunedSections: [],
    renderingVersion: 3, sectioningVersion: 1, sections: rows, extractionWarning: null, ...(storyboardClassification ? { storyboardClassification } : {}) }
}
// The descriptor's own message (the msg mock below returns its source text), so the marker's actual "Edited manually" message is visible.
vi.mock("@lingui/react", () => ({ useLingui: () => ({ i18n: { _: (descriptor: string) => descriptor } }) }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray) => s.join(""), plural: () => "comments" }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: () => ({
  getVirtualItems: () => mocks.pages.flatMap((p) => p.sections).map((_, index) => ({ index, start: index * 76, end: (index + 1) * 76 })),
  getTotalSize: () => 76, scrollToIndex: vi.fn(), measureElement: vi.fn(), scrollOffset: 0, scrollRect: { height: 200 },
}) }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: mocks.pages }), usePageImage: mocks.image }))
vi.mock("@/hooks/use-books", () => ({ useBook: () => ({ data: { hasSourcePdf: true } }) }))
vi.mock("@/hooks/use-quizzes", () => ({ useQuizzes: () => ({}) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ skippedPageIds: mocks.skipped }) }))
vi.mock("../stages/storyboard/components/feedback/use-book-comments", () => ({ useBookComments: () => ({ total: mocks.comments.size, bySection: mocks.comments }) }))
vi.mock("../stages/storyboard/components/feedback/use-comments-mode", () => ({ useCommentsMode: () => ({ on: false }) }))
import { StoryboardThumbnailProvider } from "./storyboard-thumbnails"
import { StoryboardIndex } from "./StoryboardIndex"
afterEach(() => { cleanup(); vi.useRealTimers() })
beforeEach(() => {
  mocks.image.mockReset().mockReturnValue({ data: undefined, isLoading: false, isFetching: false, isError: false })
  // The original single-row fixture: rendered (version 3), one unpruned section, no classification field.
  mocks.pages.splice(0, mocks.pages.length, page("pg001", 1, undefined, [{ sectionId: "s1", sectionIndex: 0, sectionType: "", isActivity: false, isPruned: false, textPreview: "First section" }]))
  mocks.skipped.clear(); mocks.comments.clear()
})
it("does not request the source PDF image for a rendered row until its comparison is open", () => {
  vi.useFakeTimers()
  render(<StoryboardIndex bookLabel="book" />)
  expect(mocks.image).toHaveBeenLastCalledWith("book", "pg001", { enabled: false })
  fireEvent.mouseEnter(screen.getByRole("button"))
  expect(mocks.image).toHaveBeenLastCalledWith("book", "pg001", { enabled: false })
  act(() => vi.advanceTimersByTime(800))
  expect(mocks.image).toHaveBeenLastCalledWith("book", "pg001", { enabled: true })
  fireEvent.mouseLeave(screen.getAllByRole("button")[0])
  expect(mocks.image).toHaveBeenLastCalledWith("book", "pg001", { enabled: false })
})
it("keeps the PDF fallback for pruned sections", () => {
  mocks.pages[0].sections[0].isPruned = true
  render(<StoryboardIndex bookLabel="book" />)
  expect(mocks.image).toHaveBeenLastCalledWith("book", "pg001", { enabled: true })
  expect(document.querySelector('img[src*="screenshot"]')).toBeNull()
})

it("requests a PDF fallback when no rendering exists", () => {
  mocks.pages[0].hasRendering = false
  render(<StoryboardIndex bookLabel="book" />)
  expect(mocks.image).toHaveBeenLastCalledWith("book", "pg001", { enabled: true })
})

it("keeps a saved empty Storyboard result out of processing while other pages run", () => {
  mocks.pages[0].hasRendering = false
  mocks.pages[0].renderingVersion = 1
  const onSelectSection = vi.fn()
  render(<StoryboardIndex bookLabel="book" stageRunning onSelectSection={onSelectSection} />)

  const row = screen.getByRole("button")
  expect(row.querySelector(".animate-spin")).toBeNull()
  expect(mocks.image).toHaveBeenLastCalledWith("book", "pg001", { enabled: true })
  expect(row.querySelector('img[src*="screenshot"]')).toBeNull()
  fireEvent.click(row)
  expect(onSelectSection).toHaveBeenCalledWith("pg001", 0)
})

it.each([false, true])("stops processing on page publication, including empty output (hasRendering=%s)", (hasRendering) => {
  mocks.pages[0].hasRendering = false
  mocks.pages[0].renderingVersion = null
  const view = render(<StoryboardIndex bookLabel="book" stageRunning />)
  expect(screen.getByRole("button").querySelector(".animate-spin")).not.toBeNull()

  mocks.pages[0].hasRendering = hasRendering
  mocks.pages[0].renderingVersion = 1
  view.rerender(<StoryboardIndex bookLabel="book" stageRunning />)
  expect(screen.getByRole("button").querySelector(".animate-spin")).toBeNull()
})

it("clears pending processing when the run stops and restores it for an explicitly reset page", () => {
  const view = render(<StoryboardIndex bookLabel="book" stageRunning />)
  expect(screen.getByRole("button").querySelector(".animate-spin")).toBeNull()

  mocks.pages[0].hasRendering = false
  mocks.pages[0].renderingVersion = null
  view.rerender(<StoryboardIndex bookLabel="book" stageRunning />)
  expect(screen.getByRole("button").querySelector(".animate-spin")).not.toBeNull()

  view.rerender(<StoryboardIndex bookLabel="book" stageRunning={false} />)
  expect(screen.getByRole("button").querySelector(".animate-spin")).toBeNull()
})

it.each(["fetching", "queued"])("does not describe %s hover images as missing", mode => {
 vi.useFakeTimers()
 mocks.image.mockReturnValue({isFetching:mode==="fetching",isLoading:false})
 const sidebar=<StoryboardIndex bookLabel="book" />
 render(mode==="queued"?<StoryboardThumbnailProvider scopeKey="book/page" waitForPreview>{sidebar}</StoryboardThumbnailProvider>:sidebar)
 fireEvent.mouseEnter(screen.getByRole("button"));act(()=>vi.advanceTimersByTime(800))
 expect(screen.getByText("Source PDF")).toBeTruthy()
 expect(screen.queryByText("No source image")).toBeNull()
 expect(screen.queryByText("Not rendered yet")).toBeNull()
})
it("shows the existing source-image fallback after a settled failure", () => {
 vi.useFakeTimers();mocks.image.mockReturnValue({isFetching:false,isLoading:false,isError:true})
 render(<StoryboardIndex bookLabel="book" />)
 fireEvent.mouseEnter(screen.getByRole("button"));act(()=>vi.advanceTimersByTime(800))
 expect(screen.getByText("No source image")).toBeTruthy()
})

/* ---------- SPEC-0002 page-list manual marker (row 600, SB-AC-1/12) ---------- */
const manualMarkers = () => screen.queryAllByRole("img", { name: "Edited manually" })
const rowOf = (pageNumber: number) => screen.getAllByRole("button").find(button => within(button).queryByText(`pg ${pageNumber}`))!

it("shows one Edited manually marker only on the page the server classifies manual", () => {
  mocks.pages.splice(0, mocks.pages.length, page("pg001", 1, "manual"), page("pg002", 2, "ai"), page("pg003", 3, "unknown"), page("pg004", 4), page("pg005", 5, "merge-invalidated"))
  render(<StoryboardIndex bookLabel="book" />)
  const markers = manualMarkers()
  expect(markers).toHaveLength(1)
  const [marker] = markers
  expect(rowOf(1).contains(marker)).toBe(true)
  // Tooltip and accessible name use the existing message; the icon is decorative.
  expect(marker.getAttribute("title")).toBe("Edited manually")
  expect(marker.getAttribute("aria-label")).toBe("Edited manually")
  expect(marker.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true")
  for (const pageNumber of [2, 3, 4, 5]) expect(within(rowOf(pageNumber)).queryByRole("img", { name: "Edited manually" })).toBeNull()
  // No persistent legacy/unknown status and no visible pill text.
  expect(screen.queryByText("Legacy · protected")).toBeNull()
  expect(screen.queryByText("Edited manually")).toBeNull()
})

it("reads only the classification field: manual-looking rendering facts on an AI page show nothing; a manual pruned row keeps the marker; no row is invented", () => {
  mocks.pages.splice(0, mocks.pages.length,
    // AI page whose input changed after many rendering versions.
    { ...page("pg001", 1, "ai"), renderingVersion: 9, sectioningVersion: 12 },
    // Manual page whose only displayed section is pruned and whose saved result has no rendered sections.
    { ...page("pg002", 2, "manual", [{ sectionId: "pg002_s1", sectionIndex: 0, sectionType: "text", isActivity: false, isPruned: true, textPreview: "Pruned" }]), hasRendering: false, renderingVersion: 1 },
    // Manual page without sections: still no row.
    page("pg003", 3, "manual", []))
  render(<StoryboardIndex bookLabel="book" />)
  expect(screen.getAllByRole("button")).toHaveLength(2)
  expect(within(rowOf(1)).queryByRole("img", { name: "Edited manually" })).toBeNull()
  expect(within(rowOf(2)).getByRole("img", { name: "Edited manually" })).toBeTruthy()
  expect(manualMarkers()).toHaveLength(1)
})

it("follows each fresh page-list response: AI to manual shows the marker, manual to AI removes it, unknown never shows it", () => {
  // Each refetch is a new response array, as a changed query result is.
  const respond = (classification?: StoryboardClassification) => { mocks.pages = [page("pg001", 1, classification)] }
  respond("ai")
  const view = render(<StoryboardIndex bookLabel="book" />)
  const states: number[] = [manualMarkers().length]
  for (const next of ["manual", "ai", "unknown", "manual", undefined] as const) {
    respond(next)
    view.rerender(<StoryboardIndex bookLabel="book" />)
    states.push(manualMarkers().length)
  }
  expect(states).toEqual([0, 1, 0, 0, 1, 0])
})

it("keeps the activity, skipped and waiting-comment markers as separate elements beside the manual marker; the row still selects its section and opens the hover comparison", () => {
  vi.useFakeTimers()
  mocks.pages.splice(0, mocks.pages.length, page("pg001", 1, "manual", [{ sectionId: "pg001_s1", sectionIndex: 0, sectionType: "activity", isActivity: true, isPruned: false, textPreview: "Activity" }]))
  mocks.skipped.add("pg001")
  mocks.comments.set("pg001_s1", { sectionId: "pg001_s1", pageId: "pg001", sectionIndex: 0, pageNumber: 1, waiting: 2, latestThreadId: "t1" })
  const onSelectSection = vi.fn()
  render(<StoryboardIndex bookLabel="book" onSelectSection={onSelectSection} />)
  const row = rowOf(1)
  const marker = within(row).getByRole("img", { name: "Edited manually" })
  const skipped = within(row).getByTitle("Page skipped")
  const comment = within(row).getByLabelText("comments")
  const activity = row.querySelector(".lucide-puzzle")!.parentElement!
  const elements = [marker, skipped, comment, activity]
  // Four distinct elements on the same thumbnail, none nested in another.
  expect(new Set(elements).size).toBe(4)
  for (const element of elements) {
    expect(element.parentElement).toBe(marker.parentElement)
    for (const other of elements) if (other !== element) expect(element.contains(other)).toBe(false)
  }
  // Distinct corner classes (DOM classes only; no pixel or layout claim in jsdom).
  expect(marker.className).toContain("-top-1"); expect(marker.className).toContain("-left-1")
  expect(activity.className).toContain("-right-1"); expect(comment.className).toContain("-bottom-1")
  // The marker does not swallow row selection.
  fireEvent.click(marker)
  fireEvent.click(row)
  expect(onSelectSection.mock.calls).toEqual([["pg001", 0], ["pg001", 0]])
  // Hover comparison is retained.
  fireEvent.mouseEnter(row); act(() => vi.advanceTimersByTime(800))
  expect(mocks.image).toHaveBeenLastCalledWith("book", "pg001", { enabled: true })
  expect(screen.getByText("Source PDF")).toBeTruthy()
})
