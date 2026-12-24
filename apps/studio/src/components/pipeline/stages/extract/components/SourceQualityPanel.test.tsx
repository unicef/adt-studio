// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { SOURCE_FINDING_KINDS, type ExtractRerunStatus, type SourceAssessment, type SourceFinding, type SourceRecommendation } from "@adt/types"
import type { SourceAssessmentResponse } from "@/api/client"

// The Lingui macros are compile-time; stand them in the way the other Studio tests do.
vi.mock("@lingui/react/macro", () => {
  const fill = (strings: TemplateStringsArray, values: unknown[]) => strings.reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "")
  return {
    Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Plural: ({ value, one, other }: { value: number; one: string; other: string }) => <>{(value === 1 ? one : other).replace("#", String(value))}</>,
    useLingui: () => ({
      t: (strings: TemplateStringsArray, ...values: unknown[]) => fill(strings, values),
      i18n: {
        locale: "en",
        _: (descriptor: { id?: string }) => descriptor.id ?? "",
        number: (value: number, options?: Intl.NumberFormatOptions) => new Intl.NumberFormat("en", options).format(value),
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
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, params, search, hash }: { children: React.ReactNode; to: string; params: { label: string; step: string }; search?: { tab?: string }; hash?: string }) => (
    <a href={`${to.replace("$label", params.label).replace("$step", params.step)}?tab=${search?.tab ?? ""}${hash ? `#${hash}` : ""}`}>{children}</a>
  ),
}))

const state = vi.hoisted(() => ({
  book: { workingSource: "pdf", part: null } as { workingSource?: string; part: unknown } | undefined,
  read: undefined as unknown,
  readOptions: [] as Array<{ enabled?: boolean } | undefined>,
  extractRerun: undefined as unknown,
  reassess: { mutate: vi.fn(), isPending: false, isError: false, error: null as Error | null },
  queueRun: vi.fn(),
}))
vi.mock("@/hooks/use-books", () => ({ useBook: () => ({ data: state.book }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ extractRerun: state.extractRerun, queueRun: state.queueRun }) }))
vi.mock("@/hooks/use-source-assessment", () => ({
  useSourceAssessment: (_label: string, options?: { enabled?: boolean }) => { state.readOptions.push(options); return { data: state.read } },
  useReassessSource: () => state.reassess,
}))

const { SourceQualityPanel } = await import("./SourceQualityPanel")
const { SOURCE_FINDING_MESSAGES } = await import("@/lib/source-assessment-messages")

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  Object.assign(state, { book: { workingSource: "pdf", part: null }, read: undefined, readOptions: [], extractRerun: undefined })
  Object.assign(state.reassess, { isPending: false, isError: false, error: null })
})

const NONE: SourceRecommendation = { type: "action", action: "none" }
let nextId = 0
const finding = (kind: SourceFinding["kind"], over: Partial<SourceFinding> = {}): SourceFinding => ({
  id: `f${nextId += 1}`, kind, severity: "warning", pageIds: [], params: {}, evidence: [], recommendation: NONE, ...over,
})
const assessment = (findings: SourceFinding[] = [], over: Partial<SourceAssessment> = {}, summary: Partial<SourceAssessment["summary"]> = {}): SourceAssessment => ({
  schemaVersion: 1, generatedAt: "2026-12-01T10:00:00.000Z", rulesVersion: 1, trigger: "extract", assessedExtraction: null,
  summary: {
    readiness: "degraded", pageCount: 38, pagesWithText: 31, pagesWithFindings: 9,
    counts: { info: 4, warning: 2, critical: 1 }, textProfile: "weak", incomplete: [], coverage: "complete", incompletePages: 0, ...summary,
  },
  findings,
  pages: [4, 5, 12].map((pageNumber) => ({ pageId: `pg${String(pageNumber).padStart(3, "0")}`, pageNumber })),
  ...over,
}) as unknown as SourceAssessment
const read = (value: SourceAssessment | null, over: Partial<SourceAssessmentResponse> = {}): SourceAssessmentResponse => value
  ? { version: 1, assessment: value, freshness: "current", assessedWith: { olderRules: false, differentSettings: false }, ...over }
  : { version: null, assessment: null, freshness: null, assessedWith: null }
const rerun = (over: Partial<ExtractRerunStatus>): ExtractRerunStatus => ({ actions: [], attemptId: null, contentToken: null, blockedReason: null, ...over })

const onOpenPage = vi.fn()
const onShowSpreads = vi.fn()
// jsdom has neither: a severity card scrolls to its rows, smoothly unless the system asks for less motion.
const scrollIntoView = vi.fn()
Element.prototype.scrollIntoView = scrollIntoView
const reducedMotion = (matches: boolean) => { window.matchMedia = (() => ({ matches })) as unknown as typeof window.matchMedia }
reducedMotion(false)
function show(value: SourceAssessmentResponse, props: { confirmedNoTextPages?: number } = {}) {
  state.read = value
  const { container } = render(<SourceQualityPanel bookLabel="my-book" onOpenPage={onOpenPage} onShowSpreads={onShowSpreads} {...props} />)
  return {
    container,
    panel: container.querySelector("[data-source-quality]") as HTMLElement | null,
    rows: () => [...container.querySelectorAll<HTMLElement>("li[data-source-finding]")],
    row: (kind: string) => container.querySelector<HTMLElement>(`li[data-source-finding="${kind}"]`)!,
    notice: (name: string) => container.querySelector<HTMLElement>(`[data-source-notice="${name}"]`),
  }
}

describe("SourceQualityPanel", () => {
  it("AC-14: every finding kind has a translated title, description and recommendation", () => {
    const findings = SOURCE_FINDING_KINDS.map((kind) => finding(kind, {
      params: { count: 3, total: 10, pages: 2 }, recommendation: { type: "action", action: "get-text-pdf" },
    }))
    const { rows, row } = show(read(assessment(findings)))

    // One row per kind here: no two of these findings share a kind.
    expect(rows().map((item) => item.dataset.sourceFinding)).toEqual([...SOURCE_FINDING_KINDS])
    for (const kind of SOURCE_FINDING_KINDS) {
      const item = row(kind)
      const title = (SOURCE_FINDING_MESSAGES[kind].title as { id: string }).id
      expect(within(item).getByRole("heading").textContent, kind).toBe(title)
      // A sentence under the title, from the messages map.
      expect(item.querySelector("[data-source-description]")?.textContent?.length, kind).toBeGreaterThan(10)
      expect(within(item).getByText("Warning")).toBeTruthy()
      expect(item.querySelector("[data-source-recommendation]")?.textContent, kind)
        .toBe("If you can, get a PDF exported from the original document, with real text.")
    }
  })

  it("AC-14: a finding's page links open the page, and a finding of the whole book has none", () => {
    const { row } = show(read(assessment([
      finding("ink-without-text", { pageIds: ["pg012", "pg004", "pg999"] }),
      finding("book-scale"),
    ])))

    const links = within(row("ink-without-text")).getAllByRole("button").map((button) => button.textContent)
    // Page numbers from the assessment; a page it does not list keeps its id.
    expect(links).toEqual(["Page 12", "Page 4", "pg999"])
    fireEvent.click(within(row("ink-without-text")).getByRole("button", { name: "Page 4" }))
    expect(onOpenPage).toHaveBeenCalledWith("pg004")
    expect(within(row("book-scale")).queryAllByRole("button")).toEqual([])
    expect(within(row("book-scale")).queryByText("Affected pages")).toBeNull()
  })

  it("AC-14: every recommendation is worded: a setting with its control and value, an action as a sentence, none as nothing", () => {
    state.extractRerun = rerun({ actions: ["replace"], contentToken: "t" })
    const recommendation = (value: SourceRecommendation) => {
      const { row } = show(read(assessment([finding("raster-tiles", { recommendation: value })])))
      const text = row("raster-tiles").querySelector("[data-source-recommendation] p")?.textContent ?? null
      cleanup()
      return text
    }
    expect(recommendation({ type: "setting", key: "figure_extraction_mode", value: "auto" })).toBe("Set Figure Extraction to Auto.")
    expect(recommendation({ type: "setting", key: "remove_watermarks", value: true })).toBe("Set Remove Watermarks to On.")
    expect(recommendation({ type: "setting", key: "image_filters.segmentation", value: true })).toBe("Set LLM image segmentation to On.")
    expect(recommendation({ type: "setting", key: "editing_language", value: "ar" })).toBe("Set Editing Language to Arabic.")
    // Without a value: the control to look at.
    expect(recommendation({ type: "setting", key: "editing_language" })).toBe("Check Editing Language.")
    expect(recommendation({ type: "action", action: "normalise-pages" })).toBe("If pages look wrong, get a PDF whose pages all have the same size and orientation.")
    expect(recommendation({ type: "action", action: "trim-page-range", params: { start: 2, end: 40 } })).toBe("Set the page range to 2–40 to leave this page out.")
    expect(recommendation(NONE)).toBeNull()
    // A setting this version does not know gets no line, and the row still renders.
    expect(recommendation({ type: "setting", key: "some_new_setting", value: true } as never)).toBeNull()
    // Nothing takes its place: the row has its description and no other line.
    const { row } = show(read(assessment([finding("raster-tiles", { recommendation: { type: "setting", key: "some_new_setting", value: true } as never })])))
    expect(row("raster-tiles").querySelectorAll("p")).toHaveLength(1)
  })

  it("an action links where it has a place to go, and starts nothing", () => {
    const { row } = show(read(assessment([
      finding("spreads-unmarked", { recommendation: { type: "action", action: "mark-spreads" } }),
      finding("raster-overlay-split", { pageIds: ["pg004", "pg012"], evidence: [{ pageId: "pg012", imageId: "pg012_im001" }], recommendation: { type: "action", action: "figure-cleanup" } }),
      finding("text-layer-empty", { recommendation: { type: "action", action: "get-text-pdf" } }),
    ])))

    fireEvent.click(within(row("spreads-unmarked")).getByRole("button", { name: "Go to the spread review" }))
    expect(onShowSpreads).toHaveBeenCalledTimes(1)
    // The row's page buttons lead to the figures: the advice adds no second button for one of them.
    expect(within(row("raster-overlay-split")).getAllByRole("button").map((button) => button.textContent)).toEqual(["Page 4", "Page 12"])
    fireEvent.click(within(row("raster-overlay-split")).getByRole("button", { name: "Page 12" }))
    expect(onOpenPage).toHaveBeenCalledWith("pg012")
    expect(within(row("text-layer-empty")).queryAllByRole("button")).toEqual([])
    expect(state.queueRun).not.toHaveBeenCalled()
    expect(state.reassess.mutate).not.toHaveBeenCalled()
    cleanup()

    // A finding that lists no page has no page buttons: the advice opens the page of its first evidence.
    const bare = show(read(assessment([
      finding("raster-overlay-split", { evidence: [{ pageId: "pg012", imageId: "pg012_im001" }], recommendation: { type: "action", action: "figure-cleanup" } }),
    ])))
    fireEvent.click(within(bare.row("raster-overlay-split")).getByRole("button", { name: "Open Page 12" }))
    expect(onOpenPage).toHaveBeenLastCalledWith("pg012")
  })

  describe("the severity cards", () => {
    const mixed = () => [
      finding("optional-content", { severity: "info" }),
      finding("raster-tiles", { pageIds: ["pg004"] }),
      finding("text-layer-empty", { severity: "critical", pageIds: ["pg004"] }),
      finding("watermark-detected"),
    ]
    const card = (name: RegExp) => screen.queryByRole("button", { name })

    beforeEach(() => reducedMotion(false))

    it("a card with findings is a button that moves the view and the focus to the first row of its severity", () => {
      const { rows } = show(read(assessment(mixed())))
      expect(rows().map((row) => row.dataset.sourceFinding)).toEqual(["text-layer-empty", "raster-tiles", "watermark-detected", "optional-content"])

      const warning = card(/^Warning/)!
      expect(warning.tagName).toBe("BUTTON")
      expect(warning.getAttribute("title")).toBe("Go to these findings")
      fireEvent.click(warning)
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
      expect(scrollIntoView.mock.contexts[0]).toBe(rows()[1])
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" })
      expect(document.activeElement).toBe(rows()[1])

      fireEvent.click(card(/^Info/)!)
      expect(scrollIntoView.mock.contexts[1]).toBe(rows()[3])
      expect(document.activeElement).toBe(rows()[3])

      fireEvent.click(card(/^Critical/)!)
      expect(scrollIntoView.mock.contexts[2]).toBe(rows()[0])
      expect(document.activeElement).toBe(rows()[0])
    })

    it("the view jumps without animation when the system asks for reduced motion", () => {
      reducedMotion(true)
      show(read(assessment(mixed())))
      fireEvent.click(card(/^Warning/)!)
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "auto", block: "start" })
    })

    it("a card with no row to go to is not a button, and neither are the other cards", () => {
      // The default counts say 4 info findings; what counts is whether a row is there.
      show(read(assessment([finding("raster-tiles")])))
      expect(card(/^Warning/)).toBeTruthy()
      expect(card(/^Critical/)).toBeNull()
      expect(card(/^Info/)).toBeNull()
      expect(card(/Pages with text/)).toBeNull()
      expect(screen.getByText("Critical")).toBeTruthy()
    })

    it("a row is not a tab stop of its own", () => {
      const { rows } = show(read(assessment(mixed())))
      expect(rows().map((row) => row.getAttribute("tabindex"))).toEqual(["-1", "-1", "-1", "-1"])
    })
  })

  describe("findings of one kind on many pages", () => {
    const AUTO: SourceRecommendation = { type: "setting", key: "figure_extraction_mode", value: "auto" }
    const pages = [1, 2, 3, 4, 5].map((pageNumber) => ({ pageId: `pg00${pageNumber}`, pageNumber }))
    const split = (pageNumber: number, over: Partial<SourceFinding> = {}) =>
      finding("raster-overlay-split", { pageIds: [`pg00${pageNumber}`], params: { pairs: pageNumber }, recommendation: AUTO, ...over })
    const lines = (row: HTMLElement) => [...row.querySelectorAll<HTMLElement>("[data-source-finding-page]")]

    it("AC-14: they are one row, with a few pages shown and every page's detail on request", () => {
      state.extractRerun = rerun({ actions: ["replace"], contentToken: "t" })
      const { rows, row, container } = show(read(assessment(
        [split(1), finding("figure-render-holes", { pageIds: ["pg001"], recommendation: AUTO }), split(2), split(3), split(4), split(5)],
        { pages } as never,
      )))

      expect(rows().map((item) => item.dataset.sourceFinding)).toEqual(["raster-overlay-split", "figure-render-holes"])
      const group = row("raster-overlay-split")
      expect(within(group).getByRole("heading").textContent).toBe("Picture split into overlapping images")
      expect(group.querySelector("[data-source-finding-pages]")?.textContent).toBe("5 pages")
      // What the kind means, said of the pages together.
      expect(group.querySelector("[data-source-description]")?.textContent)
        .toBe("On these pages small images lie on larger ones. They are extracted as separate images.")
      // The recommendation and its note once for the group, not once per page.
      expect(group.querySelectorAll("[data-source-recommendation]")).toHaveLength(1)
      expect(group.querySelectorAll("[data-setting-note]")).toHaveLength(1)
      expect(container.querySelectorAll("[data-source-recommendation]")).toHaveLength(2)

      // The first three pages, each with what was measured on it.
      expect(lines(group).map((line) => line.dataset.sourceFindingPage)).toEqual(["pg001", "pg002", "pg003"])
      expect(lines(group)[0].textContent).toBe("Page 11 small image lies on a larger one on this page. They are extracted as separate images.")
      expect(lines(group)[1].textContent).toContain("2 small images lie on larger ones on this page.")

      expect(within(group).getByRole("button", { name: "Show all 5" }).getAttribute("aria-expanded")).toBe("false")
      fireEvent.click(within(group).getByRole("button", { name: "Show all 5" }))
      expect(within(group).getByRole("button", { name: "Show fewer" }).getAttribute("aria-expanded")).toBe("true")
      expect(lines(group).map((line) => line.dataset.sourceFindingPage)).toEqual(["pg001", "pg002", "pg003", "pg004", "pg005"])
      fireEvent.click(within(lines(group)[4]).getByRole("button", { name: "Page 5" }))
      expect(onOpenPage).toHaveBeenCalledWith("pg005")

      fireEvent.click(within(group).getByRole("button", { name: "Show fewer" }))
      expect(lines(group)).toHaveLength(3)
    })

    it("a group of three or fewer shows every page, with nothing to open", () => {
      const { row } = show(read(assessment([split(1), split(2), split(3)], { pages } as never)))
      expect(lines(row("raster-overlay-split"))).toHaveLength(3)
      expect(row("raster-overlay-split").querySelector("[data-source-finding-pages]")?.textContent).toBe("3 pages")
      expect(within(row("raster-overlay-split")).queryByRole("button", { name: /Show all/ })).toBeNull()
    })

    it("the count is of pages, not of findings", () => {
      const { row } = show(read(assessment([
        split(1, { pageIds: ["pg001", "pg002"] }), split(2, { pageIds: ["pg002", "pg003"] }),
      ], { pages } as never)))
      expect(row("raster-overlay-split").querySelector("[data-source-finding-pages]")?.textContent).toBe("3 pages")
      expect(lines(row("raster-overlay-split"))).toHaveLength(2)
    })

    it("a single finding keeps its own sentence and its page links", () => {
      const { row } = show(read(assessment([split(4)], { pages } as never)))
      const item = row("raster-overlay-split")
      expect(item.querySelector("[data-source-description]")?.textContent).toContain("4 small images lie on larger ones on this page.")
      expect(lines(item)).toEqual([])
      expect(item.querySelector("[data-source-finding-pages]")).toBeNull()
      expect(within(item).getByRole("button", { name: "Page 4" })).toBeTruthy()
    })

    it("findings with another severity or another recommendation stay in rows of their own", () => {
      const { rows } = show(read(assessment([
        split(1), split(2), split(3, { severity: "info" }), split(4, { recommendation: { type: "action", action: "figure-cleanup" } }),
      ], { pages } as never)))
      expect(rows().map((item) => [item.dataset.sourceFinding, lines(item).length])).toEqual([
        ["raster-overlay-split", 2], ["raster-overlay-split", 0], ["raster-overlay-split", 0],
      ])
    })

    it("a figure-cleanup group has one button per page and no second one for its first page", () => {
      const cleanup_ = { type: "action", action: "figure-cleanup" } as const
      const { row } = show(read(assessment([
        split(2, { recommendation: cleanup_, evidence: [{ pageId: "pg002", imageId: "pg002_im001" }] }),
        split(3, { recommendation: cleanup_, evidence: [{ pageId: "pg003", imageId: "pg003_im001" }] }),
      ], { pages } as never)))
      expect(within(row("raster-overlay-split")).getAllByRole("button").map((button) => button.textContent)).toEqual(["Page 2", "Page 3"])
      fireEvent.click(within(row("raster-overlay-split")).getByRole("button", { name: "Page 2" }))
      expect(onOpenPage).toHaveBeenCalledWith("pg002")
    })
  })

  it("lists the most severe findings first", () => {
    const { rows } = show(read(assessment([
      finding("book-scale", { severity: "info" }), finding("text-layer-empty", { severity: "critical" }),
      finding("raster-tiles", { severity: "warning" }), finding("blank-page", { severity: "info" }),
    ])))
    expect(rows().map((item) => item.dataset.sourceFinding)).toEqual(["text-layer-empty", "raster-tiles", "book-scale", "blank-page"])
  })

  it("shows the grade, the problems by severity and their pages, the pages with text and the text profile", () => {
    // Two problems to check and some info: one warning problem on two pages is one row, so it counts once.
    const { container, panel } = show(read(assessment([
      finding("text-layer-empty", { severity: "critical", pageIds: ["pg004"] }),
      finding("raster-overlay-split", { pageIds: ["pg004"] }), finding("raster-overlay-split", { pageIds: ["pg005"] }),
      finding("book-scale", { severity: "warning" }),
      ...(["blank-page", "blank-page", "pdf-encrypted", "layered-artwork"] as const).map((kind, index) => finding(kind, { severity: "info", pageIds: index < 2 ? [`pg00${index + 4}`] : [] })),
    ])))
    expect(panel?.dataset.sourceQuality).toBe("assessed")
    expect(container.querySelector("[data-source-readiness]")?.getAttribute("data-source-readiness")).toBe("degraded")
    expect(screen.getByText("This PDF can be converted, with some issues to check.")).toBeTruthy()
    // The cards come first: a row's severity label has the same word.
    const card = (label: string) => screen.getAllByText(label)[0]?.parentElement?.textContent
    expect(card("Critical")).toBe("Critical1on 1 page")
    expect(card("Warning")).toBe("Warning2on 2 pages")
    expect(card("Info")).toBe("Info3on 2 pages")
    expect(card("Pages with text in the PDF")).toBe("Pages with text in the PDF31/38")
    expect(container.querySelector("[data-text-profile]")?.textContent).toBe("On some pages")
  })

  it("says so when the assessment found nothing", () => {
    const { container } = show(read(assessment()))
    expect(screen.getByText("The assessment found nothing to report.")).toBeTruthy()
    const card = (label: string) => screen.getByText(label).parentElement?.textContent
    // No problem, and so no pages to name.
    expect(card("Critical")).toBe("Critical0")
    expect(container.querySelector("[data-source-readiness]")).toBeTruthy()
  })

  it.each([
    ["extract", "when the book was extracted"],
    ["spreads-reapply", "when the spreads were applied"],
    ["settings-change", "when a setting changed"],
    ["metadata", "when Extract read the book's language"],
    ["reassess", "on request"],
  ] as const)("the header reads when it was assessed and why: %s", (trigger, words) => {
    const { container } = show(read(assessment([], { trigger })))
    expect(container.querySelector("[data-source-assessed]")?.textContent).toBe(`Assessed on 2026-12-01 · ${words}`)
  })

  it("the text-layer row adds the pages Sectioning confirmed", () => {
    const findings = [finding("text-layer-empty"), finding("ink-without-text")]
    const confirmed = show(read(assessment(findings)), { confirmedNoTextPages: 5 })
    expect(confirmed.row("text-layer-empty").querySelector("[data-confirmed-by-sectioning]")?.textContent).toBe("Confirmed by Sectioning: 5 pages.")
    expect(confirmed.row("ink-without-text").querySelector("[data-confirmed-by-sectioning]")).toBeNull()
    cleanup()
    const one = show(read(assessment(findings)), { confirmedNoTextPages: 1 })
    expect(one.row("text-layer-empty").querySelector("[data-confirmed-by-sectioning]")?.textContent).toBe("Confirmed by Sectioning: 1 page.")
    cleanup()
    const none = show(read(assessment(findings)))
    expect(none.container.querySelector("[data-confirmed-by-sectioning]")).toBeNull()
  })

  it("AC-29: geometry passes stay within budget and report truncation", () => {
    const partial = show(read(assessment([], {}, {
      coverage: "partial", incompletePages: 3,
      incomplete: [
        { kind: "raster-occluded", reason: "budget", pageIds: ["pg004"] },
        { kind: "raster-tiles", reason: "budget", pageIds: ["pg004"] },
        { kind: "ink-without-text", reason: "no-signals", pageIds: ["pg004", "pg005", "pg012"] },
        { kind: "raster-occluded", reason: "no-signals", pageIds: ["pg005"] },
      ],
    })))
    const notice = partial.notice("partial")!
    expect(notice.textContent).toContain("Not fully assessed on 3 pages")
    // The kinds that could not be assessed everywhere, each named once.
    const title = (kind: SourceFinding["kind"]) => (SOURCE_FINDING_MESSAGES[kind].title as { id: string }).id
    expect(notice.textContent).toContain(`${title("raster-occluded")}, ${title("raster-tiles")}, and ${title("ink-without-text")}`)
    cleanup()

    expect(show(read(assessment([], {}, { coverage: "partial", incompletePages: 1, incomplete: [{ kind: "blank-page", reason: "no-signals", pageIds: ["pg004"] }] }))).notice("partial")!.textContent)
      .toContain("Not fully assessed on 1 page")
    cleanup()
    expect(show(read(assessment())).notice("partial")).toBeNull()
  })

  describe("the note on how to apply a recommended setting", () => {
    /** The three books of AC-41. */
    const BOOKS = {
      extractOnly: { part: null, extractRerun: rerun({ actions: ["replace"], contentToken: "t" }) },
      sectioned: { part: null, extractRerun: rerun({ blockedReason: "downstream-output" }) },
      part: { part: { sourceLabel: "whole-book", range: { startPage: 1, endPage: 10 } }, extractRerun: rerun({ blockedReason: "part-book" }) },
    }
    const note = (key: Extract<SourceRecommendation, { type: "setting" }>["key"], book: { part: unknown; extractRerun: ExtractRerunStatus }) => {
      state.book = { workingSource: "pdf", part: book.part }
      state.extractRerun = book.extractRerun
      const { row } = show(read(assessment([finding("raster-tiles", { recommendation: { type: "setting", key, value: true } })])))
      const element = row("raster-tiles").querySelector<HTMLElement>("[data-setting-note]")
      const result = { kind: element?.dataset.settingNote, text: element?.textContent ?? "", link: element?.querySelector("a")?.getAttribute("href") ?? null }
      cleanup()
      return result
    }
    const EXTRACTION = ["figure_extraction_mode", "remove_watermarks"] as const
    const SETTINGS = "/books/my-book/extract/settings?tab=general"
    // The two extraction settings are switches on the Overview tab, which saves them at once and offers "Extract again".
    const OVERVIEW: Record<(typeof EXTRACTION)[number], string> = {
      figure_extraction_mode: "/books/my-book/extract/settings?tab=overview#figure-extraction",
      remove_watermarks: "/books/my-book/extract/settings?tab=overview#remove-watermarks",
    }

    it("AC-41: an extraction setting names Replace, the part's book or a new book", () => {
      for (const key of EXTRACTION) {
        const replace = note(key, BOOKS.extractOnly)
        expect(replace.kind, key).toBe("replace")
        expect(replace.text).toContain("This book can be extracted again")
        expect(replace.text).toContain("“Extract again”")
        expect(replace.text).not.toContain("Save & extract again")
        expect(replace.link).toBe(OVERVIEW[key])

        const part = note(key, BOOKS.part)
        expect(part.kind, key).toBe("part")
        expect(part.text).toContain("fixed by the book it was split from")
        expect(part.text).toContain("Change it there")
        expect(part.link).toBeNull()

        const newBook = note(key, BOOKS.sectioned)
        expect(newBook.kind, key).toBe("new-book")
        expect(newBook.text).toContain("create a new book from the PDF")
        expect(newBook.text).not.toContain("Save & extract again")
        expect(newBook.link).toBeNull()
      }
    })

    it("AC-41: a downstream setting is saved in place on every book", () => {
      for (const book of Object.values(BOOKS)) {
        const language = note("editing_language", book)
        expect(language.kind).toBe("in-place")
        expect(language.text).toContain("Change it in the Extract settings. The assessment updates when you save.")
        expect(language.link).toBe(`${SETTINGS}#editing-language`)

        const segmentation = note("image_filters.segmentation", book)
        expect(segmentation.kind).toBe("in-place-segmentation")
        expect(segmentation.text).toContain("Saving this updates the assessment. It does not segment the images that were already extracted.")
        expect(segmentation.link).toBe(`${SETTINGS}#segmentation-filter`)

        // None of the three notes of an extraction setting.
        for (const text of [language.text, segmentation.text]) {
          expect(text).not.toContain("extracted again")
          expect(text).not.toContain("split from")
          expect(text).not.toContain("new book")
        }
      }
    })

    it("AC-41: an active run is a wait, not a new book", () => {
      const running = rerun({ blockedReason: "run-active" })
      for (const key of EXTRACTION) {
        const wait = note(key, { part: null, extractRerun: running })
        expect(wait.kind, key).toBe("run-active")
        expect(wait.text).toContain("A run is in progress")
        expect(wait.text).not.toContain("new book")
        expect(wait.text).not.toContain("Save & extract again")
        expect(wait.link).toBeNull()
        // A part keeps the part note during the run.
        expect(note(key, { part: BOOKS.part.part, extractRerun: running }).kind).toBe("part")
        // When the run ends, the note follows the new step status.
        expect(note(key, BOOKS.extractOnly).kind).toBe("replace")
      }
      // A downstream setting reads the same during the run.
      expect(note("editing_language", { part: null, extractRerun: running }).kind).toBe("in-place")
      expect(note("image_filters.segmentation", { part: null, extractRerun: running }).kind).toBe("in-place-segmentation")
    })

    it("AC-41: the panel starts no run", () => {
      for (const key of [...EXTRACTION, "editing_language", "image_filters.segmentation"] as const) {
        state.book = { workingSource: "pdf", part: null }
        state.extractRerun = BOOKS.extractOnly.extractRerun
        const { panel } = show(read(assessment([finding("raster-tiles", { recommendation: { type: "setting", key, value: true } })])))
        // Besides the title's toggle and Reassess there is only the Warning card (its one problem), which moves the view; a setting is reached by a link.
        expect(within(panel!).getAllByRole("button").map((button) => button.textContent)).toEqual(["Source quality", "Reassess", "Warning1"])
        fireEvent.click(within(panel!).getByRole("button", { name: /^Warning/ }))
        expect(state.reassess.mutate).not.toHaveBeenCalled()
        cleanup()
      }
      expect(state.queueRun).not.toHaveBeenCalled()
    })
  })

  it("AC-28: a book with no node shows Not assessed, with Reassess", () => {
    const { panel, notice, rows, container } = show(read(null))
    expect(panel?.dataset.sourceQuality).toBe("not-assessed")
    expect(notice("not-assessed")?.textContent).toContain("Not assessed")
    expect(container.querySelector("[data-source-assessed]")).toBeNull()
    expect(container.querySelector("[data-source-readiness]")).toBeNull()
    expect(rows()).toEqual([])

    fireEvent.click(screen.getByRole("button", { name: "Reassess" }))
    expect(state.reassess.mutate).toHaveBeenCalledTimes(1)
  })

  it("AC-28: a version written with older rules or other settings says so, and still shows the assessment", () => {
    const findings = [finding("raster-tiles")]
    const older = show(read(assessment(findings), { assessedWith: { olderRules: true, differentSettings: false } }))
    expect(older.notice("older-rules")?.textContent).toContain("Assessed with older rules")
    expect(older.notice("different-settings")).toBeNull()
    expect(older.rows()).toHaveLength(1)
    expect(older.container.querySelector("[data-source-readiness]")).not.toBeNull()
    cleanup()

    const settings = show(read(assessment(findings), { assessedWith: { olderRules: false, differentSettings: true } }))
    expect(settings.notice("different-settings")?.textContent).toContain("Assessed with different settings")
    expect(settings.notice("older-rules")).toBeNull()
    expect(settings.rows()).toHaveLength(1)
    cleanup()

    const current = show(read(assessment(findings)))
    expect(current.notice("older-rules")).toBeNull()
    expect(current.notice("different-settings")).toBeNull()
  })

  it("AC-43: an assessment of pages the book no longer has is never shown as current", () => {
    const { panel, notice, rows, container } = show(read(
      assessment([finding("text-layer-empty", { severity: "critical", pageIds: ["pg004"] })], {}, { coverage: "partial", incompletePages: 2 }),
      { freshness: "pages-changed", assessedWith: { olderRules: true, differentSettings: true } },
    ))

    expect(panel?.dataset.sourceQuality).toBe("pages-changed")
    expect(notice("pages-changed")?.textContent).toContain("The pages changed after this assessment")
    // That version's date, and Reassess.
    expect(container.querySelector("[data-source-assessed]")?.textContent).toContain("Assessed on 2026-12-01")
    expect(screen.getByRole("button", { name: "Reassess" })).toBeTruthy()
    // No grade, counts or finding rows, and no other state of that version.
    expect(container.querySelector("[data-source-readiness]")).toBeNull()
    expect(rows()).toEqual([])
    for (const text of ["Critical", "Warning", "Pages with text in the PDF", "Page 4"]) expect(screen.queryByText(text)).toBeNull()
    for (const name of ["partial", "older-rules", "different-settings"]) expect(notice(name)).toBeNull()
  })

  it("Reassess is the main action while the assessment is missing or behind, and a plain one otherwise", () => {
    const isMain = (value: SourceAssessmentResponse) => {
      show(value)
      const main = screen.getByRole("button", { name: "Reassess" }).className.includes("bg-primary")
      cleanup()
      return main
    }
    expect(isMain(read(assessment()))).toBe(false)
    expect(isMain(read(null))).toBe(true)
    expect(isMain(read(assessment(), { freshness: "pages-changed" }))).toBe(true)
    expect(isMain(read(assessment(), { assessedWith: { olderRules: true, differentSettings: false } }))).toBe(true)
    expect(isMain(read(assessment(), { assessedWith: { olderRules: false, differentSettings: true } }))).toBe(true)
  })

  it("Reassess asks once, waits while it runs, and says when it could not be done", () => {
    show(read(assessment()))
    const button = () => screen.getByRole("button", { name: "Reassess" }) as HTMLButtonElement
    expect(button().disabled).toBe(false)
    fireEvent.click(button())
    expect(state.reassess.mutate).toHaveBeenCalledTimes(1)
    cleanup()

    state.reassess.isPending = true
    show(read(assessment()))
    expect(button().disabled).toBe(true)
    expect(button().querySelector(".animate-spin")).not.toBeNull()
    cleanup()

    Object.assign(state.reassess, { isPending: false, isError: true, error: new Error("EXTRACTION_INCOMPLETE") })
    show(read(assessment()))
    expect(screen.getByRole("alert").textContent).toContain("The source could not be reassessed.")
    expect(screen.getByRole("alert").textContent).toContain("EXTRACTION_INCOMPLETE")
    expect(button().disabled).toBe(false)
  })

  it("AC-16: poor readiness never disables run or export", () => {
    const { panel } = show(read(assessment([finding("text-layer-empty", { severity: "critical" })], {}, { readiness: "poor", textProfile: "image-only" })))
    expect(screen.getByText("This PDF has serious issues. Every stage can still run; expect to correct more by hand.")).toBeTruthy()
    expect(panel!.querySelector("[data-source-readiness]")?.className).toContain("red")
    // Advice only: nothing in the panel is disabled, and it asks for no run.
    expect(panel!.querySelectorAll("[disabled], [aria-disabled='true']")).toHaveLength(0)
    expect(state.queueRun).not.toHaveBeenCalled()
  })

  it.each([
    ["ready", "This PDF is a good source for conversion.", "emerald"],
    ["degraded", "This PDF can be converted, with some issues to check.", "amber"],
  ] as const)("the grade %s has its own line and tone", (readiness, line, tone) => {
    const { container } = show(read(assessment([], {}, { readiness })))
    expect(screen.getByText(line)).toBeTruthy()
    expect(container.querySelector("[data-source-readiness]")?.className).toContain(tone)
  })

  it.each([["image-only", "None (page images only)"], ["weak", "On some pages"], ["text-rich", "On most pages"]] as const)(
    "the text profile %s is worded", (textProfile, words) => {
      const { container } = show(read(assessment([], {}, { textProfile })))
      expect(container.querySelector("[data-text-profile]")?.textContent).toBe(words)
    })

  it("AC-35: an imported ADT book is never assessed", () => {
    state.book = { workingSource: "imported-adt", part: null }
    const { container } = show(read(assessment([finding("raster-tiles")])))
    // No panel, and the assessment is not read.
    expect(container.innerHTML).toBe("")
    expect(state.readOptions.every((options) => options?.enabled === false)).toBe(true)
  })

  it("shows nothing until the book and the assessment have been read", () => {
    state.book = undefined
    expect(show(read(assessment())).container.innerHTML).toBe("")
    expect(state.readOptions.at(-1)).toEqual({ enabled: false })
    cleanup()

    state.book = { workingSource: "pdf", part: null }
    state.read = undefined
    const { container } = render(<SourceQualityPanel bookLabel="my-book" onOpenPage={onOpenPage} />)
    expect(container.innerHTML).toBe("")
    expect(state.readOptions.at(-1)).toEqual({ enabled: true })
  })

  it("collapses to its header and opens again", () => {
    const { rows, container } = show(read(assessment([finding("raster-tiles")])))
    const toggle = screen.getByRole("button", { name: "Source quality" })
    expect(toggle.getAttribute("aria-expanded")).toBe("true")

    fireEvent.click(toggle)
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    expect(rows()).toEqual([])
    expect(container.querySelector("[data-source-readiness]")).toBeNull()
    // The header stays: when it was assessed, and Reassess.
    expect(container.querySelector("[data-source-assessed]")).not.toBeNull()
    expect(screen.getByRole("button", { name: "Reassess" })).toBeTruthy()

    fireEvent.click(toggle)
    expect(rows()).toHaveLength(1)
  })
})
