// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render as renderBase, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
const clients: QueryClient[] = []
const render = (ui: React.ReactNode) => { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client); return renderBase(ui, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }) }
const mocks = vi.hoisted(() => ({
  pages: [{ pageId: "p1", sectioningVersion: 1, sectionCount: 1, hasRendering: true, sections: [] }],
  search: {} as {sectionId?:string}, navigate: vi.fn(), loading: false, state: "idle", coverage: undefined as import("@adt/types").StoryboardCoverage | undefined,
  queue: vi.fn(), header: vi.fn(), select: vi.fn(), unsaved: false, sectionIndex: 0,
  page: {sectioningTree:{sections:[{sectionId:"p1_s1"}]},versions:{sectioning:1,rendering:1}},
}))
vi.mock("@lingui/react/macro", () => ({ Trans: ({children}: {children: React.ReactNode}) => <>{children}</>, useLingui: () => ({ t: (s: TemplateStringsArray) => s.join("") }) }))
vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray) => ({id:s.join("")}) }))
vi.mock("@lingui/core", () => ({ i18n: { _: (d: {id:string}) => d.id } }))
vi.mock("@tanstack/react-router", () => ({ useSearch: () => mocks.search, useNavigate: () => mocks.navigate }))
vi.mock("./components/feedback/use-comments-mode", () => ({ useCommentsMode: () => false }))
vi.mock("@/hooks/use-publication-feedback", () => ({ usePublicationComments: () => ({ data: { comments: [] } }) }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({data:mocks.pages,isLoading:mocks.loading}), usePage: (_label: string, pageId: string) => ({data:pageId?mocks.page:undefined,isLoading:false}) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({stageState:()=>mocks.state,storyboardCoverage:mocks.coverage,queueRun:mocks.queue}) }))
vi.mock("@/hooks/use-books", () => ({ useBook: () => ({ data: { workingSource: "pdf" } }) }))
vi.mock("@/hooks/use-stage-status", () => ({ useStageStatus: () => ({isCompleted:false,isRunning:false,hasError:false}) }))
vi.mock("@/hooks/use-api-key", () => ({useApiKey:()=>({apiKey:"stub"}),useBookStructuredTextAvailability:()=>true}))
vi.mock("@/hooks/use-book-config", () => ({useBookConfig:()=>({data:{config:{}}})}))
vi.mock("@/hooks/use-persist-config", () => ({usePersistConfig:()=>vi.fn()}))
vi.mock("@/hooks/use-debug", () => ({useActiveConfig:()=>({})}))
vi.mock("../../components/StepViewRouter", () => ({useStepHeader:()=>({setExtra:mocks.header,setOnLabelClick:mocks.header})}))
vi.mock("../../components/floating-save", () => ({useHasUnsavedChanges:()=>mocks.unsaved}))
vi.mock("@/routes/books.$label", () => ({useSectionNav:()=>({sectionIndex:mocks.sectionIndex,setSectionIndex:mocks.select,skipNextResetRef:{current:false}})}))
vi.mock("./components/StoryboardSectionDetail", () => ({StoryboardSectionDetail: function DraftEditor({page,sectionIndex}: {page: {sectioningTree: {sections: {sectionId:string}[]};versions:{sectioning:number}};sectionIndex:number}) { const [draft, setDraft] = React.useState("Saved activity"); if(!page.sectioningTree.sections[sectionIndex])return <p>Section unavailable</p>; return <><output data-testid="editor-section-owner">{page.sectioningTree.sections[sectionIndex].sectionId}</output><output data-testid="editor-source-version">{page.versions.sectioning}</output><p>Retained page HTML</p><input aria-label="Activity draft" value={draft} onChange={event=>setDraft(event.target.value)} /></> }}))
vi.mock("./components/StoryboardQuizDetail", () => ({StoryboardQuizDetail:()=>null}))
vi.mock("./components/SectioningOverview", () => ({SectioningOverview:()=>null}))
vi.mock("./components/BookOutlineAudit", () => ({BookOutlineAudit:()=>null}))
vi.mock("./components/StoryboardPreview", () => ({StoryboardPreview:()=>null}))
vi.mock("@/components/pipeline/components/CascadeWarning", () => ({CascadeWarning:()=>null}))
vi.mock("@/components/pipeline/components/LandingPageShell", () => ({LandingPageShell:({onRun,extraDisabled}: {onRun:()=>void;extraDisabled:boolean})=><button disabled={extraDisabled} onClick={() => onRun()}>Start storyboard</button>}))
vi.mock("../../components/StageRunCard", () => ({StageRunCard:()=> <p>Storyboard run card</p>}))
vi.mock("@/api/client", async importOriginal => {
 const actual = await importOriginal<typeof import("@/api/client")>()
 return { ...actual, api: { ...actual.api, getStepStatus: vi.fn().mockResolvedValue({ protectedWork: [], storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: "a".repeat(64), configurationReceipt: "b".repeat(64), pages: [{ pageId: "p1", pageNumber: 1, exists: true, classification: "ai", sourceVersion: 1, renderingVersion: 1, treeVersion: 0, activityVersion: 0, sectionIds: ["p1_s1", "p1_s2"], receipt: "c".repeat(64), contentReceipt: "d".repeat(64) }], workCount: 1 } }) } }
})
const {StoryboardView}=await import("./StoryboardView")
const {StoryboardIndex}=await import("./StoryboardIndex")
const {StoryboardLandingPage}=await import("./StoryboardLandingPage")
beforeEach(()=>{mocks.search={};mocks.navigate.mockReset();mocks.pages=[{pageId:"p1",sectioningVersion:1,sectionCount:1,hasRendering:true,sections:[]}];mocks.loading=false;mocks.unsaved=false;mocks.state="idle";mocks.coverage=undefined;mocks.sectionIndex=0;mocks.page={sectioningTree:{sections:[{sectionId:"p1_s1"}]},versions:{sectioning:1,rendering:1}};mocks.select.mockReset();mocks.queue.mockReset()})
afterEach(() => { cleanup(); clients.splice(0).forEach(client => client.clear()) })
it.each([true,undefined])("retained cancelled/legacy output does not invent Sectioning changes (coverage %s)",(complete)=>{
 mocks.coverage=complete===undefined?undefined:{complete,included:1,rendered:1,missingPages:[],missingSections:[]}
 render(<StoryboardView bookLabel="book" selectedPageId="p1" />)
 expect(screen.getByText("Retained page HTML")).toBeTruthy()
 expect(screen.queryByText(/Sectioning has changed|Some pages or sections are missing/)).toBeNull()
})
it("reports actual missing output and can rerun saved trees without prior Sectioning attempt rows",async()=>{
 mocks.coverage={complete:false,included:2,rendered:1,missingPages:[],missingSections:[{pageId:"p1",sectionId:"p1_s2"}]}
 render(<StoryboardView bookLabel="book" selectedPageId="p1" />)
 expect(screen.getByText(/Some pages or sections are missing Storyboard output/)).toBeTruthy()
 await waitFor(() => expect((screen.getByRole("button",{name:"Re-run Storyboard"}) as HTMLButtonElement).disabled).toBe(false))
 fireEvent.click(screen.getByRole("button",{name:"Re-run Storyboard"}))
 await waitFor(() => expect(mocks.queue).toHaveBeenCalledWith({fromStage:"storyboard",toStage:"storyboard",apiKey:"stub"}))
})
it("does not show missing-work notice during a run",()=>{
 mocks.state="running";mocks.coverage={complete:false,included:2,rendered:1,missingPages:["p2"],missingSections:[]}
 render(<StoryboardView bookLabel="book" selectedPageId="p1" />)
 expect(screen.queryByText(/Some pages or sections are missing/)).toBeNull()
})
it.each(["saved","missing","loading"])("selects safe older-book entry stage from actual %s page inputs",(state)=>{
 if(state==="missing")mocks.pages.push({pageId:"p2",sectioningVersion:null as unknown as number,sectionCount:0,hasRendering:false,sections:[]})
 mocks.loading=state==="loading"
 render(<StoryboardLandingPage bookLabel="book" />)
 fireEvent.click(screen.getByRole("button",{name:"Start storyboard"}))
 if(state==="loading")expect(mocks.queue).not.toHaveBeenCalled()
 else expect(mocks.queue).toHaveBeenCalledWith({fromStage:state==="saved"?"storyboard":"sectioning",toStage:"storyboard",apiKey:"stub",viewAfter:true})
})

it("retains an editor draft when missing-output coverage and attempt state toggle its notice", () => {
 mocks.coverage={complete:true,included:2,rendered:2,missingPages:[],missingSections:[]}
 const view=render(<StoryboardView bookLabel="book" selectedPageId="p1" />)
 fireEvent.change(screen.getByRole("textbox",{name:"Activity draft"}),{target:{value:"Unsaved activity draft"}})
 mocks.coverage={complete:false,included:2,rendered:1,missingPages:["p2"],missingSections:[]}
 view.rerender(<StoryboardView bookLabel="book" selectedPageId="p1" />)
 expect(screen.getByText(/Some pages or sections are missing Storyboard output/)).toBeTruthy()
 expect((screen.getByRole("textbox",{name:"Activity draft"}) as HTMLInputElement).value).toBe("Unsaved activity draft")
 mocks.state="running"
 view.rerender(<StoryboardView bookLabel="book" selectedPageId="p1" />)
 expect(screen.queryByText(/Some pages or sections are missing/)).toBeNull()
 expect((screen.getByRole("textbox",{name:"Activity draft"}) as HTMLInputElement).value).toBe("Unsaved activity draft")
 for (const state of ["error", "idle"]) {
  mocks.state=state
  view.rerender(<StoryboardView bookLabel="book" selectedPageId="p1" />)
  expect(screen.getByText(/Some pages or sections are missing Storyboard output/)).toBeTruthy()
  expect((screen.getByRole("textbox",{name:"Activity draft"}) as HTMLInputElement).value).toBe("Unsaved activity draft")
 }
 mocks.state="idle";mocks.coverage={complete:true,included:2,rendered:2,missingPages:[],missingSections:[]}
 view.rerender(<StoryboardView bookLabel="book" selectedPageId="p1" />)
 expect((screen.getByRole("textbox",{name:"Activity draft"}) as HTMLInputElement).value).toBe("Unsaved activity draft")
})

it("retains a dirty saved-tree editor after all active Storyboard output is reset", () => {
 mocks.coverage={complete:true,included:1,rendered:1,missingPages:[],missingSections:[]}
 const view=render(<StoryboardView bookLabel="book" selectedPageId="p1" />)
 fireEvent.change(screen.getByRole("textbox",{name:"Activity draft"}),{target:{value:"Draft before all-page reset"}})
 mocks.unsaved=true;mocks.pages=mocks.pages.map(page=>({...page,hasRendering:false}))
 mocks.coverage={complete:false,included:1,rendered:0,missingPages:["p1"],missingSections:[]}
 view.rerender(<StoryboardView bookLabel="book" selectedPageId="p1" />)
 expect((screen.getByRole("textbox",{name:"Activity draft"}) as HTMLInputElement).value).toBe("Draft before all-page reset")
})

it("shows the run card after all active Storyboard output is reset without an unsaved draft", () => {
 mocks.pages=mocks.pages.map(page=>({...page,hasRendering:false}))
 render(<StoryboardView bookLabel="book" selectedPageId="p1" />)
 expect(screen.getByText("Storyboard run card")).toBeTruthy()
 expect(screen.queryByRole("textbox",{name:"Activity draft"})).toBeNull()
})
it("the outer Storyboard route retains the dirty editor until discard after all-output reset", () => {
 const view=render(<StoryboardIndex bookLabel="book" selectedPageId="p1" />)
 fireEvent.change(screen.getByRole("textbox",{name:"Activity draft"}),{target:{value:"Draft through the public Storyboard route"}})
 mocks.unsaved=true;mocks.pages=mocks.pages.map(page=>({...page,hasRendering:false}))
 for (const state of ["running", "error", "idle"]) {
  mocks.state=state
  view.rerender(<StoryboardIndex bookLabel="book" selectedPageId="p1" />)
  expect((screen.getByRole("textbox",{name:"Activity draft"}) as HTMLInputElement).value).toBe("Draft through the public Storyboard route")
  expect(screen.queryByRole("button",{name:"Start storyboard"})).toBeNull()
 }
 mocks.unsaved=false
 view.rerender(<StoryboardIndex bookLabel="book" selectedPageId="p1" />)
 expect(screen.queryByRole("textbox",{name:"Activity draft"})).toBeNull()
 fireEvent.click(screen.getByRole("button",{name:"Start storyboard"}))
 expect(mocks.queue).toHaveBeenCalledWith({fromStage:"storyboard",toStage:"storyboard",apiKey:"stub",viewAfter:true})
})
it("keeps the original editor and guard context when regeneration removes its selected section", () => {
 mocks.sectionIndex=1
 mocks.page={sectioningTree:{sections:[{sectionId:"p1_s1"},{sectionId:"p1_s2"}]},versions:{sectioning:1,rendering:1}}
 const view=render(<StoryboardView bookLabel="book" selectedPageId="p1" />)
 fireEvent.change(screen.getByRole("textbox",{name:"Activity draft"}),{target:{value:"Second-section unsaved activity"}})
 mocks.unsaved=true
 mocks.page={sectioningTree:{sections:[{sectionId:"p1_s9"}]},versions:{sectioning:2,rendering:2}}
 mocks.pages=mocks.pages.map(page=>({...page,hasRendering:false}))
 view.rerender(<StoryboardView bookLabel="book" selectedPageId="p1" />)
 expect((screen.getByRole("textbox",{name:"Activity draft"}) as HTMLInputElement).value).toBe("Second-section unsaved activity")
 expect(screen.getByTestId("editor-section-owner").textContent).toBe("p1_s2")
 expect(screen.getByTestId("editor-source-version").textContent).toBe("1")
 expect(mocks.select).not.toHaveBeenCalled()
 expect(screen.getByText(/Saved sections changed/)).toBeTruthy()
 // Explicit discard releases the old context. The usual clamp then selects
 // the new saved owner; the old draft is never assigned to its ordinal.
 mocks.unsaved=false;mocks.pages=mocks.pages.map(page=>({...page,hasRendering:true}))
 view.rerender(<StoryboardView bookLabel="book" selectedPageId="p1" />)
 expect(mocks.select).toHaveBeenCalledWith(0)
 mocks.sectionIndex=0
 view.rerender(<StoryboardView bookLabel="book" selectedPageId="p1" />)
 expect(screen.getByTestId("editor-section-owner").textContent).toBe("p1_s9")
 expect(screen.queryByText(/Saved sections changed/)).toBeNull()
})

it("does not lend a retained editor snapshot to another book with equal indices", () => {
 const view=render(<StoryboardView bookLabel="book-a" selectedPageId="p1" />)
 mocks.unsaved=true
 mocks.page={sectioningTree:{sections:[{sectionId:"book_b_owner"}]},versions:{sectioning:8,rendering:8}}
 view.rerender(<StoryboardView bookLabel="book-b" selectedPageId="p1" />)
 expect(screen.getByTestId("editor-section-owner").textContent).toBe("book_b_owner")
 expect(screen.getByTestId("editor-source-version").textContent).toBe("8")
 expect(screen.queryByText(/Saved sections changed/)).toBeNull()
})

// These exercise real view branching, not only the queue's readiness API.
const { StoryboardThumbnailProvider, useStoryboardThumbnail } = await import("../../components/storyboard-thumbnails")
function PendingThumbnail() {
 const job = useStoryboardThumbnail("thumbnail", 2)
 return <output data-testid="thumbnail-admission">{job.enabled ? "admitted" : "waiting"}</output>
}
it.each(["landing", "empty", "quiz", "error"])("releases sidebar thumbnails for the %s view", async state => {
 if(state==="landing")mocks.pages=mocks.pages.map(p=>({...p,hasRendering:false}))
 if(state==="empty")mocks.page={...mocks.page,sectioningTree:{sections:[]}}
 if(state==="error")mocks.page=undefined as unknown as typeof mocks.page
 render(<StoryboardThumbnailProvider scopeKey="book/page" waitForPreview><PendingThumbnail /><StoryboardIndex bookLabel="book" selectedPageId={state==="quiz"?"quiz-qz001":"p1"} /></StoryboardThumbnailProvider>)
 await act(async()=>{await Promise.resolve()})
 expect(screen.getByTestId("thumbnail-admission").textContent).toBe("admitted")
})
it("keeps thumbnails waiting while page summaries are still loading", async () => {
 mocks.loading=true;mocks.pages=[];mocks.state="running"
 render(<StoryboardThumbnailProvider scopeKey="book/page" waitForPreview><PendingThumbnail /><StoryboardIndex bookLabel="book" selectedPageId="p1" /></StoryboardThumbnailProvider>)
 await act(async()=>{await Promise.resolve()})
 expect(screen.getByTestId("thumbnail-admission").textContent).toBe("waiting")
})

it("waits while the default Storyboard entry auto-selects its first page", async () => {
 const select=vi.fn()
 render(<StoryboardThumbnailProvider scopeKey="book/index" waitForPreview><PendingThumbnail /><StoryboardIndex bookLabel="book" onSelectPage={select} /></StoryboardThumbnailProvider>)
 await act(async()=>{await Promise.resolve()})
 expect(select).toHaveBeenCalledWith("p1")
 expect(screen.getByTestId("thumbnail-admission").textContent).toBe("waiting")
})
it("waits while a stable section link redirects from the wrong page", async () => {
 mocks.search={sectionId:"p2_s1"}
 mocks.pages.push({pageId:"p2",sectioningVersion:1,sectionCount:1,hasRendering:true,sections:[{sectionId:"p2_s1",sectionIndex:0}] as unknown as typeof mocks.pages[0]["sections"]})
 render(<StoryboardThumbnailProvider scopeKey="book/p1" waitForPreview><PendingThumbnail /><StoryboardIndex bookLabel="book" selectedPageId="p1" /></StoryboardThumbnailProvider>)
 await act(async()=>{await Promise.resolve()})
 expect(mocks.navigate).toHaveBeenCalled()
 expect(screen.getByTestId("thumbnail-admission").textContent).toBe("waiting")
})
it("releases a genuinely empty Storyboard index", async () => {
 mocks.pages=[];mocks.state="done"
 render(<StoryboardThumbnailProvider scopeKey="book/index" waitForPreview><PendingThumbnail /><StoryboardIndex bookLabel="book" onSelectPage={vi.fn()} /></StoryboardThumbnailProvider>)
 await act(async()=>{await Promise.resolve()})
 expect(screen.getByTestId("thumbnail-admission").textContent).toBe("admitted")
})
