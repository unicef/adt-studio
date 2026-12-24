// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

vi.mock("@lingui/core/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).coreMacro)
vi.mock("@lingui/react/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).reactMacro)
vi.mock("@/components/pipeline/components/OutputReview", () => ({ OutputReviewDetails: () => null }))
const { Announcer } = await import("../../shared/bookpage/announce")
const { TranslationRow } = await import("./TranslationRow")

afterEach(() => {
  cleanup()
  view = null
})

const item = { entry_id: "a", acceptable: false, rationale: "It reads as a mistake.", issue_types: ["fluency" as const], severity: "medium" as const, suggested_text: "better", suggestion_validated: true, translated_text: "worse" }
const row = { id: "a", source: "source text", target: "worse", pageId: "pg001", category: "text", isImage: false, readOnly: false }
let view: ReturnType<typeof render> | null = null
const show = (check: object, more = {}) => {
  const calls = { onUse: vi.fn(), onUndoUse: vi.fn(), onAccept: vi.fn() }
  const props = { label: "book", rowKey: "text:a", row, index: 1, count: 1, language: "fr", edited: false, selected: true, onSelect: () => {}, review: {}, words: {}, locked: false, lockedReason: "", translateMissing: { run: () => {}, disabled: false }, check: { item: undefined, applied: undefined, accepting: false, acceptFailed: false, ...calls, ...check }, ...more }
  const ui = <Announcer><TranslationRow {...(props as unknown as Parameters<typeof TranslationRow>[0])} /></Announcer>
  if (view) view.rerender(ui)
  else view = render(ui)
  return calls
}

it("says what is wrong and offers the suggestion or accepting the text", () => {
  const calls = show({ item })
  for (const words of ["Fluency", "It reads as a mistake.", "better", "Checked"]) expect(screen.getByText(words)).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Use suggestion" }))
  expect(calls.onUse).toHaveBeenCalledWith(row, "better")
  fireEvent.click(screen.getByRole("button", { name: "Accept anyway" }))
  expect(calls.onAccept).toHaveBeenCalledWith("a")
})

it("offers no suggestion when it didn't pass its check", () => {
  show({ item: { ...item, suggested_text: undefined, suggestion_validated: false } })
  expect(screen.queryByRole("button", { name: "Use suggestion" })).toBeNull()
  expect(screen.getByText("No suggestion is shown because the proposed fix didn't pass its check.")).toBeTruthy()
})

it("shows why a text is right only when asked", () => {
  show({ item: { ...item, acceptable: true } })
  expect(screen.queryByText("It reads as a mistake.")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Show reason" }))
  expect(screen.getByText("It reads as a mistake.")).toBeTruthy()
})

it("can undo a used suggestion", () => {
  const calls = show({ applied: item }, { row: { ...row, target: "better" } })
  fireEvent.click(screen.getByRole("button", { name: "Undo" }))
  expect(calls.onUndoUse).toHaveBeenCalledWith({ ...row, target: "better" }, "worse")
})

it("tells a screen reader that the text was accepted, only when it was accepted here", async () => {
  const accepted = { ...item, accepted_anyway: true }
  const said = () => screen.getAllByRole("status").map((region) => region.textContent).join("")
  show({ item: accepted })
  await new Promise((done) => setTimeout(done, 100))
  expect(said()).toBe("")
  show({ item, accepting: true })
  show({ item: accepted })
  await waitFor(() => expect(said()).toBe("Accepted anyway"))
})
