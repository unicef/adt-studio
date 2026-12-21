// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const run = vi.hoisted(() => ({ extract: "running" as string, read: "running" as string, readAt: 1, config: {} as Record<string, unknown> }))
const activity = (state: string) => ({ state, isActive: state === "running" || state === "queued", steps: [] })

vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)) }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ i18n: { locale: "en", _: (value: unknown) => String(value) }, t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: { ratio: 0.7 }, isError: false }) }))
vi.mock("@/hooks/use-source-pdf-info", () => ({ sourcePdfLayoutQuery: () => ({}), useSourcePdfInfo: () => ({ data: { pageCount: 8 } }) }))
vi.mock("@/hooks/use-book-config", () => ({ useBookConfig: () => ({ data: { config: run.config } }) }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ isPending: false, isError: false, error: null, dataUpdatedAt: run.readAt, refetch: () => {} }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ stepState: () => run.read, stageState: () => "idle" }) }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (value: string) => value }))
vi.mock("@/components/app/screens/pipeline/canvas/PageThumb", () => ({ PageThumb: ({ pageId }: { pageId: string }) => <img alt={`picture of ${pageId}`} /> }))
vi.mock("@/components/app/screens/pipeline/runs/useRunActivity", () => ({ useStageActivity: () => activity(run.extract) }))
vi.mock("@/components/app/screens/pipeline/runs/view/StatusRow", () => ({ useStatusRow: () => ({ node: null, showing: null }) }))
vi.mock("@/components/app/screens/pipeline/outcome/StageOutcomeRow", () => ({ StageOutcomeRow: () => null }))
vi.mock("../shared/problems/useStageProblem", () => ({ useStageProblem: () => ({ problem: null }) }))
vi.mock("../shared/usePageParam", () => ({ usePageParam: () => ({ pageParam: null, openPage: () => {}, closeDetail: () => {} }) }))
vi.mock("../shared/usePageNav", () => ({ usePageNav: () => ({ selected: null }) }))
vi.mock("../shared/page-view/useCheckScope", () => ({ useCheckScope: () => ({ list: [] }) }))
vi.mock("../shared/historyRecoveryView", () => ({ historyRecoveryView: () => null }))
vi.mock("../shared/StepShell", () => ({
  StepShell: ({ children }: { children: ReactNode }) => <>{children}</>,
  useStepEmptyView: () => ({ children: <button data-run-primary>landing</button> }),
  useStepLoading: () => false,
  useStepLoadingView: () => ({ children: "loading" }),
}))
vi.mock("../shared/oldgrid/OldGridScreen", () => ({
  OldGridHeading: () => null,
  NoPagesMatch: () => null,
  OldGridScreen: ({ children }: { children: (cameFrom: null) => ReactNode }) => <>{children(null)}</>,
}))
vi.mock("../shared/oldgrid/OldGridStatusLine", () => ({ OldGridStatusLine: () => null }))
vi.mock("../shared/oldgrid/OldGridToolbar", () => ({ OldGridToolbar: () => null }))
vi.mock("../shared/oldgrid/useStatusLineMemory", () => ({ useStatusLineMemory: () => ({}) }))
vi.mock("../shared/oldgrid/useGridFlip", () => ({ useGridFlip: () => null }))
vi.mock("../extract/ExtractHeaderActions", () => ({ ExtractHeaderActions: () => null }))
vi.mock("@/components/app/screens/pipeline/shared/usePageAspect", async (load) => ({ ...(await load<object>()), usePageAspect: (_label: string, pages: unknown[], options: { expected?: number | null }) => ({ known: options.expected != null || pages.length > 0, ratio: options.expected ?? 1, fitOf: () => "cover" }) }))
vi.mock("@/components/app/screens/pipeline/runs/useExtractRun", () => ({ useExtractRun: () => ({ run: () => {}, canRun: true, dialog: null }) }))
vi.mock("../shared/page-view/scopeRail", () => ({ scopeRailEntries: () => [] }))
vi.mock("./useSpreadReview", () => ({ useSpreadReview: () => ({ eligible: false, confirmCount: 0, toConfirm: [], settled: true, picker: null }) }))
vi.mock("./prune-review/useFilteredImages", () => ({ pruneTotals: () => ({}), useFilteredImages: () => ({}) }))
vi.mock("./prune-review/useLeftOutReview", () => ({ useLeftOutVariants: () => ({}), useLeftOutReview: () => ({ needsLook: new Set(), check: { ready: true, checkedPages: new Set() }, aiLayer: null }) }))
vi.mock("./page-view/ExtractPageView", () => ({ ExtractPageView: () => null }))
vi.mock("./ExtractPageCard", () => ({ ExtractPageCard: ({ page }: { page: { pageNumber: number } }) => <div data-page-card>done {page.pageNumber}</div> }))
const { ExtractStep } = await import("../ExtractStep")

const step = (read: string[] = []) => (
  <ExtractStep
    {...({ label: "book", plugin: { slug: "extract", hex: "#2563eb" }, pages: read.map((pageId) => ({ pageId, pageNumber: Number(pageId.slice(2, 5)), imageCount: 0 })), frame: {} } as unknown as Parameters<typeof ExtractStep>[0])}
  />
)
const cards = () =>
  [...document.querySelectorAll("[data-working-card],[data-page-card]")].map((card) =>
    [card.textContent, ...[...card.querySelectorAll("img")].map((image) => /pages\/(\d+)\/thumbnail/.exec(image.src)?.[1])].join(" "),
  )

beforeEach(() => Object.assign(run, { extract: "running", read: "running", readAt: 1, config: { start_page: 3, end_page: 6 } }))
afterEach(cleanup)

it("shows every page of the book's range from the press on, with its PDF picture and a spinner", () => {
  const { rerender } = render(step())
  expect(screen.queryByText("landing")).toBeNull()
  expect(cards()).toEqual(["Page 3Reading… 3", "Page 4Reading… 4", "Page 5Reading… 5", "Page 6Reading… 6"])
  rerender(step(["pg003", "pg004"]))
  expect(cards()).toEqual(["done 3", "done 4", "Page 5Reading… 5", "Page 6Reading… 6"])
})

it("draws a spread as one card with its two pages", () => {
  run.config = { start_page: 2, spread_mode: true }
  const { rerender } = render(step(["pg002"]))
  expect(cards()).toEqual(["done 2", "Page 3Reading… 3 4", "Page 5Reading… 5 6", "Page 7Reading… 7 8"])
  rerender(step(["pg002", "pg003004", "pg007008"]))
  expect(cards()).toEqual(["done 2", "done 3", "Page 5Reading… 5 6", "done 7"])
})

it("joins the spreads marked by hand", () => {
  run.config = { end_page: 4, spread_pairs: [2] }
  render(step())
  expect(cards()).toEqual(["Page 1Reading… 1", "Page 2Reading… 2 3", "Page 4Reading… 4"])
})

it("adds no pages to a resume that only goes on with the pictures", () => {
  run.read = "done"
  render(step(["pg003"]))
  expect(cards()).toEqual(["done 3"])
})

it("says Waiting while the run is queued", () => {
  run.extract = "queued"
  render(step())
  expect(cards()[0]).toBe("Page 3Waiting 3")
})

it.each(["error", "idle"])("goes back to the landing when the run ends as %s before its first page, and gives it the focus", async (state) => {
  const { rerender } = render(step())
  run.extract = state
  rerender(step())
  expect(cards()).toEqual([])
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 40))))
  expect(document.activeElement).toBe(screen.getByText("landing"))
})

it("keeps the grid after a good end until the page list is read again", () => {
  const { rerender } = render(step())
  Object.assign(run, { extract: "done", read: "done" })
  rerender(step())
  expect(cards()).toHaveLength(4)
  run.readAt = Date.now() + 1000
  rerender(step(["pg003", "pg004", "pg005", "pg006"]))
  expect(cards()).toEqual(["done 3", "done 4", "done 5", "done 6"])
})
