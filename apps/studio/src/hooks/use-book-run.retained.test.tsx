// @vitest-environment jsdom
import React, { type ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
vi.mock("@lingui/core", () => ({ i18n: { _: (value: {message?: string}) => value.message ?? "message" } }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ message: strings.join("") }) }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ credentials: {} }) }))
vi.mock("@/components/a11y/LiveRegionAnnouncer", () => ({ useAnnouncer: () => ({ announce: vi.fn() }) }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (stage: string) => stage, getStageRunningLabelI18n: (stage: string) => stage }))
vi.mock("@/hooks/use-page-mutations", () => ({ invalidateStoryboardDependents: vi.fn() }))
vi.mock("@/hooks/use-book-tasks", () => ({ bookTasksKey: (label: string) => ["tasks", label] }))
vi.mock("@/lib/completion-sound", () => ({ playCompletionSound: vi.fn(), playErrorSound: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))
const mocked = vi.hoisted(() => ({ run: vi.fn(), status: vi.fn(), resume: vi.fn() }))
vi.mock("@/api/client", () => ({ BASE_URL: "http://unused", api: { getStepStatus: mocked.status, runStages: mocked.run, resumePages: mocked.resume } }))
const { useBookRunStatus } = await import("@/hooks/use-book-run")
let client: QueryClient
const pages = [{ pageId: "pg001", sectionCount: 1, hasRendering: true, renderingVersion: 3, sectioningVersion: 4, sections: [{ sectionId: "pg001_sec001" }], prunedSections: [] }]
const detail = { pageId: "pg001", sectioningTree: { source: "manual", sections: [{ sectionId: "pg001_sec001" }] }, rendering: { sections: [{ html: "Retained manual HTML" }] } }
function wrapper({children}: {children: ReactNode}) { return <QueryClientProvider client={client}>{children}</QueryClientProvider> }
beforeEach(() => {
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} })
  mocked.resume.mockReset()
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


it("SB-AC-5: saved retry transports its frozen consent without optimistic skip removal", async () => {
  const consent = { action: "stage", inputReceipt: "frozen", configurationReceipt: "config", pages: [], sectionIds: [] } as import("@adt/types").StoryboardConsent
  client.setQueryData(["books", "retained", "step-status"], { stages: { storyboard: "done" }, steps: {}, skippedPages: ["pg001"], error: null })
  let release!: (value: object) => void
  mocked.resume.mockImplementation(() => new Promise(resolve => { release = resolve }))
  const { result } = renderHook(() => useBookRunStatus("retained"), { wrapper })
  act(() => result.current.resumePages(["pg001"], consent))
  expect(result.current.skippedPageIds.has("pg001")).toBe(true)
  await act(async () => release({ restored: ["pg001"], fromStage: "storyboard", toStage: "storyboard" }))
  await waitFor(() => expect(mocked.run).toHaveBeenCalledWith("retained", undefined, expect.objectContaining({ restorePageIds: ["pg001"], storyboardConsent: consent }), expect.any(Object)))
  expect(result.current.skippedPageIds.has("pg001")).toBe(true)
})
it("SB-AC-5: a late retry plan cannot queue work after a book ABA", async () => {
  let release!: (value: object) => void
  mocked.resume.mockImplementation(() => new Promise(resolve => { release = resolve }))
  const hook = renderHook(({ label }) => useBookRunStatus(label), { wrapper, initialProps: { label: "retained" } })
  act(() => hook.result.current.resumePages(["pg001"]))
  hook.rerender({ label: "other" }); hook.rerender({ label: "retained" })
  await act(async () => release({ restored: ["pg001"], fromStage: "storyboard", toStage: "storyboard" }))
  expect(mocked.run).not.toHaveBeenCalled()
})
