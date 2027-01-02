// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"

vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)) }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ i18n: { locale: "en" }, t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
const run = vi.hoisted(() => ({ outcome: null as unknown, status: {} as Record<string, unknown>, editing: {} as Record<string, unknown> }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ skippedPageIds: new Set(["skipped"]), stageState: () => "done", ...run.status }) }))
vi.mock("@/components/app/screens/pipeline/canvas/editing/CanvasEditing", () => ({ useCanvasEditing: () => run.editing }))
vi.mock("./useStageOutcome", () => ({ useStageOutcome: () => ({ outcome: run.outcome, others: 0 }) }))
const { StoryboardOutcomeFloat } = await import("./StoryboardOutcomeFloat")
afterEach(cleanup)

const custom = [{ sectionType: "activity_custom" }] as unknown as PipelinePage["sections"]
const failed = (open: string, pages: Array<{ id: string; built?: boolean; custom?: boolean }>) => {
  const all = pages.map(({ id, built = true, custom: own }, index) => ({ pageId: id, pageNumber: index + 1, hasRendering: built, sections: own ? custom : [] })) as unknown as PipelinePage[]
  run.outcome = { slug: "storyboard", kind: "partial", tone: "attention", icon: () => null, title: "", body: "", extras: [], details: null, items: 0, fresh: false, pages: all }
  const rebuild = vi.fn()
  const stale = { rebuild: { rebuild, rebuilding: new Set(), canRebuild: true, disabledReason: null }, page: null, pageOutdated: false, outdatedIds: [], rebuildIds: [], nextId: null, onSelectPage: () => {} }
  render(<TooltipProvider><StoryboardOutcomeFloat label="book" pages={all} page={all.find((page) => page.pageId === open)!} rerun={{} as never} stale={stale as never} retry={{ skipped: false } as never} /></TooltipProvider>)
  return rebuild
}
afterEach(() => void Object.assign(run, { outcome: null, status: {}, editing: {} }))

it("doesn't try a page again over its custom activity, and Try all leaves it out", () => {
  const rebuild = failed("p1", [{ id: "p1", custom: true }, { id: "p2" }, { id: "p3" }])
  const one = screen.getByRole("button", { name: "Try this page" })
  expect(one.getAttribute("aria-disabled")).toBe("true")
  fireEvent.click(one)
  expect(rebuild).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Try all 2" }))
  expect(rebuild).toHaveBeenCalledWith(["p2", "p3"])
})

it("tries a page that was never built, whatever is planned on it", () => {
  const rebuild = failed("p1", [{ id: "p1", custom: true, built: false }])
  fireEvent.click(screen.getByRole("button", { name: "Try this page" }))
  expect(rebuild).toHaveBeenCalledWith(["p1"])
})

const show = (outdatedIds: string[], rebuildIds: string[], open: string | null = null) => {
  const rebuild = vi.fn()
  const page = open ? ({ pageId: open, pageNumber: 2, hasRendering: true } as PipelinePage) : null
  const stale = { rebuild: { rebuild, rebuilding: new Set(), canRebuild: true, disabledReason: null }, page, pageOutdated: !!open, outdatedIds, rebuildIds, nextId: null, onSelectPage: () => {} }
  render(<TooltipProvider><StoryboardOutcomeFloat label="book" pages={[]} page={page} rerun={{} as never} stale={stale as never} retry={{ skipped: false } as never} /></TooltipProvider>)
  return rebuild
}

it("counts only the pages it rebuilds and says which ones it leaves out", () => {
  const rebuild = show(["p1", "p2", "p3"], ["p1", "p3"])
  expect(screen.getByText("3 pages are out of date")).toBeTruthy()
  expect(screen.getByText(/1 page is left out: it has a custom activity/)).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Rebuild 2 pages" }))
  expect(rebuild).toHaveBeenCalledWith(["p1", "p3"])
})

it.each([["the book", null, "Rebuild 1 page"], ["the open page", "p2", "Rebuild page"]])("can't rebuild a custom activity: %s", (_, open, name) => {
  const rebuild = show(["p2"], [], open)
  const button = screen.getByRole("button", { name })
  expect(button.getAttribute("aria-disabled")).toBe("true")
  fireEvent.click(button)
  expect(rebuild).not.toHaveBeenCalled()
})

const book = (open: string, ids: Array<[string, boolean]>, stale: Record<string, unknown> = {}) => {
  const rebuild = vi.fn()
  const onSelectPage = vi.fn()
  const pages = ids.map(([pageId, hasRendering], index) => ({ pageId, pageNumber: index + 1, hasRendering, sections: [{}] })) as unknown as PipelinePage[]
  const notice = { rebuild: { rebuild, rebuilding: new Set(), canRebuild: true, disabledReason: null }, page: null, pageOutdated: false, outdatedIds: [], rebuildIds: [], nextId: null, onSelectPage, ...stale }
  render(<TooltipProvider><StoryboardOutcomeFloat label="book" pages={pages} page={pages.find((page) => page.pageId === open)!} rerun={{} as never} stale={notice as never} retry={{ skipped: false } as never} /></TooltipProvider>)
  return { rebuild, onSelectPage }
}

it("builds the pages with no Storyboard, not the ones left out on purpose, and goes to the next one", () => {
  const { rebuild, onSelectPage } = book("p2", [["p1", false], ["p2", false], ["p3", true], ["skipped", false], ["p5", false]])
  expect(screen.getByText("3 pages have no Storyboard yet")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Next page" }))
  expect(onSelectPage).toHaveBeenCalledWith("p5")
  fireEvent.click(screen.getByRole("button", { name: "Build 3 pages" }))
  expect(rebuild).toHaveBeenCalledWith(["p1", "p2", "p5"])
})

it("doesn't call a page missing while Storyboard is being built", () => {
  run.status = { stageState: () => "running" }
  book("p1", [["p1", false], ["p2", true]])
  expect(screen.queryByText(/no Storyboard yet/)).toBeNull()
})

it("says the source changed only when there is nothing to rebuild for it", () => {
  run.status = { sourceUpdateStages: ["storyboard"] }
  book("p1", [["p1", true]])
  expect(screen.getByText("The source changed after some pages were built")).toBeTruthy()
  cleanup()
  book("p1", [["p1", true]], { outdatedIds: ["p1"], rebuildIds: ["p1"] })
  expect(screen.queryByText(/The source changed/)).toBeNull()
})

it("names the sections whose source changed on the open page, and goes to the next page with any", () => {
  const own = (pageId: string, pageNumber: number, count: number) => ({ pageId, pageNumber, hasRendering: true, sections: Array.from({ length: count }, (_, index) => ({ sectionId: `${pageId}_s${index}`, sectionIndex: index, isPruned: false })) }) as unknown as PipelinePage
  const pages = [own("p1", 1, 3), own("p2", 2, 1), own("p3", 3, 1)]
  const changed = (pageId: string, index: number) => ({ pageId, sectionId: `${pageId}_s${index}`, layout: "reflowable" })
  run.status = { sourceUpdateStages: ["storyboard"], storyboardSourceDifferences: [changed("p1", 0), changed("p1", 2), changed("p3", 0)] }
  const onSelectPage = vi.fn()
  const notice = { rebuild: { rebuild: vi.fn(), rebuilding: new Set(), disabledReason: null }, page: null, pageOutdated: false, outdatedIds: [], rebuildIds: [], nextId: null, onSelectPage }
  render(<TooltipProvider><StoryboardOutcomeFloat label="book" pages={pages} page={pages[0]} rerun={{} as never} stale={notice as never} retry={{ skipped: false } as never} /></TooltipProvider>)
  expect(screen.getByText("The source of 2 pages changed after they were built")).toBeTruthy()
  expect(screen.getByText(/On this page: sections 1 and 3\./)).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: /^Open / }))
  expect(onSelectPage).toHaveBeenCalledWith("p3")
})

it("puts a page saved by someone else first, and discards the changes on it", () => {
  const discard = vi.fn()
  run.editing = { outrun: true, discard }
  book("p1", [["p1", true], ["p2", false]])
  expect(screen.getByText("The saved content changed")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Discard my changes" }))
  expect(discard).toHaveBeenCalled()
})
