// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useSectioningRun } from "./useSectioningRun"

const mocks = vi.hoisted(() => ({
  queueRun: vi.fn(),
  extract: { value: "idle" },
  pages: { value: [] as Array<{ pageId: string; sectionCount: number }> },
}))

vi.mock("@/hooks/use-api-key", () => ({
  useApiKey: () => ({ apiKey: "" }),
  useBookStructuredTextAvailability: () => true,
}))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: mocks.pages.value, isLoading: false }) }))
vi.mock("@/hooks/use-parts", () => ({ useSplitStatus: () => ({ data: { hasMergeActivity: false }, isLoading: false }) }))
vi.mock("@/hooks/use-book-run", () => ({
  useBookRun: () => ({ stageState: (stage: string) => (stage === "extract" ? mocks.extract.value : "idle") }),
}))
vi.mock("./ProtectedRunConsent", () => ({ useConsentedQueueRun: () => mocks.queueRun }))

describe("useSectioningRun", () => {
  beforeEach(() => {
    mocks.queueRun.mockClear()
    mocks.extract.value = "idle"
  })

  it("starts at Sectioning when the book already has pages, even without an Extract done marker (as develop)", () => {
    // A restored or interrupted book: pages exist but Extract is not marked done. Starting at Extract
    // would be refused by the server (409 UNSAFE_RESUME_UNAVAILABLE).
    mocks.pages.value = [{ pageId: "pg001", sectionCount: 0 }]
    const { result } = renderHook(() => useSectioningRun("raven"))
    act(() => result.current.run())
    expect(mocks.queueRun).toHaveBeenCalledWith(expect.objectContaining({ fromStage: "sectioning", toStage: "sectioning" }))
  })

  it("starts at Extract only for a book with no pages yet", () => {
    mocks.pages.value = []
    const { result } = renderHook(() => useSectioningRun("raven"))
    act(() => result.current.run())
    expect(mocks.queueRun).toHaveBeenCalledWith(expect.objectContaining({ fromStage: "extract", toStage: "sectioning" }))
  })
})
