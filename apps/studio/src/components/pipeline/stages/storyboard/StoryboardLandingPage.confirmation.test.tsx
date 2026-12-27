// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { StoryboardProtectionSnapshot } from "@adt/types"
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
it("current Run consumes a canonical zero-work projection: a current AI page is not work and only the chosen manual receipt is consented", async () => {
  // Mocked flagged current read. The server (not this UI) decided that the
  // current generated page needs no work; the UI only consumes that result.
  state.completed = true; state.pages = [{ pageId: "pg002" }, { pageId: "pg003" }, { pageId: "pg005" }]
  const currentAi = { ...storyboardPage, pageId: "pg002", pageNumber: 2, classification: "ai" as const, renderingVersion: 4, treeVersion: 1, sectionIds: ["pg002_sec001"], receipt: "1a".repeat(32), contentReceipt: "1b".repeat(32) }
  const noContent = { ...storyboardPage, pageId: "pg005", pageNumber: 5, classification: "unknown" as const, legacyBlank: "no-content" as const, renderingVersion: 1, treeVersion: 0, sectionIds: [], receipt: "1c".repeat(32), contentReceipt: "1d".repeat(32) }
  const current = StoryboardProtectionSnapshot.parse({ targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "d".repeat(64), configurationReceipt: "e".repeat(64), pages: [currentAi, storyboardPage, noContent], workCount: 0,
    workProjection: { work: [], manual: [storyboardPage], unknown: [], workCount: 0, replacementWork: { manual: [{ pageId: "pg003", sectionIds: ["pg003_sec001"] }], unknown: [] } } })
  const closure = (pageId: string, n: string) => ({ definition: "storyboard-context-closure-v1" as const, pageId, requestDigest: n.repeat(64), closureDigest: n.repeat(64) })
  vi.mocked(api.getStepStatus).mockImplementation(async (_label, _signal, protection) => ({ protectedWork: [protectedPage], ...(protection ? { storyboardProtection: structuredClone(current) } : {}) }) as never)
  vi.mocked(api.prepareStoryboardContext).mockImplementation(async () => ({ ...structuredClone(current), contextClosures: [closure("pg003", "7")] }))
  mount()
  const dialog = await open()
  expect(api.getStepStatus).toHaveBeenCalledWith("a", expect.any(AbortSignal), true)
  expect(vi.mocked(api.getStepStatus).mock.calls.filter(call => call[2] !== true).length).toBeGreaterThan(0)
  const manual = within(dialog).getByLabelText("Also regenerate pages edited manually") as HTMLInputElement
  expect(manual.checked).toBe(false)
  expect(within(dialog).queryByLabelText("Also regenerate pages made before edits were tracked")).toBeNull()
  expect(within(dialog).getAllByRole("checkbox")).toHaveLength(1)
  expect(within(dialog).getByText("No pages will be regenerated with these choices.")).toBeTruthy()
  // The dialog remounts the confirm button when its disabled reason changes.
  const rerun = () => within(dialog).getByRole("button", { name: "Re-run" }) as HTMLButtonElement
  expect(rerun().disabled).toBe(true)
  fireEvent.click(rerun())
  expect(state.queue).not.toHaveBeenCalled(); expect(api.prepareStoryboardContext).not.toHaveBeenCalled()
  fireEvent.click(manual)
  expect(within(dialog).queryByText("No pages will be regenerated with these choices.")).toBeNull()
  expect(rerun().disabled).toBe(false)
  fireEvent.click(rerun())
  const original = { action: "stage", inputReceipt: "d".repeat(64), configurationReceipt: "e".repeat(64), pages: [storyboardPage], sectionIds: [] }
  await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
  expect(api.prepareStoryboardContext).toHaveBeenCalledTimes(1)
  expect(api.prepareStoryboardContext).toHaveBeenCalledWith("a", { kind: "stage", priorConsent: original }, expect.any(AbortSignal))
  expect(state.queue).toHaveBeenCalledWith({ fromStage: "storyboard", toStage: "storyboard", apiKey: "fixture", viewAfter: true, storyboardConsent: { ...original, contextClosures: [closure("pg003", "7")] } })
  const queued = state.queue.mock.calls[0][0].storyboardConsent
  expect(queued.pages[0].receipt).toBe("b".repeat(64)); expect(queued.pages[0].contentReceipt).toBe("c".repeat(64))
  expect(JSON.stringify(queued)).not.toContain("pg002"); expect(JSON.stringify(queued)).not.toContain("pg005")
})
