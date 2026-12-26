// @vitest-environment jsdom
import React, { type ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { PIPELINE } from "@adt/types"

vi.mock("@/api/client", () => ({ BASE_URL: "", api: { getStepStatus: vi.fn(), runStages: vi.fn(async () => ({})), resumePages: vi.fn() } }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("./use-api-key", () => ({ useApiKey: () => ({ ownCredentials: {} }) }))
vi.mock("./use-books", () => ({ useBook: () => ({ data: undefined }) }))
vi.mock("./use-page-mutations", () => ({ invalidateStoryboardDependents: vi.fn() }))
vi.mock("@/components/a11y/LiveRegionAnnouncer", () => ({ useAnnouncer: () => ({ announce: vi.fn() }) }))
vi.mock("@/lib/completion-sound", () => ({ playCompletionSound: vi.fn(), playErrorSound: vi.fn() }))
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn() } }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }))
vi.mock("@lingui/core", () => ({ i18n: { _: () => "event" } }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (stage: string) => stage, getStageRunningLabelI18n: (stage: string) => stage }))
const { useBookRunStatus } = await import("./use-book-run")
const { api } = await import("@/api/client")

class Events {
  static current: Events
  static CLOSED = 2
  readyState = 1
  listeners = new Map<string, Array<(event: MessageEvent) => void>>()
  constructor() { Events.current = this }
  close() { this.listeners.clear() }
  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })

const statusKey = ["books", "book", "step-status"]
/** An active Storyboard run with two saved (durable) skips. */
const activeStoryboard = (skippedPages: string[]) => ({
  stages: { ...Object.fromEntries(PIPELINE.map(stage => [stage.name, "idle"])), extract: "done", sectioning: "done", storyboard: "running" },
  steps: Object.fromEntries(PIPELINE.flatMap(stage => stage.steps.map(step => [step.name, "idle"]))),
  error: null, stepErrors: {}, stepMessages: null,
  runStatus: "running" as const, runRevision: "before", pendingDecisions: [], skippedPages,
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function setup() {
  vi.stubGlobal("EventSource", Events)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  vi.mocked(api.getStepStatus).mockResolvedValue(activeStoryboard(["pg001", "pg002"]) as never)
  client.setQueryData(statusKey, activeStoryboard(["pg001", "pg002"]))
  client.setQueryData(["books", "book", "observed-run-publications"], ["before"])
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const hook = renderHook(() => useBookRunStatus("book"), { wrapper })
  return { client, hook, close: () => { hook.unmount(); client.clear() } }
}
const cachedSkips = (client: QueryClient) => client.getQueryData<{ skippedPages?: string[] }>(statusKey)?.skippedPages

it("Retry during an active run keeps both saved skips until the server publishes the change", async () => {
  const { client, hook, close } = setup()
  const resume = deferred<{ ok: true }>()
  vi.mocked(api.resumePages).mockReturnValueOnce(resume.promise as never)
  try {
    // Freeze the loaded state before Retry.
    expect([...hook.result.current.skippedPageIds]).toEqual(["pg001", "pg002"])
    expect(cachedSkips(client)).toEqual(["pg001", "pg002"])

    act(() => hook.result.current.resumePages(["pg001"]))
    expect(api.resumePages).toHaveBeenCalledExactlyOnceWith("book", ["pg001"])

    // While the request is pending, no durable skip is cleared optimistically.
    expect(cachedSkips(client)).toEqual(["pg001", "pg002"])
    expect([...hook.result.current.skippedPageIds]).toEqual(["pg001", "pg002"])

    // The active run accepts the Retry under its original admission: no new queue.
    await act(async () => { resume.resolve({ ok: true }); await resume.promise })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(api.runStages).not.toHaveBeenCalled()
    expect(cachedSkips(client)).toEqual(["pg001", "pg002"])
    expect([...hook.result.current.skippedPageIds]).toEqual(["pg001", "pg002"])

    // Authoritative publication removes only the retried page; the sibling stays skipped.
    vi.mocked(api.getStepStatus).mockResolvedValue({ ...activeStoryboard(["pg002"]), runRevision: "after" } as never)
    await act(async () => { await client.invalidateQueries({ queryKey: statusKey }) })
    await waitFor(() => expect([...hook.result.current.skippedPageIds]).toEqual(["pg002"]))
    expect(cachedSkips(client)).toEqual(["pg002"])
    expect(api.runStages).not.toHaveBeenCalled()
  } finally { close() }
})

it("a refused Retry during an active run keeps both saved skips and queues nothing", async () => {
  const { client, hook, close } = setup()
  const resume = deferred<{ ok: true }>()
  vi.mocked(api.resumePages).mockReturnValueOnce(resume.promise as never)
  try {
    act(() => hook.result.current.resumePages(["pg001"]))
    expect(cachedSkips(client)).toEqual(["pg001", "pg002"])
    expect([...hook.result.current.skippedPageIds]).toEqual(["pg001", "pg002"])

    await act(async () => { resume.reject(new Error("Pages can be retried once the current run ends")); await resume.promise.catch(() => {}) })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(api.runStages).not.toHaveBeenCalled()
    expect(cachedSkips(client)).toEqual(["pg001", "pg002"])
    expect([...hook.result.current.skippedPageIds]).toEqual(["pg001", "pg002"])
  } finally { close() }
})

it("a plain Resume that reaches an idle book never queues a fresh run or clears skips", async () => {
  const { client, hook, close } = setup()
  const receipt = (n: number) => String(n).repeat(64)
  const idlePlan = {
    ok: true as const, restored: ["pg001"], fromStage: "storyboard" as const, toStage: "storyboard" as const,
    storyboardProtection: {
      targetLayout: "reflowable" as const, layoutSwitch: false, inputReceipt: receipt(1), configurationReceipt: receipt(2), workCount: 0,
      pages: [{ pageId: "pg001", pageNumber: 1, exists: true, classification: "ai" as const, renderingVersion: 2, sourceVersion: 1, treeVersion: 1, activityVersion: 0, sectionIds: ["pg001_sec001"], receipt: receipt(3), contentReceipt: receipt(4) }],
      workProjection: { work: [], manual: [], unknown: [], workCount: 0, replacementWork: { manual: [], unknown: [] } }, workPageIds: [],
    },
  }
  vi.mocked(api.resumePages).mockResolvedValueOnce(idlePlan)
  try {
    act(() => hook.result.current.resumePages(["pg001"]))
    expect(api.resumePages).toHaveBeenCalledExactlyOnceWith("book", ["pg001"])
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(api.runStages).not.toHaveBeenCalled()
    expect(cachedSkips(client)).toEqual(["pg001", "pg002"])
    expect([...hook.result.current.skippedPageIds]).toEqual(["pg001", "pg002"])
  } finally { close() }
})
