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
vi.mock("./useStageOutcome", () => ({ useStageOutcome: () => ({ outcome: null, others: 0 }) }))
const { StoryboardOutcomeFloat } = await import("./StoryboardOutcomeFloat")
afterEach(cleanup)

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
