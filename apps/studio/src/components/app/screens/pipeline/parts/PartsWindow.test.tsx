// @vitest-environment jsdom
import { i18n } from "@lingui/core"
import * as Dialog from "@radix-ui/react-dialog"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MergePreview, MergeResult, SplitStatus } from "@/api/client"

interface Mutation {
  mutate: (value: never, options?: { onSuccess?: (result: never) => void; onError?: () => void }) => void
  reset: () => void
  isPending: boolean
  isSuccess: boolean
  isError: boolean
  error: Error | null
}

const book = vi.hoisted(() => ({
  projectId: "",
  title: "The Raven" as string | null,
  loading: false,
  splitMode: true,
  part: null as unknown,
  status: undefined as SplitStatus | undefined,
  hasProvider: true,
  pages: [] as { hasRendering: boolean; sectionCount: number; prunedSections: number[] }[],
  preview: {} as Mutation,
  merge: {} as Mutation,
}))
const startExport = vi.hoisted(() => vi.fn())

vi.mock("@lingui/react/macro", async () => (await import("@/components/parts/testing/linguiMock")).linguiMock)
vi.mock("@lingui/core/macro", async () => (await import("@/components/parts/testing/linguiMock")).linguiCoreMock)
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }))
vi.mock("@/hooks/use-books", () => ({
  useBooks: () => ({ data: [{ label: "raven", title: book.title, projectId: book.projectId }] }),
  useRegenerateBookSummary: () => ({ mutate: vi.fn(), isPending: false, isSuccess: false, isError: false }),
}))
vi.mock("@/hooks/use-parts", () => ({
  usePartInfo: () => ({ data: book.part, isLoading: book.loading }),
  useSplitStatus: () => ({ data: book.status, isLoading: false }),
  usePreviewMerge: () => book.preview,
  useMergePart: () => book.merge,
}))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: book.pages, isPending: false, isError: false }) }))
vi.mock("@/hooks/use-source-pdf-info", () => ({ useSourcePdfInfo: () => ({ data: { pageCount: 12 }, isLoading: false }) }))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: () => ({ data: { merged: { split_mode: book.splitMode } }, isLoading: false }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "" }), useBookStructuredTextAvailability: () => book.hasProvider }))
vi.mock("@/hooks/use-export-watcher", () => ({ useExportWatcher: () => ({ isPreparing: false, startExport }) }))
vi.mock("./PartsPagePicker", () => ({ PartsPagePicker: () => <p>The book's pages</p> }))

import { PartsMark } from "./PartsMark"
import { PartsWindowHost } from "./PartsWindow"
import { openPartsWindow } from "./partsWindow"
import { openExportPopover, useExportPopoverOpen } from "@/components/app/screens/pipeline/export/surfaces/exportPopover"

const range = (startPage: number, endPage: number) => ({ startPage, endPage })

const fresh: SplitStatus = {
  pageCount: 12,
  exported: [],
  exportGaps: [range(1, 12)],
  nextGap: range(1, 12),
  fullySplit: false,
  mergedRanges: [],
  missingRanges: [range(1, 12)],
  fullyMerged: false,
  hasMergeActivity: false,
}
const allOut: SplitStatus = { ...fresh, exported: [range(1, 6), range(7, 12)], exportGaps: [], nextGap: null, fullySplit: true }
const halfBack: SplitStatus = { ...allOut, mergedRanges: [range(1, 6)], missingRanges: [range(7, 12)], hasMergeActivity: true }
const allBack: SplitStatus = { ...allOut, mergedRanges: [range(1, 12)], missingRanges: [], fullyMerged: true, hasMergeActivity: true }
/** The real server's answer for a book extracted here in full, with pages 1-3 handed out and none returned. */
const extractedWhole: SplitStatus = { ...allBack, exported: [range(1, 3)], exportGaps: [range(4, 12)], nextGap: range(4, 12), fullySplit: false, hasMergeActivity: false }

const part: MergePreview = {
  targetLabel: "raven",
  sourceLabel: "raven",
  title: null,
  range: range(7, 9),
  identityMatch: true,
  semanticsMatch: true,
  semanticsDiff: [],
  blocked: false,
  blockReason: null,
  warnings: [],
  addedPageNumbers: [7, 8, 9],
  replacedPageNumbers: [],
  coverage: [{ node: "page-sectioning", pages: 3 }],
} as MergePreview

const idle = (): Mutation => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, isSuccess: false, isError: false, error: null })
const answers = (value: unknown): Mutation => ({ ...idle(), mutate: (_file, options) => options?.onSuccess?.(value as never) })

const built = { hasRendering: true, sectionCount: 1, prunedSections: [] as number[] }

let books = 0
beforeEach(() => {
  i18n.loadAndActivate({ locale: "en", messages: {} })
  Object.assign(book, { projectId: `project-${++books}`, title: "The Raven", loading: false, splitMode: true, part: null, status: fresh, hasProvider: true, pages: [built, { ...built, hasRendering: false }], preview: idle(), merge: idle() })
  startExport.mockReset()
})
afterEach(cleanup)

const Screen = () => (
  <>
    <PartsMark label="raven" />
    <PartsWindowHost label="raven" />
  </>
)
const dialog = () => screen.queryByRole("dialog", { name: "Split & merge" })
const mark = () => document.querySelector("[data-parts-mark]")
const choose = (name = "part.zip", type = "application/zip") => {
  fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: [new File(["x"], name, { type })] } })
}

describe("opening by itself", () => {
  it("doesn't open on top of Export when the visit came for that, not even once Export closes", () => {
    let closeExport = () => {}
    const Export = () => {
      const [, setOpen] = useExportPopoverOpen("raven")
      closeExport = () => setOpen(false)
      return null
    }
    openExportPopover("raven")
    const visit = render(<><Export /><Screen /></>)
    expect(dialog()).toBeNull()
    act(() => closeExport())
    expect(dialog()).toBeNull()
    visit.unmount()
    render(<Screen />)
    expect(dialog()).toBeTruthy()
  })

  it("waits for a window that is already open, then opens, once", async () => {
    const Settings = () => <div role="dialog" data-state="open" aria-modal="true" aria-label="Book settings" />
    const { rerender, unmount } = render(<><Settings /><Screen /></>)
    expect(dialog()).toBeNull()
    expect(localStorage.getItem("adt.parts.window-seen") ?? "").not.toContain(`"${book.projectId}"`)
    rerender(<>{null}<Screen /></>)
    await waitFor(() => expect(dialog()).toBeTruthy())
    unmount()
    render(<Screen />)
    expect(dialog()).toBeNull()
  })

  it("doesn't open over a window that opens together with the book", () => {
    render(<><Dialog.Root open><Dialog.Portal><Dialog.Content aria-describedby={undefined}><Dialog.Title>Book settings</Dialog.Title></Dialog.Content></Dialog.Portal></Dialog.Root><Screen /></>)
    expect(screen.getByRole("dialog", { name: "Book settings" })).toBeTruthy()
    expect(document.querySelector("[data-parts-window]")).toBeNull()
  })

  it("opens the first time a split book is opened, and not the next time", () => {
    const first = render(<Screen />)
    expect(dialog()).toBeTruthy()
    first.unmount()
    render(<Screen />)
    expect(dialog()).toBeNull()
    expect(mark()).toBeTruthy()
  })

  it("remembers it per book: another book, even with the same name, opens it again", () => {
    render(<Screen />).unmount()
    book.projectId = `project-${++books}`
    render(<Screen />)
    expect(dialog()).toBeTruthy()
  })

  it("keeps what it remembers in this app's own storage", () => {
    render(<Screen />)
    expect(JSON.parse(localStorage.getItem("adt.parts.window-seen")!)).toContain(book.projectId)
  })

  it("waits for the book's data, and is not counted as seen before it opened", () => {
    book.loading = true
    const { rerender } = render(<Screen />)
    expect(dialog()).toBeNull()
    expect(localStorage.getItem("adt.parts.window-seen") ?? "").not.toContain(`"${book.projectId}"`)
    book.loading = false
    rerender(<Screen />)
    expect(dialog()).toBeTruthy()
  })

  it.each([
    ["was never split", { splitMode: false }],
    ["is itself a part", { part: { sourceLabel: "big-book", range: range(1, 3) } }],
    ["has every page back", { status: allBack }],
  ])("stays closed on a book that %s", (_name, state) => {
    Object.assign(book, state)
    render(<Screen />)
    expect(dialog()).toBeNull()
  })
})

describe("opening when asked", () => {
  beforeEach(() => render(<Screen />).unmount())

  it("opens from the mark, takes the focus, and gives it back on Esc", async () => {
    render(<Screen />)
    const button = mark() as HTMLElement
    button.focus()
    fireEvent.click(button)
    expect(dialog()?.contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(dialog()).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(button))
  })

  it("opens when it was asked for before the book was on screen", () => {
    openPartsWindow("raven")
    render(<Screen />)
    expect(dialog()).toBeTruthy()
  })

  it("drops a request on a book with nothing to split, instead of opening on a later visit", () => {
    book.splitMode = false
    openPartsWindow("raven")
    render(<Screen />).unmount()
    book.splitMode = true
    render(<Screen />)
    expect(dialog()).toBeNull()
  })

  it("goes back from the pages with Esc before it closes", () => {
    render(<Screen />)
    act(() => openPartsWindow("raven"))
    fireEvent.click(screen.getByRole("button", { name: "See the book & pick pages" }))
    expect(screen.getByText("The book's pages")).toBeTruthy()
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(screen.queryByText("The book's pages")).toBeNull()
    expect(dialog()).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "See the book & pick pages" }))
  })
})

describe("the mark beside the title", () => {
  it.each([
    ["nothing handed out", fresh, "0 of 12 merged"],
    ["parts out", allOut, "0 of 12 merged"],
    ["half back", halfBack, "6 of 12 merged"],
    ["extracted here in full, then partly handed out", extractedWhole, "0 of 12 merged"],
  ])("counts the pages that came back: %s", (_name, status, text) => {
    book.status = status
    render(<Screen />)
    expect(mark()?.textContent).toBe(text)
  })

  it("is gone once every page is back, and on books that were never split", () => {
    book.status = allBack
    const { unmount } = render(<Screen />)
    expect(mark()).toBeNull()
    unmount()
    Object.assign(book, { status: fresh, splitMode: false })
    render(<Screen />)
    expect(mark()).toBeNull()
  })

  it("says which pages an imported part holds, and exports it with one page built, as the classic Export does", () => {
    book.part = { sourceLabel: "big-book", range: range(4, 6) }
    render(<Screen />)
    fireEvent.click(screen.getByRole("button", { name: "Part · pages 4–6" }))
    fireEvent.click(screen.getByRole("button", { name: "Export completed part" }))
    expect(startExport).toHaveBeenCalledWith("project")
  })

  it.each([
    ["none of its pages is built", { hasRendering: false }, "Available once a page is built"],
    ["every page is pruned", { prunedSections: [0] }, "Every page is pruned. Restore at least one section first."],
  ])("does not export a part when %s, and says why", (_, page, why) => {
    Object.assign(book, { part: { sourceLabel: "big-book", range: range(4, 6) }, pages: [{ ...built, ...page }] })
    render(<PartsMark label="raven" />)
    fireEvent.click(screen.getByRole("button", { name: "Part · pages 4–6" }))
    fireEvent.click(screen.getByRole("button", { name: "Export completed part" }))
    expect(startExport).not.toHaveBeenCalled()
    expect(screen.getByText(why)).toBeTruthy()
  })
})

describe("what the window shows", () => {
  it("shows no coverage until a part went out", () => {
    render(<Screen />)
    expect(screen.queryByText("Book coverage")).toBeNull()
    expect(screen.getByRole("button", { name: "Download part" })).toBeTruthy()
  })

  it("shows the coverage, and that the title comes with page 1", () => {
    Object.assign(book, { status: allOut, title: null })
    render(<Screen />)
    expect(screen.getByText("Book coverage")).toBeTruthy()
    expect(screen.getByText(/title and metadata arrive with the part/)).toBeTruthy()
    expect(screen.getByText("The whole book has been split into parts.")).toBeTruthy()
  })

  it("refuses a file that is not a .zip", () => {
    render(<Screen />)
    choose("notes.txt", "text/plain")
    expect(screen.getByRole("alert").textContent).toContain("Select a .zip project archive")
  })

  it("never shows a server error as it came", () => {
    book.preview = { ...idle(), error: new Error("ENOENT: no such file or directory, open '/srv/books/raven.db'") }
    render(<Screen />)
    expect(screen.getByRole("alert").textContent).not.toBe("")
    expect(screen.getByRole("alert").textContent).not.toContain("ENOENT")
  })

  it("does not merge a part of another PDF, and says why", () => {
    book.preview = answers({ ...part, identityMatch: false, blocked: true, blockReason: "raw server reason" })
    render(<Screen />)
    choose()
    expect(screen.getByText(/extracted from a different PDF/)).toBeTruthy()
    expect(screen.queryByText("raw server reason")).toBeNull()
    expect((screen.getByRole("button", { name: "Merge part" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("asks to agree before it merges a part made with other settings", () => {
    book.preview = answers({ ...part, semanticsMatch: false, semanticsDiff: ["render_strategies", "editing_language"] })
    render(<Screen />)
    choose()
    const merge = screen.getByRole("button", { name: "Merge part" }) as HTMLButtonElement
    expect(merge.disabled).toBe(true)
    fireEvent.click(screen.getByRole("checkbox"))
    expect(merge.disabled).toBe(false)
  })

  it("merges the part and says what to run again", () => {
    const result = { addedPages: 3, replacedPages: 0, staleSteps: ["storyboard", "quizzes"], metadataMerged: false, bookSummaryStale: true } as unknown as MergeResult
    Object.assign(book, { status: halfBack, preview: answers(part), merge: answers(result) })
    render(<Screen />)
    choose()
    fireEvent.click(screen.getByRole("button", { name: "Merge part" }))
    expect(screen.getByText(/3 pages added/)).toBeTruthy()
    expect(screen.getByText("Storyboard, Quizzes")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Regenerate book summary" })).toBeTruthy()
    expect(document.activeElement?.textContent).toContain("Merged")
  })

  it("says the book is complete, and still takes another part", () => {
    book.status = allBack
    render(<Screen />)
    act(() => openPartsWindow("raven"))
    expect(screen.getByText("All 12 pages merged in")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Merge another part" }))
    expect(screen.getByRole("button", { name: /Drop a part/ })).toBeTruthy()
  })
})
