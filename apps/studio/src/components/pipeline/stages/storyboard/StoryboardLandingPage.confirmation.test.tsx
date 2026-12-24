// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { StoryboardProtectionSnapshot } from "@adt/types"
const state = vi.hoisted(() => ({ queue: vi.fn(), provider: true, config: { merged: { default_render_strategy: "", render_strategies: {}, section_types: {} } }, completed: false, running: false, pages: [{ pageId: "pg003" }] }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>, useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((s, p, i) => s + p + (values[i] ?? ""), "") }) }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings[0] }) }))
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ queueRun: state.queue, isCancelling: false, cancelRun: vi.fn() }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "fixture" }), useBookStructuredTextAvailability: () => state.provider }))
vi.mock("@/hooks/use-stage-status", () => ({ useStageStatus: (stage: string) => ({ isCompleted: stage === "sectioning" && state.completed, isRunning: state.running, hasError: false }) }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: state.pages.map(page => ({ ...page, sectioningVersion: state.completed ? 7 : null })), isPending: false, isFetching: false, isError: false }) }))
vi.mock("@/hooks/use-book-config", () => ({ useBookConfig: () => ({ data: { config: {} } }) }))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: () => ({ data: state.config }) }))
vi.mock("@/hooks/use-persist-config", () => ({ usePersistConfig: () => vi.fn() }))
vi.mock("@/hooks/use-downstream-with-output", () => ({ useDownstreamWithOutput: () => [] }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (stage: string) => stage }))
vi.mock("@/components/pipeline/components/MissingKeyNotice", () => ({ MissingKeyNotice: () => null }))
vi.mock("@/components/parts/PartialMergeNotice", () => ({ PartialMergeNotice: () => null }))
vi.mock("./components/StoryboardPreview", () => ({ StoryboardPreview: () => null }))
vi.mock("./components/RenderStrategyVisual", () => ({ RenderStrategyVisual: () => null }))
vi.mock("@/components/pipeline/components/CascadeWarning", () => ({ CascadeWarning: () => null }))
vi.mock("@/api/client", () => ({ api: { getStepStatus: vi.fn(), prepareStoryboardContext: vi.fn() } }))
const { i18n } = await import("@lingui/core")
i18n.load("en", {}); i18n.activate("en")
const { api } = await import("@/api/client")
const { StoryboardLandingPage } = await import("./StoryboardLandingPage")
const { TooltipProvider } = await import("@/components/ui/tooltip")
const protectedPage = { node: "page-sectioning", itemId: "pg003", version: 7, pageNumber: 3, renderingVersion: 9, renderTreeVersion: 2, sectioningInputSignature: "a".repeat(64) }
const storyboardPage = { pageId: "pg003", pageNumber: 3, exists: true, classification: "manual" as const, sourceVersion: 7, renderingVersion: 9, treeVersion: 2, activityVersion: 0, sectionIds: ["pg003_sec001"], receipt: "b".repeat(64), contentReceipt: "c".repeat(64) }
function storyboardSnapshot(missingWork = false): StoryboardProtectionSnapshot {
  return { targetLayout: state.config.merged.default_render_strategy === "print" ? "fixed" : "reflowable", layoutSwitch: false, inputReceipt: "d".repeat(64), configurationReceipt: "e".repeat(64), pages: [storyboardPage, ...(missingWork ? [{ ...storyboardPage, pageId: "pg004", pageNumber: 4, exists: false, classification: "ai" as const, renderingVersion: 0, treeVersion: 0, sectionIds: ["pg004_sec001"] }] : [])], workCount: missingWork ? 1 : 0 }
}
let client: QueryClient
beforeEach(() => { vi.clearAllMocks(); state.provider = true; state.config = { merged: { default_render_strategy: "", render_strategies: {}, section_types: {} } }; state.completed = false; state.running = false; state.pages = [{ pageId: "pg003" }]; vi.mocked(api.getStepStatus).mockImplementation(async (_label, _signal, protection) => ({ protectedWork: [protectedPage], ...(protection ? { storyboardProtection: storyboardSnapshot() } : {}) }) as never); vi.mocked(api.prepareStoryboardContext).mockImplementation(async () => ({ ...storyboardSnapshot(), contextClosures: [] })); client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } }) })
afterEach(() => { cleanup(); client.clear() })
function mount() {
  const tree = (book: string) => <QueryClientProvider client={client}><TooltipProvider><StoryboardLandingPage bookLabel={book} /></TooltipProvider></QueryClientProvider>
  const view = render(tree("a")); return (book = "a") => view.rerender(tree(book))
}
async function open() {
  await waitFor(() => expect((screen.getByRole("button", { name: "Run Storyboard" }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole("button", { name: "Run Storyboard" }))
  return screen.findByRole("dialog")
}
it("allows a credential-free fixed Storyboard click only when Sectioning is already covered", async () => {
  state.provider = false
  state.config.merged.render_strategies = { print: { render_type: "fixed_layout" } }
  state.config.merged.default_render_strategy = "print"
  const show = mount()
  const button = () => screen.getByRole("button", { name: "Run Storyboard" }) as HTMLButtonElement
  expect(button().disabled).toBe(true)
  state.completed = true
  show()
  await waitFor(() => expect(button().disabled).toBe(false))
  fireEvent.click(button())
  const dialog = await screen.findByRole("dialog")
  const choice = within(dialog).getByLabelText("Also regenerate pages edited manually") as HTMLInputElement
  expect(choice.checked).toBe(false)
  expect((within(dialog).getByRole("button", { name: "Re-run" }) as HTMLButtonElement).disabled).toBe(true)
  expect(state.queue).not.toHaveBeenCalled()
  expect(api.prepareStoryboardContext).not.toHaveBeenCalled()
  fireEvent.click(choice)
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  const original = { action: "stage", inputReceipt: "d".repeat(64), configurationReceipt: "e".repeat(64), pages: [storyboardPage], sectionIds: [] }
  await waitFor(() => expect(state.queue).toHaveBeenCalledWith({ fromStage: "storyboard", toStage: "storyboard", apiKey: "fixture", viewAfter: true, storyboardConsent: { ...original, contextClosures: [] } }))
  expect(api.getStepStatus).toHaveBeenCalledWith("a", expect.any(AbortSignal), true)
  expect(api.prepareStoryboardContext).toHaveBeenCalledWith("a", { kind: "stage", priorConsent: original }, expect.any(AbortSignal))
  state.config.merged.default_render_strategy = ""
  show()
  expect(button().disabled).toBe(true)
})

it("confirms the protected Sectioning in a restored book's combined run, default off and exact versions", async () => {
  mount()
  let dialog = await open()
  expect(within(dialog).getByText(/Page 3 .*Sectioning v7, Storyboard v9, render tree v2/)).toBeTruthy()
  fireEvent.click(within(dialog).getByRole("checkbox"))
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
  expect(state.queue).not.toHaveBeenCalled()
  dialog = await open()
  expect((within(dialog).getByRole("checkbox") as HTMLInputElement).checked).toBe(false)
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(state.queue).toHaveBeenCalledWith(expect.objectContaining({ fromStage: "sectioning", toStage: "storyboard", replaceManual: false, protectedReplacements: [] })))
  state.queue.mockClear()
  dialog = await open()
  fireEvent.click(within(dialog).getByRole("checkbox"))
  act(() => client.setQueryData(["books", "a", "step-status"], { protectedWork: [{ ...protectedPage, version: 8 }] }))
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(state.queue).toHaveBeenCalledWith(expect.objectContaining({ fromStage: "sectioning", toStage: "storyboard", replaceManual: true, protectedReplacements: [{ node: "page-sectioning", itemId: "pg003", version: 7, renderingVersion: 9, renderTreeVersion: 2, sectioningInputSignature: "a".repeat(64) }] })))
})
it.each(["book", "range"])("drops combined-run consent if its %s changes", async change => {
  const show = mount(); await open()
  if (change === "range") state.completed = true
  show(change === "book" ? "b" : "a")
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(state.queue).not.toHaveBeenCalled()
})
it("requires fresh Storyboard protection after a failed Sectioning read, then allows ordinary missing work", async () => {
  vi.mocked(api.getStepStatus).mockRejectedValue(new Error("Status unavailable"))
  const show = mount()
  await screen.findByText("Status unavailable")
  fireEvent.click(screen.getByRole("button", { name: "Run Storyboard" }))
  expect(state.queue).not.toHaveBeenCalled()
  state.completed = true; state.pages = [{ pageId: "pg003" }, { pageId: "pg004" }]; show()
  await screen.findByText("Status unavailable")
  expect((screen.getByRole("button", { name: "Run Storyboard" }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole("button", { name: "Run Storyboard" }))
  expect(state.queue).not.toHaveBeenCalled()
  expect(api.prepareStoryboardContext).not.toHaveBeenCalled()
  vi.mocked(api.getStepStatus).mockImplementation(async (_label, _signal, protection) => ({ protectedWork: [protectedPage], ...(protection ? { storyboardProtection: storyboardSnapshot(true) } : {}) }) as never)
  // Recovery is a new explicit status attempt, followed by a fresh Run action.
  fireEvent.click(screen.getByRole("button", { name: "Retry" }))
  await waitFor(() => expect((screen.getByRole("button", { name: "Run Storyboard" }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole("button", { name: "Run Storyboard" }))
  const dialog = await screen.findByRole("dialog")
  expect((within(dialog).getByRole("checkbox") as HTMLInputElement).checked).toBe(false)
  expect((within(dialog).getByRole("button", { name: "Re-run" }) as HTMLButtonElement).disabled).toBe(false)
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(state.queue).toHaveBeenCalledWith({ fromStage: "storyboard", toStage: "storyboard", apiKey: "fixture", viewAfter: true }))
  expect(api.getStepStatus).toHaveBeenCalledWith("a", expect.any(AbortSignal), true)
  expect(api.prepareStoryboardContext).not.toHaveBeenCalled()
})
