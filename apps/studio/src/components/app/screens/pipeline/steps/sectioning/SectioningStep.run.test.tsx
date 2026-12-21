// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const run = vi.hoisted(() => ({
  sectioning: "running" as string,
  extract: "done" as string,
  readAt: 1,
  planned: [] as { pageId: string; pageNumber: number; pdfPages: number[] }[],
  before: new Map<string, number>(),
  skipped: new Set<string>(),
  open: null as string | null,
  checksBusy: false,
}))
const activity = (state: string) => ({ state, isActive: state === "running" || state === "queued", steps: [] })

vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)) }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ i18n: { locale: "en", _: (value: unknown) => String(value) }, t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => () => {}, useSearch: () => ({}) }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ isPending: false, isError: false, error: null, dataUpdatedAt: run.readAt, refetch: () => {} }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ sectioningBeforeRun: run.before, skippedPageIds: run.skipped }) }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (value: string) => value }))
vi.mock("@/components/app/lab/variants", () => ({ useVariant: () => "a" }))
vi.mock("@/components/app/screens/pipeline/canvas/PageThumb", () => ({ PageThumb: ({ pageId }: { pageId: string }) => <img alt={`picture of ${pageId}`} /> }))
vi.mock("@/components/app/screens/pipeline/runs/useRunActivity", () => ({ useStageActivity: (stage: "sectioning" | "extract") => activity(run[stage]) }))
vi.mock("@/components/app/screens/pipeline/runs/useSectioningRun", () => ({ useSectioningRun: () => ({ run: () => {}, canRun: true, hasProvider: true }) }))
vi.mock("@/components/app/screens/pipeline/runs/useStageRerun", () => ({ useStageRerun: () => ({}) }))
vi.mock("@/components/app/screens/pipeline/runs/useRerunConfirm", () => ({ useRerunConfirm: () => ({ request: () => {}, canRun: true, disabledReason: null, dialogs: null }) }))
vi.mock("@/components/app/screens/pipeline/runs/view/StatusRow", () => ({ useStatusRow: () => ({ node: null, showing: null }) }))
vi.mock("../shared/oldgrid/usePlannedPages", () => ({ usePlannedPages: () => ({ planned: run.planned, ratio: null }) }))
vi.mock("@/components/app/screens/pipeline/outcome/StageOutcomeRow", () => ({ StageOutcomeRow: () => null }))
vi.mock("@/components/app/screens/pipeline/shared/usePageAspect", () => ({ isLandscapeRatio: () => false, isSpreadPageId: () => false, usePageAspect: () => ({ known: true, ratio: 0.75, fitOf: () => "cover" }) }))
vi.mock("../shared/problems/useStageProblem", () => ({ useStageProblem: () => ({ problem: null }) }))
vi.mock("../shared/usePageParam", () => ({ usePageParam: () => ({ pageParam: run.open, openPage: () => {}, closeDetail: () => {} }) }))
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
vi.mock("./SectioningPageDetail", () => ({ SectioningPageDetail: () => null }))
vi.mock("./page/SectioningPageView", () => ({ SectioningPageView: () => null }))
vi.mock("./page/usePartChecks", () => ({ usePartChecks: ({ busy }: { busy: boolean }) => (run.checksBusy = busy, { needsLook: new Set(), checkedPages: new Set(), reasonOf: () => null }) }))
vi.mock("./page/partWords", () => ({ usePartWords: () => ({ page: (page: { pageNumber: number }) => `Page ${page.pageNumber}` }) }))
vi.mock("./SectioningPageCard", () => ({ kindLine: () => "", SectioningPageCard: ({ page }: { page: { pageNumber: number } }) => <div>done {page.pageNumber}</div> }))
vi.mock("./SectioningWaitStrip", () => ({ SectioningWaitStrip: () => null }))
vi.mock("./useSectioningNotes", () => ({ useSectioningNotes: () => [] }))
const { SectioningStep } = await import("../SectioningStep")

const pages = (counts: number[]) => counts.map((sectionCount, index) => ({ pageId: `pg00${index + 1}`, pageNumber: index + 1, sectionCount, sections: [], prunedSections: [], textPreview: "" }))
const step = (counts: number[], versions: number[] = []) => <SectioningStep {...({ label: "book", plugin: { slug: "sectioning", hex: "#0891b2" }, pages: pages(counts).map((page, index) => ({ ...page, sectioningVersion: versions[index] ?? null })), frame: {} } as unknown as Parameters<typeof SectioningStep>[0])} />
const working = () => [...document.querySelectorAll("[data-working-card]")].map((card) => `${card.getAttribute("data-working-card")}: ${card.textContent}`)

beforeEach(() => Object.assign(run, { sectioning: "running", extract: "done", readAt: 1, planned: [], before: new Map(), skipped: new Set(), open: null }))
afterEach(cleanup)

it("goes straight to the grid: every page without parts has its picture, its number and a spinner", () => {
  const { rerender } = render(step([0, 0, 0]))
  expect(screen.queryByText("landing")).toBeNull()
  expect(working()).toEqual(["working: Page 1Sectioning…", "working: Page 2Sectioning…", "working: Page 3Sectioning…"])
  expect(screen.getByAltText("picture of pg002")).toBeTruthy()
  rerender(step([0, 2, 0]))
  expect(screen.getByText("done 2")).toBeTruthy()
  expect(working()).toHaveLength(2)
})

it("says Waiting, without a spinner, while the run is queued or Extract is still at work", () => {
  run.sectioning = "queued"
  const { rerender } = render(step([0]))
  expect(working()).toEqual(["waiting: Page 1Waiting"])
  Object.assign(run, { sectioning: "idle", extract: "running", planned: [{ pageId: "pg002", pageNumber: 2, pdfPages: [2] }] })
  rerender(step([0]))
  expect(working()).toEqual(["waiting: Page 1Waiting", "waiting: Page 2Waiting"])
})

it.each(["error", "idle"])("goes back to the landing when the run ends as %s before its first page, and gives it the focus", async (state) => {
  const { rerender } = render(step([0, 0]))
  run.sectioning = state
  rerender(step([0, 0]))
  expect(working()).toEqual([])
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 40))))
  expect(document.activeElement).toBe(screen.getByText("landing"))
})

it("keeps the grid after a good end until the page list is read again, then shows what it says", () => {
  const { rerender } = render(step([0]))
  run.sectioning = "done"
  rerender(step([0]))
  expect(working()).toEqual(["working: Page 1Sectioning…"])
  run.readAt = Date.now() + 1000
  rerender(step([1]))
  expect(screen.getByText("done 1")).toBeTruthy()
})

const done = () => [...document.body.querySelectorAll("div")].filter((node) => node.children.length === 0 && /^done \d$/.test(node.textContent ?? "")).map((node) => node.textContent)
const before = () => new Map([["pg001", 3], ["pg002", 1]])

it("hides the old parts of a page being replaced until its new ones are saved, and leaves the others alone", () => {
  run.before = before()
  run.sectioning = "queued"
  const { rerender } = render(step([2, 2, 2], [3, 1, 5]))
  expect(working()).toEqual(["waiting: Page 1Waiting", "waiting: Page 2Waiting"])
  expect(done()).toEqual(["done 3"])
  run.sectioning = "running"
  rerender(step([2, 1, 2], [3, 2, 5]))
  expect(working()).toEqual(["working: Page 1Sectioning…"])
  expect(done()).toEqual(["done 2", "done 3"])
})

it("shows the saved parts when the versions the run started with are not known", () => {
  render(step([2, 2], [3, 1]))
  expect(working()).toEqual([])
  expect(done()).toEqual(["done 1", "done 2"])
})

it("brings back a page the run skipped", () => {
  Object.assign(run, { before: before(), skipped: new Set(["pg002"]) })
  render(step([2, 2], [3, 1]))
  expect(done()).toEqual(["done 2"])
  expect(working()).toHaveLength(1)
})

it("keeps the last pages waiting after a good end until their new parts are read, never as pages without parts", () => {
  run.before = before()
  const { rerender } = render(step([2, 2], [3, 1]))
  run.sectioning = "done"
  rerender(step([2, 2], [3, 1]))
  expect(screen.queryByText("landing")).toBeNull()
  expect(working()).toEqual(["working: Page 1Sectioning…", "working: Page 2Sectioning…"])
  expect(run.checksBusy).toBe(true)
  rerender(step([1, 1], [4, 2]))
  expect(done()).toEqual(["done 1", "done 2"])
})
