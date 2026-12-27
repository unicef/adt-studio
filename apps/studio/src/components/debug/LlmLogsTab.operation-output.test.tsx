// @vitest-environment jsdom
import React from "react"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { LlmLogEntry, LlmLogsResponse } from "@/api/client"

// Real LlmLogsTab → HistoryLogRow → LogDetail; only the server data hook and the
// uncompiled Lingui macros are stubbed (same contract as LlmLogsTab.test.tsx).
const state = vi.hoisted(() => ({
  data: undefined as LlmLogsResponse | undefined,
  read: vi.fn(),
  join: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), ""),
}))
vi.mock("@/hooks/use-debug", () => ({ useLlmLogs: (...args: unknown[]) => { state.read(...args); return { data: state.data, isLoading: false, refetch: vi.fn() } } }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: state.join, i18n: { _: (d: { message?: string; id?: string }) => d?.message ?? d?.id ?? "" } }),
}))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ id: state.join(strings, ...values), message: state.join(strings, ...values) }) }))
import { LlmLogsTab } from "./LlmLogsTab"

const TITLE = "Historical operation output"
const EXPLANATION = "This operation saved Storyboard output at the versions listed below. This does not identify which response was accepted or whether a cache entry is currently reusable."
const OPERATION = "3063e59c-901b-4617-af23-dd1bc886483d"
const note = "With the current application configuration, Storyboard visual reviews cannot be reused because custom application code has no declared identity. Rendering remains available."

/** Server JSON as the client receives it: `request<T>` trusts the parsed body, so a
 *  malformed sibling reaches the component exactly like this. */
const fromServer = (json: unknown) => JSON.parse(JSON.stringify(json)) as LlmLogsResponse
const row = (id: number, data: Partial<LlmLogEntry["data"]>, operationAcceptance?: unknown) => ({
  id, timestamp: new Date().toISOString(), step: "web-rendering", itemId: "p1",
  data: { promptName: `render_${id}`, modelId: "fixture", cacheHit: false, durationMs: 1, messages: [], ...data },
  ...(operationAcceptance === undefined ? {} : { operationAcceptance }),
})
const projection = (renderingVersions: number[]) => ({ scope: "operation", operationId: OPERATION, pageId: "p1", renderingVersions })
const cache = (extra: Record<string, unknown> = {}) => ({ cache: { operationId: OPERATION, ...extra } })

const show = (response: unknown) => { state.data = fromServer(response); return render(<LlmLogsTab label="book" isRunning={false} />) }
const logRow = (prompt: string) => screen.getAllByText(prompt)[0].closest("tr")!
const expand = (prompt: string) => { fireEvent.click(logRow(prompt)); return logRow(prompt).nextElementSibling as HTMLElement }
const statusOf = (prompt: string) => logRow(prompt).querySelector("span[title]")!.getAttribute("title")
const sections = () => screen.queryAllByRole("region", { name: TITLE })
const versionsIn = (section: HTMLElement) => within(section).getAllByRole("listitem").map(item => item.textContent)

afterEach(() => { cleanup(); vi.clearAllMocks() })

it("shows the canonical historical operation output with its operation ID and saved rendering versions in the expanded row", () => {
  show({ logs: [row(41, { success: true, params: cache() }, projection([2, 5]))], total: 1 })
  const detail = expand("render_41")
  const [section] = sections()
  expect(detail.contains(section)).toBe(true)
  expect(within(section).getByText(TITLE)).toBeTruthy()
  expect(within(section).getByText(EXPLANATION)).toBeTruthy()
  expect(within(section).getByText("Operation ID")).toBeTruthy()
  expect(within(section).getByText(OPERATION)).toBeTruthy()
  expect(within(section).getByText("Rendering versions")).toBeTruthy()
  // Saved rendering versions, not the log row id.
  expect(versionsIn(section)).toEqual(["2", "5"])
  expect(statusOf("render_41")).toBe("Success")
  for (const label of ["Accepted", "Current", "Reusable", "Response accepted"]) expect(screen.queryByText(label)).toBeNull()
})

it("keeps a failed candidate failed and its stored pending acceptance unchanged while its operation's historical output is shown", () => {
  const response = { logs: [row(7, { success: false, error: "Review rejected the candidate", params: cache({ acceptance: "pending" }) }, projection([3]))], total: 1 }
  const before = JSON.stringify(response)
  show(response)
  const detail = expand("render_7")
  expect(statusOf("render_7")).toBe("Error")
  expect(within(detail).getByText("Review rejected the candidate")).toBeTruthy()
  expect(within(detail).getByText(/"acceptance":"pending"/)).toBeTruthy()
  expect(versionsIn(sections()[0])).toEqual(["3"])
  expect(JSON.stringify(state.data)).toBe(before)
})

it.each([
  ["a legacy row", row(1, { success: true })],
  ["a row with only a cache operation ID", row(1, { success: true, params: cache({ acceptance: "pending" }) })],
])("omits the subsection for %s and infers nothing", (_name, entry) => {
  show({ logs: [entry], total: 1 })
  const detail = expand("render_1")
  expect(sections()).toEqual([])
  expect(screen.queryByText(TITLE)).toBeNull()
  expect(screen.queryByText(EXPLANATION)).toBeNull()
  expect(detail.textContent).not.toMatch(/Discarded|Rejected|Not accepted|Current|Operation ID|Rendering versions/)
})

it.each([
  ["a response-scope projection", { ...projection([2]), scope: "response" }],
  ["a non-UUID operation", { ...projection([2]), operationId: "not-a-uuid" }],
  ["an empty version list", projection([])],
  ["a projection with an extra cache claim", { ...projection([2]), acceptance: "accepted" }],
])("omits %s that the canonical schema rejects, without a raw fallback", (_name, malformed) => {
  show({ logs: [row(1, { success: true, params: cache() }, malformed)], total: 1 })
  const detail = expand("render_1")
  expect(sections()).toEqual([])
  expect(detail.textContent).not.toMatch(/Historical operation output|Operation ID|Rendering versions|not-a-uuid|"scope"/)
})

it("keeps each attempt of one operation on its own status and shows only the fresh server projection after later output", () => {
  const response = (versions: number[]) => ({ logs: [
    row(2, { success: true, cacheHit: true, params: cache() }, projection(versions)),
    row(1, { success: false, error: "Candidate failed", params: cache({ acceptance: "pending" }) }, projection(versions)),
  ], total: 2 })
  const view = show(response([3]))
  expand("render_2"); expand("render_1")
  expect([statusOf("render_2"), statusOf("render_1")]).toEqual(["Cached", "Error"])
  expect(sections().map(versionsIn)).toEqual([["3"], ["3"]])
  // A later read after another commit by the same operation: still historical evidence, re-read from the server.
  state.data = fromServer(response([3, 7]))
  view.rerender(<LlmLogsTab label="book" isRunning={false} />)
  expect(sections().map(versionsIn)).toEqual([["3", "7"], ["3", "7"]])
  expect([statusOf("render_2"), statusOf("render_1")]).toEqual(["Cached", "Error"])
  expect(document.body.textContent).not.toMatch(/latest|current version/i)
})

it("leaves raw data unchanged across expand, collapse and filtering, and keeps the current-process note separate", () => {
  show({ logs: [row(5, { success: true, params: cache() }, projection([4]))], total: 1,
    currentStoryboardReviewReuse: { scope: "current-process", capability: { reusable: false, reason: "custom-application-code-without-identity" } } })
  const before = JSON.stringify(state.data)
  expect(screen.getAllByText(note)).toHaveLength(1)
  expand("render_5")
  const [section] = sections()
  expect(section.textContent).not.toContain(note)
  expect(screen.getByText(note).closest("section")).toBeNull()
  fireEvent.click(logRow("render_5"))
  expect(sections()).toEqual([])
  fireEvent.change(screen.getByPlaceholderText("Filter by item ID..."), { target: { value: "p1" } })
  expect(state.read).toHaveBeenLastCalledWith("book", expect.objectContaining({ itemId: "p1" }))
  expect(screen.getAllByText(note)).toHaveLength(1)
  expect(JSON.stringify(state.data)).toBe(before)
})
