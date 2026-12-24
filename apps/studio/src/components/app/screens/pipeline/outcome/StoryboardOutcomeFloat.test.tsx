// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"

vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)) }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
const run = vi.hoisted(() => ({ outcome: null as unknown }))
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
afterEach(() => void (run.outcome = null))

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
