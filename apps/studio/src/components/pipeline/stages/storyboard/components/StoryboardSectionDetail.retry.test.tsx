// @vitest-environment jsdom
// Mounted Detail Retry fixture: the actual Detail, the actual useBookRunStatus
// provider, the actual Studio client and React Query; only HTTP (fetch), SSE
// and unrelated heavy children are doubles. Endpoint behavior here is a typed
// mock of the shared resume-pages contract, not a real-server qualification.
import React, { useState } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { i18n } from "@lingui/core"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ResumePagesBody, ResumePagesIdleResponse, type StoryboardPageProtection } from "@adt/types"
import type { PageDetail } from "@/api/client"

const state = vi.hoisted(() => ({
  provider: true,
  activeConfig: {} as { data?: { merged: { layout_type?: string } } },
  headerSlot: null as HTMLElement | null,
  frame: {} as { onTextChanged?: (dataId: string, text: string, html?: string) => void },
  pickers: {} as Record<string, { onDiscard: () => void }>,
}))
const toast = vi.hoisted(() => ({ info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((r, x, i) => r + x + (v[i] ?? ""), ""), i18n: { locale: "en", _: (d: { id?: string; message?: string }) => d.message ?? d.id ?? "" } }),
}))
vi.mock("@lingui/core/macro", () => ({
  msg: (s: TemplateStringsArray, ...v: unknown[]) => ({ id: s.reduce((r, x, i) => r + x + (v[i] ?? ""), "") }),
}))
vi.mock("@/hooks/use-api-key", () => ({
  useApiKey: () => ({ apiKey: "", ownCredentials: {} }),
  useBookStructuredTextAvailability: () => state.provider,
  useBookAgentAvailability: () => false,
}))
vi.mock("@/hooks/use-books", () => ({ useBook: () => ({ data: undefined }) }))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: () => state.activeConfig }))
vi.mock("@/hooks/use-pages", () => ({ usePage: () => ({}) }))
vi.mock("@/hooks/use-book-tasks", () => ({ useBookTasks: () => ({ tasks: [] }), bookTasksKey: (label: string) => ["tasks", label] }))
vi.mock("@/hooks/use-page-mutations", () => ({ invalidateStoryboardDependents: vi.fn() }))
vi.mock("@/components/a11y/LiveRegionAnnouncer", () => ({ useAnnouncer: () => ({ announce: vi.fn() }) }))
vi.mock("@/lib/completion-sound", () => ({ playCompletionSound: vi.fn(), playErrorSound: vi.fn() }))
vi.mock("@/components/pipeline/pipeline-i18n", async importOriginal => ({ ...(await importOriginal<object>()), getStageLabelI18n: (stage: string) => stage, getStageRunningLabelI18n: (stage: string) => stage }))
vi.mock("../../../components/StepViewRouter", () => ({ useStepHeader: () => ({ headerSlotEl: state.headerSlot }) }))
vi.mock("@tanstack/react-router", async () => ({ ...(await vi.importActual<object>("@tanstack/react-router")), useSearch: () => ({}), useNavigate: () => vi.fn() }))
vi.mock("@/hooks/use-editable-activities", () => ({
  useActivityStructure: () => ({}), useEditableActivities: () => ({}),
  useSaveEditableActivities: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useGenerateActivityFeedback: () => ({ mutate: vi.fn(), isPending: false }),
  useConvertEditableActivity: () => ({ mutate: vi.fn(), isPending: false }),
  useSetEditableActivityPresentation: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock("./SectionEditPanel", () => ({ SectionEditPanel: (props: { versionPickerNode?: React.ReactNode }) => <>{props.versionPickerNode}</> }))
vi.mock("./style-editor", () => ({ StyleEditorPanel: () => null }))
vi.mock("./BookPreviewFrame", async () => {
  const { forwardRef, useImperativeHandle } = await import("react")
  return { BookPreviewFrame: forwardRef((props: { onTextChanged?: (dataId: string, text: string, html?: string) => void }, ref) => {
    state.frame = props
    useImperativeHandle(ref, () => ({ getIframeRect: () => new DOMRect(), getComputedTypographyStyles: () => null, getElementClasses: () => [], setElementClasses: () => "", refreshCss() {}, resetContent() {} }), [])
    return null
  }) }
})
vi.mock("@/components/pipeline/components/VersionPicker", () => ({ VersionPicker: (props: { step: string; onDiscard: () => void; onRestoringChange?: unknown }) => {
  if (props.onRestoringChange) state.pickers[props.step] = { onDiscard: props.onDiscard }
  return null
} }))
vi.mock("./AiEditHistoryDrawer", () => ({ AiEditHistoryDrawer: () => null }))
vi.mock("./EditableActivityPanel", () => ({ EditableActivityPanel: () => null }))
vi.mock("./ClassicActivityPanel", () => ({ ClassicActivityPanel: () => null }))
vi.mock("./style-editor/controls/ColorPicker", () => ({ ColorPicker: () => null }))
vi.mock("./style-editor/controls/Select", () => ({ Select: () => null }))
vi.mock("./feedback/StoryboardFeedbackOverlay", () => ({ StoryboardFeedbackOverlay: () => null, useSectionFeedbackCount: () => 0 }))
vi.mock("./feedback/use-comments-mode", () => ({ REQUEST_TTL_MS: 1000, useCommentsMode: () => ({ on: false, setOn: () => {}, request: null, open: () => {}, consume: () => {} }) }))
vi.mock("./ImageCropDialog", () => ({ ImageCropDialog: () => null, pageBoundsToCropRect: vi.fn() }))
vi.mock("./AiImageDialog", () => ({ AiImageDialog: () => null }))
vi.mock("./ReplaceFromBookDialog", () => ({ ReplaceFromBookDialog: () => null }))
vi.mock("./SegmentPreviewDialog", () => ({ SegmentPreviewDialog: () => null }))
vi.mock("./LayoutMirrorDialog", () => ({ LayoutMirrorDialog: () => null }))
vi.mock("./GenerateActivityDialog", () => ({ GenerateActivityDialog: () => null }))

const { FloatingSaveProvider } = await import("../../../components/floating-save")
const { StoryboardSectionDetail } = await import("./StoryboardSectionDetail")
const { BookRunProvider, useBookRunStatus } = await import("@/hooks/use-book-run")

class Events { readyState = 1; static CLOSED = 2; addEventListener() {} close() {} }

// ----- HTTP double: answers per route, records bodies ---------------------
type Answer = { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>
let resumeAnswers: Answer[] = []
let runAnswer: Answer = { body: { id: "run", status: "queued", label: "book", fromStage: "storyboard", toStage: "storyboard" } }
let statusBody: Record<string, unknown>
// A second book with the same page/section/versions and different retained skips.
let otherStatusBody: Record<string, unknown>
let fetchMock: ReturnType<typeof vi.fn>
const respond = async (answer: Answer) => { const { status = 200, body } = await answer; return new Response(JSON.stringify(body), { status }) }
const calls = (suffix: string) => fetchMock.mock.calls.filter(([url]) => String(url).endsWith(suffix)).map(([, init]) => JSON.parse((init as RequestInit).body as string))
const urls = (suffix: string) => fetchMock.mock.calls.map(([url]) => String(url)).filter(url => url.endsWith(suffix))
const resumeBodies = () => calls("/stages/resume-pages")
const runBodies = () => calls("/stages/run")
const deferred = () => { let resolve!: (value: { status?: number; body: unknown }) => void; const promise = new Promise<{ status?: number; body: unknown }>(r => { resolve = r }); return { promise, resolve } }

// ----- Valid, distinct server receipts -------------------------------------
const hex = (n: number) => n.toString(16).padStart(2, "0").repeat(32)
const protection = (pageId: string, pageNumber: number, classification: StoryboardPageProtection["classification"], seed: number): StoryboardPageProtection => ({
  pageId, pageNumber, exists: true, classification, renderingVersion: 2 + seed, sourceVersion: 1 + seed, treeVersion: seed, activityVersion: 0,
  sectionIds: [`${pageId}_sec001`], receipt: hex(seed * 2 + 10), contentReceipt: hex(seed * 2 + 11),
})
const idlePlan = (options: { restored: string[]; pages: StoryboardPageProtection[]; fromStage?: string; toStage?: string; layoutSwitch?: boolean; work?: string[]; manual?: StoryboardPageProtection[]; unknown?: StoryboardPageProtection[]; inputReceipt?: string; closures?: string[] }) => ResumePagesIdleResponse.parse({
  ok: true, restored: options.restored, fromStage: options.fromStage ?? "storyboard", toStage: options.toStage ?? "storyboard",
  storyboardProtection: {
    targetLayout: "reflowable", layoutSwitch: options.layoutSwitch ?? false, inputReceipt: options.inputReceipt ?? hex(1), configurationReceipt: hex(2),
    pages: options.pages, workCount: (options.work ?? []).length, workPageIds: options.work ?? [],
    workProjection: {
      work: (options.work ?? []).map(pageId => ({ pageId })), manual: options.manual ?? [], unknown: options.unknown ?? [], workCount: (options.work ?? []).length,
      replacementWork: { manual: (options.manual ?? []).map(p => ({ pageId: p.pageId })), unknown: (options.unknown ?? []).map(p => ({ pageId: p.pageId })) },
    },
    ...(options.closures ? { contextClosures: options.closures.map((pageId, i) => ({ definition: "storyboard-context-closure-v1", pageId, requestDigest: hex(80 + i), closureDigest: hex(90 + i) })) } : {}),
  },
})

function pageFixture(pageId: string, withOutput: boolean): PageDetail {
  const section = { sectionId: `${pageId}_sec001`, sectionType: "text", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [{ nodeId: "keep", role: "body_text", isPruned: false, text: "Keep me" }] }
  return {
    pageId, pageNumber: Number(pageId.slice(2)), versions: { sectioning: 1, rendering: withOutput ? 1 : 0 },
    sectioningTree: { reasoning: "fixture", sections: [section] },
    rendering: withOutput ? { sections: [{ sectionId: section.sectionId, sectionIndex: 0, sectionType: "text", reasoning: "fixture", html: `<section data-section-id="${section.sectionId}"><p data-id="keep">Keep me</p></section>` }] } : null,
  } as PageDetail
}

let client: QueryClient
let setView: (view: { bookLabel: string; pageId: string; sectionIndex: number }) => void
function Harness({ withOutput }: { withOutput: boolean }) {
  const [view, set] = useState({ bookLabel: "book", pageId: "pg001", sectionIndex: 0 })
  setView = set
  // The run context follows the caller's actual book, like the routed app.
  const run = useBookRunStatus(view.bookLabel)
  return <BookRunProvider value={run}><FloatingSaveProvider>
    <StoryboardSectionDetail bookLabel={view.bookLabel} pageId={view.pageId} sectionIndex={view.sectionIndex} page={pageFixture(view.pageId, withOutput)} />
  </FloatingSaveProvider></BookRunProvider>
}
const skips = (bookLabel = "book") => client.getQueryData<{ skippedPages: string[] }>(["books", bookLabel, "step-status"])?.skippedPages
async function mount(withOutput = false) {
  render(<QueryClientProvider client={client}><Harness withOutput={withOutput} /></QueryClientProvider>)
  await waitFor(() => expect(skips()).toEqual(["pg001", "pg002"]))
  // The mounted page button (banner for retained output, empty state otherwise).
  return pageRetryButton
}
const pageRetryButton = () => screen.getAllByRole("button", { name: "Retry this page" }).find(button => !button.closest("[role=dialog]"))!
const dialog = () => screen.getByRole("dialog")
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })

beforeEach(() => {
  i18n.load("en", {}); i18n.activate("en")
  HTMLElement.prototype.scrollTo = vi.fn()
  state.provider = true; state.activeConfig = {}; state.headerSlot = null; state.pickers = {}; state.frame = {}
  resumeAnswers = []
  runAnswer = { body: { id: "run", status: "queued", label: "book", fromStage: "storyboard", toStage: "storyboard" } }
  statusBody = {
    stages: { extract: "done", sectioning: "done", storyboard: "done" }, steps: {}, error: null, runStatus: "completed",
    runRevision: "r1", pendingDecisions: [], skippedPages: ["pg001", "pg002"],
  }
  otherStatusBody = { ...structuredClone(statusBody), runRevision: "o1", skippedPages: ["pg001", "pg003"] }
  vi.stubGlobal("EventSource", Events)
  fetchMock = vi.fn().mockImplementation(async (url: string) => {
    const path = String(url)
    if (path.endsWith("/providers")) return respond({ body: { providers: [], defaults: {} } })
    if (path.includes("/books/book/step-status")) return respond({ body: structuredClone(statusBody) })
    if (path.includes("/books/other/step-status")) return respond({ body: structuredClone(otherStatusBody) })
    if (path.endsWith("/stages/resume-pages")) return respond(resumeAnswers.shift() ?? { status: 500, body: { error: "unexpected resume" } })
    if (path.endsWith("/stages/run")) return respond(runAnswer)
    return new Promise(() => {})
  })
  vi.stubGlobal("fetch", fetchMock)
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(["books", "book", "observed-run-publications"], ["r1"])
  client.setQueryData(["books", "other", "observed-run-publications"], ["o1"])
  vi.clearAllMocks()
})
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals() })

it("current-only Retry from the retained-output banner queues the server's IDs with no dialog, and only status clears the skip", async () => {
  resumeAnswers = [{ body: idlePlan({ restored: ["pg001"], pages: [protection("pg001", 1, "ai", 1)] }) }]
  const button = await mount(true)
  fireEvent.click(button())
  await waitFor(() => expect(runBodies()).toHaveLength(1))
  expect(resumeBodies()).toEqual([{ pageIds: ["pg001"], retry: true }])
  expect(ResumePagesBody.safeParse(resumeBodies()[0]).success).toBe(true)
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(runBodies()[0]).toMatchObject({ fromStage: "storyboard", toStage: "storyboard", restorePageIds: ["pg001"] })
  expect(runBodies()[0]).not.toHaveProperty("storyboardConsent")
  // Accepted HTTP is not publication: the saved skip remains.
  expect(skips()).toContain("pg001")
  statusBody = { ...statusBody, skippedPages: ["pg002"] }
  await act(async () => { await client.invalidateQueries({ queryKey: ["books", "book", "step-status"] }) })
  await waitFor(() => expect(skips()).toEqual(["pg002"]))
})

it("ordinary missing output queues exactly the returned prerequisite range and IDs", async () => {
  resumeAnswers = [{ body: idlePlan({ restored: ["pg001"], fromStage: "sectioning", toStage: "storyboard", pages: [protection("pg001", 1, "ai", 1)], work: ["pg001"] }) }]
  const button = await mount(false)
  fireEvent.click(button())
  await waitFor(() => expect(runBodies()).toHaveLength(1))
  expect(runBodies()[0]).toMatchObject({ fromStage: "sectioning", toStage: "storyboard", restorePageIds: ["pg001"] })
  expect(skips()).toEqual(["pg001", "pg002"])
})

it("a protected page shows the existing choices unticked; Keep queues nothing, prepares nothing and keeps the skip", async () => {
  const manual = protection("pg001", 1, "manual", 1)
  resumeAnswers = [{ body: idlePlan({ restored: [], pages: [manual], manual: [manual] }) }]
  const button = await mount(false)
  fireEvent.click(button())
  await waitFor(() => expect(dialog()).toBeTruthy())
  const box = within(dialog()).getByRole("checkbox", { name: "Also regenerate pages edited manually" }) as HTMLInputElement
  expect(box.checked).toBe(false)
  expect(within(dialog()).queryByRole("checkbox", { name: "Also regenerate pages made before edits were tracked" })).toBeNull()
  fireEvent.click(within(dialog()).getByRole("button", { name: "Retry this page" }))
  await settle()
  expect(resumeBodies()).toHaveLength(1)
  expect(runBodies()).toHaveLength(0)
  expect(skips()).toEqual(["pg001", "pg002"])
})

it.each([
  ["manual", "Also regenerate pages edited manually"],
  ["unknown", "Also regenerate pages made before edits were tracked"],
] as const)("selected %s replacement sends the original snapshot consent, appends only its closures and queues the prepared scope", async (group, label) => {
  const page = protection("pg001", 1, group, 1)
  const plan = idlePlan({ restored: [], pages: [page], [group]: [page] })
  // The preparation answers with newer receipts and a neighbor's closure: never adopted.
  const prepared = idlePlan({ restored: ["pg001"], pages: [protection("pg001", 1, group, 4)], [group]: [protection("pg001", 1, group, 4)], inputReceipt: hex(7), closures: ["pg001", "pg002"] })
  resumeAnswers = [{ body: plan }, { body: prepared }]
  const button = await mount(false)
  fireEvent.click(button())
  await waitFor(() => expect(dialog()).toBeTruthy())
  const box = within(dialog()).getByRole("checkbox", { name: label }) as HTMLInputElement
  expect(box.checked).toBe(false)
  fireEvent.click(box)
  fireEvent.click(within(dialog()).getByRole("button", { name: "Retry this page" }))
  await waitFor(() => expect(runBodies()).toHaveLength(1))
  const original = { action: "stage", inputReceipt: hex(1), configurationReceipt: hex(2), pages: [page], sectionIds: [] }
  expect(resumeBodies()).toEqual([{ pageIds: ["pg001"], retry: true }, { pageIds: ["pg001"], retry: true, storyboardConsent: original }])
  expect(runBodies()[0]).toMatchObject({ fromStage: "storyboard", toStage: "storyboard", restorePageIds: ["pg001"] })
  expect(runBodies()[0].storyboardConsent).toEqual({ ...original, contextClosures: [prepared.storyboardProtection.contextClosures![0]] })
  // The saved neighbor pg002 is outside the server projection and never enters scope.
  expect(JSON.stringify(runBodies()[0])).not.toContain("pg002")
  expect(skips()).toEqual(["pg001", "pg002"])
})

it("a layout switch always confirms and consents to the complete window, even when every page is AI", async () => {
  const pages = [protection("pg001", 1, "ai", 1), protection("pg002", 2, "ai", 2), protection("pg003", 3, "ai", 3)]
  resumeAnswers = [
    { body: idlePlan({ restored: ["pg001", "pg002", "pg003"], pages, layoutSwitch: true, work: ["pg001", "pg002", "pg003"] }) },
    { body: idlePlan({ restored: ["pg001", "pg002", "pg003"], pages, layoutSwitch: true, work: ["pg001", "pg002", "pg003"], closures: ["pg003"] }) },
  ]
  const button = await mount(false)
  fireEvent.click(button())
  await waitFor(() => expect(dialog()).toBeTruthy())
  expect(within(dialog()).getByText(/Switching layout rebuilds every page/)).toBeTruthy()
  fireEvent.click(within(dialog()).getByRole("button", { name: "Retry this page" }))
  await waitFor(() => expect(runBodies()).toHaveLength(1))
  expect(resumeBodies()[1].storyboardConsent).toEqual({ action: "layout-switch", inputReceipt: hex(1), configurationReceipt: hex(2), pages, sectionIds: [] })
  expect(runBodies()[0].restorePageIds).toEqual(["pg001", "pg002", "pg003"])
  expect(runBodies()[0].storyboardConsent.pages).toEqual(pages)
})

it("Cancel queues nothing and sends no preparation", async () => {
  const manual = protection("pg001", 1, "manual", 1)
  resumeAnswers = [{ body: idlePlan({ restored: [], pages: [manual], manual: [manual] }) }]
  const button = await mount(false)
  fireEvent.click(button())
  await waitFor(() => expect(dialog()).toBeTruthy())
  fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }))
  await settle()
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(resumeBodies()).toHaveLength(1)
  expect(runBodies()).toHaveLength(0)
})

it("a refused preparation shows the mapped error and queues nothing", async () => {
  const manual = protection("pg001", 1, "manual", 1)
  resumeAnswers = [{ body: idlePlan({ restored: [], pages: [manual], manual: [manual] }) }, { status: 409, body: { error: "Storyboard inputs changed. Review again." } }]
  const button = await mount(false)
  fireEvent.click(button())
  await waitFor(() => expect(dialog()).toBeTruthy())
  fireEvent.click(within(dialog()).getByRole("checkbox", { name: "Also regenerate pages edited manually" }))
  fireEvent.click(within(dialog()).getByRole("button", { name: "Retry this page" }))
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Storyboard inputs changed. Review again."))
  expect(runBodies()).toHaveLength(0)
  expect(skips()).toEqual(["pg001", "pg002"])
})

it("a refused queue reports through the existing run toast and keeps the saved skips", async () => {
  resumeAnswers = [{ body: idlePlan({ restored: ["pg001"], pages: [protection("pg001", 1, "ai", 1)] }) }]
  runAnswer = { status: 409, body: { error: "A run is already active" } }
  const button = await mount(false)
  fireEvent.click(button())
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(runBodies()).toHaveLength(1)
  await settle()
  expect(skips()).toEqual(["pg001", "pg002"])
})

it("a reflowable plan without a structured-text provider refuses; the configured fixed layout may Retry without one", async () => {
  state.provider = false
  resumeAnswers = [{ body: idlePlan({ restored: ["pg001"], pages: [protection("pg001", 1, "ai", 1)] }) }]
  const button = await mount(false)
  expect(button().hasAttribute("disabled")).toBe(true)
  cleanup()
  state.activeConfig = { data: { merged: { layout_type: "fixed" } } }
  const fixedPlan = idlePlan({ restored: ["pg001"], pages: [protection("pg001", 1, "ai", 1)] })
  fixedPlan.storyboardProtection.targetLayout = "fixed"
  resumeAnswers = [{ body: fixedPlan }]
  const fixedButton = await mount(false)
  fireEvent.click(fixedButton())
  await waitFor(() => expect(runBodies()).toHaveLength(1))
  cleanup()
  // A config that claims fixed but a server plan that is reflowable still refuses.
  resumeAnswers = [{ body: idlePlan({ restored: ["pg001"], pages: [protection("pg001", 1, "ai", 1)] }) }]
  const conservative = await mount(false)
  fireEvent.click(conservative())
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Add this provider's API key"))
  expect(runBodies()).toHaveLength(1)
})

it.each(["page A to B to A", "section A to B to A", "draft edit then discard"] as const)("an older Retry result after %s never queues or shows its error", async kind => {
  const gate = deferred()
  resumeAnswers = [gate.promise]
  if (kind === "draft edit then discard") state.headerSlot = document.body
  const button = await mount(kind === "draft edit then discard")
  fireEvent.click(button())
  await waitFor(() => expect(resumeBodies()).toHaveLength(1))
  if (kind !== "draft edit then discard") {
    // B is committed in its own render before returning to A.
    act(() => setView(kind === "page A to B to A" ? { bookLabel: "book", pageId: "pg002", sectionIndex: 0 } : { bookLabel: "book", pageId: "pg001", sectionIndex: 1 }))
    act(() => setView({ bookLabel: "book", pageId: "pg001", sectionIndex: 0 }))
  }
  await act(async () => {
    if (kind === "draft edit then discard") {
      state.frame.onTextChanged?.("keep", "Edited", '<section data-section-id="pg001_sec001"><p data-id="keep">Edited</p></section>')
      await new Promise(resolve => setTimeout(resolve, 450))
    }
  })
  if (kind === "draft edit then discard") act(() => state.pickers["web-rendering"].onDiscard())
  await act(async () => { gate.resolve({ body: idlePlan({ restored: ["pg001"], pages: [protection("pg001", 1, "ai", 1)] }) }) })
  await settle()
  expect(runBodies()).toHaveLength(0)
  expect(screen.queryByRole("alert")).toBeNull()
  expect(skips()).toEqual(["pg001", "pg002"])
})

const toBook = async (bookLabel: string, retained: string[]) => {
  // Each book is committed in its own render; the button is that book's own.
  act(() => setView({ bookLabel, pageId: "pg001", sectionIndex: 0 }))
  await waitFor(() => expect(skips(bookLabel)).toEqual(retained))
  await waitFor(() => expect(pageRetryButton().hasAttribute("disabled")).toBe(false))
}

it("cross-book A to B to A: book A's held successful plan never queues, notifies or clears a skip in either book", async () => {
  const gate = deferred()
  resumeAnswers = [gate.promise]
  const button = await mount(false)
  fireEvent.click(button())
  await waitFor(() => expect(urls("/stages/resume-pages")).toEqual(["/api/books/book/stages/resume-pages"]))
  await toBook("other", ["pg001", "pg003"])
  await toBook("book", ["pg001", "pg002"])
  await act(async () => { gate.resolve({ body: idlePlan({ restored: ["pg001"], pages: [protection("pg001", 1, "ai", 1)] }) }) })
  await settle()
  expect(urls("/stages/run")).toEqual([])
  expect(screen.queryByRole("alert")).toBeNull()
  expect(toast.error).not.toHaveBeenCalled()
  expect(skips("book")).toEqual(["pg001", "pg002"])
  expect(skips("other")).toEqual(["pg001", "pg003"])
})

it("cross-book: book A's late refusal never shows on book B, and a fresh book B Retry queues only book B's server scope", async () => {
  const gate = deferred()
  resumeAnswers = [gate.promise]
  const button = await mount(false)
  fireEvent.click(button())
  await waitFor(() => expect(urls("/stages/resume-pages")).toEqual(["/api/books/book/stages/resume-pages"]))
  await toBook("other", ["pg001", "pg003"])
  await act(async () => { gate.resolve({ status: 409, body: { error: "Book A refused this Retry" } }) })
  await settle()
  expect(screen.queryByRole("alert")).toBeNull()
  expect(urls("/stages/run")).toEqual([])
  // A deliberate Retry on the current book B.
  resumeAnswers = [{ body: idlePlan({ restored: ["pg001"], fromStage: "sectioning", toStage: "storyboard", pages: [protection("pg001", 1, "ai", 1)], work: ["pg001"] }) }]
  fireEvent.click(pageRetryButton())
  await waitFor(() => expect(urls("/stages/run")).toEqual(["/api/books/other/stages/run"]))
  expect(urls("/stages/resume-pages")).toEqual(["/api/books/book/stages/resume-pages", "/api/books/other/stages/resume-pages"])
  expect(resumeBodies()).toEqual([{ pageIds: ["pg001"], retry: true }, { pageIds: ["pg001"], retry: true }])
  expect(runBodies()).toHaveLength(1)
  expect(runBodies()[0]).toMatchObject({ fromStage: "sectioning", toStage: "storyboard", restorePageIds: ["pg001"] })
  expect(JSON.stringify(runBodies()[0])).not.toContain("pg003")
  expect(screen.queryByRole("alert")).toBeNull()
  // Accepted HTTP is not publication: both books keep their saved skips.
  await settle()
  expect(skips("other")).toEqual(["pg001", "pg003"])
  expect(skips("book")).toEqual(["pg001", "pg002"])
})

// ----- WIRE-10: a confirmed replacement whose Sectioning is a prerequisite ----
// The prerequisite is the existing book-wide missing-Sectioning fill; restore
// IDs do not scope it. One paragraph for any number of returned pages.
const BOOKWIDE_PREREQUISITE = "Sectioning must run before Retry can continue. It will fill in Sectioning for every page in this book that still lacks it. This step will not replace saved Storyboard content or clear saved skipped-page status. After Sectioning finishes, choose Retry again to review the updated pages and confirm any replacement."
const prerequisiteFixture = () => {
  const manual = protection("pg001", 1, "manual", 1)
  const plan = idlePlan({ restored: [], pages: [manual], manual: [manual] })
  // The server keeps the original receipts and selected IDs, and honestly
  // returns only the Sectioning range for the confirmed scope.
  const prepared = idlePlan({ restored: ["pg001"], fromStage: "sectioning", toStage: "sectioning", pages: [manual], manual: [manual], closures: ["pg001"] })
  return { manual, plan, prepared }
}
const chooseReplacement = async (button: () => HTMLElement) => {
  fireEvent.click(button())
  await waitFor(() => expect(dialog()).toBeTruthy())
  const box = within(dialog()).getByRole("checkbox", { name: "Also regenerate pages edited manually" }) as HTMLInputElement
  expect(box.checked).toBe(false)
  fireEvent.click(box)
  fireEvent.click(within(dialog()).getByRole("button", { name: "Retry this page" }))
}
const prerequisiteDialog = async () => {
  await waitFor(() => expect(within(dialog()).getByText("Re-run sectioning?")).toBeTruthy())
  return dialog()
}

it("a confirmed replacement that needs Sectioning asks a second, Sectioning-only acknowledgment and queues only that range without consent", async () => {
  const { manual, plan, prepared } = prerequisiteFixture()
  resumeAnswers = [{ body: plan }, { body: prepared }]
  const button = await mount(false)
  await chooseReplacement(button)
  const second = await prerequisiteDialog()
  // Book-wide fill, saved Storyboard and skips protected, a fresh Retry needed — before any acknowledgment.
  expect(within(second).getByText(BOOKWIDE_PREREQUISITE)).toBeTruthy()
  expect(within(second).queryByText(/this page can be retried/)).toBeNull()
  expect(within(second).queryByRole("checkbox")).toBeNull()
  expect(within(second).queryByText(/Also regenerate/)).toBeNull()
  // The replacement confirmation is not the prerequisite acknowledgment.
  await settle()
  expect(urls("/stages/run")).toEqual([])
  expect(resumeBodies()[1].storyboardConsent).toEqual({ action: "stage", inputReceipt: hex(1), configurationReceipt: hex(2), pages: [manual], sectionIds: [] })
  fireEvent.click(within(second).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(urls("/stages/run")).toEqual(["/api/books/book/stages/run"]))
  expect(runBodies()[0]).toMatchObject({ fromStage: "sectioning", toStage: "sectioning", restorePageIds: ["pg001"] })
  expect(runBodies()[0]).not.toHaveProperty("storyboardConsent")
  expect(skips()).toEqual(["pg001", "pg002"])
  // A completed Sectioning status never continues into Storyboard by itself.
  statusBody = { ...statusBody, stages: { ...(statusBody.stages as object), sectioning: "done" }, runRevision: "r2" }
  await act(async () => { await client.invalidateQueries({ queryKey: ["books", "book", "step-status"] }) })
  await settle()
  expect(runBodies()).toHaveLength(1)
  expect(resumeBodies()).toHaveLength(2)
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(skips()).toEqual(["pg001", "pg002"])
})

it("Cancel on the Sectioning acknowledgment queues nothing and clears nothing", async () => {
  const { plan, prepared } = prerequisiteFixture()
  resumeAnswers = [{ body: plan }, { body: prepared }]
  const button = await mount(false)
  await chooseReplacement(button)
  const second = await prerequisiteDialog()
  fireEvent.click(within(second).getByRole("button", { name: "Cancel" }))
  await settle()
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(urls("/stages/run")).toEqual([])
  expect(skips()).toEqual(["pg001", "pg002"])
})

it.each(["page A to B to A", "book A to B to A", "draft edit then discard"] as const)("an open Sectioning acknowledgment after %s queues nothing", async kind => {
  const { plan, prepared } = prerequisiteFixture()
  resumeAnswers = [{ body: plan }, { body: prepared }]
  if (kind === "draft edit then discard") state.headerSlot = document.body
  const button = await mount(kind === "draft edit then discard")
  await chooseReplacement(button)
  await prerequisiteDialog()
  if (kind === "page A to B to A") {
    act(() => setView({ bookLabel: "book", pageId: "pg002", sectionIndex: 0 }))
    act(() => setView({ bookLabel: "book", pageId: "pg001", sectionIndex: 0 }))
  }
  if (kind === "book A to B to A") {
    act(() => setView({ bookLabel: "other", pageId: "pg001", sectionIndex: 0 }))
    act(() => setView({ bookLabel: "book", pageId: "pg001", sectionIndex: 0 }))
  }
  if (kind === "draft edit then discard") {
    await act(async () => {
      state.frame.onTextChanged?.("keep", "Edited", '<section data-section-id="pg001_sec001"><p data-id="keep">Edited</p></section>')
      await new Promise(resolve => setTimeout(resolve, 450))
    })
    act(() => state.pickers["web-rendering"].onDiscard())
    // A still-open stale acknowledgment must not become authority.
    const stale = screen.queryByRole("button", { name: "Re-run" })
    if (stale) fireEvent.click(stale)
  }
  await settle()
  expect(urls("/stages/run")).toEqual([])
  expect(screen.queryByRole("alert")).toBeNull()
  expect(skips()).toEqual(["pg001", "pg002"])
})

it("the Sectioning acknowledgment rechecks the current text provider and refuses without one", async () => {
  const { plan, prepared } = prerequisiteFixture()
  resumeAnswers = [{ body: plan }, { body: prepared }]
  const button = await mount(false)
  await chooseReplacement(button)
  const second = await prerequisiteDialog()
  // The provider becomes unavailable after the dialog opened.
  state.provider = false
  act(() => setView({ bookLabel: "book", pageId: "pg001", sectionIndex: 0 }))
  fireEvent.click(within(second).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Add this provider's API key"))
  expect(urls("/stages/run")).toEqual([])
  expect(skips()).toEqual(["pg001", "pg002"])
})

it("after the prerequisite the old receipt is refused without fallback; only a fresh Retry with a new unticked choice starts Storyboard", async () => {
  const { manual, plan } = prerequisiteFixture()
  // Sectioning has since committed: the original consent is stale.
  resumeAnswers = [{ body: plan }, { status: 409, body: { error: "Storyboard inputs changed. Review again." } }]
  const button = await mount(false)
  await chooseReplacement(button)
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Storyboard inputs changed. Review again."))
  await settle()
  expect(urls("/stages/run")).toEqual([])
  expect(resumeBodies()).toHaveLength(2)
  // A deliberate fresh Retry reads new facts and a new receipt.
  const fresh = protection("pg001", 1, "manual", 5)
  const freshPlan = idlePlan({ restored: [], pages: [fresh], manual: [fresh], inputReceipt: hex(5) })
  const freshPrepared = idlePlan({ restored: ["pg001"], pages: [fresh], manual: [fresh], inputReceipt: hex(5), closures: ["pg001", "pg002"] })
  resumeAnswers = [{ body: freshPlan }, { body: freshPrepared }]
  await chooseReplacement(button)
  await waitFor(() => expect(urls("/stages/run")).toEqual(["/api/books/book/stages/run"]))
  const freshConsent = { action: "stage", inputReceipt: hex(5), configurationReceipt: hex(2), pages: [fresh], sectionIds: [] }
  expect(resumeBodies()[3].storyboardConsent).toEqual(freshConsent)
  expect(resumeBodies()[3].storyboardConsent).not.toEqual(resumeBodies()[1].storyboardConsent)
  expect(runBodies()[0]).toMatchObject({ fromStage: "storyboard", toStage: "storyboard", restorePageIds: ["pg001"] })
  expect(runBodies()[0].storyboardConsent).toEqual({ ...freshConsent, contextClosures: [freshPrepared.storyboardProtection.contextClosures![0]] })
  expect(JSON.stringify(runBodies()[0])).not.toContain(manual.receipt)
  expect(skips()).toEqual(["pg001", "pg002"])
})

it("a full-window layout switch that needs Sectioning shows the same book-wide acknowledgment and queues the whole returned window without consent", async () => {
  const pages = [protection("pg001", 1, "ai", 1), protection("pg002", 2, "ai", 2), protection("pg003", 3, "ai", 3)]
  const ids = ["pg001", "pg002", "pg003"]
  resumeAnswers = [
    { body: idlePlan({ restored: ids, pages, layoutSwitch: true, work: ids }) },
    { body: idlePlan({ restored: ids, fromStage: "sectioning", toStage: "sectioning", pages, layoutSwitch: true, work: ids }) },
  ]
  const button = await mount(false)
  fireEvent.click(button())
  await waitFor(() => expect(within(dialog()).getByText(/Switching layout rebuilds every page/)).toBeTruthy())
  fireEvent.click(within(dialog()).getByRole("button", { name: "Retry this page" }))
  const second = await prerequisiteDialog()
  expect(within(second).getByText(BOOKWIDE_PREREQUISITE)).toBeTruthy()
  // No page-count promise: Sectioning is not scoped by the returned IDs.
  expect(within(second).queryByText(/3 pages/)).toBeNull()
  await settle()
  expect(urls("/stages/run")).toEqual([])
  expect(resumeBodies()[1].storyboardConsent.pages).toEqual(pages)
  fireEvent.click(within(second).getByRole("button", { name: "Re-run" }))
  await waitFor(() => expect(runBodies()).toHaveLength(1))
  expect(runBodies()[0]).toMatchObject({ fromStage: "sectioning", toStage: "sectioning", restorePageIds: ids })
  expect(runBodies()[0]).not.toHaveProperty("storyboardConsent")
})
