// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { OutputStatus } from "@adt/types"
import { isStageAttentionCollapsed, clearBookAttentionCollapse } from "@/hooks/use-stage-attention-collapse"
import { StepViewRouter } from "./StepViewRouter"

// The router and the summary box are the real ones. Only the stage's own page
// content, the run state and the network are stood in for.
const calls = vi.hoisted(() => ({ run: vi.fn(), review: vi.fn(), outputs: vi.fn(), disclosure: vi.fn() }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>, useLingui: () => ({
  i18n: { locale: "en" },
  t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
}) }))
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children?: React.ReactNode }) => <a>{children}</a> }))
vi.mock("../stages", () => new Proxy({}, {
  has: () => true,
  get: (_target, name) => typeof name === "string" && name !== "then" ? () => <div data-testid="stage-content" /> : undefined,
}))
vi.mock("./SourceGenerationNotice", () => ({ SourceGenerationNotice: () => null }))
vi.mock("@/hooks/use-books", () => ({ useBook: () => ({ data: { workingSource: "pdf" } }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: undefined }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ isRunning: false, stageState: () => "done" }) }))
vi.mock("../pipeline-i18n", () => ({ getStageLabelI18n: (value: string) => value }))
vi.mock("./floating-save", () => ({ useFloatingSaveDirtyEntries: () => [], useFloatingSave: () => {} }))
vi.mock("@/api/client", () => ({ api: { getOutputs: calls.outputs, getOutputDisclosure: calls.disclosure, runStages: calls.run, reviewOutput: calls.review } }))

const BOOK = "book-a"
const outputs: OutputStatus[] = ["a-img-1", "a-img-2"].map((id) => ({ identity: { kind: "caption", id }, text: id,
  signature: `inputs-${id}`, contentHash: `content-${id}`, usable: true, current: false,
  protected: false, manual: false, excluded: false, missing: false, updateNeeded: true,
  warnings: [], pageIds: [], sectionIds: [] }))

let queryClient: QueryClient
beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  queryClient.setQueryData(["books", BOOK, "outputs", "summary"], { legacyBaselineRevision: 0, stages: {}, stagesWithoutMissing: {}, missingStages: ["captions"] })
  const payload = { outputs, missingStages: ["captions"], summary: { updates: 2, warnings: 0, missing: 0 } }
  // The stage page's read, and Preview's disclosure read.
  queryClient.setQueryData(["books", BOOK, "outputs", false, undefined, 0], payload)
  queryClient.setQueryData(["books", BOOK, "outputs", true, undefined, 0], payload)
})
afterEach(() => { cleanup(); queryClient.clear(); clearBookAttentionCollapse(BOOK); vi.clearAllMocks() })

const page = (step: string) => <QueryClientProvider client={queryClient}><StepViewRouter step={step} bookLabel={BOOK} /></QueryClientProvider>
const buttons = () => screen.queryAllByRole("button").map((button) => button.textContent)

it("a stage page offers Collapse and remembers it; Preview shows the same items without it", () => {
  const view = render(page("captions"))
  expect(screen.getByTestId("stage-content")).toBeTruthy()
  expect(document.body.textContent).toContain("Items needing attention: 2")
  expect(buttons()).toEqual(expect.arrayContaining(["Update all", "Review items", "Collapse"]))

  fireEvent.click(screen.getByRole("button", { name: "Collapse" }))
  expect(isStageAttentionCollapsed(BOOK, "captions")).toBe(true)
  expect(buttons()).toEqual(["Review"])

  // Preview lists the same items, in full, with nothing to collapse.
  view.rerender(page("preview"))
  expect(screen.getByTestId("stage-content")).toBeTruthy()
  expect(document.body.textContent).toContain("Items needing attention: 2")
  expect(buttons()).toEqual(expect.arrayContaining(["Review items"]))
  expect(buttons()).not.toContain("Collapse")
  expect(buttons()).not.toContain("Review")
  expect(isStageAttentionCollapsed(BOOK, "captions")).toBe(true)

  // Back on the stage page the remembered choice applies.
  view.rerender(page("captions"))
  expect(buttons()).toEqual(["Review"])
  expect(calls.run).not.toHaveBeenCalled()
  expect(calls.review).not.toHaveBeenCalled()
})
