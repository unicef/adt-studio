// @vitest-environment jsdom

import { renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useStoryboardRun } from "./useStoryboardRun"
import { usePageRebuild } from "./usePageRebuild"

/** Develop runs Storyboard with any configured AI provider (useBookStructuredTextAvailability), not only OpenAI. */
const mocks = vi.hoisted(() => ({ provider: { value: true } }))

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((out, part, i) => out + part + (i < values.length ? String(values[i]) : ""), "") }),
}))
vi.mock("@/hooks/use-api-key", () => ({
  // No OpenAI key in the browser: another provider (e.g. Gemini, Claude) is set up for the book.
  useApiKey: () => ({ apiKey: "", hasApiKey: false }),
  useBookStructuredTextAvailability: () => mocks.provider.value,
}))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: [{ pageId: "pg001", sectionCount: 2 }], isLoading: false }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ stageState: () => "done" }) }))
vi.mock("@/hooks/use-book-tasks", () => ({ useBookTasks: () => ({ tasks: [] }), bookTasksKey: () => ["tasks"] }))
vi.mock("@/hooks/use-page-mutations", () => ({ invalidateStoryboardDependents: () => {} }))
vi.mock("@/components/app/lab/rebuildSim", () => ({ useLabRebuildSim: () => null }))
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: () => {} }) }))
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
