// @vitest-environment jsdom
import React, { useState, type ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

// Unlike EasyReadEditor.test.tsx, the floating save bar and the VersionPicker
// are real here: the test presses the bar's own Save.
const join = (strings: TemplateStringsArray, ...values: unknown[]) =>
  strings.reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "")
const state = vi.hoisted(() => ({ setExtra: (_extra: ReactNode) => {} }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ isRunning: false }) }))
vi.mock("@lingui/core/macro", () => ({
  msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ message: join(strings, ...values) }),
}))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: join, i18n: { locale: "en", _: (value: { message: string }) => value.message } }),
}))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: undefined }) }))
vi.mock("@/hooks/use-stage-status", () => ({ useStageStatus: () => ({ isRunning: false }) }))
vi.mock("../../pipeline-i18n", () => ({ getStageLabelI18n: (value: string) => value }))
vi.mock("../../components/StepViewRouter", () => ({ useStepHeader: () => ({ setExtra: state.setExtra }) }))
vi.mock("./components/PageJumper", () => ({ PageJumper: () => null }))
vi.mock("./components/PageCover", () => ({ PageCover: () => null }))
vi.mock("../../components/PageLightbox", () => ({ PageLightbox: () => null }))
vi.mock("@/api/client", () => ({ BASE_URL: "", api: { getEasyRead: vi.fn(), updateEasyRead: vi.fn(), getOutputs: vi.fn(), runStages: vi.fn(), reviewOutput: vi.fn() } }))

const { api } = await import("@/api/client")
const { TooltipProvider } = await import("@/components/ui/tooltip")
const { FloatingSaveProvider } = await import("../../components/floating-save")
const { EasyReadEditor } = await import("./EasyReadEditor")
let client: QueryClient

const entry = { sourceId: "pg001_t001", easyReadId: "pg001_t001_easy_read", originalText: "The Nile floods every year.",
  text: "The river Nile floods each year.", pageId: "pg001", sectionId: "pg001_sec001", sectionIndex: 0 }

beforeEach(() => {
  vi.clearAllMocks()
  state.setExtra = () => {}
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} })
  vi.mocked(api.getEasyRead).mockResolvedValue({ sourceSignature: "source", generatedAt: "2026-01-01T00:00:00.000Z", version: 1,
    blocks: [{ pageId: "pg001", pageNumber: 1, sectionId: "pg001_sec001", sectionIndex: 0, sectionType: "text", entries: [entry] }] } as never)
})
afterEach(() => { cleanup(); client?.clear(); vi.unstubAllGlobals() })

function setup() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(["books", "book", "outputs", "summary"], { legacyBaselineRevision: 0, stages: {}, stagesWithoutMissing: {}, missingStages: [] })
  client.setQueryData(["books", "book", "outputs", false, undefined, 0], { outputs: [] })
  function WithHeader() {
    const [extra, setExtra] = useState<ReactNode>(null)
    state.setExtra = setExtra
    return <>{extra}<EasyReadEditor bookLabel="book" isRunning={false} hasStructuredTextProvider onRegenerate={vi.fn()} /></>
  }
  render(
    <QueryClientProvider client={client}><TooltipProvider><FloatingSaveProvider>
      <WithHeader />
    </FloatingSaveProvider></TooltipProvider></QueryClientProvider>,
  )
}

it("the save bar does not repeat a failed save the editor already shows", async () => {
  vi.mocked(api.updateEasyRead).mockRejectedValue(new Error("Easy Read changed"))
  setup()
  fireEvent.change(await screen.findByLabelText("Easy Read text"), { target: { value: "A draft" } })
  fireEvent.click(await screen.findByRole("button", { name: "Save" }))

  await waitFor(() => expect(screen.getAllByText(/Easy Read changed/)).toHaveLength(1))
  // Let the bar's own rejection handler run before checking it stayed quiet.
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(api.updateEasyRead).toHaveBeenCalledTimes(1)
  expect(screen.getAllByText(/Easy Read changed/)).toHaveLength(1)
  expect(screen.queryByRole("alert")).toBeNull()
})
