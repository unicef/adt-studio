// @vitest-environment jsdom
import { cleanup, render, renderHook, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const book = vi.hoisted(() => ({ pages: [] as Record<string, unknown>[], stages: [] as string[], allPruned: false }))
vi.mock("@lingui/core/macro", () => ({
  plural: (value: number, forms: { one: string; other: string }) => (value === 1 ? forms.one : forms.other).replace("#", String(value)),
}))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("@/components/app/screens/pipeline/shared/usePipelineState", () => ({ usePipelineState: () => ({ pages: book.pages }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ sourceUpdateStages: book.stages }) }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: book.pages, isPending: false }) }))
vi.mock("@/hooks/use-all-pages-pruned", () => ({ useAllPagesPruned: () => ({ allPruned: book.allPruned }) }))
const { PreviewNotices } = await import("./PreviewNotices")
const { usePreviewRule } = await import("../usePreviewRule")

const built = { hasRendering: true, renderingVersion: 2, sectioningVersion: 2 }
const CHANGED = "Source content changed after some Storyboard output was saved. The saved output remains available."
beforeEach(() => Object.assign(book, { pages: [built], stages: [], allPruned: false }))
afterEach(cleanup)

it("says nothing about a book that is all built and up to date", () => {
  render(<PreviewNotices label="b" sourceChanged={false} />)
  expect(screen.queryByRole("status")).toBeNull()
})

it("says pages changed and counts the ones not built, without the pruned ones", () => {
  book.pages = [{ ...built, sectioningVersion: 3 }, { hasRendering: false }, { hasRendering: false }, { hasRendering: false, isDiscarded: true }]
  render(<PreviewNotices label="b" sourceChanged={false} />)
  expect(screen.getByText(CHANGED)).toBeTruthy()
  expect(screen.getByText("2 pages aren't built yet, so they aren't in the preview.")).toBeTruthy()
})

it("takes the build's word that the book changed", () => {
  render(<PreviewNotices label="b" sourceChanged />)
  expect(screen.getByText(CHANGED)).toBeTruthy()
})

it("opens from one built page on, unless every page is pruned", () => {
  const block = () => renderHook(() => usePreviewRule("b")).result.current.block
  book.pages = [built, { hasRendering: false }]
  expect(block()).toBeNull()
  book.pages = [{ hasRendering: false }]
  expect(block()).toBe("storyboard-missing")
  book.pages = [built]
  book.allPruned = true
  expect(block()).toBe("all-pruned")
})
