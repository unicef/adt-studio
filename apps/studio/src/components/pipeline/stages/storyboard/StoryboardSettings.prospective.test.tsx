// @vitest-environment jsdom
import React from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { StoryboardProtectionSnapshot, StoryboardSettingsPreview, type StoryboardSettingsDraft } from "@adt/types"
const state = vi.hoisted(() => ({ put: vi.fn(), preview: vi.fn(), queue: vi.fn(), status: vi.fn(), provider: true, watchPrompt: false, promptRead: vi.fn(), blocked: false, proceed: vi.fn(), reset: vi.fn(), save: null as null | (() => Promise<void>), run: null as null | (() => Promise<void>), active: { merged: { default_render_strategy: "llm", render_strategies: { llm: { render_type: "llm", config: { prompt: "web_generation_html", template: "two_column", model: "openai:gpt-4.1-mini" } }, fixed: { render_type: "fixed_layout" } } }, hasBookOverride: false }, config: {} }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>, useLingui: () => ({ t: (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a,b,i)=>a+b+(v[i]??""),""), i18n: { locale: "en", _: (d: { id?: string }) => d.id ?? "" } }) }))
vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray) => ({ id: s[0] }), plural: (value: number, forms: { one: string; other: string }) => (value === 1 ? forms.one : forms.other).replace("#", String(value)) }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn(), useBlocker: () => ({ status: state.blocked ? "blocked" : "idle", proceed: state.proceed, reset: state.reset }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "" }), useBookStructuredTextAvailability: () => state.provider }))
vi.mock("@/hooks/use-settings-dirty-tabs", () => ({ useRegisterDirtyTabs: () => {}, useHasAnyDirtyTab: () => false, useDirtyTabEntries: () => [], useEphemeralDirtyTabs: () => new Set(), useDirtyTabTracker: () => {
  const [markedTabs, setMarkedTabs] = React.useState<string[]>([])
  return { markedTabs, markTab: (tab: string) => setMarkedTabs(previous => previous.includes(tab) ? previous : [...previous, tab]), resetMarkedTabs: () => setMarkedTabs([]) }
} }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ queueRun: state.queue, isRunning: false }) }))
vi.mock("@/components/pipeline/components/floating-save", async importOriginal => {
  const actual = await importOriginal<typeof import("@/components/pipeline/components/floating-save")>()
  return { ...actual, useFloatingSave: (options: Parameters<typeof actual.useFloatingSave>[0]) => {
    actual.useFloatingSave(options)
    state.save = options.onSave ? async () => { await options.onSave?.() } : null
    state.run = async () => { await options.onSaveAndRerun?.() }
  } }
})
vi.mock("@/components/close-guard/CloseGuard", () => ({ useCloseIntent: () => {} }))
vi.mock("@/components/pipeline/settings-tabs", () => ({ getSettingsTabLabel: (_stage: string, tab: string) => tab }))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: (label: string) => useQuery({ queryKey: ["debug", "config", label], queryFn: async () => state.active }) }))
vi.mock("@/hooks/use-presets", () => ({ useStyleguides: () => ({}), useTemplates: () => ({ data: { templates: ["two_column"] } }), useGenerateStyleguide: () => ({}), useStyleguidePreview: () => ({}) }))
vi.mock("./FontSettings", () => ({ FontSettings: () => <div>Font settings child</div> }))
// Saves its own entry and stays mounted on every level; only the Storyboard entry is under test.
vi.mock("./TypographySettings", () => ({ TypographySettings: () => null }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({}), usePageImage: () => ({}) }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (s: string) => s }))
vi.mock("@/components/pipeline/components/PromptViewer", () => ({
  PromptViewer: ({ draft, onContentChange, onModelChange }: { draft: { content: string } | null; onModelChange: (value: string) => void; onContentChange: (content: string|null, model: string|null) => void }) => <><button onClick={() => onModelChange("openai:gpt-4.1")}>Change rendering model</button><textarea aria-label="Prompt draft" value={draft?.content ?? ""} onChange={e=>onContentChange(e.target.value, "openai:gpt-4.1-mini")} /></>,
  toPromptDraft: (content: string|null, modelId: string|null) => content === null ? null : { content, modelId },
}))
vi.mock("@/api/client", () => ({ api: { getBookConfig: async () => ({ config: state.config }), updateBookConfigWithReceipt: (...args: unknown[]) => state.put(...args), previewStoryboardSettingsDraft: (...args: unknown[]) => state.preview(...args), getStepStatus: (...args: unknown[]) => state.status(...args), getTemplate: async () => ({ content: "saved template" }) } }))
const { i18n } = await import("@lingui/core"); i18n.load("en", {}); i18n.activate("en")
const { StoryboardSettings } = await import("./StoryboardSettings")
const { FloatingSaveProvider } = await import("@/components/pipeline/components/floating-save")
const { UnsavedChangesGuard } = await import("@/components/pipeline/components/UnsavedChangesGuard")
const hash = (n:number) => n.toString(16).repeat(64)
const page = { pageId:"p1",pageNumber:1,exists:true,classification:"unknown",renderingVersion:1,sourceVersion:1,treeVersion:0,activityVersion:0,sectionIds:["s1"],receipt:hash(1),contentReceipt:hash(2) }
const preview = StoryboardSettingsPreview.parse({ protection: { targetLayout:"reflowable",layoutSwitch:false,inputReceipt:hash(3),configurationReceipt:hash(4),pages:[page],workCount:0 },beforeInputReceipt:hash(5),draftReceipt:hash(6),prospectiveEffectiveInputsDigest:hash(7),plan:{work:[],manual:[],unknown:[page],workCount:0,replacementWork:{manual:[],unknown:[{pageId:"p1"}]}} })
let client: QueryClient
beforeEach(()=> { vi.clearAllMocks(); state.provider = true; state.watchPrompt = false; state.promptRead.mockResolvedValue({ content: "saved" }); state.config = {}; delete (state.active.merged as Record<string, unknown>).default_model; state.blocked = false; state.active.merged.default_render_strategy = "llm"; client = new QueryClient({defaultOptions:{queries:{retry:false}}}); state.put.mockResolvedValue({config:{},activeConfig:state.active}); state.preview.mockResolvedValue(preview) })
afterEach(()=>{cleanup();client.clear()})
function WatchedPromptProjection() {
  useQuery({ queryKey: ["prompts", "web_generation_html", "book", "openai:gpt-4.1-mini"], queryFn: () => state.promptRead() })
  return null
}
async function mount(tab="rendering-prompt") {
  const tree = (book:string, selectedTab = tab) => <QueryClientProvider client={client}><FloatingSaveProvider>{state.watchPrompt && <WatchedPromptProjection />}<StoryboardSettings bookLabel={book} tab={selectedTab}/><UnsavedChangesGuard /></FloatingSaveProvider></QueryClientProvider>
  const view=render(tree("book"))
  await waitFor(()=>expect(client.getQueryData(["debug","config","book"])).toBeDefined())
  return { show:(book:string, selectedTab = tab)=>view.rerender(tree(book, selectedTab)), block: () => { state.blocked = true; view.rerender(tree("book")) } }
}
/** The templates are a list; each opens its editor in place. */
async function openTemplate() {
  fireEvent.click(await screen.findByRole("button", { name: /^Two Column/i }))
  return await screen.findByRole("textbox") as HTMLTextAreaElement
}
async function edit(value:string) { fireEvent.change(await screen.findByLabelText("Prompt draft"),{target:{value}}); await act(async () => {}) }
// Background preparation is scheduled after a quiet period; wait for the actual
// prepared meaning (an enabled Save) instead of assuming it after microtasks.
async function ready() { await waitFor(() => expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false)) }
async function selectedRun() {
  act(()=>{void state.run?.()})
  const dialog=await screen.findByRole("dialog")
  fireEvent.click(within(dialog).getByRole("checkbox"))
  fireEvent.click(within(dialog).getByRole("button",{name:"Re-run"}))
}
it("plain Save preflights the captured aggregate without replacement preparation or queue",async()=>{
  await mount(); await edit("new prompt"); await ready()
  await act(async()=>{await state.save?.()})
  expect(state.put).toHaveBeenCalledTimes(1)
  const [book,config,draft,ticket]=state.put.mock.calls[0]
  expect(book).toBe("book");expect(draft.config).toEqual(config)
  expect(draft.prompts).toEqual([{name:"web_generation_html",modelId:"openai:gpt-4.1-mini",content:"new prompt"}])
  expect(ticket).toBeUndefined();expect(state.preview.mock.calls.every(call => call[2] === undefined)).toBe(true);expect(state.queue).not.toHaveBeenCalled()
  expect((screen.getByRole("textbox",{name:"Prompt draft"}) as HTMLTextAreaElement).value).toBe("")
})
it("mounts prospective confirmation before Save and copies distinct original receipts",async()=>{
  const ready={action:"stage",inputReceipt:hash(8),pages:[page],sectionIds:[]}
  state.put.mockResolvedValue({config:{},activeConfig:state.active,storyboardContextTransition:{status:"ready",consent:ready}})
  await mount();await edit("confirmed prompt");await selectedRun()
  await waitFor(()=>expect(state.queue).toHaveBeenCalledTimes(1))
  const draft=state.put.mock.calls[0][2] as StoryboardSettingsDraft
  expect(draft.prompts[0].content).toBe("confirmed prompt")
  expect(state.put.mock.calls[0][3]).toMatchObject({beforeInputReceipt:hash(5),replacement:{inputReceipt:hash(3),pages:[page]}})
  expect(state.queue.mock.calls[0][0].storyboardConsent).toEqual(ready)
})
it("late acknowledged Save retains successor typed draft and never queues it",async()=>{
  let done!:(value:unknown)=>void
  state.put.mockImplementation(()=>new Promise(resolve=>{done=resolve}))
  await mount();await edit("original");await selectedRun()
  await waitFor(()=>expect(state.put).toHaveBeenCalledTimes(1))
  await edit("successor")
  await act(async()=>done({config:{styleguide:"acknowledged"},activeConfig:{...state.active,merged:{...state.active.merged,styleguide:"acknowledged"}},storyboardContextTransition:{status:"ready",consent:{action:"stage",inputReceipt:hash(8),pages:[page],sectionIds:[]}}}))
  expect((screen.getByRole("textbox",{name:"Prompt draft"}) as HTMLTextAreaElement).value).toBe("successor")
  expect(state.queue).not.toHaveBeenCalled()
})
it("book ABA during preparation cannot save, queue, or replace the new session draft",async()=>{
  let done!:(value:unknown)=>void
  state.preview.mockImplementationOnce(()=>new Promise(resolve=>{done=resolve}))
  const view=await mount();await edit("old");act(()=>{void state.run?.()})
  await waitFor(()=>expect(state.preview).toHaveBeenCalledTimes(1))
  view.show("other");view.show("book");await edit("new session")
  await act(async()=>done(preview))
  expect(state.put).not.toHaveBeenCalled();expect(state.queue).not.toHaveBeenCalled()
  expect((screen.getByRole("textbox",{name:"Prompt draft"}) as HTMLTextAreaElement).value).toBe("new session")
})
it("draft ABA while the confirmation is open does not reuse the old choice", async () => {
  await mount(); await edit("original")
  act(() => { void state.run?.() })
  const dialog = await screen.findByRole("dialog")
  await edit("different"); await edit("original")
  fireEvent.click(within(dialog).getByRole("checkbox"))
  fireEvent.click(within(dialog).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(state.preview.mock.calls.filter(call => call[2] !== undefined)).toHaveLength(0)
  expect(state.put).not.toHaveBeenCalled(); expect(state.queue).not.toHaveBeenCalled()
})
it("template cache acknowledgement cannot erase a successor controlled draft", async () => {
  let done!: (value: unknown) => void
  state.put.mockImplementation(() => new Promise(resolve => { done = resolve }))
  await mount("layout-templates")
  const editor = await openTemplate() as HTMLTextAreaElement
  fireEvent.change(editor, { target: { value: "confirmed template" } })
  await selectedRun()
  await waitFor(() => expect(state.put).toHaveBeenCalledTimes(1))
  expect(state.put.mock.calls[0][2].templates).toEqual([{ name: "two_column", content: "confirmed template" }])
  fireEvent.change(editor, { target: { value: "successor template" } })
  await act(async () => {
    client.setQueryData(["templates", "two_column", "book"], { content: "confirmed template" })
    done({ config: {}, activeConfig: state.active, storyboardContextTransition: { status: "ready", consent: { action: "stage", inputReceipt: hash(8), pages: [page], sectionIds: [] } } })
  })
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("successor template")
  expect(state.queue).not.toHaveBeenCalled()
})
it.each([
  { savedState: "unavailable" },
  { config: {}, activeConfig: state.active, storyboardProtectionUnavailable: true },
])("unavailable postwrite readback retains draft and cannot enqueue: %j", async receipt => {
  state.put.mockResolvedValue(receipt)
  await mount(); await edit("retained after Save"); await selectedRun()
  await screen.findByRole("alert")
  expect((screen.getByRole("textbox", { name: "Prompt draft" }) as HTMLTextAreaElement).value).toBe("retained after Save")
  expect(state.queue).not.toHaveBeenCalled()
})
it("partial content-write failure retains the captured draft and invalidates only submitted content", async () => {
  state.put.mockRejectedValue(new Error("Some content was saved; config was not saved"))
  const invalidate = vi.spyOn(client, "invalidateQueries")
  await mount(); await edit("partial"); await selectedRun()
  await screen.findByRole("alert")
  expect((screen.getByRole("textbox", { name: "Prompt draft" }) as HTMLTextAreaElement).value).toBe("partial")
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["prompts", "web_generation_html", "book", "openai:gpt-4.1-mini"] })
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["prompt-versions", "web_generation_html", "openai:gpt-4.1-mini", "book"] })
  expect(state.queue).not.toHaveBeenCalled()
})

it("a newer model-selector edit survives an acknowledged Save even when it does not alter captured config policy", async () => {
  let done!: (value: unknown) => void
  state.put.mockImplementation(() => new Promise(resolve => { done = resolve }))
  await mount(); await edit("confirmed"); await selectedRun()
  await waitFor(() => expect(state.put).toHaveBeenCalledTimes(1))
  fireEvent.click(screen.getByRole("button", { name: "Change rendering model" }))
  await act(async () => done({ config: {}, activeConfig: state.active, storyboardContextTransition: { status: "ready", consent: { action: "stage", inputReceipt: hash(8), pages: [page], sectionIds: [] } } }))
  expect(state.queue).not.toHaveBeenCalled()
  expect((screen.getByRole("textbox", { name: "Prompt draft" }) as HTMLTextAreaElement).value).toBe("confirmed")
})

it("protected-work leave saves without nesting a rerun dialog or queueing", async () => {
  const view = await mount(); await edit("leave draft"); await ready(); view.block()
  const leave = await screen.findByRole("alertdialog")
  expect(within(leave).getByRole("button", { name: "Save & leave" })).toBeDefined()
  expect(within(leave).queryByRole("button", { name: "Save & Re-run" })).toBeNull()
  fireEvent.click(within(leave).getByRole("button", { name: "Save & leave" }))
  await waitFor(() => expect(state.proceed).toHaveBeenCalledTimes(1))
  expect(state.put.mock.calls[0][3]).toBeUndefined()
  expect(state.queue).not.toHaveBeenCalled()
  expect(screen.queryByRole("dialog")).toBeNull()
})
it("delayed preparation keeps leave meaning unavailable, then updates the same guard to Save & leave", async () => {
  let done!: (value: unknown) => void
  state.preview.mockImplementationOnce(() => new Promise(resolve => { done = resolve }))
  const view = await mount(); await edit("wait for classification"); view.block()
  const leave = await screen.findByRole("alertdialog")
  expect(within(leave).getByRole("status").textContent).toContain("Loading saved content")
  await waitFor(() => expect(state.preview).toHaveBeenCalledTimes(1))
  expect(within(leave).getByRole("status").textContent).toContain("Loading saved content")
  expect(within(leave).queryByRole("button", { name: "Save & leave" })).toBeNull()
  expect(within(leave).queryByRole("button", { name: "Save & Re-run" })).toBeNull()
  await act(async () => done(preview))
  expect(within(leave).getByRole("button", { name: "Save & leave" })).toBeDefined()
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(state.put).not.toHaveBeenCalled()
})
it("leave without protected pages or switch retains save-and-queue without another dialog", async () => {
  const ordinary = structuredClone(preview)
  ordinary.protection.pages[0].classification = "ai"
  ordinary.protection.workCount = 1
  ordinary.plan.unknown = []; ordinary.plan.work = [{ pageId: "p1" }]; ordinary.plan.workCount = 1
  state.preview.mockResolvedValue(ordinary)
  const view = await mount(); await edit("ordinary leave"); await ready(); view.block()
  const leave = await screen.findByRole("alertdialog")
  fireEvent.click(within(leave).getByRole("button", { name: "Save & Re-run" }))
  await waitFor(() => expect(state.proceed).toHaveBeenCalledTimes(1))
  expect(state.queue).toHaveBeenCalledTimes(1)
  expect(state.put.mock.calls[0][3]).not.toHaveProperty("replacement")
  expect(screen.queryByRole("dialog")).toBeNull()
})
it("a changed leave meaning refuses within the guard instead of stacking a rerun dialog", async () => {
  const ordinary = structuredClone(preview)
  ordinary.protection.pages[0].classification = "ai"; ordinary.protection.workCount = 1
  ordinary.plan.unknown = []; ordinary.plan.work = [{ pageId: "p1" }]; ordinary.plan.workCount = 1
  state.preview.mockResolvedValueOnce(ordinary).mockResolvedValue(preview)
  const view = await mount(); await edit("meaning can drift"); await ready(); view.block()
  const leave = await screen.findByRole("alertdialog")
  fireEvent.click(within(leave).getByRole("button", { name: "Save & Re-run" }))
  await waitFor(() => expect(within(leave).getByRole("button", { name: "Save & leave" })).toBeDefined())
  expect(state.put).not.toHaveBeenCalled(); expect(state.queue).not.toHaveBeenCalled(); expect(state.proceed).not.toHaveBeenCalled()
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("Plain Save remains mounted on every Settings tab with a carried aggregate draft", async () => {
  const view = await mount(); await edit("carried across tabs"); await ready()
  for (const tab of ["general", "fonts", "rendering-prompt", "layout-templates", "activity-prompts", "image-generation", "visual-review-prompt"]) {
    view.show("book", tab)
    await waitFor(() => expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false))
  }
  view.show("book", "general")
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(state.put).toHaveBeenCalledTimes(1))
  expect(state.put.mock.calls[0][2].prompts[0].content).toBe("carried across tabs")
  expect(state.put.mock.calls[0][3]).toBeUndefined(); expect(state.queue).not.toHaveBeenCalled()
})
async function chooseLayout(fixed: boolean) {
  HTMLElement.prototype.hasPointerCapture = () => false
  HTMLElement.prototype.setPointerCapture = () => {}
  HTMLElement.prototype.releasePointerCapture = () => {}
  HTMLElement.prototype.scrollIntoView = () => {}
  fireEvent.keyDown(screen.getAllByRole("combobox")[0], { key: "ArrowDown" })
  fireEvent.click(await screen.findByRole("option", { name: fixed ? /^Fixed/ : /^AI Generated/ }))
  await act(async () => {})
}
it.each([true, false])("a NEW layout change (%s fixed) disables plain Save and leave with the approved reason", async fixed => {
  state.active.merged.default_render_strategy = fixed ? "llm" : "fixed"
  const switching = structuredClone(preview)
  switching.protection.targetLayout = fixed ? "fixed" : "reflowable"
  switching.protection.layoutSwitch = true
  state.preview.mockResolvedValue(switching)
  const view = await mount("general"); await chooseLayout(fixed)
  await waitFor(() => expect((screen.getByRole("button", { name: "Save & Re-run" }) as HTMLButtonElement).disabled).toBe(false))
  const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement
  expect(save.disabled).toBe(true)
  view.block()
  const leave = await screen.findByRole("alertdialog")
  expect(within(leave).getByRole("status").textContent).toContain("To change this book’s layout, use Save & Re-run.")
  expect(within(leave).queryByRole("button", { name: "Save & leave" })).toBeNull()
  expect(within(leave).getByRole("button", { name: "Stay" })).toBeDefined()
  expect(within(leave).getByRole("button", { name: "Discard & leave" })).toBeDefined()
  expect(state.put).not.toHaveBeenCalled(); expect(state.queue).not.toHaveBeenCalled()
})
it("unchanged saved pending layout does not blanket-block an unrelated plain Save", async () => {
  state.active.merged.default_render_strategy = "fixed"
  const pending = structuredClone(preview)
  pending.protection.targetLayout = "fixed"; pending.protection.layoutSwitch = true
  state.preview.mockResolvedValue(pending)
  const view = await mount("general")
  fireEvent.click(screen.getByRole("radio", { name: /Flexible/ }))
  await act(async () => {})
  await ready()
  view.block()
  const leave = await screen.findByRole("alertdialog")
  fireEvent.click(within(leave).getByRole("button", { name: "Save & leave" }))
  await waitFor(() => expect(state.put).toHaveBeenCalledTimes(1))
  expect(state.put.mock.calls[0][3]).toBeUndefined()
  expect(state.queue).not.toHaveBeenCalled()
})

it("first-generation layout preference can use plain Save without a replacement dialog", async () => {
  const empty = structuredClone(preview)
  empty.protection.pages = []; empty.protection.targetLayout = "fixed"; empty.protection.layoutSwitch = false
  empty.plan.unknown = []; empty.plan.replacementWork.unknown = []
  state.preview.mockResolvedValue(empty)
  await mount("general"); await chooseLayout(true)
  await ready()
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(state.put).toHaveBeenCalledTimes(1))
  expect(state.put.mock.calls[0][3]).toBeUndefined()
  expect(screen.queryByRole("dialog")).toBeNull(); expect(state.queue).not.toHaveBeenCalled()
})

it("draft ABA cannot reuse a previously prepared leave action while the new observation is pending", async () => {
  state.preview.mockResolvedValueOnce(preview).mockImplementation(() => new Promise(() => {}))
  const view = await mount(); await edit("original"); await ready()
  expect(state.preview).toHaveBeenCalledTimes(1)
  await edit("different"); await edit("original"); view.block()
  const leave = await screen.findByRole("alertdialog")
  expect(within(leave).getByRole("status").textContent).toContain("Loading saved content")
  expect(within(leave).queryByRole("button", { name: "Save & leave" })).toBeNull()
  // The superseded "different" observation never reached the server; the new
  // "original" observation is issued fresh, not answered from the old result.
  await waitFor(() => expect(state.preview).toHaveBeenCalledTimes(2))
  expect(state.preview.mock.calls[1][1].prompts[0].content).toBe("original")
  expect(state.preview.mock.calls[1][3].aborted).toBe(false)
  expect(within(leave).getByRole("status").textContent).toContain("Loading saved content")
  expect(within(leave).queryByRole("button", { name: "Save & leave" })).toBeNull()
  expect(state.put).not.toHaveBeenCalled(); expect(state.queue).not.toHaveBeenCalled()
})
it("a partial book strategy map keeps the inherited fixed strategy for an unrelated pending-layout Save", async () => {
  state.active.merged.default_render_strategy = "fixed"
  state.provider = false
  state.config = { render_strategies: { llm: { config: { max_retries: 2 } } } }
  const pending = structuredClone(preview)
  pending.protection.targetLayout = "fixed"; pending.protection.layoutSwitch = true
  state.preview.mockResolvedValue(pending)
  await mount("general")
  fireEvent.click(screen.getByRole("radio", { name: /Flexible/ }))
  await act(async () => {})
  await waitFor(() => expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false))
  expect((screen.getByRole("button", { name: "Save & Re-run" }) as HTMLButtonElement).disabled).toBe(false)
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(state.put).toHaveBeenCalledTimes(1))
  expect(state.put.mock.calls[0][3]).toBeUndefined(); expect(state.queue).not.toHaveBeenCalled()
})
it("normalizing acknowledged saved model spelling does not supersede unchanged user intent", async () => {
  state.config = { default_model: "OpenAI:gpt-4.1-mini" }
  state.watchPrompt = true
  let finishPromptRead!: (value: unknown) => void
  state.promptRead.mockResolvedValueOnce({ content: "saved" }).mockImplementation(() => new Promise(resolve => { finishPromptRead = resolve }))
  const ready = { action: "stage", inputReceipt: hash(8), pages: [page], sectionIds: [] }
  state.put.mockImplementation(async () => {
    state.config = { default_model: "openai:gpt-4.1-mini" }
    Object.assign(state.active.merged, { default_model: "openai:gpt-4.1-mini" })
    return { config: state.config, activeConfig: state.active, storyboardContextTransition: { status: "ready", consent: ready } }
  })
  await mount(); await edit("unchanged intent"); await selectedRun()
  await waitFor(() => expect(state.promptRead).toHaveBeenCalledTimes(2))
  await waitFor(() => expect((client.getQueryData(["book-config", "book"]) as { config: Record<string, unknown> }).config.default_model).toBe("openai:gpt-4.1-mini"))
  await act(async () => finishPromptRead({ content: "unchanged intent" }))
  await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
  expect(state.queue.mock.calls[0][0].storyboardConsent).toEqual(ready)
  expect((screen.getByRole("textbox", { name: "Prompt draft" }) as HTMLTextAreaElement).value).toBe("")
})
it("normalized protection-readback failure stays visibly acknowledged while retaining the draft", async () => {
  state.config = { default_model: "OpenAI:gpt-4.1-mini" }
  state.watchPrompt = true
  let finishPromptRead!: (value: unknown) => void
  state.promptRead.mockResolvedValueOnce({ content: "saved" }).mockImplementation(() => new Promise(resolve => { finishPromptRead = resolve }))
  state.put.mockImplementation(async () => {
    state.config = { default_model: "openai:gpt-4.1-mini" }
    Object.assign(state.active.merged, { default_model: "openai:gpt-4.1-mini" })
    return { config: state.config, activeConfig: state.active, storyboardProtectionUnavailable: true }
  })
  await mount(); await edit("retained after normalized Save"); await selectedRun()
  await waitFor(() => expect(state.promptRead).toHaveBeenCalledTimes(2))
  await act(async () => finishPromptRead({ content: "retained after normalized Save" }))
  expect((await screen.findByRole("alert")).textContent).toContain("Settings were saved")
  expect((screen.getByRole("textbox", { name: "Prompt draft" }) as HTMLTextAreaElement).value).toBe("retained after normalized Save")
  expect(state.queue).not.toHaveBeenCalled()
})
it.each(["rendering-prompt", "layout-templates"])("bounds preview burst for %s while invalidating stale meaning immediately", async tab => {
  await mount(tab)
  const editor = tab === "rendering-prompt" ? await screen.findByLabelText("Prompt draft") : await openTemplate()
  vi.useFakeTimers()
  try {
    for (let i = 1; i <= 8; i++) {
      fireEvent.change(editor, { target: { value: `burst ${i}` } })
      await act(async () => {})
    }
    expect(state.preview).not.toHaveBeenCalled()
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    expect(state.preview).toHaveBeenCalledTimes(1)
    const captured = state.preview.mock.calls[0][1] as StoryboardSettingsDraft
    expect(tab === "rendering-prompt" ? captured.prompts[0].content : captured.templates[0].content).toBe("burst 8")
  } finally { vi.useRealTimers() }
})
it("Save & Re-run during a burst awaits the latest scheduled observation and writes only the latest draft", async () => {
  state.put.mockResolvedValue({ config: {}, activeConfig: state.active, storyboardContextTransition: { status: "ready", consent: { action: "stage", inputReceipt: hash(8), pages: [page], sectionIds: [] } } })
  await mount(); await edit("burst a"); await edit("burst b")
  expect(state.preview).not.toHaveBeenCalled()
  await selectedRun()
  await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
  const background = state.preview.mock.calls.filter(call => call[2] === undefined)
  expect(background).toHaveLength(1)
  expect((background[0][1] as StoryboardSettingsDraft).prompts[0].content).toBe("burst b")
  expect(state.put).toHaveBeenCalledTimes(1)
  expect((state.put.mock.calls[0][2] as StoryboardSettingsDraft).prompts[0].content).toBe("burst b")
})
it("a stale observation finishing after a successor edit never labels or enables the successor draft", async () => {
  let finishStale!: (value: unknown) => void
  state.preview.mockImplementationOnce(() => new Promise(resolve => { finishStale = resolve }))
  await mount(); await edit("first")
  await waitFor(() => expect(state.preview).toHaveBeenCalledTimes(1))
  await edit("successor")
  expect(state.preview.mock.calls[0][3].aborted).toBe(true)
  await act(async () => finishStale(preview))
  expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getAllByRole("status").some(node => node.textContent?.includes("Loading saved content"))).toBe(true)
  await ready()
  expect(state.preview).toHaveBeenCalledTimes(2)
  expect((state.preview.mock.calls[1][1] as StoryboardSettingsDraft).prompts[0].content).toBe("successor")
  expect(state.put).not.toHaveBeenCalled(); expect(state.queue).not.toHaveBeenCalled()
})

// Saved pages for the canonical projection cases: a current generated page and
// a protected manual neighbor. Every projection below is a mocked server answer;
// these tests prove UI consumption only, not server-side semantic comparison.
const aiPage = { ...page, classification: "ai" as const, renderingVersion: 3 }
const manualPage = { ...page, pageId: "p2", pageNumber: 2, classification: "manual" as const, renderingVersion: 5, sectionIds: ["s2"], receipt: "2a".repeat(32), contentReceipt: "2b".repeat(32) }
function projectedPreview(work: { pageId: string }[], manual: typeof manualPage[], receipts: { target: string; draft: string; digest: string }) {
  const pages = [aiPage, ...manual]
  const plan = { work, manual, unknown: [], workCount: work.length, replacementWork: { manual: manual.map(({ pageId }) => ({ pageId })), unknown: [] } }
  return StoryboardSettingsPreview.parse({ protection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: receipts.target.repeat(32), configurationReceipt: hash(4), pages, workCount: work.length, workProjection: plan },
    beforeInputReceipt: hash(5), draftReceipt: receipts.draft.repeat(32), prospectiveEffectiveInputsDigest: receipts.digest.repeat(32), plan })
}
const rerunButton = (dialog: HTMLElement) => within(dialog).getByRole("button", { name: "Re-run" }) as HTMLButtonElement
it("prospective Settings consumes each captured overlay's projection: zero work stays disabled, a changed prompt saves and queues ordinary work without replacement", async () => {
  const unchanged = projectedPreview([], [manualPage], { target: "3a", draft: "3b", digest: "3c" })
  const changed = projectedPreview([{ pageId: "p1" }], [manualPage], { target: "4a", draft: "4b", digest: "4c" })
  state.preview.mockImplementation(async (_book: string, draft: StoryboardSettingsDraft) => structuredClone(draft.prompts[0]?.content === "saved" ? unchanged : changed))
  state.put.mockResolvedValue({ config: {}, activeConfig: state.active })
  await mount(); await edit("saved"); await ready()
  act(() => { void state.run?.() })
  let dialog = await screen.findByRole("dialog")
  expect(within(dialog).getAllByRole("checkbox")).toHaveLength(1)
  expect((within(dialog).getByLabelText("Also regenerate pages edited manually") as HTMLInputElement).checked).toBe(false)
  expect(within(dialog).getByText("No pages will be regenerated with these choices.")).toBeTruthy()
  expect(rerunButton(dialog).disabled).toBe(true)
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(state.put).not.toHaveBeenCalled(); expect(state.queue).not.toHaveBeenCalled()
  expect(state.preview.mock.calls.filter(call => call[2] !== undefined)).toHaveLength(0)

  await edit("changed prompt"); await ready()
  act(() => { void state.run?.() })
  dialog = await screen.findByRole("dialog")
  expect((within(dialog).getByLabelText("Also regenerate pages edited manually") as HTMLInputElement).checked).toBe(false)
  expect(within(dialog).queryByText("No pages will be regenerated with these choices.")).toBeNull()
  expect(rerunButton(dialog).disabled).toBe(false)
  fireEvent.click(rerunButton(dialog))
  await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
  expect(state.preview.mock.calls.filter(call => call[2] === undefined).map(call => (call[1] as StoryboardSettingsDraft).prompts[0].content)).toEqual(["saved", "changed prompt"])
  const expected = { kind: "stage", beforeInputReceipt: hash(5), configurationReceipt: hash(4), draftReceipt: "4b".repeat(32), prospectiveEffectiveInputsDigest: "4c".repeat(32), pages: [aiPage, manualPage] }
  const prepared = state.preview.mock.calls.filter(call => call[2] !== undefined)
  expect(prepared).toHaveLength(1)
  expect(prepared[0][2]).toEqual(expected)
  expect((prepared[0][1] as StoryboardSettingsDraft).prompts[0].content).toBe("changed prompt")
  expect(state.put).toHaveBeenCalledTimes(1)
  const [book, config, draft, ticket] = state.put.mock.calls[0]
  expect(book).toBe("book"); expect(draft.config).toEqual(config); expect(draft).toEqual(prepared[0][1])
  expect(draft.prompts).toEqual([{ name: "web_generation_html", modelId: "openai:gpt-4.1-mini", content: "changed prompt" }])
  expect(ticket).toEqual(expected); expect(ticket).not.toHaveProperty("replacement")
  // Saved-before and target receipts stay separate; the zero-work overlay's
  // receipts never leak into the successor confirmation.
  expect(JSON.stringify(ticket)).not.toContain("4a".repeat(32))
  for (const stale of ["3a", "3b", "3c"]) expect(JSON.stringify(ticket)).not.toContain(stale.repeat(32))
  expect(state.queue).toHaveBeenCalledWith({ fromStage: "storyboard", toStage: "storyboard", apiKey: "" })
  expect(state.status).not.toHaveBeenCalled()
})
it("post-save review-required uses a fresh current read for the second dialog; cancel neither queues nor saves again", async () => {
  const ordinary = projectedPreview([{ pageId: "p1" }], [], { target: "5a", draft: "5b", digest: "5c" })
  const freshManual = { ...manualPage, renderingVersion: 6, receipt: "6a".repeat(32), contentReceipt: "6b".repeat(32) }
  const fresh = StoryboardProtectionSnapshot.parse({ targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "6c".repeat(32), configurationReceipt: "6d".repeat(32),
    pages: [{ ...aiPage, renderingVersion: 4, receipt: "6e".repeat(32), contentReceipt: "6f".repeat(32) }, freshManual], workCount: 0,
    workProjection: { work: [], manual: [freshManual], unknown: [], workCount: 0, replacementWork: { manual: [{ pageId: "p2" }], unknown: [] } } })
  state.preview.mockResolvedValue(ordinary)
  state.put.mockResolvedValue({ config: {}, activeConfig: state.active, storyboardContextTransition: { status: "review-required" } })
  state.status.mockResolvedValue({ storyboardProtection: fresh })
  await mount(); await edit("reviewed after save"); await ready()
  act(() => { void state.run?.() })
  const dialog = await screen.findByRole("dialog")
  // Ordinary initial work needs no first dialog: this is the post-save review.
  expect(state.put).toHaveBeenCalledTimes(1)
  expect(state.put.mock.calls[0][3]).toEqual({ kind: "stage", beforeInputReceipt: hash(5), configurationReceipt: hash(4), draftReceipt: "5b".repeat(32), prospectiveEffectiveInputsDigest: "5c".repeat(32), pages: [aiPage] })
  expect(state.status).toHaveBeenCalledTimes(1); expect(state.status).toHaveBeenCalledWith("book", undefined, true)
  expect(within(dialog).getByText("Settings were saved. Review replacement again using the updated configuration and page window.")).toBeTruthy()
  expect(within(dialog).getAllByRole("checkbox")).toHaveLength(1)
  expect((within(dialog).getByLabelText("Also regenerate pages edited manually") as HTMLInputElement).checked).toBe(false)
  // The initial prospective plan (work 1) is not reused: fresh projection is 0.
  expect(within(dialog).getByText("No pages will be regenerated with these choices.")).toBeTruthy()
  expect(rerunButton(dialog).disabled).toBe(true)
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  await waitFor(() => expect((screen.getByRole("textbox", { name: "Prompt draft" }) as HTMLTextAreaElement).value).toBe(""))
  expect(state.put).toHaveBeenCalledTimes(1); expect(state.queue).not.toHaveBeenCalled()
  expect(state.preview.mock.calls.filter(call => call[2] !== undefined)).toHaveLength(1)
  expect(state.status).toHaveBeenCalledTimes(1)
})
