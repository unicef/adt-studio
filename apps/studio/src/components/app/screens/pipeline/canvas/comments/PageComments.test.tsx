// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"

const comment = (id: string, section: string, body: string, extra: object = {}) => ({
  id, version: 1, page_section_id: section, parent_id: null, author_name: "Ana", author_color: "#12a594", body,
  anchor: { selector: '[data-id="p1"]', xOffsetPct: 50, yOffsetPct: 50 }, resolved_at: null, edited_at: null, deleted_at: null, created_at: "2026-01-01T00:00:00Z", ...extra,
})
const state = vi.hoisted(() => ({
  published: { data: { record: {}, publication: { current_version: 2 } } } as object,
  list: { data: undefined as unknown, isPending: false, isError: false },
  pages: { data: [] as unknown[] },
  reply: { mutateAsync: vi.fn() },
  resolve: { mutateAsync: vi.fn() },
  doc: null as Document | null,
}))
vi.mock("@lingui/core/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).coreMacro)
vi.mock("@lingui/react/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).reactMacro)
vi.mock("@/hooks/use-book-publication", () => ({ useBookPublication: () => state.published }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => state.pages }))
vi.mock("@/hooks/use-publication-feedback", () => ({
  publicationCommentsKey: () => ["c"],
  usePublicationComments: () => state.list,
  useAuthorIdentity: () => ({ authorName: null }),
  useReplyToThread: () => state.reply,
  useResolveThread: () => state.resolve,
}))
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: async () => {} }) }))
const rect = { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 } as DOMRect
const canvas = { frame: () => ({ getDocument: () => state.doc, getIframeRect: () => rect }) }
vi.mock("../editing/CanvasEditing", () => ({ useCanvasEditing: () => canvas }))

const { PageCommentsProvider, commentedPages, nextCommentedPage } = await import("./PageComments")
const { CommentsPanel } = await import("@/components/app/screens/pipeline/plugins/comments/CommentsPanel")
const { setRightPanelTab } = await import("@/components/app/screens/pipeline/shared/rightPanelTab")

const { useCommentsMode } = await import("@/components/pipeline/stages/storyboard/components/feedback/use-comments-mode")

const page = (pageId: string, pageNumber: number, sections: string[]) => ({ pageId, pageNumber, sections: sections.map((sectionId, sectionIndex) => ({ sectionId, sectionIndex })) }) as unknown as PipelinePage
const pages = [page("pg1", 1, ["a"]), page("pg2", 2, ["b", "c"])]
const openPage = vi.fn()

function show(current: PipelinePage | null = pages[1]) {
  return render(<PageCommentsProvider label="book" page={current} pages={pages} onOpenPage={openPage}><div data-canvas-section="0" /><div data-canvas-section="1" /><CommentsPanel pageName={current ? `Page ${current.pageNumber}` : null} /></PageCommentsProvider>)
}

beforeEach(() => {
  sessionStorage.clear()
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const frame = document.implementation.createHTMLDocument()
  frame.body.innerHTML = '<div id="content"><p data-id="p1">Raven flew up.</p></div>'
  state.doc = frame
  state.pages = { data: pages }
  state.list = { data: { comments: [comment("c1", "b", "Too long"), comment("c2", "c", "Was here", { anchor: { selector: '[data-id="gone"]', xOffsetPct: 1, yOffsetPct: 1 }, version: 2 }), comment("c3", "a", "Other page")] }, isPending: false, isError: false }
  state.reply.mutateAsync.mockReset().mockResolvedValue({})
  state.resolve.mutateAsync.mockReset().mockResolvedValue({})
  openPage.mockReset()
  setRightPanelTab("comments")
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(3500)))

describe("the page's comments", () => {
  it("lists the comments of every section of the page, the ones whose place is gone under their own heading", async () => {
    show()
    await settle()
    expect(screen.getByText("Too long")).toBeTruthy()
    expect(screen.getByText("Raven flew up.")).toBeTruthy()
    expect(screen.queryByText("Other page")).toBeNull()
    expect(screen.getByText("Without a pin")).toBeTruthy()
    expect(screen.getByText("What this comment was on isn't on the page any more.")).toBeTruthy()
  })

  it("doesn't call a place gone while the page is still settling, nor on a section it can't look into", async () => {
    show()
    expect(screen.queryByText(/isn't on the page any more/)).toBeNull()
    cleanup()
    state.doc = null
    show()
    await settle()
    expect(screen.queryByText(/isn't on the page any more/)).toBeNull()
    expect(screen.getAllByText("Its place can't be shown on this section right now.")).toHaveLength(2)
  })

  it("keeps the words of a reply that didn't send", async () => {
    state.reply.mutateAsync.mockRejectedValueOnce(new Error("no"))
    show()
    await settle()
    fireEvent.click(screen.getByText("Too long"))
    const field = screen.getByRole("textbox") as HTMLTextAreaElement
    fireEvent.change(field, { target: { value: "Done" } })
    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true })
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("That reply didn't send."))
    expect(field.value).toBe("Done")
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(field.value).toBe(""))
    expect(state.reply.mutateAsync).toHaveBeenLastCalledWith({ parentId: "c1", pageSectionId: "b", body: "Done" })
  })

  it("keeps a reply being written while another comment is read, until it is sent", async () => {
    show()
    await settle()
    fireEvent.click(screen.getByText("Too long"))
    const field = () => screen.getByRole("textbox") as HTMLTextAreaElement
    fireEvent.change(field(), { target: { value: "Half a" } })
    fireEvent.click(screen.getByRole("button", { name: "Next comment" }))
    expect(field().value).toBe("")
    fireEvent.keyDown(field(), { key: "Escape" })
    fireEvent.click(screen.getByText("Too long"))
    expect(field().value).toBe("Half a")
    fireEvent.click(screen.getByRole("button", { name: "Reply" }))
    await waitFor(() => expect(field().value).toBe(""))
    fireEvent.keyDown(field(), { key: "Escape" })
    fireEvent.click(screen.getByText("Too long"))
    expect(field().value).toBe("")
  })

  it("opens the comment another screen asked for, once, also when another tab was open", async () => {
    setRightPanelTab("ai")
    const mode = renderHook(() => useCommentsMode("book")).result
    act(() => mode.current.open("c2", "c"))
    show()
    await settle()
    expect(screen.getByRole("group").textContent).toContain("Was here")
    fireEvent.keyDown(screen.getByRole("group"), { key: "Escape" })
    cleanup()
    show()
    await settle()
    expect(screen.queryByRole("group")).toBeNull()
  })

  it("resolves only after the time to undo", async () => {
    show()
    await settle()
    fireEvent.click(screen.getByText("Too long"))
    fireEvent.click(screen.getByRole("button", { name: "Resolve" }))
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    await act(async () => void (await vi.advanceTimersByTimeAsync(5000)))
    expect(state.resolve.mutateAsync).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Resolve" }))
    await act(async () => void (await vi.advanceTimersByTimeAsync(5000)))
    expect(state.resolve.mutateAsync).toHaveBeenCalledWith({ id: "c1", resolved: true })
  })

  it("walks the page's comments and goes back to the list with Escape, on the same row", async () => {
    show()
    await settle()
    fireEvent.click(screen.getByText("Too long"))
    fireEvent.click(screen.getByRole("button", { name: "Next comment" }))
    expect(screen.getByRole("group").textContent).toContain("Was here")
    fireEvent.keyDown(screen.getByRole("group"), { key: "Escape" })
    expect(document.activeElement?.id).toBe("comment-row-c2")
  })

  it("goes to the next page with comments", async () => {
    show()
    fireEvent.click(screen.getByRole("button", { name: "Go to page 1" }))
    expect(openPage).toHaveBeenCalledWith("pg1")
  })

  it("says when the comments can't be reached, and doesn't claim a page has none", () => {
    state.list = { data: undefined, isPending: false, isError: true }
    show()
    expect(screen.getByText("Can't reach the comments right now")).toBeTruthy()
    expect(screen.queryByText("Nothing waiting on this page.")).toBeNull()
  })
})

it("orders the pages with comments as the book, and the next one wraps round", () => {
  const entry = (pageId: string, pageNumber: number, waiting: number) => ({ pageId, pageNumber, waiting, sectionId: "", sectionIndex: 0, latestThreadId: "" })
  const commented = commentedPages([entry("p2", 2, 1), entry("p2", 2, 2), entry("p5", 5, 1)])
  expect(commented).toEqual([{ pageId: "p2", pageNumber: 2, waiting: 3 }, { pageId: "p5", pageNumber: 5, waiting: 1 }])
  const ids = ["p1", "p2", "p3", "p4", "p5", "p6"]
  expect(nextCommentedPage(commented, ids, "p3")?.pageId).toBe("p5")
  expect(nextCommentedPage(commented, ids, "p5")?.pageId).toBe("p2")
  expect(nextCommentedPage(commented.slice(0, 1), ids, "p2")).toBeNull()
})
