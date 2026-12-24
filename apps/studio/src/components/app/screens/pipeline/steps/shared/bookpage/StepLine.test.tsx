// @vitest-environment jsdom
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"

const state = vi.hoisted(() => ({ stages: [] as string[], loading: false, isRunning: false, rerun: vi.fn(), keep: vi.fn(), off: false, consent: null as null | { accept: () => void; cancel: () => void } }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: ReactNode }) => <>{children}</>, useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ sourceUpdateStages: state.stages, isStatusLoading: state.loading, isRunning: state.isRunning }) }))
vi.mock("@/hooks/use-stage-attention-collapse", () => ({ useStageAttentionCollapsed: () => [false, () => {}] }))
vi.mock("@/components/pipeline/components/use-source-generation", () => ({
  useSourceGeneration: () => ({ isPending: false, error: null, runKeep: state.keep, keepDisabled: state.off, rerun: state.rerun, rerunDisabled: state.off, confirmation: { notice: null, dialog: <p>its dialog</p>, consent: state.consent }, hasProvider: true, hasUnsavedChanges: false }),
}))
const { StepLine } = await import("./StepLine")

const copy = { title: "The book changed", note: "What it does", again: "Find again", running: "Finding…", runningNote: "Paused" }
const line = (more = {}) => <StepLine label="book" stage="glossary" running={false} unfinished={false} copy={copy} {...more} />
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement

beforeEach(() => {
  Object.assign(state, { stages: [], loading: false, isRunning: false, off: false, consent: null })
  state.rerun.mockClear()
  state.keep.mockClear()
})
afterEach(cleanup)

it("says nothing is left only when that is known", () => {
  const { container, rerender } = render(line())
  expect(container.textContent).toBe("Nothing left to check")
  state.loading = true
  rerender(line())
  expect(container.textContent).toBe("")
  state.loading = false
  rerender(line({ unfinished: true }))
  expect(container.textContent).toBe("")
})

it("offers the run and Keep when the book changed, and folds to its first line", () => {
  state.stages = ["glossary"]
  render(line({ unfinished: true }))
  fireEvent.click(button("Find again"))
  fireEvent.click(button("Keep as is"))
  expect(state.rerun).toHaveBeenCalledOnce()
  expect(state.keep).toHaveBeenCalledOnce()
  const title = button("The book changed")
  expect(title.getAttribute("aria-expanded")).toBe("true")
  fireEvent.click(title)
  expect(title.getAttribute("aria-expanded")).toBe("false")
  expect(button("Keep as is")).toBeTruthy()
})

it("shows the run instead while the step runs, and nothing about another step", () => {
  state.stages = ["glossary"]
  const { container, rerender } = render(line({ running: true }))
  expect(container.textContent).toBe("Finding…Paused")
  state.stages = ["quizzes"]
  rerender(line())
  expect(container.textContent).toBe("Nothing left to check")
})

it("asks first when the step has a question", () => {
  state.stages = ["glossary"]
  render(line({ question: { title: "Again?", body: "Yours stays.", confirm: "Write 3 again" } }))
  fireEvent.click(button("Find again"))
  expect(state.rerun).not.toHaveBeenCalled()
  expect(button("Find again").disabled).toBe(true)
  fireEvent.click(button("Cancel"))
  expect(screen.queryByRole("group")).toBeNull()
  fireEvent.click(button("Find again"))
  fireEvent.click(button("Write 3 again"))
  expect(state.rerun).toHaveBeenCalledOnce()
})

it("asks the run's own question in its place, and not in the run's dialog", () => {
  state.stages = ["glossary"]
  const question = { title: "Build again?", body: "This replaces your list.", confirm: "Build it", fromRun: true }
  const { rerender } = render(line({ question }))
  fireEvent.click(button("Find again"))
  expect(state.rerun).toHaveBeenCalledOnce()
  expect(screen.queryByRole("group")).toBeNull()
  state.consent = { accept: vi.fn(), cancel: vi.fn() }
  state.off = true
  rerender(line({ question }))
  expect(screen.queryByText("its dialog")).toBeNull()
  fireEvent.click(button("Build it"))
  expect(state.consent.accept).toHaveBeenCalledOnce()
  fireEvent.click(button("Cancel"))
  expect(state.consent.cancel).toHaveBeenCalledOnce()
})
