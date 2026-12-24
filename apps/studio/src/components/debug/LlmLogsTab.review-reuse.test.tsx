// @vitest-environment jsdom
import React from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
const state = vi.hoisted(() => ({ data: {} as Record<string, unknown>, read: vi.fn() }))
vi.mock("@/hooks/use-debug", () => ({ useLlmLogs: (...args: unknown[]) => { state.read(...args); return { data: state.data, isLoading: false, refetch: vi.fn() } } }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>, useLingui: () => ({ t: (s: TemplateStringsArray) => s.join(""), i18n: { _: (m: { id: string }) => m.id } }) }))
vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray) => ({ id: s.join("") }) }))
import { LlmLogsTab } from "./LlmLogsTab"
const note = "With the current application configuration, Storyboard visual reviews cannot be reused because custom application code has no declared identity. Rendering remains available."
const conservative = { scope: "current-process", capability: { reusable: false, reason: "custom-application-code-without-identity" } }
afterEach(() => { cleanup(); vi.clearAllMocks() })
it.each([false, true])("shows current-process limitation with logs=%s and keeps it when filtering", withLogs => {
  const logs = withLogs ? [{ id: 1, step: "rendering", itemId: "p1", timestamp: new Date().toISOString(), data: { success: true, promptName: "render_page", modelId: "fixture", durationMs: 1 } }] : []
  state.data = { logs, total: logs.length, currentStoryboardReviewReuse: conservative }
  const before = JSON.stringify(logs)
  render(<LlmLogsTab label="book" isRunning={false} />)
  expect(screen.getByText(note)).toBeTruthy()
  if (withLogs) expect(screen.getByText("render_page")).toBeTruthy()
  else expect(screen.getByText("No log entries found yet.")).toBeTruthy()
  fireEvent.change(screen.getByPlaceholderText("Filter by item ID..."), { target: { value: "p1" } })
  expect(state.read).toHaveBeenLastCalledWith("book", expect.objectContaining({ itemId: "p1" }))
  expect(screen.getByText(note)).toBeTruthy()
  expect(JSON.stringify(logs)).toBe(before)
})
it.each([{ scope: "current-process", capability: { reusable: false, reason: "unknown-future-reason" } }, undefined, { scope: "current-process", capability: { reusable: true, identityKind: "shipped-bytes" } }, { scope: "current-process", capability: { reusable: true, identityKind: "supplied-custom" } }])("does not infer a limitation from missing or reusable capability %j", projection => {
  state.data = { logs: [], total: 0, currentStoryboardReviewReuse: projection }
  render(<LlmLogsTab label="book" isRunning={false} />)
  expect(screen.queryByText(note)).toBeNull()
})

it.each([false, true])("shows excluded-source limitation and safe logical labels with logs=%s and filters", withLogs => {
  const logs = withLogs ? [{ id: 1, step: "rendering", itemId: "p1", timestamp: new Date().toISOString(), data: { success: true, promptName: "render_page", modelId: "fixture", durationMs: 1 } }] : []
  state.data = { logs, total: logs.length, currentStoryboardReviewReuse: { scope: "current-process", capability: {
    reusable: false, reason: "declared-sources-outside-application",
    excludedDeclarations: [{ entryStylesheet: "web-assets/styles/main.css", sourceOrdinal: 3 }],
    outputDifference: "unused-class-rules-and-theme-variables-omitted",
  } } }
  const before = JSON.stringify(state.data)
  render(<LlmLogsTab label="book" isRunning={false} />)
  const message = "With the current application configuration, declared sources outside the application are omitted. Storyboard visual reviews cannot be reused. Unused-class rules and theme variables may differ. Rendering remains available."
  expect(screen.getByText(message)).toBeTruthy()
  expect(screen.getByText(/Entry stylesheet: web-assets\/styles\/main.css; source ordinal: 3/)).toBeTruthy()
  expect(screen.queryByText(note)).toBeNull()
  fireEvent.change(screen.getByPlaceholderText("Filter by item ID..."), { target: { value: "p1" } })
  expect(screen.getByText(message)).toBeTruthy()
  expect(state.read).toHaveBeenLastCalledWith("book", expect.objectContaining({ itemId: "p1" }))
  expect(JSON.stringify(state.data)).toBe(before)
  expect(document.body.textContent).not.toContain("/private/")
})
