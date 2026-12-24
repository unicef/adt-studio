// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { BookSummary, SplitStatus } from "@/api/client"
import { takePartsWindowRequest } from "@/components/app/screens/pipeline/parts/partsWindow"

const status = vi.hoisted(() => ({ current: undefined as SplitStatus | undefined }))
const navigate = vi.hoisted(() => vi.fn())
const ui = vi.hoisted(() => ({ current: "new" as "new" | "classic" }))

vi.mock("@lingui/react/macro", async () => (await import("@/components/parts/testing/linguiMock")).linguiMock)
vi.mock("@lingui/core/macro", async () => (await import("@/components/parts/testing/linguiMock")).linguiCoreMock)
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a>,
  useNavigate: () => navigate,
}))
vi.mock("@/hooks/use-parts", () => ({ useSplitStatus: () => ({ data: status.current, isLoading: false }) }))
vi.mock("@/hooks/use-pipeline-ui", () => ({ getPipelineUi: () => ui.current }))
vi.mock("../../BookCover", () => ({ BookCover: () => null }))
vi.mock("../../data", () => ({ toBookVM: (book: BookSummary) => ({ displayTitle: book.label, authors: "", lang: "en" }) }))

import { SplitMasterDetail } from "./SplitMasterDetail"

const book = (split: Partial<NonNullable<BookSummary["split"]>> = {}) =>
  ({
    label: "raven",
    split: { totalPages: 12, exportedParts: 1, splitPages: 3, mergedPages: 0, fullySplit: false, fullyMerged: false, ...split },
  }) as BookSummary

const base: SplitStatus = {
  pageCount: 12,
  exported: [{ startPage: 1, endPage: 3 }],
  exportGaps: [{ startPage: 4, endPage: 12 }],
  nextGap: { startPage: 4, endPage: 12 },
  fullySplit: false,
  mergedRanges: [],
  missingRanges: [{ startPage: 1, endPage: 12 }],
  fullyMerged: false,
  hasMergeActivity: false,
}

beforeEach(() => {
  navigate.mockReset()
  takePartsWindowRequest("raven")
  sessionStorage.clear()
  ui.current = "new"
  status.current = base
})
afterEach(cleanup)

it("opens the book with the Split & merge window from Manage in book, while parts are still out", () => {
  render(<SplitMasterDetail books={[book()]} locale="en" />)
  fireEvent.click(screen.getByRole("button", { name: "Manage in book" }))
  expect(navigate).toHaveBeenCalledWith({ to: "/pipeline/$label", params: { label: "raven" } })
  expect(takePartsWindowRequest("raven")).toBe(true)
})

it("opens it from Manage in book when every part is back too", () => {
  status.current = { ...base, mergedRanges: [{ startPage: 1, endPage: 12 }], missingRanges: [], fullyMerged: true, hasMergeActivity: true }
  render(<SplitMasterDetail books={[book({ mergedPages: 12, fullyMerged: true })]} locale="en" />)
  expect(screen.getByText("All parts merged — book assembled")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Manage in book" }))
  expect(takePartsWindowRequest("raven")).toBe(true)
})

it("takes a returned part to the merge in the book, not to the import that would add it as another book", () => {
  render(<SplitMasterDetail books={[book()]} locale="en" />)
  expect(document.querySelector('a[href="/books/import"]')).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Import returned .zip" }))
  expect(takePartsWindowRequest("raven")).toBe(true)
})

it("sends someone on the classic pages to the panel there", () => {
  ui.current = "classic"
  render(<SplitMasterDetail books={[book()]} locale="en" />)
  fireEvent.click(screen.getByRole("button", { name: "Manage in book" }))
  expect(navigate).toHaveBeenCalledWith({ to: "/books/$label/$step", params: { label: "raven", step: "book" } })
  expect(sessionStorage.getItem("adt:focus-parts")).toBe("raven")
  expect(takePartsWindowRequest("raven")).toBe(false)
})

it("does not call a book extracted whole assembled when no part ever came back", () => {
  // The answer of the real server for a 12-page book extracted here, with pages 1-3 handed out.
  status.current = { ...base, mergedRanges: [{ startPage: 1, endPage: 12 }], missingRanges: [], fullyMerged: true }
  render(<SplitMasterDetail books={[book({ mergedPages: 12, fullyMerged: true })]} locale="en" />)
  expect(screen.queryByText("All parts merged — book assembled")).toBeNull()
  expect(screen.getAllByText("0/1").length).toBeGreaterThan(0)
})
