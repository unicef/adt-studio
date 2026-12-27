// @vitest-environment jsdom
import React from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { StoryboardSettingsPreview, type StoryboardSettingsDraft } from "@adt/types"
const state = vi.hoisted(() => ({ queue: vi.fn(), navigate: vi.fn(), preview: vi.fn(), save: vi.fn(), acknowledge: vi.fn(), action: null as null | (() => Promise<void>), provider: true }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>, useLingui: () => ({ t: (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, b, i) => a + b + (v[i] ?? ""), "") }) }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => state.navigate }))
vi.mock("@/components/pipeline/components/floating-save", () => ({ useFloatingSave: (options: { onSaveAndRerun: () => Promise<void> }) => { state.action = options.onSaveAndRerun } }))
vi.mock("./use-settings-dirty-tabs", () => ({ useRegisterDirtyTabs: () => {} }))
vi.mock("./use-book-run", () => ({ useBookRun: () => ({ queueRun: state.queue, isRunning: false }) }))
vi.mock("./use-api-key", () => ({ useApiKey: () => ({ apiKey: "" }), useBookStructuredTextAvailability: () => state.provider }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (stage: string) => stage }))
import { useStageSettingsBar } from "./use-stage-settings-bar"
const hash = (n: number) => n.toString(16).repeat(64)
const page = { pageId: "p1", pageNumber: 1, exists: true, classification: "unknown" as const, renderingVersion: 2, sourceVersion: 3, treeVersion: 1, activityVersion: 0, sectionIds: ["s1"], receipt: hash(4), contentReceipt: hash(5) }
function preview(protectedPage = true, layoutSwitch = false) {
  return StoryboardSettingsPreview.parse({ protection: { inputReceipt: hash(1), configurationReceipt: hash(2), pages: [{ ...page, classification: protectedPage ? "unknown" : "ai" }], targetLayout: layoutSwitch ? "fixed" : "reflowable", layoutSwitch, workCount: protectedPage ? 0 : 1 }, beforeInputReceipt: hash(3), draftReceipt: hash(6), prospectiveEffectiveInputsDigest: hash(7), plan: { work: protectedPage ? [] : [{ pageId: "p1" }], manual: [], unknown: protectedPage ? [page] : [], workCount: protectedPage ? 0 : 1, replacementWork: { manual: [], unknown: [{ pageId: "p1" }] } } })
}
const draft: StoryboardSettingsDraft = { config: { styleguide: "new" }, prompts: [{ name: "web_generation_html", modelId: null, content: "captured" }], templates: [] }
let client: QueryClient
beforeEach(() => {
  vi.clearAllMocks(); state.provider = true
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  state.preview.mockResolvedValue(preview())
})
afterEach(() => { cleanup(); client.clear() })
function mount(requiresProvider = true) {
  let current = true
  function Settings() {
    const bar = useStageSettingsBar({ stage: "storyboard", bookLabel: "book", dirty: true, dirtyTabs: [], saving: false, save: async () => {}, storyboardSettings: { draftKey: JSON.stringify(draft), changesLayout: false, requiresProvider, draft: requiresProvider ? draft : { ...draft, config: { ...draft.config, default_render_strategy: "fixed", render_strategies: { fixed: { render_type: "fixed_layout" } } } }, isCurrent: () => current, preview: state.preview, save: state.save, acknowledge: state.acknowledge } })
    return <><button onClick={() => { void state.action?.() }}>Save and run</button>{bar.content}</>
  }
  render(<QueryClientProvider client={client}><Settings /></QueryClientProvider>)
  fireEvent.click(screen.getByRole("button", { name: "Save and run" }))
  return { stale: () => { current = false } }
}
async function choose() {
  const dialog = await screen.findByRole("dialog")
  const boxes = within(dialog).getAllByRole("checkbox")
  fireEvent.click(boxes[0])
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
}
it("keeps saved-baseline and target receipts distinct through final prepare and queues only returned ready consent", async () => {
  const initial = preview()
  const closure = { definition: "storyboard-context-closure-v1" as const, pageId: "p1", requestDigest: hash(8), closureDigest: hash(9) }
  state.preview.mockResolvedValueOnce(initial).mockResolvedValueOnce({ ...initial, protection: { ...initial.protection, contextClosures: [closure], inputReceipt: hash(10) } })
  const ready = { action: "stage", inputReceipt: hash(11), pages: [page], sectionIds: [] }
  state.save.mockResolvedValue({ config: {}, activeConfig: { merged: {}, hasBookOverride: true }, storyboardContextTransition: { status: "ready", consent: ready } })
  mount(); await choose()
  await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
  const ticket = state.save.mock.calls[0][1]
  expect(ticket.beforeInputReceipt).toBe(hash(3))
  expect(ticket.replacement.inputReceipt).toBe(hash(1))
  expect(ticket.replacement.pages).toEqual([page])
  expect(ticket.replacement.contextClosures).toEqual([closure])
  expect(state.preview.mock.calls[1][1].beforeInputReceipt).toBe(hash(3))
  expect(state.queue.mock.calls[0][0].storyboardConsent).toEqual(ready)
  expect(state.acknowledge).toHaveBeenCalledWith(draft)
})
it("unmount before the quiet period cancels the scheduled background observation before it reaches the server", async () => {
  vi.useFakeTimers()
  try {
    function Settings() {
      useStageSettingsBar({ stage: "storyboard", bookLabel: "book", dirty: true, dirtyTabs: [], saving: false, save: async () => {}, storyboardSettings: { draftKey: JSON.stringify(draft), changesLayout: false, requiresProvider: true, draft, isCurrent: () => true, preview: state.preview, save: state.save, acknowledge: state.acknowledge } })
      return null
    }
    const view = render(<QueryClientProvider client={client}><Settings /></QueryClientProvider>)
    await act(async () => { await vi.advanceTimersByTimeAsync(299) })
    expect(state.preview).not.toHaveBeenCalled()
    view.unmount()
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(state.preview).not.toHaveBeenCalled()
    expect(state.save).not.toHaveBeenCalled(); expect(state.queue).not.toHaveBeenCalled()
  } finally { vi.useRealTimers() }
})
it.each([undefined, { status: "conflict" }, { status: "preparation-failed" }])("does not queue selected replacement from missing/refused transition %j", async transition => {
  state.save.mockResolvedValue({ config: {}, activeConfig: { merged: {}, hasBookOverride: true }, storyboardContextTransition: transition })
  mount(); await choose()
  await waitFor(() => expect(state.acknowledge).toHaveBeenCalledTimes(1))
  expect(state.queue).not.toHaveBeenCalled()
  await screen.findByRole("alert")
})
it("Cancel is inert before every write", async () => {
  mount(); fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(state.save).not.toHaveBeenCalled(); expect(state.queue).not.toHaveBeenCalled()
})
it("ordinary no-replacement uses its confirmation without fabricating consent or requiring ready", async () => {
  const fixed = preview(false)
  fixed.protection.targetLayout = "fixed"
  state.preview.mockResolvedValue(fixed)
  state.save.mockResolvedValue({ config: {}, activeConfig: { merged: {}, hasBookOverride: true } })
  state.provider = false
  mount(false)
  await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
  expect(state.save.mock.calls[0][1].replacement).toBeUndefined()
  expect(state.queue.mock.calls[0][0]).not.toHaveProperty("storyboardConsent")
  expect(screen.queryByRole("dialog")).toBeNull()
})
it("full-window layout switching confirms even all-AI pages and no protected groups", async () => {
  state.preview.mockResolvedValue(preview(false, true))
  state.save.mockResolvedValue({ config: {}, activeConfig: { merged: {}, hasBookOverride: true }, storyboardContextTransition: { status: "ready", consent: { action: "layout-switch", pages: [page], sectionIds: [], inputReceipt: hash(11) } } })
  mount(); const dialog = await screen.findByRole("dialog")
  expect(within(dialog).queryByRole("checkbox")).toBeNull()
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
  expect(state.save.mock.calls[0][1].replacement.action).toBe("layout-switch")
  expect(state.save.mock.calls[0][1].replacement.pages).toEqual(preview(false, true).protection.pages)
})
it("retains draft on a partial-write error and never queues", async () => {
  state.save.mockRejectedValue(new Error("Some content saved; config was not saved"))
  mount(); await choose(); await screen.findByRole("alert")
  expect(state.queue).not.toHaveBeenCalled(); expect(state.acknowledge).not.toHaveBeenCalled()
})
it("a successor draft during final preparation prevents all writes", async () => {
  let resolve!: (value: ReturnType<typeof preview>) => void
  state.preview.mockResolvedValueOnce(preview()).mockImplementationOnce(() => new Promise(done => { resolve = done }))
  const view = mount(); await choose()
  await waitFor(() => expect(state.preview).toHaveBeenCalledTimes(2))
  view.stale(); await act(async () => resolve(preview()))
  expect(state.save).not.toHaveBeenCalled(); expect(state.queue).not.toHaveBeenCalled()
})
it("review-required opens the existing fresh dialog unticked; cancel keeps the completed Save and queues nothing", async () => {
  state.save.mockResolvedValue({ config: {}, activeConfig: { merged: {}, hasBookOverride: true }, storyboardContextTransition: { status: "review-required" } })
  const fetch = vi.fn().mockImplementation(async (url: string) => ({ ok: true, json: async () => url.endsWith("/providers") ? { providers: [], defaults: {} } : { storyboardProtection: preview().protection } }))
  vi.stubGlobal("fetch", fetch)
  try {
    mount(); await choose()
    await screen.findByText("Settings were saved. Review replacement again using the updated configuration and page window.")
    const dialog = screen.getByRole("dialog")
    expect((within(dialog).getByRole("checkbox") as HTMLInputElement).checked).toBe(false)
    expect(state.queue).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(state.acknowledge).toHaveBeenCalledTimes(1))
    expect(state.save).toHaveBeenCalledTimes(1)
    expect(state.queue).not.toHaveBeenCalled()
  } finally { vi.unstubAllGlobals() }
})
it("a final preparation conflict retains the draft and never calls Save", async () => {
  state.preview.mockResolvedValueOnce(preview()).mockRejectedValueOnce(new Error("Saved inputs changed"))
  mount(); await choose(); await screen.findByRole("alert")
  expect(state.save).not.toHaveBeenCalled(); expect(state.acknowledge).not.toHaveBeenCalled(); expect(state.queue).not.toHaveBeenCalled()
})
it("both choices off may save and fill missing work without granting replacement", async () => {
  const value = preview()
  const missing = { ...page, pageId: "p2", pageNumber: 2, exists: false, classification: "unknown" as const, renderingVersion: 0, receipt: hash(10), contentReceipt: hash(11) }
  value.protection.pages.push(missing)
  value.protection.workCount = 1
  value.protection.workProjection = { work: [{ pageId: "p2" }], manual: [], unknown: [page], workCount: 1, replacementWork: { manual: [], unknown: [{ pageId: "p1" }] } }
  state.preview.mockResolvedValue(value)
  state.save.mockResolvedValue({ config: {}, activeConfig: { merged: {}, hasBookOverride: true } })
  mount()
  const dialog = await screen.findByRole("dialog")
  expect((within(dialog).getByRole("checkbox") as HTMLInputElement).checked).toBe(false)
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
  expect(state.save.mock.calls[0][1]).not.toHaveProperty("replacement")
  expect(state.queue.mock.calls[0][0]).not.toHaveProperty("storyboardConsent")
})
it("zero ordinary work and unchecked protected output cannot Save or enqueue from the dialog", async () => {
  mount()
  const dialog = await screen.findByRole("dialog")
  const submit = within(dialog).getByRole("button", { name: "Re-run" }) as HTMLButtonElement
  expect(submit.disabled).toBe(true)
  fireEvent.click(submit)
  expect(state.save).not.toHaveBeenCalled(); expect(state.queue).not.toHaveBeenCalled()
})
it.each(["conflict", "preparation-failed"] as const)("ordinary explicit %s after Save cannot enqueue", async status => {
  state.preview.mockResolvedValue(preview(false))
  state.save.mockResolvedValue({ config: {}, activeConfig: { merged: {}, hasBookOverride: true }, storyboardContextTransition: { status } })
  mount()
  await waitFor(() => expect(state.acknowledge).toHaveBeenCalledTimes(1))
  expect(state.queue).not.toHaveBeenCalled()
  await screen.findByRole("alert")
  expect(state.save.mock.calls[0][1]).not.toHaveProperty("replacement")
})
it("ordinary explicit review-required asks a new unticked choice without recursively saving", async () => {
  state.preview.mockResolvedValue(preview(false))
  state.save.mockResolvedValue({ config: {}, activeConfig: { merged: {}, hasBookOverride: true }, storyboardContextTransition: { status: "review-required" } })
  const fetch = vi.fn().mockImplementation(async (url: string) => ({ ok: true, json: async () => url.endsWith("/providers") ? { providers: [], defaults: {} } : { storyboardProtection: preview().protection } }))
  vi.stubGlobal("fetch", fetch)
  try {
    mount()
    const dialog = await screen.findByRole("dialog")
    expect((within(dialog).getByRole("checkbox") as HTMLInputElement).checked).toBe(false)
    expect(state.queue).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(state.acknowledge).toHaveBeenCalledTimes(1))
    expect(state.save).toHaveBeenCalledTimes(1); expect(fetch.mock.calls.filter(([url]) => String(url).includes("/step-status"))).toHaveLength(1)
    expect(state.queue).not.toHaveBeenCalled()
  } finally { vi.unstubAllGlobals() }
})
