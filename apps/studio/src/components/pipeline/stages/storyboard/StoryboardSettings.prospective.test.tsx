// @vitest-environment jsdom
import React from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { StoryboardSettingsPreview, type StoryboardSettingsDraft } from "@adt/types"
const state = vi.hoisted(() => ({ put: vi.fn(), preview: vi.fn(), queue: vi.fn(), save: null as null | (() => Promise<void>), run: null as null | (() => Promise<void>), active: { merged: { default_render_strategy: "llm", render_strategies: { llm: { render_type: "llm", config: { prompt: "web_generation_html", template: "two_column", model: "openai:gpt-4.1-mini" } } } }, hasBookOverride: false }, config: {} }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>, useLingui: () => ({ t: (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a,b,i)=>a+b+(v[i]??""),"") }) }))
vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray) => ({ id: s[0] }) }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "" }), useBookStructuredTextAvailability: () => true }))
vi.mock("@/hooks/use-settings-dirty-tabs", () => ({ useRegisterDirtyTabs: () => {}, useDirtyTabTracker: () => ({ markedTabs: [], markTab: () => {}, resetMarkedTabs: () => {} }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ queueRun: state.queue, isRunning: false }) }))
vi.mock("@/components/pipeline/components/floating-save", () => ({ useFloatingSave: (options: { onSave?: () => Promise<void>; onSaveAndRerun: () => Promise<void> }) => { state.save = options.onSave ?? null; state.run = options.onSaveAndRerun } }))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: (label: string) => useQuery({ queryKey: ["debug", "config", label], queryFn: async () => state.active }) }))
vi.mock("@/hooks/use-presets", () => ({ useStyleguides: () => ({}), useTemplates: () => ({ data: { templates: ["two_column"] } }), useGenerateStyleguide: () => ({}), useStyleguidePreview: () => ({}) }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({}), usePageImage: () => ({}) }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (s: string) => s }))
vi.mock("@/components/pipeline/components/PromptViewer", () => ({
  PromptViewer: ({ draft, onContentChange, onModelChange }: { draft: { content: string } | null; onModelChange: (value: string) => void; onContentChange: (content: string|null, model: string|null) => void }) => <><button onClick={() => onModelChange("openai:gpt-4.1")}>Change rendering model</button><textarea aria-label="Prompt draft" value={draft?.content ?? ""} onChange={e=>onContentChange(e.target.value, "openai:gpt-4.1-mini")} /></>,
  toPromptDraft: (content: string|null, modelId: string|null) => content === null ? null : { content, modelId },
}))
vi.mock("@/api/client", () => ({ api: { getBookConfig: async () => ({ config: state.config }), updateBookConfigWithReceipt: (...args: unknown[]) => state.put(...args), previewStoryboardSettingsDraft: (...args: unknown[]) => state.preview(...args), getTemplate: async () => ({ content: "saved template" }) } }))
const { i18n } = await import("@lingui/core"); i18n.load("en", {}); i18n.activate("en")
const { StoryboardSettings } = await import("./StoryboardSettings")
const hash = (n:number) => n.toString(16).repeat(64)
const page = { pageId:"p1",pageNumber:1,exists:true,classification:"unknown",renderingVersion:1,sourceVersion:1,treeVersion:0,activityVersion:0,sectionIds:["s1"],receipt:hash(1),contentReceipt:hash(2) }
const preview = StoryboardSettingsPreview.parse({ protection: { targetLayout:"reflowable",layoutSwitch:false,inputReceipt:hash(3),configurationReceipt:hash(4),pages:[page],workCount:0 },beforeInputReceipt:hash(5),draftReceipt:hash(6),prospectiveEffectiveInputsDigest:hash(7),plan:{work:[],manual:[],unknown:[page],workCount:0,replacementWork:{manual:[],unknown:[{pageId:"p1"}]}} })
let client: QueryClient
beforeEach(()=> { vi.clearAllMocks(); client = new QueryClient({defaultOptions:{queries:{retry:false}}}); state.put.mockResolvedValue({config:{},activeConfig:state.active}); state.preview.mockResolvedValue(preview) })
afterEach(()=>{cleanup();client.clear()})
async function mount(tab="rendering-prompt") {
  const tree = (book:string) => <QueryClientProvider client={client}><StoryboardSettings bookLabel={book} tab={tab}/></QueryClientProvider>
  const view=render(tree("book"))
  await waitFor(()=>expect(client.getQueryData(["debug","config","book"])).toBeDefined())
  return { show:(book:string)=>view.rerender(tree(book)) }
}
async function edit(value:string) { fireEvent.change(await screen.findByLabelText("Prompt draft"),{target:{value}}) }
async function selectedRun() {
  act(()=>{void state.run?.()})
  const dialog=await screen.findByRole("dialog")
  fireEvent.click(within(dialog).getByRole("checkbox"))
  fireEvent.click(within(dialog).getByRole("button",{name:"Re-run"}))
}
it("plain Save sends captured content through aggregate config PUT with no preview or queue",async()=>{
  await mount(); await edit("new prompt")
  await act(async()=>{await state.save?.()})
  expect(state.put).toHaveBeenCalledTimes(1)
  const [book,config,draft,ticket]=state.put.mock.calls[0]
  expect(book).toBe("book");expect(draft.config).toEqual(config)
  expect(draft.prompts).toEqual([{name:"web_generation_html",modelId:"openai:gpt-4.1-mini",content:"new prompt"}])
  expect(ticket).toBeUndefined();expect(state.preview).not.toHaveBeenCalled();expect(state.queue).not.toHaveBeenCalled()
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
  expect(state.preview).toHaveBeenCalledTimes(1)
  expect(state.put).not.toHaveBeenCalled(); expect(state.queue).not.toHaveBeenCalled()
})
it("template cache acknowledgement cannot erase a successor controlled draft", async () => {
  let done!: (value: unknown) => void
  state.put.mockImplementation(() => new Promise(resolve => { done = resolve }))
  await mount("rendering-template")
  const editor = await screen.findByRole("textbox") as HTMLTextAreaElement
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
