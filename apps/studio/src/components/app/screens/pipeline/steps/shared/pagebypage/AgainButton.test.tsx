// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import type { StageReview } from "../review/useStageReview"

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("@lingui/core/macro", () => ({ plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)) }))
const { AgainButton } = await import("./AgainButton")

afterEach(cleanup)
const run = vi.fn()
afterEach(() => run.mockClear())
const show = (review: { rerun: StageReview["rerun"]; nothingToRun: boolean; recheck?: () => Promise<boolean>; issues?: number }) => {
  const value = { recheck: async () => true, ...review, issues: new Map(Array.from({ length: review.issues ?? 0 }, (_, at) => [String(at), "review"])) } as unknown as StageReview
  render(<AgainButton stage="captions" review={value} run={run} disabled={false} tip="Describe again">Describe again</AgainButton>)
  fireEvent.click(screen.getByRole("button", { name: "Describe again" }))
}

it("runs when there is something to redo", () => {
  show({ rerun: { redo: 3, current: 8, waiting: 0, works: true }, nothingToRun: false })
  expect(run).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("says that everything is up to date instead of running, and closes with OK", async () => {
  show({ rerun: { redo: 0, current: 11, waiting: 0, works: false }, nothingToRun: true })
  await waitFor(() => expect(screen.getByRole("dialog", { name: "Already up to date" }).textContent).toContain("All 11 descriptions were made from the pictures as they are now. Running again would give the same result."))
  expect(run).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "OK" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Describe again" }))
})

it("never says up to date while something waits for the person", async () => {
  show({ rerun: { redo: 0, current: 9, waiting: 2, works: false }, nothingToRun: true, issues: 2 })
  await waitFor(() => expect(screen.getByRole("dialog", { name: "Only your answers are left" })).toBeTruthy())
  expect(document.body.textContent).not.toMatch(/up to date/i)
  expect(document.body.textContent).toContain("in the list under the page")
  expect(run).not.toHaveBeenCalled()
})

it("runs after all when a setting changed since the screen read the outputs", async () => {
  show({ rerun: { redo: 0, current: 11, waiting: 0, works: false }, nothingToRun: true, recheck: async () => false })
  await waitFor(() => expect(run).toHaveBeenCalledTimes(1))
  expect(screen.queryByRole("dialog")).toBeNull()
})
