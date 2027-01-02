// @vitest-environment jsdom
import React, { type ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, renderHook, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
vi.mock("@lingui/core", () => ({ i18n: { _: (value: {message?: string}) => value.message ?? "message" } }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ message: strings.reduce((text, part, i) => text + part + (values[i] ?? ""), "") }) }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ credentials: {} }) }))
vi.mock("@/components/a11y/LiveRegionAnnouncer", () => ({ useAnnouncer: () => ({ announce: vi.fn() }) }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (stage: string) => stage, getStageRunningLabelI18n: (stage: string) => stage }))
vi.mock("@/hooks/use-page-mutations", () => ({ invalidateStoryboardDependents: vi.fn() }))
vi.mock("@/hooks/use-book-tasks", () => ({ bookTasksKey: (label: string) => ["tasks", label] }))
vi.mock("@/lib/completion-sound", () => ({ playCompletionSound: vi.fn(), playErrorSound: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))
const mocked = vi.hoisted(() => ({ run: vi.fn(), status: vi.fn() }))
vi.mock("@/api/client", () => ({ BASE_URL: "http://unused", api: { getStepStatus: mocked.status, runStages: mocked.run } }))
const { useBookRunStatus } = await import("@/hooks/use-book-run")
let client: QueryClient
const pages = [{ pageId: "pg001", sectionCount: 1, hasRendering: true, renderingVersion: 3, sectioningVersion: 4, sections: [{ sectionId: "pg001_sec001" }], prunedSections: [] }]
const detail = { pageId: "pg001", sectioningTree: { source: "manual", sections: [{ sectionId: "pg001_sec001" }] }, rendering: { sections: [{ html: "Retained manual HTML" }] } }
function wrapper({children}: {children: ReactNode}) { return <QueryClientProvider client={client}>{children}</QueryClientProvider> }
beforeEach(() => {
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} })
  mocked.run.mockReset().mockRejectedValue(new Error("BOOK_BUSY"))
  mocked.status.mockReset().mockImplementation(() => new Promise(() => {}))
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(["books", "retained", "step-status"], { stages: { sectioning: "done", storyboard: "done", toc: "done" }, steps: {}, error: null })
  client.setQueryData(["books", "retained", "pages"], structuredClone(pages))
  client.setQueryData(["books", "retained", "pages", "pg001"], structuredClone(detail))
})
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals() })
it.each(["sectioning", "storyboard"] as const)("queuing %s preserves current page/tree/rendering caches through rejected admission", async (stage) => {
  const hook = renderHook(() => useBookRunStatus("retained"), {wrapper})
  act(() => hook.result.current.queueRun({ fromStage: stage, toStage: stage, apiKey: "" }))
  expect(client.getQueryData(["books", "retained", "pages"])).toEqual(pages)
  expect(client.getQueryData(["books", "retained", "pages", "pg001"])).toEqual(detail)
  await waitFor(() => expect(mocked.run).toHaveBeenCalledTimes(1))
  expect(client.getQueryData(["books", "retained", "pages"])).toEqual(pages)
  expect(client.getQueryData(["books", "retained", "pages", "pg001"])).toEqual(detail)
})

it.each([false, true])("a committed first page refreshes Studio immediately even inside the throttle window (fixed layout: %s)", async (fixed) => {
  const listeners = new Map<string, (event: { data: string }) => void>()
  vi.stubGlobal("EventSource", class {
    addEventListener(name: string, handler: (event: { data: string }) => void) { listeners.set(name, handler) }
    close() {}
  })
  const invalidate = vi.spyOn(client, "invalidateQueries")
  const now = vi.spyOn(Date, "now").mockReturnValue(1000)
  try {
    renderHook(() => useBookRunStatus("retained"), { wrapper })
    await waitFor(() => expect(listeners.has("progress")).toBe(true))
    act(() => listeners.get("progress")!({ data: JSON.stringify({ type: "step-start", step: "web-rendering" }) }))
    invalidate.mockClear()
    await act(async () => listeners.get("progress")!({ data: JSON.stringify({ type: "step-progress", step: "web-rendering", publishedPageId: "pg001", message: "1/2", ...(fixed ? {} : { page: 1, totalPages: 2 }) }) }))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["books", "retained", "pages"] }, { cancelRefetch: false })
    // No second-page progress event or timer is needed to make page 1 clickable.
  } finally { now.mockRestore(); invalidate.mockRestore() }
})

it("an incomplete successful attempt does not optimistically mark Storyboard complete", async () => {
  const listeners = new Map<string, (event: { data: string }) => void>()
  vi.stubGlobal("EventSource", class {
    addEventListener(name: string, handler: (event: { data: string }) => void) { listeners.set(name, handler) }
    close() {}
  })
  renderHook(() => useBookRunStatus("retained"), { wrapper })
  await waitFor(() => expect(listeners.has("progress")).toBe(true))
  act(() => listeners.get("progress")!({ data: JSON.stringify({ type: "step-complete", step: "web-rendering", outputComplete: false }) }))
  expect(client.getQueryData(["books", "retained", "step-status"])).toMatchObject({ stages: { storyboard: "idle" }, steps: { "web-rendering": "idle" } })
})

it("maps a persisted run error after reconnect instead of exposing a raw contract code", async () => {
  client.setQueryData(["books", "retained", "step-status"], { stages: {}, steps: {}, error: "SECTIONING_INPUT_UNREADABLE: saved page" })
  const { result } = renderHook(() => useBookRunStatus("retained"), { wrapper })
  expect(result.current.error).toContain("saved Sectioning is unreadable")
  expect(result.current.error).not.toContain("SECTIONING_INPUT_UNREADABLE")
})

it("#1201: exposes live translation batch progress and restores its saved message after reconnect", async () => {
  const listeners = new Map<string, (event: { data: string }) => void>()
  vi.stubGlobal("EventSource", class {
    addEventListener(name: string, handler: (event: { data: string }) => void) { listeners.set(name, handler) }
    close() {}
  })
  const hook = renderHook(() => useBookRunStatus("retained"), { wrapper })
  await waitFor(() => expect(listeners.has("progress")).toBe(true))
  act(() => listeners.get("progress")!({ data: JSON.stringify({ type: "step-start", step: "catalog-translation" }) }))
  act(() => listeners.get("progress")!({ data: JSON.stringify({ type: "step-progress", step: "catalog-translation", message: "2/6", page: 2, totalPages: 6 }) }))
  expect(hook.result.current.stepState("catalog-translation")).toBe("running")
  expect(hook.result.current.stepProgress("catalog-translation")).toEqual({ message: "2/6", page: 2, totalPages: 6 })
  expect(client.getQueryData(["books", "retained", "step-status"])).toMatchObject({ stepMessages: { "catalog-translation": "2/6" } })
  hook.unmount()
  const reconnected = renderHook(() => useBookRunStatus("retained"), { wrapper })
  expect(reconnected.result.current.stepProgress("catalog-translation")).toEqual({ message: "2/6" })
  act(() => listeners.get("progress")!({ data: JSON.stringify({ type: "step-complete", step: "catalog-translation" }) }))
  await waitFor(() => expect(reconnected.result.current.stepProgress("catalog-translation")).toBeUndefined())
})

it("AC-25: queuing a stage clears the warnings of the steps it resets, and keeps the others", async () => {
  const unchanged = [{ kind: "pages-unchanged", pages: [{ pageId: "pg002", error: "HTTP 500" }] }]
  const skipped = [{ kind: "pages-skipped", count: 1 }]
  client.setQueryData(["books", "retained", "step-status"], {
    stages: { extract: "done", sectioning: "done", storyboard: "done" },
    steps: { "image-cropping": "done", "page-sectioning": "done" },
    stepWarnings: { "image-cropping": unchanged, "page-sectioning": skipped },
    stepWarningSources: { "image-cropping": "mixed", "page-sectioning": "mixed" },
    stepWarningLegacyParts: { "image-cropping": 2, "page-sectioning": 1 },
    error: null,
  })
  const hook = renderHook(() => useBookRunStatus("retained"), { wrapper })
  // A done step exposes the count of parts an older version completed; any other step does not.
  expect(hook.result.current.stepLegacyParts("image-cropping")).toBe(2)
  expect(hook.result.current.stepLegacyParts("glossary")).toBeUndefined()
  act(() => hook.result.current.queueRun({ fromStage: "sectioning", toStage: "sectioning", apiKey: "" }))
  const status = client.getQueryData<{ steps: Record<string, string>; stepWarnings: unknown; stepWarningSources: unknown; stepWarningLegacyParts: unknown }>(["books", "retained", "step-status"])!
  expect(status.steps["page-sectioning"]).toBe("idle")
  expect(status.stepWarnings).toEqual({ "image-cropping": unchanged })
  expect(status.stepWarningSources).toEqual({ "image-cropping": "mixed" })
  expect(status.stepWarningLegacyParts).toEqual({ "image-cropping": 2 })
  await waitFor(() => expect(mocked.run).toHaveBeenCalledTimes(1))
})

it("keeps a stage queued from the press until the server answers, whatever a status read says meanwhile", async () => {
  let accept!: () => void
  mocked.run.mockReset().mockImplementation(() => new Promise<void>((resolve) => { accept = resolve }))
  const hook = renderHook(() => useBookRunStatus("retained"), { wrapper })
  act(() => hook.result.current.queueRun({ fromStage: "sectioning", toStage: "sectioning", apiKey: "" }))
  await waitFor(() => expect(mocked.run).toHaveBeenCalledTimes(1))
  // A read the busy server answered before it took the request.
  await act(async () => {
    client.setQueryData(["books", "retained", "step-status"], { stages: { sectioning: "idle" }, steps: {}, error: null })
    // The query tells its readers a tick later.
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  expect(hook.result.current.stageState("sectioning")).toBe("queued")
  mocked.status.mockResolvedValue({ stages: { sectioning: "running" }, steps: {}, error: null, runStatus: "running" })
  await act(async () => accept())
  await waitFor(() => expect(hook.result.current.stageState("sectioning")).toBe("running"))
  mocked.status.mockResolvedValue({ stages: { sectioning: "idle" }, steps: {}, error: null, runStatus: "cancelled" })
  await act(async () => { await client.refetchQueries({ queryKey: ["books", "retained", "step-status"] }) })
  await waitFor(() => expect(hook.result.current.stageState("sectioning")).toBe("idle"))
})

it("lets a page list read on its way finish while Extract reports progress", async () => {
  const listeners = new Map<string, (event: { data: string }) => void>()
  vi.stubGlobal("EventSource", class {
    addEventListener(name: string, handler: (event: { data: string }) => void) { listeners.set(name, handler) }
    close() {}
  })
  const invalidate = vi.spyOn(client, "invalidateQueries")
  renderHook(() => useBookRunStatus("retained"), { wrapper })
  await waitFor(() => expect(listeners.has("progress")).toBe(true))
  act(() => listeners.get("progress")!({ data: JSON.stringify({ type: "step-progress", step: "extract", message: "page 1/8", page: 1, totalPages: 8 }) }))
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["books", "retained", "pages"] }, { cancelRefetch: false })
})

const replace = { fromStage: "sectioning", toStage: "sectioning", apiKey: "", replaceManual: true, protectedReplacements: [{ node: "page-sectioning" as const, itemId: "pg001", version: 4 }] }
const sectioningIs = (state: string) => mocked.status.mockResolvedValue({ stages: { sectioning: state }, steps: {}, error: null })
const refresh = () => act(async () => void (await client.refetchQueries({ queryKey: ["books", "retained", "step-status"] })))

it.each(["error", "idle"])("knows the versions a replacing Sectioning run started with, and forgets them when it ends as %s", async (end) => {
  mocked.run.mockReset().mockResolvedValue({})
  sectioningIs("running")
  const { result } = renderHook(() => useBookRunStatus("retained"), { wrapper })
  expect(result.current.sectioningBeforeRun.size).toBe(0)
  act(() => result.current.queueRun(replace))
  expect([...result.current.sectioningBeforeRun]).toEqual([["pg001", 4]])
  await waitFor(() => expect(result.current.stageState("sectioning")).toBe("running"))
  expect(result.current.sectioningBeforeRun.size).toBe(1)
  sectioningIs(end)
  await refresh()
  await waitFor(() => expect(result.current.stageState("sectioning")).toBe(end))
  expect(result.current.sectioningBeforeRun.size).toBe(0)
  // A later run started elsewhere is not judged by them.
  sectioningIs("running")
  await refresh()
  await waitFor(() => expect(result.current.stageState("sectioning")).toBe("running"))
  expect(result.current.sectioningBeforeRun.size).toBe(0)
})

it("keeps those versions after a good end only until the page list is read again", async () => {
  mocked.run.mockReset().mockResolvedValue({})
  sectioningIs("running")
  const { result } = renderHook(() => useBookRunStatus("retained"), { wrapper })
  act(() => result.current.queueRun(replace))
  await waitFor(() => expect(result.current.stageState("sectioning")).toBe("running"))
  const reads: (() => void)[] = []
  const invalidate = vi.spyOn(client, "invalidateQueries").mockImplementation(() => new Promise<void>((resolve) => void reads.push(resolve)))
  sectioningIs("done")
  await refresh()
  await waitFor(() => expect(result.current.stageState("sectioning")).toBe("done"))
  expect(result.current.sectioningBeforeRun.size).toBe(1)
  await act(async () => reads.forEach((read) => read()))
  await waitFor(() => expect(result.current.sectioningBeforeRun.size).toBe(0))
  invalidate.mockRestore()
})

it("forgets those versions when the server refuses the run, and knows none for a run that replaces nothing", async () => {
  sectioningIs("done")
  const { result } = renderHook(() => useBookRunStatus("retained"), { wrapper })
  act(() => result.current.queueRun(replace))
  expect(result.current.sectioningBeforeRun.size).toBe(1)
  await waitFor(() => expect(result.current.sectioningBeforeRun.size).toBe(0))
  act(() => result.current.queueRun({ fromStage: "sectioning", toStage: "sectioning", apiKey: "" }))
  expect(result.current.sectioningBeforeRun.size).toBe(0)
})

it("shows every page while the run asks about a failed one, and hides those still to redo again when it goes on", async () => {
  mocked.run.mockReset().mockResolvedValue({})
  const during = (state: string) => mocked.status.mockResolvedValue({ stages: { sectioning: state }, steps: {}, error: null, runStatus: "running" })
  during("running")
  const { result } = renderHook(() => useBookRunStatus("retained"), { wrapper })
  act(() => result.current.queueRun(replace))
  await waitFor(() => expect(result.current.stageState("sectioning")).toBe("running"))
  during("error")
  await refresh()
  await waitFor(() => expect(result.current.stageState("sectioning")).toBe("error"))
  expect(result.current.sectioningBeforeRun.size).toBe(0)
  during("running")
  await refresh()
  await waitFor(() => expect(result.current.sectioningBeforeRun.size).toBe(1))
})

it.each([true, false])("renders safe global ambiguity guidance for persisted steps and live task errors without machine JSON (valid=%s)", async valid => {
  const encoded = 'STORYBOARD_INPUT_CHANGED: internal; storyboard-input-detail=' + JSON.stringify({ kind: "global-prompt-ambiguous", promptName: valid ? "nested/render_page" : "/private/secret" })
  client.setQueryData(["books", "retained", "step-status"], { stages: {}, steps: {}, stepErrors: { "web-rendering": encoded } })
  client.setQueryData(["tasks", "retained"], { tasks: [{ taskId: "task", status: "running", kind: "re-render" }] })
  const listeners = new Map<string, (event: { data: string }) => void>()
  vi.stubGlobal("EventSource", class {
    addEventListener(name: string, handler: (event: { data: string }) => void) { listeners.set(name, handler) }
    close() {}
  })
  function Guidance() {
    const run = useBookRunStatus("retained")
    const tasks = useQuery<{ tasks: Array<{ error?: string }> }>({ queryKey: ["tasks", "retained"], enabled: false })
    return <><p>{run.stepError("web-rendering")}</p><p>{tasks.data?.tasks[0]?.error}</p></>
  }
  render(<Guidance />, { wrapper })
  const guidance = valid ? /GLOBAL prompt nested\/render_page/ : /Storyboard inputs changed or/
  expect(screen.getByText(guidance)).toBeTruthy()
  await waitFor(() => expect(listeners.has("task")).toBe(true))
  act(() => listeners.get("task")!({ data: JSON.stringify({ type: "task-error", taskId: "task", kind: "re-render", error: encoded }) }))
  await waitFor(() => expect(screen.getAllByText(guidance)).toHaveLength(2))
  expect(document.body.textContent).not.toContain("storyboard-input-detail")
  expect(document.body.textContent).not.toContain("global-prompt-ambiguous")
  expect(document.body.textContent).not.toContain("internal")
  expect(document.body.textContent).not.toContain("private")
})
