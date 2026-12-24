// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import type { SplitStatus } from "@/api/client"

const book = vi.hoisted(() => ({ status: undefined as SplitStatus | undefined, splitMode: false, part: null as unknown }))
const { query, mutation } = vi.hoisted(() => ({
  query: (data: unknown) => ({ data, isLoading: false }),
  mutation: () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, isSuccess: false, error: null }),
}))

vi.mock("@lingui/react/macro", async () => (await import("./testing/linguiMock")).linguiMock)
vi.mock("@lingui/core/macro", async () => (await import("./testing/linguiMock")).linguiCoreMock)
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }))
vi.mock("../../hooks/use-books", () => ({ useBook: () => query({ title: "The Raven", pageCount: 12 }), useRegenerateBookSummary: mutation }))
vi.mock("../../hooks/use-parts", () => ({
  usePartInfo: () => query(book.part),
  useSplitStatus: () => query(book.status),
  usePreviewMerge: mutation,
  useMergePart: mutation,
}))
vi.mock("../../hooks/use-source-pdf-info", () => ({ useSourcePdfInfo: () => query({ pageCount: 12 }) }))
vi.mock("../../hooks/use-debug", () => ({ useActiveConfig: () => query({ merged: { split_mode: book.splitMode } }) }))
vi.mock("../../hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "" }), useBookStructuredTextAvailability: () => true }))
vi.mock("./SplitPreviewDialog", () => ({ SplitPreviewDialog: () => null }))

import { BookPartsPanel } from "./BookPartsPanel"

/** The answer of the real server for a 12-page book extracted here, with pages 1-3 handed out and nothing returned. */
const extractedWhole: SplitStatus = {
  pageCount: 12,
  exported: [{ startPage: 1, endPage: 3 }],
  exportGaps: [{ startPage: 4, endPage: 12 }],
  nextGap: { startPage: 4, endPage: 12 },
  fullySplit: false,
  mergedRanges: [{ startPage: 1, endPage: 12 }],
  missingRanges: [],
  fullyMerged: true,
  hasMergeActivity: false,
}

beforeEach(() => Object.assign(book, { status: undefined, splitMode: false, part: null }))
afterEach(cleanup)

it("stays out of books that were never split", () => {
  book.status = { ...extractedWhole, exported: [] }
  const { container } = render(<BookPartsPanel bookLabel="raven" />)
  expect(container.innerHTML).toBe("")
})

it("does not say every page was merged back when no part ever came back", () => {
  book.status = extractedWhole
  render(<BookPartsPanel bookLabel="raven" />)
  expect(screen.queryByText("This book is fully assembled")).toBeNull()
  expect(screen.getByText("0 of 12 pages merged")).toBeTruthy()
})

it("says so once parts did come back", () => {
  book.status = { ...extractedWhole, hasMergeActivity: true }
  render(<BookPartsPanel bookLabel="raven" />)
  expect(screen.getByText("This book is fully assembled")).toBeTruthy()
  expect(screen.getByText("12 of 12 pages merged")).toBeTruthy()
})

it("keeps the export and the merge for a new split book", () => {
  book.splitMode = true
  book.status = { ...extractedWhole, exported: [], mergedRanges: [], fullyMerged: false }
  render(<BookPartsPanel bookLabel="raven" />)
  expect(screen.getByRole("button", { name: "Download part" })).toBeTruthy()
  expect(screen.getByText("Merge a completed part")).toBeTruthy()
})
