// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import type { OutputStatus } from "@adt/types"
import { afterEach, expect, it, vi } from "vitest"
import { buildReviewPlan } from "@/components/pipeline/components/output-review/review-plan"
import type { StageReview } from "../review/useStageReview"

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("@/components/pipeline/components/OutputReview", () => ({ OutputReviewDetails: ({ children }: { children: ReactNode }) => <>{children}</> }))
const { ItemState, reasonOf } = await import("./ItemState")

afterEach(cleanup)

const output = (more: Partial<OutputStatus> = {}) =>
  ({ identity: { kind: "translation", id: "t1", language: "fr" }, signature: "s", contentHash: "c", usable: true, current: false, protected: false, manual: false, excluded: false, missing: false, updateNeeded: false, warnings: [], pageIds: [], sectionIds: [], ...more }) as OutputStatus
const changed = output({ updateNeeded: true })
const missing = output({ missing: true, usable: false })
const emptied = output({ missing: true, usable: false, protected: true, manual: true })
const edit = output({ protected: true, manual: true, warnings: [{ reason: "source-changed" }] as OutputStatus["warnings"] })

const show = (item: OutputStatus) => {
  const run = vi.fn()
  const review = { disabled: false, dirty: false, run, planOf: (only: OutputStatus[]) => buildReviewPlan(only, only, true) } as unknown as StageReview
  render(<ItemState label="book" output={item} reason={reasonOf(item, false)} review={review} copy={{ reason: "why", make: "Translate", again: "Translate again", replaceBody: "gone" }} locked={false} onMakeMissing={() => run("all")} />)
  return run
}
const names = () => screen.getAllByRole("button").map((button) => button.textContent).filter((text) => text !== "why")

it("offers only what the book accepts", () => {
  show(changed)
  expect(names()).toEqual(["Translate again"])
  cleanup()
  show(edit)
  expect(names()).toEqual(["Keep my edit", "Translate again"])
})

it("makes a missing text on its own", () => {
  const run = show(missing)
  fireEvent.click(screen.getByRole("button", { name: "Translate" }))
  expect(run).toHaveBeenCalledWith("update", [missing])
})

it("writes a text the person cleared, which Update leaves alone", () => {
  expect(reasonOf(emptied, true)).toBe("emptied")
  expect(buildReviewPlan([emptied], [emptied]).update).toEqual([])
  const run = show(emptied)
  expect(names()).toEqual(["Translate"])
  fireEvent.click(screen.getByRole("button", { name: "Translate" }))
  expect(run).toHaveBeenCalledWith("replace", [emptied])
})

it("asks before it writes over an edit", () => {
  const run = show(edit)
  fireEvent.click(screen.getByRole("button", { name: "Translate again" }))
  expect(run).not.toHaveBeenCalled()
  fireEvent.click(screen.getAllByRole("button", { name: "Translate again" })[1])
  expect(run).toHaveBeenCalledWith("replace", [edit])
})
