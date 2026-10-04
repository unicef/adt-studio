// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render } from "@testing-library/react"
import { SectionNavCtx, useSectionNavState, type SectionNavContext } from "@/components/pipeline/section-nav"
import { useOpenValidationFix } from "@/components/validation/use-open-validation-fix"

const navigateMock = vi.fn()
const searchMock = vi.fn((): Record<string, string> => ({ tab: "details", sectionId: "pg001_sec002" }))
const toastWarningMock = vi.fn()

const pages = [
  { pageId: "pg001", pageNumber: 1, sectionCount: 2 },
  { pageId: "pg002", pageNumber: 2, sectionCount: 2 },
]
const pageData = (pageId: string) => ({
  sectioningTree: {
    sections: [
      { sectionId: `${pageId}_sec001`, sectionType: "content", nodes: [] },
      { sectionId: `${pageId}_sec002`, sectionType: "content", nodes: [] },
    ],
  },
})
// Page data the query cache holds; undefined models a page that is still loading.
const cachedPages = new Map<string, ReturnType<typeof pageData>>()

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigateMock,
  useSearch: () => searchMock(),
}))

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLingui: () => ({
    t(strings: TemplateStringsArray, ...values: unknown[]) {
      return strings.reduce((text, part, index) => text + part + String(values[index] ?? ""), "")
    },
  }),
}))

vi.mock("@/hooks/use-pages", () => ({
  usePages: () => ({ data: pages, isLoading: false }),
  usePage: (_label: string, pageId: string) => ({ data: cachedPages.get(pageId), isLoading: !cachedPages.has(pageId) }),
}))

vi.mock("../../components/StepViewRouter", () => ({
  useStepHeader: () => ({ setExtra: vi.fn(), setOnLabelClick: vi.fn() }),
}))

vi.mock("@/hooks/use-book-run", () => ({
  useBookRun: () => ({
    stageState: (stage: string) => stage === "storyboard" || stage === "sectioning" ? "done" : "idle",
    queueRun: vi.fn(),
  }),
}))

vi.mock("@/hooks/use-api-key", () => ({
  useApiKey: () => ({ apiKey: "test-key", hasApiKey: true }),
  useBookStructuredTextAvailability: () => true,
}))

// The real section state, so the layout's page-change reset takes part.
vi.mock("@/routes/books.$label", () => import("@/components/pipeline/section-nav"))

vi.mock("../../components/floating-save", () => ({
  useHasUnsavedChanges: () => false,
}))

vi.mock("@/components/ui/sonner", () => ({
  toast: { warning: (...args: unknown[]) => toastWarningMock(...args) },
}))

vi.mock("./components/StoryboardSectionDetail", () => ({
  StoryboardSectionDetail: () => <div>storyboard-section</div>,
}))
vi.mock("./components/StoryboardQuizDetail", () => ({
  StoryboardQuizDetail: () => <div>storyboard-quiz</div>,
}))
vi.mock("./components/SectioningOverview", () => ({
  SectioningOverview: () => <div>sectioning-overview</div>,
}))
vi.mock("./components/BookOutlineAudit", () => ({
  BookOutlineAudit: () => <div>book-outline</div>,
}))
vi.mock("../../components/StageRunCard", () => ({
  StageRunCard: () => <div>stage-run</div>,
}))
vi.mock("../../components/LoadingState", () => ({
  LoadingState: () => <div>loading</div>,
}))
vi.mock("../../components/StageEmptyState", () => ({
  StageEmptyState: () => <div>empty</div>,
}))

import { StoryboardView } from "./StoryboardView"

let nav: SectionNavContext
let openFix: ReturnType<typeof useOpenValidationFix>

/** Stands in for the book layout: owns the section index and its page-change reset. */
function Layout({ step, pageId, children }: { step: string; pageId?: string; children?: React.ReactNode }) {
  nav = useSectionNavState(pageId, step)
  return <SectionNavCtx.Provider value={nav}>{children}</SectionNavCtx.Provider>
}

function ValidationButton() {
  openFix = useOpenValidationFix("demo-book")
  return null
}

/** Clicks "Open in Storyboard" in Validation, then lands on the storyboard page. */
async function openStoryboardFromValidation(pageId: string, sectionId: string) {
  const { rerender } = render(<Layout step="validation"><ValidationButton /></Layout>)
  act(() => openFix({ kind: "page", stage: "storyboard", pageId, sectionId }))
  searchMock.mockReturnValue({ tab: "details", sectionId })
  await act(async () => {
    rerender(
      <Layout step="storyboard" pageId={pageId}>
        <StoryboardView bookLabel="demo-book" selectedPageId={pageId} />
      </Layout>,
    )
  })
  return rerender
}

beforeEach(() => {
  navigateMock.mockClear()
  toastWarningMock.mockClear()
  cachedPages.clear()
})

afterEach(cleanup)

describe("StoryboardView validation section focus", () => {
  it("selects the stable section id and consumes only the one-shot search value", async () => {
    cachedPages.set("pg001", pageData("pg001"))
    await openStoryboardFromValidation("pg001", "pg001_sec002")

    expect(nav.sectionIndex).toBe(1)
    expect(navigateMock).toHaveBeenLastCalledWith({
      to: "/books/$label/$step/$pageId",
      params: { label: "demo-book", step: "storyboard", pageId: "pg001" },
      search: { tab: "details", sectionId: undefined },
      replace: true,
    })
    expect(toastWarningMock).not.toHaveBeenCalled()
  })

  it("keeps the requested section when the page loads after navigation", async () => {
    const rerender = await openStoryboardFromValidation("pg001", "pg001_sec002")
    expect(nav.sectionIndex).toBe(0)

    cachedPages.set("pg001", pageData("pg001"))
    await act(async () => {
      rerender(
        <Layout step="storyboard" pageId="pg001">
          <StoryboardView bookLabel="demo-book" selectedPageId="pg001" />
        </Layout>,
      )
    })

    expect(nav.sectionIndex).toBe(1)
  })

  it("still resets to the first section on the next ordinary page change", async () => {
    cachedPages.set("pg001", pageData("pg001"))
    cachedPages.set("pg002", pageData("pg002"))
    const rerender = await openStoryboardFromValidation("pg001", "pg001_sec002")
    expect(nav.sectionIndex).toBe(1)

    searchMock.mockReturnValue({ tab: "details" })
    await act(async () => {
      rerender(
        <Layout step="storyboard" pageId="pg002">
          <StoryboardView bookLabel="demo-book" selectedPageId="pg002" />
        </Layout>,
      )
    })

    expect(nav.sectionIndex).toBe(0)
  })

  it("warns and opens the first section when the requested section is gone", async () => {
    cachedPages.set("pg001", pageData("pg001"))
    await openStoryboardFromValidation("pg001", "pg001_sec009")

    expect(nav.sectionIndex).toBe(0)
    expect(toastWarningMock).toHaveBeenCalledTimes(1)
  })
})
