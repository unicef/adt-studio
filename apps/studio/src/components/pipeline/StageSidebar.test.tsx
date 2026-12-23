// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"

const defaultStageState = (slug: string) => {
  if (slug === "storyboard" || slug === "validation") return "done"
  return "idle"
}
const stageStateMock = vi.fn(defaultStageState)
const sourceUpdateStages: string[] = []
const cancelRunMock = vi.fn()
const toastInfoMock = vi.fn()
const matchRouteMock = vi.fn(() => true)
const searchMock = { tab: "reviewer-checklist" }
let workingSource = "pdf"
const ttsMock = vi.fn((): { data?: import("@/api/client").TTSResponse } => ({}))
vi.mock("@/hooks/use-tts", () => ({ useTTSData: () => ttsMock() }))
const outputsMock = vi.fn((): { data?: { summaries: { stages: Record<string, { applicable: number; current: boolean; updates: number; reviews?: number; warnings: number; missing: number }> } } } => ({}))
/** Query status the sidebar's summary read reports. Empty by default: a result
 * without status, which the zero reset must not treat as a confirmed read. */
let outputQueryStatus: { isSuccess?: boolean; isFetching?: boolean; isPlaceholderData?: boolean; dataUpdatedAt?: number } = {}
vi.mock("@/hooks/use-outputs", () => ({ useOutputSummary: () => {
  const data = outputsMock().data
  if (!data) return {}
  const stages = data.summaries.stages
  // Mirrors the server rule; GET /outputs/summary is covered in output-entrypoints.
  const attempted = (stage: string) => stage === "speech"
    ? !["running", "queued"].includes(stageStateMock(stage)) && (["done", "error"].includes(stageStateMock(stage)) || Object.values(ttsMock().data?.languages ?? {}).some((language) => language.entries.length || language.failed?.length))
    : ["done", "error"].includes(stageStateMock(stage)) || stages[stage].applicable > stages[stage].missing
  return { ...outputQueryStatus, data: { stages,
    stagesWithoutMissing: Object.fromEntries(Object.entries(stages).map(([stage, summary]) => [stage, summary.missing ? { applicable: 0, current: true, updates: 0, reviews: 0, warnings: 0, missing: 0 } : summary])),
    missingStages: Object.keys(stages).filter(attempted),
  } }
} }))
vi.mock("./components/OutputReview", () => ({ useOutputs: () => outputsMock(), CatalogSummary: () => <div>Selected stage outputs</div> }))
const storyboardMock = { pages: [] as Array<Partial<import("@/api/client").PageSummaryItem> & { hasRendering: boolean }>, coverage: undefined as import("@adt/types").StoryboardCoverage | undefined, showRows: false }
const packageStatusMock = { hasAdt: false, complete: true }

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getVirtualItems: () => storyboardMock.showRows
      ? Array.from({ length: count }, (_, index) => ({ index, start: index * 76, end: (index + 1) * 76 }))
      : [],
    getTotalSize: () => count * 76,
    scrollToIndex: vi.fn(),
    measureElement: vi.fn(),
    scrollOffset: 0,
    scrollRect: { height: 800 },
  }),
}))

vi.mock("@lingui/core", () => ({
  i18n: {
    _: (value: unknown) => {
      if (typeof value === "string") return value
      if (value && typeof value === "object" && "id" in value && typeof value.id === "string") {
        return value.id
      }
      return String(value ?? "")
    },
  },
}))

vi.mock("@lingui/core/macro", () => ({
  msg(strings: TemplateStringsArray | { message: string }, ...values: unknown[]) {
    if (!Array.isArray(strings)) return { id: (strings as { message: string }).message }
    let text = ""
    for (let index = 0; index < strings.length; index += 1) {
      text += strings[index]
      if (index < values.length) text += String(values[index])
    }
    return { id: text }
  },
  select: (_value: string, cases: { other: string }) => cases.other,
  plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)),
}))

const sourceAssessmentMock = vi.fn((_label: string, _options?: { enabled?: boolean }): { data?: import("@/api/client").SourceAssessmentResponse } => ({}))
vi.mock("@/hooks/use-source-assessment", () => ({
  useSourceAssessment: (label: string, options?: { enabled?: boolean }) => sourceAssessmentMock(label, options),
}))

const rejectedProviderMock = vi.fn((): { providerId: string; displayName: string } | null => null)
vi.mock("@/hooks/use-api-key", () => ({
  useBookRejectedTextProvider: () => rejectedProviderMock(),
}))

vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    i18n: {
      _: (value: unknown) => {
        if (typeof value === "string") return value
        if (value && typeof value === "object" && "id" in value && typeof value.id === "string") {
          return value.id
        }
        return String(value ?? "")
      },
    },
  }),
}))

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    title,
    to,
    search,
    params,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
    to?: string
    search?: { tab?: string }
    params?: { label: string; step: string; pageId?: string }
    hash?: string
  }) => {
    const { hash, ...rest } = props as typeof props & { hash?: string }
    return <a href={to} title={title} data-to={to} data-tab={search?.tab} data-page-id={params?.pageId} data-hash={hash} {...rest}>{children}</a>
  },
  useMatchRoute: () => matchRouteMock,
  useNavigate: () => vi.fn(),
  useSearch: () => searchMock,
}))

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))

vi.mock("@/hooks/use-book-run", () => ({
  useBookRun: () => ({
    stageState: stageStateMock,
    sourceUpdateStages,
    storyboardCoverage: storyboardMock.coverage,
    stepState: vi.fn(() => "idle"),
    stepProgress: vi.fn(() => null),
    cancelRun: cancelRunMock,
    isCancelling: false,
  }),
}))

vi.mock("@/components/ui/sonner", () => ({
  toast: {
    info: toastInfoMock,
  },
}))

vi.mock("@/hooks/use-debug", () => ({
  useAccessibilityAssessment: () => ({
    data: {
      assessment: {
        generatedAt: "2026-03-16T10:00:00.000Z",
        tool: "axe-core",
        runOnlyTags: ["wcag2a"],
        disabledRules: [],
        summary: { pageCount: 1, pagesWithViolations: 1, pagesWithErrors: 0, violationCount: 1, incompleteCount: 0 },
        pages: [],
      },
    },
  }),
}))

vi.mock("@/hooks/use-book-tasks", () => ({
  useBookTasks: () => ({ runningTasks: [], runningCount: 0, tasks: [] }),
}))

vi.mock("@/hooks/use-books", () => ({
  useBook: () => ({ data: { workingSource } }),
  usePackageAdtStatus: () => ({ data: packageStatusMock }),
}))

const publicationStatusMock = vi.fn<() => unknown>(() => undefined)
const feedbackBadgeMock = vi.fn(() => ({ published: false, unresolvedCount: 0, loaded: false, unavailable: false }))
vi.mock("@/hooks/use-book-publication", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/use-book-publication")>("@/hooks/use-book-publication")
  return { ...actual, useBookPublication: () => ({ data: publicationStatusMock() }) }
})
vi.mock("@/components/publication-feedback/use-new-comment-alerts", () => ({
  useNewCommentAlerts: () => {},
}))
vi.mock("@/components/publication-feedback/use-feedback-badge", () => ({
  useFeedbackBadge: () => feedbackBadgeMock(),
}))

vi.mock("@/hooks/use-sign-language-videos", () => ({
  useSignLanguageVideos: () => ({ data: { videos: [] } }),
}))

vi.mock("@/hooks/use-stage-missing-counts", () => ({
  useStageMissingCounts: () => ({ translate: 0, speech: 0 }),
}))

vi.mock("@/hooks/use-pages", () => ({
  usePages: () => ({ data: storyboardMock.pages }),
  usePageImage: () => ({ data: null }),
}))

vi.mock("@/hooks/use-quizzes", () => ({
  useQuizzes: () => ({ data: null }),
}))

vi.mock("@/routes/books.$label", () => ({
  useSectionNav: () => ({ skipNextResetRef: { current: false } }),
}))

beforeEach(() => {
  sourceUpdateStages.length = 0;
  storyboardMock.pages = []
  storyboardMock.coverage = undefined
  storyboardMock.showRows = false
  matchRouteMock.mockReturnValue(true)
  Object.assign(packageStatusMock, { hasAdt: false, complete: true })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  stageStateMock.mockImplementation(defaultStageState)
  workingSource = "pdf"
  outputsMock.mockReturnValue({})
  outputQueryStatus = {}
  ttsMock.mockReturnValue({})
  publicationStatusMock.mockReturnValue(undefined)
  feedbackBadgeMock.mockReturnValue({ published: false, unresolvedCount: 0, loaded: false, unavailable: false })
  rejectedProviderMock.mockReturnValue(null)
  sourceAssessmentMock.mockImplementation(() => ({}))
})

/** Sharing is not a pipeline stage, so its disc only fills once a link is live, and the count
 *  beside it is the reviewer comments still waiting — never a completion state of its own. */
describe("StageSidebar — sharing row", () => {
  it("fills the disc once the book has a live link and counts the open comments", async () => {
    publicationStatusMock.mockReturnValue({
      record: { token: "t", revoked_at: null, expires_at: null },
      publication: { current_version: 1, revoked_at: null, expires_at: null },
    })
    feedbackBadgeMock.mockReturnValue({ published: true, unresolvedCount: 5, loaded: true, unavailable: false })
    const { StageSidebar } = await import("./components/StageSidebar")
    render(<StageSidebar bookLabel="my-book" activeStep="book" />)

    const badge = screen.getByTitle("5 comments waiting for you")
    expect(badge.textContent).toBe("5")
    expect(badge.getAttribute("role")).toBe("img")
    const row = screen.getByTitle("Sharing")
    expect(row.querySelector(".bg-indigo-600")).not.toBeNull()
  })

  it("leaves the disc empty and unbadged for a book that was never shared", async () => {
    const { StageSidebar } = await import("./components/StageSidebar")
    render(<StageSidebar bookLabel="my-book" activeStep="book" />)

    expect(screen.queryByTitle(/comments? waiting for you/)).toBeNull()
    const row = screen.getByTitle("Sharing")
    expect(row.querySelector(".bg-indigo-600")).toBeNull()
  })
})

describe("StageSidebar", () => {
  it.each(["translate", "sectioning", "speech"])(
    "does not show Storyboard processing on blank or unrendered pages during %s", async (activeStep) => {
      matchRouteMock.mockReturnValue(false)
      stageStateMock.mockImplementation((stage) => stage === activeStep ? "running" : "done")
      storyboardMock.showRows = true
      storyboardMock.pages = [1, null].map((renderingVersion, index) => ({
        pageId: `pg00${index + 4}`, pageNumber: index + 4,
        textPreview: index === 0 ? "Blank page" : "Unrendered page",
        hasRendering: false, renderingVersion, sectionCount: 1, sections: [],
      }))
      const onSelectPage = vi.fn()
      const { StageSidebar } = await import("./components/StageSidebar")
      render(<StageSidebar bookLabel="demo-book" activeStep={activeStep} onSelectPage={onSelectPage} />)

      for (const name of [/Blank page/, /Unrendered page/]) {
        const row = screen.getByRole("button", { name })
        expect(row.querySelector(".animate-spin")).toBeNull()
      }
      fireEvent.click(screen.getByRole("button", { name: /Blank page/ }))
      expect(onSelectPage).toHaveBeenCalledWith("pg004")
    },
  )

  it("#863: links to Quizzes without inheriting the selected page from another stage", async () => {
    matchRouteMock.mockReturnValue(false)
    stageStateMock.mockReturnValue("idle")
    const { StageSidebar } = await import("./components/StageSidebar")
    render(<StageSidebar bookLabel="demo-book" activeStep="storyboard" selectedPageId="pg001" />)

    const quizzesLink = screen.getByTitle("Quizzes")
    expect(quizzesLink.getAttribute("data-to")).toBe("/books/$label/$step")
    expect(quizzesLink.getAttribute("data-page-id")).toBeNull()
    const sectioningLink = screen.getByTitle("Sectioning")
    expect(sectioningLink.getAttribute("data-to")).toBe("/books/$label/$step/$pageId")
    expect(sectioningLink.getAttribute("data-page-id")).toBe("pg001")
  })

  it.each(["idle", "queued", "running", "done", "error"] as const)("keeps missing-only Speech attention consistent with the %s attempt state", async (state) => {
    outputsMock.mockReturnValue({ data: { summaries: { stages: { speech: { applicable: 3, current: false, updates: 0, warnings: 0, missing: 3 } } } } })
    stageStateMock.mockImplementation((stage) => stage === "speech" ? state : "idle")
    const { StageSidebar } = await import("./components/StageSidebar")
    render(<StageSidebar bookLabel="demo-book" activeStep="book" />)
    const button = screen.queryByRole("button", { name: /Review Speech outputs/ })
    expect(!!button).toBe(state === "done" || state === "error")
  })
  it("keeps failed-only speech visible after an attempt reset, then hides it after Delete all speech", async () => {
    outputsMock.mockReturnValue({ data: { summaries: { stages: { speech: { applicable: 3, current: false, updates: 0, warnings: 0, missing: 3 } } } } })
    stageStateMock.mockReturnValue("idle")
    ttsMock.mockReturnValue({ data: { languages: { en: { entries: [], failed: [{ textId: "stable", error: "Unavailable" }], generatedAt: "before", version: 1 } } } })
    const { StageSidebar } = await import("./components/StageSidebar")
    const view = render(<StageSidebar bookLabel="demo-book" activeStep="book" />)
    expect(screen.getByRole("button", { name: /Review Speech outputs.*Missing: 3/ })).toBeTruthy()
    ttsMock.mockReturnValue({ data: { languages: { en: { entries: [], failed: [], generatedAt: "after", version: 2 } } } })
    view.rerender(<StageSidebar bookLabel="demo-book" activeStep="book" />)
    expect(screen.queryByRole("button", { name: /Review Speech outputs/ })).toBeNull()
  })
  // The reset hook and the store are the real ones; only the summary read is
  // supplied. This fails if the sidebar stops calling the reset.
  it("forgets a closed stage's collapsed choice once its summary read settles at zero", async () => {
    const KEY = "adt.stage-attention-collapsed"
    const store = await import("@/hooks/use-stage-attention-collapse")
    const { StageSidebar } = await import("./components/StageSidebar")
    try {
      store.setStageAttentionCollapsed("demo-book", "captions", true)
      store.setStageAttentionCollapsed("demo-book", "translate", true)
      store.setStageAttentionCollapsed("other-book", "captions", true)
      stageStateMock.mockReturnValue("done")
      // Captions has nothing left; Language still has items that need review.
      outputsMock.mockReturnValue({ data: { summaries: { stages: {
        captions: { applicable: 3, current: true, updates: 0, reviews: 0, warnings: 0, missing: 0 },
        translate: { applicable: 4, current: false, updates: 0, reviews: 2, warnings: 0, missing: 0 },
      } } } })

      // The Captions page is not open: the sidebar is the only thing mounted.
      const view = render(<StageSidebar bookLabel="demo-book" activeStep="book" />)
      // A read that has not settled is not a zero.
      expect(store.isStageAttentionCollapsed("demo-book", "captions")).toBe(true)

      outputQueryStatus = { isSuccess: true, isFetching: false, isPlaceholderData: false, dataUpdatedAt: Date.now() }
      view.rerender(<StageSidebar bookLabel="demo-book" activeStep="book" />)
      expect(store.isStageAttentionCollapsed("demo-book", "captions")).toBe(false)
      expect(store.isStageAttentionCollapsed("demo-book", "translate")).toBe(true)
      expect(store.isStageAttentionCollapsed("other-book", "captions")).toBe(true)
      expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ "demo-book": ["translate"], "other-book": ["captions"] })
    } finally {
      store.clearBookAttentionCollapse("demo-book")
      store.clearBookAttentionCollapse("other-book")
    }
  })

  it("AC-15 shows existing stale/protected outputs despite a completed job and opens the affected items", async () => {
    stageStateMock.mockReturnValue("done")
    outputsMock.mockReturnValue({ data: { summaries: { stages: { translate: { applicable: 4, current: false, updates: 1, warnings: 2, missing: 0 } } } } })
    const { StageSidebar } = await import("./components/StageSidebar")
    const view = render(<StageSidebar bookLabel="demo-book" activeStep="book" />)
    expect(screen.getByTitle("Language").getAttribute("aria-label")).toContain("needs update")
    fireEvent.click(screen.getByRole("button", { name: /Review Language outputs.*Updates: 1.*Warnings: 2.*Missing: 0/ }))
    expect(screen.getByRole("dialog").textContent).toContain("Selected stage outputs")
    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    outputsMock.mockReturnValue({ data: { summaries: { stages: { translate: { applicable: 4, current: true, updates: 0, warnings: 0, missing: 0 } } } } })
    view.rerender(<StageSidebar bookLabel="demo-book" activeStep="book" />)
    expect(screen.getByTitle("Language").getAttribute("aria-label")).toContain("done")
    expect(screen.queryByRole("button", { name: /Review Language outputs/ })).toBeNull()
  })

  it("mirrors saved-output attention on the stage icon while the rail is collapsed", async () => {
    matchRouteMock.mockReturnValue(false)
    stageStateMock.mockImplementation((stage) => stage === "sectioning" || stage === "translate" ? "done" : "idle")
    outputsMock.mockReturnValue({ data: { summaries: { stages: { translate: { applicable: 4, current: false, updates: 1, warnings: 0, missing: 0 } } } } })
    const { StageSidebar } = await import("./components/StageSidebar")
    const view = render(<StageSidebar bookLabel="demo-book" activeStep="sectioning" />)
    const badge = screen.getByRole("img", { name: "Updates: 1. Needs review: 0. Warnings: 0. Missing: 0." })
    expect(badge.className).toContain("bg-amber-600")
    expect(screen.getByTitle("Language").contains(badge)).toBe(true)
    // Expanded rail: the review button beside the label is visible instead.
    matchRouteMock.mockReturnValue(true)
    view.rerender(<StageSidebar bookLabel="demo-book" activeStep="sectioning" />)
    expect(screen.queryByRole("img", { name: /Updates:/ })).toBeNull()
    expect(screen.getByRole("button", { name: /Review Language outputs.*Updates: 1/ })).toBeTruthy()
  })

  it("keeps the review icon legible on the active stage's colored row", async () => {
    stageStateMock.mockReturnValue("done")
    outputsMock.mockReturnValue({ data: { summaries: { stages: { translate: { applicable: 4, current: false, updates: 1, warnings: 0, missing: 0 } } } } })
    const { StageSidebar } = await import("./components/StageSidebar")
    const view = render(<StageSidebar bookLabel="demo-book" activeStep="book" />)
    expect(screen.getByRole("button", { name: /Review Language outputs/ }).className).toContain("text-amber-600")
    view.rerender(<StageSidebar bookLabel="demo-book" activeStep="translate" />)
    expect(screen.getByRole("button", { name: /Review Language outputs/ }).className).toContain("text-white")
  })

  it("AC-15 preserves running/error job status separately from saved output warnings", async () => {
    outputsMock.mockReturnValue({ data: { summaries: { stages: { speech: { applicable: 3, current: true, updates: 0, warnings: 1, missing: 0 } } } } })
    stageStateMock.mockImplementation((stage) => stage === "speech" ? "running" : "idle")
    const { StageSidebar } = await import("./components/StageSidebar")
    const view = render(<StageSidebar bookLabel="demo-book" activeStep="book" />)
    expect(screen.getByTitle("Speech").getAttribute("aria-label")).toContain("in progress")
    expect(screen.getByRole("button", { name: /Review Speech outputs.*Warnings: 1/ })).toBeTruthy()
    stageStateMock.mockImplementation((stage) => stage === "speech" ? "error" : "idle")
    view.rerender(<StageSidebar bookLabel="demo-book" activeStep="book" />)
    expect(screen.getByTitle("Speech: failed")).toBeTruthy()
    expect(screen.getByRole("button", { name: /Review Speech outputs.*Warnings: 1/ })).toBeTruthy()
  })
  it("keeps incomplete output from claiming preview and validation completion", async () => {
    stageStateMock.mockImplementation(() => "idle")
    Object.assign(packageStatusMock, { hasAdt: true, complete: false })
    const { StageSidebar } = await import("./components/StageSidebar")
    const { rerender } = render(<StageSidebar bookLabel="demo-book" activeStep="book" />)
    expect(screen.getByTitle("Preview").getAttribute("aria-label")).toBe("Preview: not started")
    expect(screen.getByTitle("Validation").getAttribute("aria-label")).toBe("Validation: not started")
    packageStatusMock.complete = true
    rerender(<StageSidebar bookLabel="demo-book" activeStep="book" />)
    expect(screen.getByTitle("Preview").getAttribute("aria-label")).toBe("Preview: done")
  })

  it("routes the book settings button to the API Keys section", async () => {
    storyboardMock.pages = []
  storyboardMock.coverage = undefined
  matchRouteMock.mockReturnValue(true)
    const { StageSidebar } = await import("./components/StageSidebar")
    render(
      <StageSidebar
        bookLabel="demo-book"
        activeStep="book"
      />,
    )

    const settingsLink = screen.getByTitle("API Key Settings")
    expect(settingsLink.getAttribute("data-to")).toBe(
      "/books/$label/$step/settings",
    )
    expect(settingsLink.getAttribute("data-tab")).toBe("general")
    expect(screen.getByText("API Keys")).toBeTruthy()
    expect(screen.getByText("Models")).toBeTruthy()
    expect(screen.queryByText("Global Prompts")).toBeNull()
  })

  it("keeps the book settings button quiet while the provider accepts the key", async () => {
    matchRouteMock.mockReturnValue(false)
    const { StageSidebar } = await import("./components/StageSidebar")
    render(<StageSidebar bookLabel="demo-book" activeStep="sectioning" />)

    const settingsLink = screen.getByTitle("API Key Settings")
    expect(settingsLink.getAttribute("data-hash")).toBeNull()
    expect(settingsLink.getAttribute("aria-label")).toBeNull()
    expect(settingsLink.querySelector("[data-rejected-key-dot]")).toBeNull()
  })

  // Stage pages carry no key banner, so a rejected key has to show from every
  // page of the book: the cog stays visible, with a red dot, and opens the
  // book's API keys on the rejected provider's card.
  it("flags the book settings button when the book's text provider rejects the key", async () => {
    matchRouteMock.mockReturnValue(false)
    rejectedProviderMock.mockReturnValue({ providerId: "codex", displayName: "Codex" })
    const { StageSidebar } = await import("./components/StageSidebar")
    render(<StageSidebar bookLabel="demo-book" activeStep="sectioning" />)

    const label = "API Key Settings — the Codex key was rejected"
    const settingsLink = screen.getByTitle(label)
    expect(settingsLink.getAttribute("aria-label")).toBe(label)
    expect(settingsLink.getAttribute("data-to")).toBe("/books/$label/$step/settings")
    expect(settingsLink.getAttribute("data-tab")).toBe("general")
    // codex lives on the OpenAI card
    expect(settingsLink.getAttribute("data-hash")).toBe("settings-provider-openai")
    expect(settingsLink.className).not.toContain("opacity-0")
    expect(settingsLink.querySelector("[data-rejected-key-dot]")).toBeTruthy()
  })

  it("mirrors the rejected-key dot on the book icon while the rail is collapsed", async () => {
    // A stage that has run shows its pages: the rail collapses and clips the cog.
    matchRouteMock.mockReturnValue(false)
    stageStateMock.mockImplementation((stage) => stage === "sectioning" ? "done" : "idle")
    rejectedProviderMock.mockReturnValue({ providerId: "openai", displayName: "OpenAI" })
    const { StageSidebar } = await import("./components/StageSidebar")
    render(<StageSidebar bookLabel="demo-book" activeStep="sectioning" />)
    const label = "API Key Settings — the OpenAI key was rejected"
    expect(screen.getAllByTitle(label).some((element) => element.getAttribute("role") === "img")).toBe(true)
  })

  it("keeps the book row's error badge over the rejected-key badge", async () => {
    matchRouteMock.mockReturnValue(false)
    stageStateMock.mockImplementation((stage) => stage === "sectioning" ? "done" : stage === "book" ? "error" : "idle")
    rejectedProviderMock.mockReturnValue({ providerId: "openai", displayName: "OpenAI" })
    const { StageSidebar } = await import("./components/StageSidebar")
    render(<StageSidebar bookLabel="demo-book" activeStep="sectioning" />)
    const label = "API Key Settings — the OpenAI key was rejected"
    expect(screen.getAllByTitle(label).some((element) => element.getAttribute("role") === "img")).toBe(false)
    // The book row's own badge (titled with its label) is the one shown.
    const bookRow = screen.getByTitle("API Key Settings — the OpenAI key was rejected").parentElement!
    expect(bookRow.querySelector("[role=img]")?.getAttribute("title")).not.toContain("key was rejected")
  })

  it.each(["quizzes", "glossary", "toc", "captions"])("keeps the %s Overview (and its Run button) after a reset leaves the stage idle", async (stage) => {
    matchRouteMock.mockReturnValue(true)
    stageStateMock.mockReturnValue("idle")
    const { StageSidebar } = await import("./components/StageSidebar")
    render(<StageSidebar bookLabel="demo-book" activeStep={stage} />)
    expect(screen.getByText("Overview").closest("a")?.getAttribute("data-tab")).toBe("overview")
  })

  it("shows Validation before Preview and exposes Validation settings tabs", async () => {
    const { StageSidebar } = await import("./components/StageSidebar")
    const { container } = render(
      <StageSidebar
        bookLabel="demo-book"
        activeStep="validation"
      />,
    )

    const validationLink = screen.getByTitle("Validation")
    const previewLink = screen.getByTitle("Preview")
    expect(validationLink.compareDocumentPosition(previewLink) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    expect(screen.getByTitle("Validation Settings")).toBeTruthy()
    expect(screen.getByText("Accessibility")).toBeTruthy()
    expect(screen.getByText("Reviewer Checklist")).toBeTruthy()
    expect(container.textContent).toContain("Validation")
    expect(container.textContent).toContain("Preview")
  })

  it("shows a red error badge on failed stages", async () => {
    stageStateMock.mockImplementation((slug: string) => {
      if (slug === "storyboard") return "error"
      return defaultStageState(slug)
    })

    const { StageSidebar } = await import("./components/StageSidebar")
    const { container } = render(
      <StageSidebar
        bookLabel="demo-book"
        activeStep="storyboard"
      />,
    )

    const errorBadge = screen.getByTitle("Storyboard: failed")
    expect(errorBadge.className).toContain("bg-red-600")
    expect(errorBadge.getAttribute("role")).toBe("img")
    expect(container.querySelector('circle[stroke="#ef4444"]')).toBeNull()
  })

  it("shows a cancel button over a running stage icon and requests cancellation", async () => {
    stageStateMock.mockImplementation((slug: string) => {
      if (slug === "storyboard") return "running"
      return defaultStageState(slug)
    })

    const { StageSidebar } = await import("./components/StageSidebar")
    render(
      <StageSidebar
        bookLabel="demo-book"
        activeStep="storyboard"
      />,
    )

    const cancelButton = screen.getByTitle("Cancel Storyboard step")
    expect(cancelButton.className).toContain("bg-red-600")
    expect(cancelButton.className).toContain("left-2")
    expect(cancelButton.className).not.toContain("left-2.5")

    fireEvent.click(cancelButton)

    expect(cancelRunMock).toHaveBeenCalledTimes(1)
    expect(toastInfoMock).toHaveBeenCalledWith("Cancelling Storyboard step")
  })

  it("keeps PDF preparation stages navigable and explains why they are not needed", async () => {
    workingSource = "imported-adt"
    const { StageSidebar } = await import("./components/StageSidebar")
    render(
      <StageSidebar
        bookLabel="imported-book"
        activeStep="book"
      />,
    )

    const extractLink = screen.getByLabelText("Extract: not needed for imported ADTs")
    const sectioningLink = screen.getByLabelText("Sectioning: not needed for imported ADTs")

    expect(extractLink.getAttribute("aria-disabled")).toBeNull()
    expect(sectioningLink.getAttribute("aria-disabled")).toBeNull()
    expect(extractLink.getAttribute("tabindex")).not.toBe("-1")
    expect(sectioningLink.getAttribute("tabindex")).not.toBe("-1")
    expect(extractLink.getAttribute("title")).toBe("Imported HTML already provides this stage's output")
    expect(sectioningLink.getAttribute("title")).toBe("Imported HTML already provides this stage's output")
    expect(screen.getAllByText("Not needed")).toHaveLength(2)
    for (const title of [
      "Storyboard",
      "Quizzes",
      "Image Captions",
      "Glossary",
      "Table of Contents",
      "Easy Read",
      "Language",
      "Speech",
      "Validation",
      "Preview",
      "Export",
    ]) {
      expect(screen.getByTitle(title).getAttribute("aria-disabled")).toBeNull()
    }
  })
})

it.each(["toc", "quizzes", "glossary"])("shows persisted source update attention for %s even when the job says done", async stage => {
  sourceUpdateStages.push(stage)
  stageStateMock.mockReturnValue("done")
  const { StageSidebar } = await import("./components/StageSidebar")
  render(<StageSidebar bookLabel="demo-book" activeStep="book" />)
  const badge = screen.getByRole("img", { name: "Generated before your latest edits" })
  expect(badge.className).toContain("bg-amber-600")
  expect(badge.closest("a")?.getAttribute("aria-label")).toContain("needs update")
})
 it.each([true, false, undefined])("labels retained idle Storyboard output without claiming a completed attempt (coverage %s)", async (complete) => {
  storyboardMock.pages = [{ hasRendering: true }]
  storyboardMock.coverage = complete === undefined ? undefined : { complete, included: 2, rendered: complete ? 2 : 1, missingPages: [], missingSections: [] }
  stageStateMock.mockReturnValue("idle")
  const { StageSidebar } = await import("./components/StageSidebar")
  render(<StageSidebar bookLabel="demo-book" activeStep="book" />)
  expect(screen.getByRole("link", { name: complete === false ? "Storyboard: needs update" : "Storyboard: output available" })).toBeTruthy()
  expect(screen.queryByRole("link", { name: "Storyboard: done" })).toBeNull()
 })

/** The Extract entry counts what the source assessment asks the user to check (SPEC-0021). */
describe("StageSidebar — source assessment", () => {
  const assessed = (
    summary: { warning?: number; critical?: number; info?: number; coverage?: "complete" | "partial"; incompletePages?: number } = {},
    freshness: "current" | "pages-changed" = "current",
  ): { data: import("@/api/client").SourceAssessmentResponse } => ({
    data: {
      version: 1,
      freshness,
      assessedWith: { olderRules: false, differentSettings: false },
      assessment: {
        summary: {
          counts: { info: summary.info ?? 0, warning: summary.warning ?? 0, critical: summary.critical ?? 0 },
          coverage: summary.coverage ?? "complete",
          incompletePages: summary.incompletePages ?? 0,
        },
        // One problem per count: the sidebar counts problems (the panel's rows), not findings.
        findings: (["critical", "warning", "info"] as const).flatMap((severity) =>
          Array.from({ length: summary[severity] ?? 0 }, (_, index) => ({
            id: `${severity}-${index}`, kind: "raster-tiles", severity, pageIds: [], params: {}, evidence: [],
            recommendation: { type: "setting", key: "editing_language", value: `${severity}-${index}` },
          }))),
      } as never,
    },
  })
  const renderSidebar = async () => {
    const { StageSidebar } = await import("./components/StageSidebar")
    render(<StageSidebar bookLabel="my-book" activeStep="book" />)
    // The stage's link; a badge inside it can carry the same label.
    return screen.getAllByLabelText(/^Extract:/)[0]
  }
  const mark = (extract: HTMLElement) => extract.querySelector("[data-source-mark]")

  it("AC-15: page badges and the sidebar count follow the assessment", async () => {
    sourceAssessmentMock.mockImplementation(() => assessed({ warning: 4, critical: 2, info: 9 }))
    const badge = mark(await renderSidebar())!

    // Warning and critical problems; the info ones are not counted.
    expect(badge.textContent).toBe("6")
    expect(badge.getAttribute("data-source-mark")).toBe("count")
    expect(badge.getAttribute("title")).toBe("6 source issues to check")
    expect(badge.getAttribute("aria-label")).toBe("6 source issues to check")
    expect(sourceAssessmentMock).toHaveBeenCalledWith("my-book", { enabled: true })
    // On the Extract entry only.
    expect(document.querySelectorAll("[data-source-mark]")).toHaveLength(1)
    cleanup()

    // The badge has room for two digits.
    sourceAssessmentMock.mockImplementation(() => assessed({ warning: 60, critical: 40 }))
    const many = mark(await renderSidebar())!
    expect(many.textContent).toBe("99+")
    expect(many.getAttribute("title")).toBe("100 source issues to check")
  })

  it("AC-15: the partial marker is there exactly when the coverage is partial", async () => {
    sourceAssessmentMock.mockImplementation(() => assessed({ warning: 1, coverage: "partial", incompletePages: 12 }))
    const partial = mark(await renderSidebar())!
    expect(partial.textContent).toBe("1*")
    expect(partial.getAttribute("data-source-mark")).toBe("partial")
    expect(partial.getAttribute("title")).toBe("1 source issue to check. Not fully assessed on 12 pages")
    cleanup()

    // Complete coverage: the count alone, whatever the page count says.
    sourceAssessmentMock.mockImplementation(() => assessed({ warning: 1, coverage: "complete", incompletePages: 12 }))
    const complete = mark(await renderSidebar())!
    expect(complete.textContent).toBe("1")
    expect(complete.getAttribute("title")).toBe("1 source issue to check")
  })

  it("AC-32: partial coverage with zero findings is amber everywhere and exits 0", async () => {
    sourceAssessmentMock.mockImplementation(() => assessed({ info: 3, coverage: "partial", incompletePages: 1 }))
    const badge = mark(await renderSidebar())!
    expect(badge.textContent).toBe("0*")
    expect(badge.className).toContain("bg-amber-600")
    expect(badge.getAttribute("title")).toBe("0 source issues to check. Not fully assessed on 1 page")
    cleanup()

    // The same book fully assessed: no badge and no marker.
    sourceAssessmentMock.mockImplementation(() => assessed({ info: 3 }))
    expect(mark(await renderSidebar())).toBeNull()
  })

  it("AC-43: an assessment of pages the book no longer has is never shown as current", async () => {
    sourceAssessmentMock.mockImplementation(() => assessed({ warning: 4, critical: 2, coverage: "partial", incompletePages: 3 }, "pages-changed"))
    const marker = mark(await renderSidebar())!
    expect(marker.getAttribute("data-source-mark")).toBe("pages-changed")
    expect(marker.getAttribute("title")).toBe("The pages changed after the source assessment")
    // No count of that version, and no partial marker from it.
    expect(marker.textContent).toBe("")
    expect(document.querySelectorAll("[data-source-mark]")).toHaveLength(1)
  })

  it("shows nothing for a book that is not assessed, and keeps Sectioning's confirmation of a missing text layer", async () => {
    sourceAssessmentMock.mockImplementation(() => ({ data: { version: null, assessment: null, freshness: null, assessedWith: null } }))
    expect(mark(await renderSidebar())).toBeNull()
    cleanup()

    storyboardMock.pages = [{ hasRendering: false, extractionWarning: { kind: "text-layer-missing" } as never }]
    const extract = await renderSidebar()
    expect(mark(extract)).toBeNull()
    expect(extract.querySelector('[title^="Some pages have no embedded text layer"]')).not.toBeNull()
    cleanup()

    // Once the assessment has something to count, its count takes the place of that triangle.
    sourceAssessmentMock.mockImplementation(() => assessed({ critical: 1 }))
    const counted = await renderSidebar()
    expect(mark(counted)?.textContent).toBe("1")
    expect(counted.querySelector('[title^="Some pages have no embedded text layer"]')).toBeNull()
  })

  it("AC-35: an imported ADT book is never assessed", async () => {
    workingSource = "imported-adt"
    sourceAssessmentMock.mockImplementation(() => assessed({ warning: 4, critical: 2 }))
    const extract = await renderSidebar()
    // The read is not made, and nothing of an assessment left from before the import is shown.
    expect(sourceAssessmentMock).toHaveBeenCalledWith("my-book", { enabled: false })
    expect(mark(extract)).toBeNull()
  })

  it("an error on the stage keeps its place over the count", async () => {
    stageStateMock.mockImplementation((slug) => (slug === "extract" ? "error" : "idle"))
    sourceAssessmentMock.mockImplementation(() => assessed({ critical: 2 }))
    const extract = await renderSidebar()
    expect(mark(extract)).toBeNull()
    expect(extract.querySelector(".bg-red-600")).not.toBeNull()
  })
})
