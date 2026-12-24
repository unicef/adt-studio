// @vitest-environment jsdom
import React, { type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import type { PageSummaryItem, SourceAssessmentResponse } from "@/api/client"
import type { SourceAssessment, SourceFinding, SourceFindingKind, SourceSeverity } from "@adt/types"

const state = vi.hoisted(() => ({
  pages: [] as unknown[],
  read: undefined as unknown,
  workingSource: "pdf",
  queueRun: vi.fn(), reassess: vi.fn(), setExtra: vi.fn(), setOnLabelClick: vi.fn(),
}))
vi.mock("@lingui/react/macro", () => {
  const fill = (strings: TemplateStringsArray, values: unknown[]) => strings.reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "")
  return {
    Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
    Plural: ({ value, one, other }: { value: number; one: string; other: string }) => <>{(value === 1 ? one : other).replace("#", String(value))}</>,
    useLingui: () => ({
      t: (strings: TemplateStringsArray, ...values: unknown[]) => fill(strings, values),
      i18n: {
        locale: "en",
        _: (descriptor: { id?: string }) => descriptor.id ?? "",
        number: (value: number) => String(value),
        date: (value: Date) => `on ${value.toISOString().slice(0, 10)}`,
      },
    }),
  }
})
vi.mock("@lingui/core/macro", () => ({
  msg(strings: TemplateStringsArray | { message: string }, ...values: unknown[]) {
    if (!Array.isArray(strings)) return { id: (strings as { message: string }).message }
    return { id: (strings as TemplateStringsArray).reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "") }
  },
  plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)),
}))
vi.mock("@lingui/core", () => ({ i18n: { _: (descriptor: { id: string }) => descriptor.id } }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn(), Link: ({ children }: { children: ReactNode }) => <a>{children}</a> }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: state.pages, isLoading: false }), usePageImage: () => ({}) }))
vi.mock("@/hooks/use-api-key", () => ({
  useApiKey: () => ({ apiKey: "fixture" }),
  useBookStructuredTextStatus: () => ({ available: true, ready: true }),
  useBookRejectedTextProvider: () => null,
}))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({
  stageState: () => "done", stepState: () => "idle", stepProgress: () => undefined,
  stepError: () => undefined, stepWarnings: () => [], stepWarningSource: () => undefined, queueRun: state.queueRun,
  extractRerun: { actions: [], attemptId: null, contentToken: null, blockedReason: "downstream-output" },
}) }))
vi.mock("@/hooks/use-books", () => ({ useBook: () => ({ data: { workingSource: state.workingSource, part: null } }) }))
vi.mock("@/hooks/use-source-assessment", () => ({
  useSourceAssessment: () => ({ data: state.read }),
  useReassessSource: () => ({ mutate: state.reassess, isPending: false, isError: false, error: null }),
}))
vi.mock("../../components/StepViewRouter", () => ({ useStepHeader: () => ({ setExtra: state.setExtra, setOnLabelClick: state.setOnLabelClick }) }))
vi.mock("../../pipeline-i18n", () => ({
  getStageLabelI18n: () => "Extract", getStageRunningLabelI18n: () => "Extracting",
  getStageDescriptionI18n: () => "Read the PDF", getStepLabelI18n: (step: string) => step,
}))
vi.mock("./components/ExtractPageDetail", () => ({ ExtractPageDetail: ({ pageId }: { pageId: string }) => <div data-page-detail={pageId} /> }))
vi.mock("./components/SpreadReview", () => ({ SpreadReview: () => <div data-spread-review /> }))
vi.mock("./BookHeader", () => ({ BookHeader: () => null }))

const { ExtractView } = await import("./ExtractView")
const { SOURCE_FINDING_MESSAGES } = await import("@/lib/source-assessment-messages")
const title = (kind: SourceFindingKind) => (SOURCE_FINDING_MESSAGES[kind].title as { id: string }).id

beforeEach(() => {
  Object.assign(state, { pages: [], read: undefined, workingSource: "pdf" })
  vi.clearAllMocks()
  // The page cards load their image when they scroll into view; jsdom has no observer.
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const pageId = (pageNumber: number) => `pg${String(pageNumber).padStart(3, "0")}`
/** A page as `GET pages` lists it; `kinds` is what the assessment found on it. */
const page = (pageNumber: number, kinds?: SourceFindingKind[], severity: SourceSeverity | null = "warning", over: Partial<PageSummaryItem> = {}) => ({
  pageId: pageId(pageNumber), pageNumber, textPreview: "", wordCount: 0, imageCount: 0, extractionWarning: null,
  ...(kinds ? { sourceFindings: { kinds, severity } } : {}), ...over,
})
const finding = (kind: SourceFindingKind, severity: SourceSeverity, pages: number[], over: Partial<SourceFinding> = {}): SourceFinding => ({
  id: `${kind}-${pages.join("-")}`, kind, severity, pageIds: pages.map(pageId), params: { count: pages.length, total: 4 }, evidence: [],
  recommendation: { type: "action", action: "none" }, ...over,
})
const assessed = (
  findings: SourceFinding[], over: Partial<SourceAssessment> = {}, summary: Partial<SourceAssessment["summary"]> = {},
  response: Partial<SourceAssessmentResponse> = {},
): SourceAssessmentResponse => ({
  version: 1, freshness: "current", assessedWith: { olderRules: false, differentSettings: false },
  assessment: {
    schemaVersion: 1, generatedAt: "2026-12-01T10:00:00.000Z", rulesVersion: 1, trigger: "extract",
    summary: {
      readiness: "degraded", pageCount: 4, pagesWithText: 3, pagesWithFindings: 2, textProfile: "weak", incomplete: [], coverage: "complete", incompletePages: 0,
      counts: { info: findings.filter((item) => item.severity === "info").length, warning: findings.filter((item) => item.severity === "warning").length, critical: findings.filter((item) => item.severity === "critical").length },
      ...summary,
    },
    findings,
    pages: [1, 2, 3, 4].map((pageNumber) => ({ pageId: pageId(pageNumber), pageNumber })),
    ...over,
  } as unknown as SourceAssessment,
  ...response,
})

const card = (pageNumber: number) => screen.getByText(`Page ${pageNumber}`, { selector: "span" }).closest("button") as HTMLButtonElement
const dot = (pageNumber: number) => card(pageNumber).querySelector<HTMLElement>("[data-source-severity]")
const panel = () => document.querySelector<HTMLElement>("[data-source-quality]")
/** The figure on a summary card; the cards come before the finding rows, whose chips carry the same words. */
/** A severity card's number: the line after its label (a line naming the pages may follow). */
const count = (label: string) => within(panel()!).getAllByText(label)[0].nextElementSibling?.textContent

describe("ExtractView with a source assessment (SPEC-0021)", () => {
  it("AC-15: page badges and the sidebar count follow the assessment", () => {
    state.pages = [
      page(1, ["text-layer-empty", "whole-page-figure"], "critical"),
      page(2, ["raster-tiles"], "warning"),
      page(3, ["page-geometry"], "info"),
      // A page the assessment lists without findings, and one from a server that sends no field.
      page(4, [], null),
      page(5),
    ]
    state.read = assessed([])
    render(<ExtractView bookLabel="book" />)

    expect(dot(1)?.dataset.sourceSeverity).toBe("critical")
    expect(dot(1)?.className).toContain("bg-red-600")
    // The findings are named in the tooltip, for sighted users and screen readers alike.
    const named = `Source findings: ${title("text-layer-empty")} and ${title("whole-page-figure")}`
    expect(dot(1)?.getAttribute("title")).toBe(named)
    expect(dot(1)?.getAttribute("aria-label")).toBe(named)
    expect(dot(1)?.getAttribute("role")).toBe("img")
    expect(dot(2)?.dataset.sourceSeverity).toBe("warning")
    expect(dot(2)?.className).toContain("bg-amber-500")
    expect(dot(2)?.getAttribute("title")).toBe(`Source findings: ${title("raster-tiles")}`)
    expect(dot(3)?.dataset.sourceSeverity).toBe("info")
    expect(dot(3)?.className).toContain("bg-slate-400")
    expect(dot(4)).toBeNull()
    expect(dot(5)).toBeNull()
  })

  it("AC-15: the dot is distinct from Sectioning's confirmation that a page had no text layer", () => {
    state.pages = [
      page(1, ["text-layer-empty"], "critical", { extractionWarning: { kind: "text-layer-missing" } as never }),
      page(2, undefined, null, { extractionWarning: { kind: "text-layer-missing" } as never }),
    ]
    state.read = assessed([finding("text-layer-empty", "critical", [1])])
    render(<ExtractView bookLabel="book" />)

    const confirmed = "Confirmed by Sectioning: no embedded text layer. The text was recovered from the page image."
    // Both marks on page 1; only the confirmation on page 2.
    expect(dot(1)).not.toBeNull()
    expect(within(card(1)).getByTitle(confirmed)).not.toBe(dot(1))
    expect(dot(2)).toBeNull()
    expect(within(card(2)).getByTitle(confirmed).getAttribute("aria-label")).toBe(confirmed)
    // The panel's row carries the same confirmation as a count.
    expect(panel()!.querySelector("[data-confirmed-by-sectioning]")?.textContent).toBe("Confirmed by Sectioning: 2 pages.")
  })

  it("AC-28: every surface counts from the latest assessment after each trigger", () => {
    const first = [finding("text-layer-empty", "critical", [1]), finding("raster-tiles", "warning", [2])]
    state.pages = [page(1, ["text-layer-empty"], "critical"), page(2, ["raster-tiles"], "warning"), page(3, [], null)]
    state.read = assessed(first)
    const view = render(<ExtractView bookLabel="book" />)
    expect(count("Critical")).toBe("1")
    expect(count("Warning")).toBe("1")
    expect(panel()!.querySelectorAll("li[data-source-finding]")).toHaveLength(2)
    expect([dot(1), dot(2), dot(3)].map((item) => item?.dataset.sourceSeverity ?? null)).toEqual(["critical", "warning", null])

    // A new version after each trigger: the panel and the badges show what the server now serves.
    for (const trigger of ["settings-change", "spreads-reapply", "reassess"] as const) {
      const next = [...first, finding("script-mismatch", "warning", [3])]
      state.pages = [page(1, ["text-layer-empty"], "critical"), page(2, ["raster-tiles"], "warning"), page(3, ["script-mismatch"], "warning")]
      state.read = assessed(next, { trigger }, {}, { version: 2 })
      view.rerender(<ExtractView bookLabel="book" />)
      expect(count("Critical"), trigger).toBe("1")
      expect(count("Warning"), trigger).toBe("2")
      expect(panel()!.querySelectorAll("li[data-source-finding]"), trigger).toHaveLength(3)
      expect(dot(3)?.dataset.sourceSeverity, trigger).toBe("warning")

      state.pages = [page(1, ["text-layer-empty"], "critical"), page(2, ["raster-tiles"], "warning"), page(3, [], null)]
      state.read = assessed(first, { trigger }, {}, { version: 3 })
      view.rerender(<ExtractView bookLabel="book" />)
      expect(count("Warning"), trigger).toBe("1")
      expect(dot(3), trigger).toBeNull()
    }
  })

  it("AC-28: a book with no node shows Not assessed and no badges", () => {
    state.pages = [page(1), page(2)]
    state.read = { version: null, assessment: null, freshness: null, assessedWith: null }
    render(<ExtractView bookLabel="book" />)

    expect(panel()?.dataset.sourceQuality).toBe("not-assessed")
    expect(within(panel()!).getByText("Not assessed")).toBeTruthy()
    expect(document.querySelectorAll("[data-source-severity]")).toHaveLength(0)
    fireEvent.click(within(panel()!).getByRole("button", { name: "Reassess" }))
    expect(state.reassess).toHaveBeenCalledTimes(1)
    expect(state.queueRun).not.toHaveBeenCalled()
  })

  it("AC-43: an assessment of pages the book no longer has is never shown as current", () => {
    // The server withholds the page fields; the stored version still arrives with the read.
    state.pages = [page(1), page(2)]
    state.read = assessed([finding("text-layer-empty", "critical", [1])], {}, {}, { freshness: "pages-changed" })
    render(<ExtractView bookLabel="book" />)

    expect(panel()?.dataset.sourceQuality).toBe("pages-changed")
    expect(within(panel()!).getByText("The pages changed after this assessment")).toBeTruthy()
    expect(panel()!.querySelectorAll("li[data-source-finding]")).toHaveLength(0)
    expect(panel()!.querySelector("[data-source-readiness]")).toBeNull()
    expect(document.querySelectorAll("[data-source-severity]")).toHaveLength(0)
  })

  it("AC-16: poor readiness never disables run or export", () => {
    const onSelectPage = vi.fn()
    state.pages = [page(1, ["text-layer-empty"], "critical"), page(2, ["text-layer-empty"], "critical")]
    state.read = assessed([finding("text-layer-empty", "critical", [1, 2])], {}, { readiness: "poor", textProfile: "image-only" })
    const { container } = render(<ExtractView bookLabel="book" onSelectPage={onSelectPage} />)

    expect(panel()!.querySelector("[data-source-readiness]")?.getAttribute("data-source-readiness")).toBe("poor")
    // Nothing on the page is disabled because of the grade, and the pages open as before.
    expect(container.querySelectorAll("[disabled], [aria-disabled='true']")).toHaveLength(0)
    fireEvent.click(card(2))
    expect(onSelectPage).toHaveBeenCalledWith("pg002")
    expect(state.queueRun).not.toHaveBeenCalled()
  })

  it("AC-14: a finding's page link opens that page's detail", () => {
    const Harness = () => {
      const [selected, setSelected] = React.useState<string | undefined>(undefined)
      return <ExtractView bookLabel="book" selectedPageId={selected} onSelectPage={(id) => setSelected(id ?? undefined)} />
    }
    state.pages = [page(1), page(2, ["raster-tiles"], "warning")]
    state.read = assessed([finding("raster-tiles", "warning", [2])])
    const { container } = render(<Harness />)

    fireEvent.click(within(panel()!).getByRole("button", { name: "Page 2" }))

    expect(container.querySelector("[data-page-detail]")?.getAttribute("data-page-detail")).toBe("pg002")
  })

  it("the spreads recommendation scrolls to the spread review, above the page grid", () => {
    const scrollIntoView = vi.fn()
    state.pages = [page(1), page(2)]
    state.read = assessed([finding("spreads-unmarked", "warning", [1, 2], { recommendation: { type: "action", action: "mark-spreads" } })])
    const { container } = render(<ExtractView bookLabel="book" />)
    const review = container.querySelector("[data-spread-review]")!.parentElement!
    review.scrollIntoView = scrollIntoView

    fireEvent.click(within(panel()!).getByRole("button", { name: "Go to the spread review" }))

    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    // The panel comes before the spread review, which comes before the pages.
    const order = (element: Element) => [...container.querySelectorAll("*")].indexOf(element)
    expect(order(panel()!)).toBeLessThan(order(review))
    expect(order(review)).toBeLessThan(order(card(1)))
  })

  it("AC-35: an imported ADT book is never assessed", () => {
    state.workingSource = "imported-adt"
    state.pages = [page(1), page(2)]
    state.read = assessed([finding("raster-tiles", "warning", [2])])
    render(<ExtractView bookLabel="book" />)
    expect(panel()).toBeNull()
  })
})
