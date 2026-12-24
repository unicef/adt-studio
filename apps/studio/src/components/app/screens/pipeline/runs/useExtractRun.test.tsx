// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useExtractRun } from "./useExtractRun"

const mocks = vi.hoisted(() => ({
  queueRun: vi.fn(),
  start: vi.fn(() => true),
  startReplace: vi.fn(() => true),
  blocked: { value: false },
  action: { value: "replace" },
  alternative: { value: null as string | null },
  ai: { value: true },
  stage: { value: "done" },
  pages: { value: [{ pageId: "pg001" }] as Array<{ pageId: string }> },
}))

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: () => "Extract" }))
vi.mock("@/hooks/use-api-key", () => ({
  useApiKey: () => ({ apiKey: "", hasApiKey: false }),
  useBookStructuredTextAvailability: () => mocks.ai.value,
}))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: mocks.pages.value, isLoading: false }) }))
vi.mock("@/hooks/use-book-run", () => ({
  useBookRun: () => ({ queueRun: mocks.queueRun, stageState: () => mocks.stage.value }),
}))
vi.mock("./ProtectedRunConsent", () => ({ useConsentedQueueRun: () => mocks.queueRun }))
vi.mock("@/components/pipeline/stages/extract/use-extract-rerun", () => ({
  useExtractRerun: () => ({
    start: mocks.start,
    blocked: mocks.blocked.value,
    blockedReason: mocks.blocked.value ? "Blocked: later stages have output." : undefined,
    action: mocks.action.value,
    alternative: mocks.alternative.value,
    alternativeLabel: "Extract again",
    startReplace: mocks.startReplace,
    label: "Replace extraction",
    dialog: null,
  }),
}))

describe("useExtractRun", () => {
  beforeEach(() => {
    mocks.queueRun.mockClear()
    mocks.start.mockClear()
    mocks.blocked.value = false
    mocks.ai.value = true
    mocks.stage.value = "done"
    mocks.action.value = "replace"
    mocks.alternative.value = null
  })

  it("re-runs a book that has pages through develop's useExtractRerun, never a bare extract run", () => {
    const { result } = renderHook(() => useExtractRun("raven"))
    act(() => result.current.run())
    expect(mocks.start).toHaveBeenCalledTimes(1)
    // Develop's follow navigates to its old /books/… screen; the new UI stays where it is.
    expect(mocks.start).toHaveBeenCalledWith({ follow: false })
    expect(mocks.queueRun).not.toHaveBeenCalled()
  })

  it("cannot run when step-status offers nothing for a book with pages, and says why", () => {
    mocks.blocked.value = true
    const { result } = renderHook(() => useExtractRun("raven"))
    expect(result.current.canRun).toBe(false)
    expect(result.current.disabledReason).toBe("Blocked: later stages have output.")
    act(() => result.current.run())
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it("says that AI access is missing instead of greying without a reason", () => {
    mocks.ai.value = false
    const { result } = renderHook(() => useExtractRun("raven"))
    expect(result.current.canRun).toBe(false)
    expect(result.current.disabledReason).toBe("Set up AI access in Book settings to re-run Extract.")
  })

  it("offers extracting again beside finishing the unfinished steps", () => {
    mocks.stage.value = "idle"
    mocks.action.value = "resume"
    mocks.alternative.value = "replace"
    const { result } = renderHook(() => useExtractRun("raven"))
    expect(result.current.settingsChanged).toBe(false)
    act(() => result.current.alternative?.run())
    expect(mocks.startReplace).toHaveBeenCalledWith({ follow: false })
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it("says when the unfinished steps can't be finished: changed settings, or nothing may run", () => {
    const run = () => renderHook(() => useExtractRun("raven")).result.current
    expect(run().settingsChanged).toBe(false)
    mocks.stage.value = "idle"
    expect(run().settingsChanged).toBe(true)
    expect(run().stuck).toBeNull()
    mocks.blocked.value = true
    expect(run().stuck).toBe("Blocked: later stages have output.")
  })
})
