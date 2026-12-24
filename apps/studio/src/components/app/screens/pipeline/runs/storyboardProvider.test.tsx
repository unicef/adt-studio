// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useStoryboardRun } from "./useStoryboardRun"
import { usePageRebuild, type PageRebuild } from "./usePageRebuild"
import { usePageRetry } from "./usePageRetry"

/** Develop runs Storyboard with any configured AI provider (useBookStructuredTextAvailability), not only OpenAI. */
const mocks = vi.hoisted(() => ({ provider: { value: true }, skipped: new Set<string>(), resumePages: vi.fn(), reRenderPage: vi.fn(() => Promise.resolve({})) }))

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((out, part, i) => out + part + (i < values.length ? String(values[i]) : ""), "") }),
}))
vi.mock("@/hooks/use-api-key", () => ({
  // No OpenAI key in the browser: another provider (e.g. Gemini, Claude) is set up for the book.
  useApiKey: () => ({ apiKey: "", hasApiKey: false }),
  useBookStructuredTextAvailability: () => mocks.provider.value,
}))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: [{ pageId: "pg001", sectionCount: 2 }], isLoading: false }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ stageState: () => "done", skippedPageIds: mocks.skipped, resumePages: mocks.resumePages }) }))
vi.mock("@/hooks/use-book-tasks", () => ({ useBookTasks: () => ({ tasks: [] }), bookTasksKey: () => ["tasks"] }))
vi.mock("@/hooks/use-page-mutations", () => ({ invalidateStoryboardDependents: () => {} }))
vi.mock("@/components/app/lab/rebuildSim", () => ({ useLabRebuildSim: () => null }))
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: () => {} }) }))
vi.mock("@/api/client", () => ({ api: { reRenderPage: mocks.reRenderPage } }))
vi.mock("./ProtectedRunConsent", () => ({ useConsentedQueueRun: () => vi.fn() }))

describe("Storyboard runs and page rebuilds use any configured AI provider", () => {
  beforeEach(() => {
    mocks.provider.value = true
  })

  it("runs Storyboard without an OpenAI key when the book has a provider", () => {
    const { result } = renderHook(() => useStoryboardRun("raven"))
    expect(result.current.canRun).toBe(true)
  })

  it("rebuilds pages without an OpenAI key when the book has a provider", () => {
    const { result } = renderHook(() => usePageRebuild("raven"))
    expect(result.current.disabledReason).toBeNull()
  })

  it("asks to connect an AI provider when the book has none (develop's wording)", () => {
    mocks.provider.value = false
    expect(renderHook(() => useStoryboardRun("raven")).result.current.canRun).toBe(false)
    expect(renderHook(() => usePageRebuild("raven")).result.current.disabledReason).toBe("Connect an AI provider to run storyboard.")
  })
})

it("sends the instruction with a page's rebuild", async () => {
  mocks.provider.value = true
  const { result } = renderHook(() => usePageRebuild("raven"))
  await act(async () => result.current.rebuild(["pg002"], "bigger picture"))
  expect(mocks.reRenderPage).toHaveBeenCalledWith("raven", "pg002", "", undefined, "bigger picture")
})

describe("Resume or Retry this page", () => {
  const rebuild = (more: Partial<PageRebuild> = {}): PageRebuild => ({ rebuild: vi.fn(), rebuilding: new Set(), canRebuild: true, disabledReason: null, ...more })
  const running = "Wait for the storyboard to finish building"

  it("puts a skipped page back into the run that is on", () => {
    mocks.skipped = new Set(["pg002"])
    const { result } = renderHook(() => usePageRetry("pg002", rebuild({ disabledReason: running }), true))
    expect(result.current).toMatchObject({ skipped: true, label: "Resume this page", disabledReason: null })
    result.current.run()
    expect(mocks.resumePages).toHaveBeenCalledWith(["pg002"])
  })

  it("retries a skipped page through its saved skip, and one that was never built on its own", () => {
    mocks.skipped = new Set(["pg002"])
    mocks.resumePages.mockClear()
    const pages = rebuild()
    renderHook(() => usePageRetry("pg002", pages, false)).result.current.run()
    expect(mocks.resumePages).toHaveBeenCalledWith(["pg002"])
    expect(pages.rebuild).not.toHaveBeenCalled()
    const other = renderHook(() => usePageRetry("pg003", pages, false)).result.current
    expect(other).toMatchObject({ skipped: false, label: "Retry this page" })
    other.run()
    expect(pages.rebuild).toHaveBeenCalledWith(["pg003"])
  })

  it("waits for a rebuild that is going", () => {
    expect(renderHook(() => usePageRetry("pg003", rebuild({ rebuilding: new Set(["pg001"]) }), false)).result.current.disabledReason).toBe("Wait for the current operation to finish.")
  })
})
