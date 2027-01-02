// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

const state = vi.hoisted(() => ({ queue: vi.fn(), stage: "idle" }))
const interpolate = (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, i) => text + part + (values[i] ?? ""), "")
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>, useLingui: () => ({ t: interpolate }) }))
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }))
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ queueRun: state.queue, stageState: () => state.stage }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "test-only" }), useBookStructuredTextAvailability: () => true }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: [{ pageId: "pg003", pageNumber: 3, sectionCount: 1 }], isLoading: false }) }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (s: string) => s }))
vi.mock("@/api/client", () => ({ api: { getStepStatus: vi.fn() } }))
vi.mock("@/hooks/use-downstream-with-output", () => ({ useDownstreamWithOutput: () => ["translate"] }))

const { api } = await import("@/api/client")
const { ProtectedRunConsentProvider, useConsentedQueueRun } = await import("./ProtectedRunConsent")
const { useStageRun } = await import("./useStageRun")
const { useRerunConfirm } = await import("./useRerunConfirm")

const SECTIONING_WORK = { node: "page-sectioning", itemId: "pg003", version: 9, sectioningInputSignature: "a".repeat(64), pageNumber: 3 }
const TOC_WORK = { node: "toc-generation", itemId: "book", version: 4 }

function RunButton({ fromStage, toStage, save }: { fromStage: string; toStage: string; save?: () => Promise<void> }) {
  const queueRun = useConsentedQueueRun()
  return <button type="button" onClick={() => void queueRun({ fromStage, toStage, apiKey: "test-only" }, save)}>start {fromStage}→{toStage}</button>
}

/** The real stage hook every new-UI re-run and dock run uses. */
function StageRunButton({ slug }: { slug: string }) {
  const { run } = useStageRun("book", slug)
  return <button type="button" onClick={run}>stage {slug}</button>
}

/** Our "Re-run?" step (useRerunConfirm) in front of a real stage run, as every new-UI re-run button has it. */
function RerunButton({ slug }: { slug: string }) {
  const stage = useStageRun("book", slug)
  const confirm = useRerunConfirm(slug, {
    hasRun: true, isRunning: false, isCancelling: false, canRun: true, disabledReason: null,
    downstreamToReset: ["translate"], warning: null, run: stage.run, cancel: () => {},
  })
  return <><button type="button" onClick={confirm.request}>rerun {slug}</button>{confirm.dialogs}</>
}

let client: QueryClient
const inProvider = (node: React.ReactNode) =>
  render(<QueryClientProvider client={client}><ProtectedRunConsentProvider label="book">{node}</ProtectedRunConsentProvider></QueryClientProvider>)

beforeEach(() => {
  vi.clearAllMocks()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.mocked(api.getStepStatus).mockResolvedValue({ protectedWork: [SECTIONING_WORK, TOC_WORK] } as never)
})
afterEach(() => {
  cleanup()
  client.clear()
})

describe("ProtectedRunConsentProvider", () => {
  it("asks before a Sectioning run replaces manual pages, and Cancel starts nothing", async () => {
    inProvider(<RunButton fromStage="sectioning" toStage="sectioning" />)
    fireEvent.click(screen.getByRole("button", { name: "start sectioning→sectioning" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent).toContain("Page 3 (pg003): Sectioning v9")
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(state.queue).not.toHaveBeenCalled()
  })

  it("sends the frozen versions only when replacement is chosen", async () => {
    inProvider(<RunButton fromStage="sectioning" toStage="sectioning" />)
    fireEvent.click(screen.getByRole("button", { name: "start sectioning→sectioning" }))
    fireEvent.click(await screen.findByRole("checkbox"))
    fireEvent.click(screen.getByRole("button", { name: "Re-run" }))
    const { pageNumber: _pageNumber, ...frozen } = SECTIONING_WORK
    await waitFor(() =>
      expect(state.queue).toHaveBeenCalledExactlyOnceWith({ fromStage: "sectioning", toStage: "sectioning", apiKey: "test-only", replaceManual: true, protectedReplacements: [frozen] }),
    )
  })

  it("keeps manual pages when the run is confirmed without replacement", async () => {
    inProvider(<RunButton fromStage="sectioning" toStage="sectioning" />)
    fireEvent.click(screen.getByRole("button", { name: "start sectioning→sectioning" }))
    await screen.findByRole("checkbox")
    fireEvent.click(screen.getByRole("button", { name: "Re-run" }))
    await waitFor(() => expect(state.queue).toHaveBeenCalledWith(expect.objectContaining({ replaceManual: false, protectedReplacements: [] })))
  })

  it("asks for the table of contents through the real stage hook", async () => {
    inProvider(<StageRunButton slug="toc" />)
    fireEvent.click(screen.getByRole("button", { name: "stage toc" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent).toContain("manually edited or legacy table of contents")
    expect(state.queue).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Re-run" }))
    await waitFor(() =>
      expect(state.queue).toHaveBeenCalledExactlyOnceWith({ fromStage: "toc", toStage: "toc", apiKey: "test-only", replaceManual: true, protectedReplacements: [TOC_WORK] }),
    )
  })

  it("asks for Sectioning when a run starts upstream of it (Extract → Storyboard)", async () => {
    inProvider(<RunButton fromStage="extract" toStage="storyboard" />)
    fireEvent.click(screen.getByRole("button", { name: "start extract→storyboard" }))
    expect((await screen.findByRole("dialog")).textContent).toContain("Saved pages:")
    expect(state.queue).not.toHaveBeenCalled()
  })

  it("asks once for each protected stage a wide run goes through, and sends both consents", async () => {
    inProvider(<RunButton fromStage="extract" toStage="speech" />)
    fireEvent.click(screen.getByRole("button", { name: "start extract→speech" }))
    expect((await screen.findByRole("dialog")).textContent).toContain("Saved pages:")
    fireEvent.click(screen.getByRole("button", { name: "Re-run" }))
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("table of contents"))
    expect(state.queue).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Re-run" }))
    await waitFor(() => expect(state.queue).toHaveBeenCalledWith(expect.objectContaining({ fromStage: "extract", toStage: "speech", replaceManual: true, protectedReplacements: [TOC_WORK] })))
  })

  it("starts a protected run without a dialog when nothing manual is saved", async () => {
    vi.mocked(api.getStepStatus).mockResolvedValue({ protectedWork: [] } as never)
    inProvider(<StageRunButton slug="sectioning" />)
    fireEvent.click(screen.getByRole("button", { name: "stage sectioning" }))
    await waitFor(() => expect(state.queue).toHaveBeenCalledExactlyOnceWith({ fromStage: "sectioning", toStage: "sectioning", apiKey: "test-only", replaceManual: false, protectedReplacements: [] }))
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("starts a run that touches no protected stage straight away", async () => {
    inProvider(<StageRunButton slug="captions" />)
    fireEvent.click(screen.getByRole("button", { name: "stage captions" }))
    expect(state.queue).toHaveBeenCalledExactlyOnceWith({ fromStage: "captions", toStage: "captions", apiKey: "test-only" })
  })

  it("keeps the storyboard pages edited by hand unless they are ticked, and sends which ones were", async () => {
    const receipt = "a".repeat(64)
    const pageOf = (pageNumber: number, classification: string) => ({ pageId: `pg00${pageNumber}`, pageNumber, exists: true, classification, sectionIds: [], renderingVersion: 2 })
    const snapshot = { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: receipt, configurationReceipt: receipt, pages: [pageOf(1, "ai"), pageOf(2, "manual")], workCount: 1 }
    vi.mocked(api.getStepStatus).mockResolvedValue({ protectedWork: [], storyboardProtection: snapshot } as never)
    api.prepareStoryboardContext = vi.fn(async () => ({ ...snapshot, contextClosures: [] })) as never
    inProvider(<RerunButton slug="storyboard" />)
    fireEvent.click(screen.getByRole("button", { name: "rerun storyboard" }))
    expect((await screen.findByRole("dialog")).textContent).toContain("Pages edited manually")
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: "Re-run" }))
    await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(1))
    expect(state.queue.mock.calls[0][0]).not.toHaveProperty("storyboardConsent")

    fireEvent.click(screen.getByRole("button", { name: "rerun storyboard" }))
    fireEvent.click(await screen.findByRole("checkbox"))
    fireEvent.click(screen.getByRole("button", { name: "Re-run" }))
    await waitFor(() => expect(state.queue).toHaveBeenCalledTimes(2))
    expect(state.queue.mock.calls[1][0]).toMatchObject({ fromStage: "storyboard", storyboardConsent: { action: "stage", pages: [{ pageId: "pg002" }] } })
  })

  it("starts nothing when the saved work can't be read", async () => {
    vi.mocked(api.getStepStatus).mockRejectedValue(new Error("HISTORY_REPAIR_REQUIRED"))
    inProvider(<RunButton fromStage="toc" toStage="toc" />)
    fireEvent.click(screen.getByRole("button", { name: "start toc→toc" }))
    const { toast } = await import("sonner")
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(state.queue).not.toHaveBeenCalled()
  })
})

describe("one re-run dialog (user, 21 Dec: develop's when there is manual work)", () => {
  it("shows only develop's consent, with what needs attention, when manual work is at stake", async () => {
    inProvider(<RerunButton slug="toc" />)
    fireEvent.click(screen.getByRole("button", { name: "rerun toc" }))
    const dialog = await screen.findByRole("dialog")
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    expect(dialog.textContent).toContain("manually edited or legacy table of contents")
    expect(dialog.textContent).toContain("translate")
    fireEvent.click(screen.getByRole("button", { name: "Re-run" }))
    await waitFor(() => expect(state.queue).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ fromStage: "toc", replaceManual: true })))
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("shows only our dialog when nothing manual is saved", async () => {
    vi.mocked(api.getStepStatus).mockResolvedValue({ protectedWork: [] } as never)
    inProvider(<RerunButton slug="toc" />)
    fireEvent.click(screen.getByRole("button", { name: "rerun toc" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent).not.toContain("manually edited")
    fireEvent.click(screen.getByRole("button", { name: "Re-run" }))
    await waitFor(() => expect(state.queue).toHaveBeenCalledExactlyOnceWith({ fromStage: "toc", toStage: "toc", apiKey: "test-only", replaceManual: false, protectedReplacements: [] }))
    expect(screen.queryByRole("dialog")).toBeNull()
  })
})

describe("a run that saves settings first (Settings, Save & Re-run)", () => {
  it("saves once the run is agreed to, before it starts, and Cancel saves nothing", async () => {
    const order: string[] = []
    const save = vi.fn(async () => { order.push("save") })
    state.queue.mockImplementation(() => { order.push("run") })
    inProvider(<RunButton fromStage="toc" toStage="toc" save={save} />)
    const start = screen.getByRole("button", { name: "start toc→toc" })
    fireEvent.click(start)
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(save).not.toHaveBeenCalled()

    fireEvent.click(start)
    fireEvent.click(await screen.findByRole("button", { name: "Re-run" }))
    await waitFor(() => expect(order).toEqual(["save", "run"]))
  })
})

describe("useConsentedQueueRun outside the provider", () => {
  it("refuses a protected run instead of starting it unasked", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    render(<QueryClientProvider client={client}><RunButton fromStage="sectioning" toStage="storyboard" /></QueryClientProvider>)
    fireEvent.click(screen.getByRole("button", { name: "start sectioning→storyboard" }))
    await Promise.resolve()
    expect(state.queue).not.toHaveBeenCalled()
    error.mockRestore()
  })
})
