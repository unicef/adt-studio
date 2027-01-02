// @vitest-environment jsdom
// #1041 / SPEC-0002 D3: the TOC view's run card mounts the real StageRunCard
// and shared run confirmation; only the HTTP client and run queue are mocked.
import React, { createContext, useContext, useState, type ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { TocGenerationOutput } from "@/api/client"

const state = vi.hoisted(() => ({ queue: vi.fn(), toc: null as TocGenerationOutput | null, protectedWork: [] as object[] }))
const join = (strings: TemplateStringsArray | { message: string }, ...values: unknown[]): string =>
  "message" in strings ? strings.message : strings.reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "")
vi.mock("@lingui/core/macro", () => ({ plural: (n: number, forms: { one: string; other: string }) => (n === 1 ? forms.one : forms.other).replace("#", String(n)), msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ message: join(strings, ...values) }) }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: ReactNode }) => <>{children}</>, useLingui: () => ({ t: join, i18n: { _: (d: { message: string }) => d.message } }) }))
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: ReactNode }) => <span>{children}</span> }))
const HeaderContext = createContext<{ setExtra: (extra: ReactNode) => void }>({ setExtra: () => {} })
vi.mock("../../components/StepViewRouter", () => ({ useStepHeader: () => useContext(HeaderContext) }))
vi.mock("../../pipeline-i18n", () => ({ getStageLabelI18n: (s: string) => s, getStageRunningLabelI18n: (s: string) => s, getStageDescriptionI18n: () => "", getStepLabelI18n: (s: string) => s }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ bookLabel: "book", queueRun: state.queue, stageState: () => "done", stepState: () => "done", stepProgress: () => null, stepError: () => null, stepWarnings: () => [], error: null, isCancelling: false, cancelRun: vi.fn() }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "test-only" }), useBookStructuredTextAvailability: () => true }))
vi.mock("./components/TocHintBanner", () => ({ TocHintBanner: () => null }))
const floating = vi.hoisted(() => ({ current: {} as { dirty?: boolean } }))
vi.mock("../../components/floating-save", () => ({ useFloatingSave: (value: typeof floating.current) => { floating.current = value }, PendingChip: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock("@/api/client", async (original) => ({ ...await original<typeof import("@/api/client")>(), api: { getToc: vi.fn(), updateToc: vi.fn(), getTocSections: vi.fn(), getStepStatus: vi.fn() } }))
const { api } = await import("@/api/client")
const { TocView } = await import("./TocView")

let client: QueryClient
function mount() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  function Harness() {
    const [extra, setExtra] = useState<ReactNode>(null)
    return <HeaderContext.Provider value={{ setExtra }}><header>{extra}</header><TocView bookLabel="book" /></HeaderContext.Provider>
  }
  return render(<QueryClientProvider client={client}><Harness /></QueryClientProvider>)
}
async function runButton() {
  const button = await screen.findByRole("button", { name: /Re-run toc/ }) as HTMLButtonElement
  await waitFor(() => expect(button.disabled).toBe(false))
  return button
}
// SPEC-0001 B6.7 / SPEC-0002 D3: the approved copy, matched whole so a drift in either branch fails.
const AI_EMPTY_COPY = "The last generated table of contents has no entries. Preview and export show it empty. An ordinary run reuses this empty table when saved generation evidence confirms unchanged inputs. Changes to content, language, model, prompts or settings may require generation."
const PROTECTED_EMPTY_COPY = "This saved table of contents has no entries and is kept as saved. Preview and export show it empty. Re-running replaces it only after you confirm; the saved version stays in history."
const emptyToc = (source?: "ai" | "manual"): TocGenerationOutput => ({ entries: [], pageCount: 3, generatedAt: "saved", version: 4, ...(source ? { source } : {}) })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.getToc).mockImplementation(async () => structuredClone(state.toc))
  vi.mocked(api.getTocSections).mockResolvedValue([])
  vi.mocked(api.getStepStatus).mockImplementation(async () => ({ protectedWork: structuredClone(state.protectedWork) }) as never)
})
afterEach(() => { cleanup(); client?.clear() })

it.each(["manual", "unknown"] as const)("a stored empty %s TOC Run names its saved version; Cancel queues nothing, confirming queues that exact consent", async (authorship) => {
  state.toc = emptyToc(authorship === "manual" ? "manual" : undefined)
  state.protectedWork = [{ node: "toc-generation", itemId: "book", version: 4 }]
  mount()
  expect((await screen.findByText(/This saved table of contents has no entries/)).textContent).toBe(PROTECTED_EMPTY_COPY)
  expect(screen.queryByText(/The last generated table of contents/)).toBeNull()
  fireEvent.click(await runButton())
  const dialog = await screen.findByRole("dialog")
  expect(dialog.textContent).toContain("This replaces the manually edited or legacy table of contents. Its saved version remains in history.")
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(state.queue).not.toHaveBeenCalled()
  fireEvent.click(await runButton())
  await screen.findByRole("dialog")
  fireEvent.click(screen.getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(state.queue).toHaveBeenCalledExactlyOnceWith({
    fromStage: "toc", toStage: "toc", apiKey: "test-only",
    replaceManual: true, protectedReplacements: [{ node: "toc-generation", itemId: "book", version: 4 }],
  }))
})

it("consent names the version read when Run is clicked, not an earlier cached status", async () => {
  state.toc = emptyToc("manual")
  state.protectedWork = [{ node: "toc-generation", itemId: "book", version: 4 }]
  mount()
  const button = await runButton()
  state.protectedWork = [{ node: "toc-generation", itemId: "book", version: 5 }]
  fireEvent.click(button)
  await screen.findByRole("dialog")
  fireEvent.click(screen.getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(state.queue).toHaveBeenCalledWith(expect.objectContaining({ protectedReplacements: [{ node: "toc-generation", itemId: "book", version: 5 }] })))
})

it("a stored empty AI TOC shows the approved reuse copy and runs ordinarily without replacement consent", async () => {
  state.toc = emptyToc("ai")
  state.protectedWork = []
  mount()
  expect((await screen.findByText(/The last generated table of contents has no entries/)).textContent).toBe(AI_EMPTY_COPY)
  expect(screen.queryByText(/until it is regenerated/)).toBeNull()
  expect(screen.queryByText(/This saved table of contents/)).toBeNull()
  fireEvent.click(await runButton())
  await waitFor(() => expect(state.queue).toHaveBeenCalledExactlyOnceWith({ fromStage: "toc", toStage: "toc", apiKey: "test-only" }))
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("a missing TOC shows no saved-document explanation and runs ordinarily", async () => {
  state.toc = null
  state.protectedWork = []
  mount()
  fireEvent.click(await runButton())
  await waitFor(() => expect(state.queue).toHaveBeenCalledExactlyOnceWith({ fromStage: "toc", toStage: "toc", apiKey: "test-only" }))
  expect(screen.queryByText(/table of contents has no entries/)).toBeNull()
})

it("a status read failure blocks Run instead of queueing an unconfirmed run", async () => {
  state.toc = emptyToc("manual")
  vi.mocked(api.getStepStatus).mockRejectedValue(new Error("Status unavailable"))
  mount()
  expect(await screen.findByText(/Status unavailable/)).toBeTruthy()
  const button = await screen.findByRole("button", { name: /Re-run toc/ }) as HTMLButtonElement
  expect(button.disabled).toBe(true)
  fireEvent.click(button)
  expect(state.queue).not.toHaveBeenCalled()
})

it("an unsaved draft survives a cancelled replacement confirmation and a queued confirmed run", async () => {
  state.toc = { entries: [{ id: "toc_001", title: "Saved chapter", sectionId: "pg001_sec001", href: "pg001_sec001.html", chapterId: "c1", level: 1 }], pageCount: 3, generatedAt: "saved", version: 4, source: "manual" }
  state.protectedWork = [{ node: "toc-generation", itemId: "book", version: 4 }]
  mount()
  await screen.findByDisplayValue("Saved chapter")
  // Deleting the last entry leaves an empty draft; the run card replaces the editor.
  fireEvent.click(screen.getByTitle("Remove entry"))
  await waitFor(() => expect(floating.current.dirty).toBe(true))
  expect(screen.queryByText(/has no entries/)).toBeNull()
  fireEvent.click(await runButton())
  await screen.findByRole("dialog")
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(state.queue).not.toHaveBeenCalled()
  expect(floating.current.dirty).toBe(true)
  fireEvent.click(await runButton())
  await screen.findByRole("dialog")
  fireEvent.click(screen.getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(state.queue).toHaveBeenCalledOnce())
  expect(floating.current.dirty).toBe(true)
  expect(api.updateToc).not.toHaveBeenCalled()
})
