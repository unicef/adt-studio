// @vitest-environment jsdom
import React from "react"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { StepWarningView } from "@adt/types"

type StepState = "idle" | "running" | "done" | "error" | "skipped"

const run = vi.hoisted(() => ({
  states: {} as Record<string, string>,
  warnings: {} as Record<string, unknown[]>,
  errors: {} as Record<string, string>,
}))

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLingui: () => ({
    t: (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((r, x, i) => r + x + (v[i] ?? ""), ""),
    i18n: { _: (d: { id?: string }) => d.id ?? "" },
  }),
}))
vi.mock("@lingui/core/macro", () => ({
  msg: (s: TemplateStringsArray | { message: string }) => ({ id: Array.isArray(s) ? s.join("") : (s as { message: string }).message }),
  plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)),
}))
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}))
vi.mock("../pipeline-i18n", () => ({
  getStageLabelI18n: (slug: string) => slug,
  getStageRunningLabelI18n: (slug: string) => slug,
  getStageDescriptionI18n: () => undefined,
  getStepLabelI18n: (key: string) => key,
}))
vi.mock("./HistoryRecoveryLink", () => ({ HistoryRecoveryLink: () => null }))
vi.mock("@/hooks/use-book-run", () => ({
  useBookRun: () => ({
    bookLabel: "book",
    stageState: () => "idle",
    stepState: (key: string) => (run.states[key] ?? "idle") as StepState,
    stepProgress: () => undefined,
    stepError: (key: string) => run.errors[key],
    stepWarnings: (key: string) => (run.states[key] === "done" ? run.warnings[key] ?? [] : []) as StepWarningView[],
    error: null,
    isCancelling: false,
    cancelRun: () => undefined,
  }),
}))

const { StageRunCard } = await import("./StageRunCard")

afterEach(() => {
  cleanup()
  run.states = {}
  run.warnings = {}
  run.errors = {}
})

function renderExtractCard() {
  return render(<StageRunCard stageSlug="extract" isRunning={false} onRun={() => undefined} disabled={false} />)
}

/** The row of one sub-step: its icon, its label and the lines under it. */
function stepRow(key: string): HTMLElement {
  const row = screen.getByText(key).closest("[data-step]")
  if (!(row instanceof HTMLElement)) throw new Error(`no row for ${key}`)
  return row
}

it("AC-26: a done step with a warning shows the warning mark, not the green check", () => {
  run.states = { "image-segmentation": "done", "image-filtering": "done" }
  run.warnings = {
    "image-segmentation": [{ kind: "pages-unchanged", pages: [{ pageId: "pg002", error: "HTTP 500" }] }],
  }
  renderExtractCard()

  const marks = screen.getAllByLabelText("Completed with a warning")
  expect(marks).toHaveLength(1)
  const warned = stepRow("image-segmentation")
  expect(warned.contains(marks[0])).toBe(true)
  expect(marks[0].getAttribute("class")).toContain("amber")
  expect(warned.querySelector(".text-green-500")).toBeNull()

  // A done step without a warning keeps its green check.
  const clean = stepRow("image-filtering")
  expect(clean.querySelector(".text-green-500")).not.toBeNull()
  expect(clean.querySelector("[aria-label='Completed with a warning']")).toBeNull()
})

it("AC-26: the warning line is shown in full, not cut to one line", () => {
  run.states = { "image-segmentation": "done" }
  run.warnings = {
    "image-segmentation": [{ kind: "pages-unchanged", pages: [{ pageId: "pg002", error: "HTTP 500" }] }],
  }
  renderExtractCard()

  const line = screen.getByText("1 page kept its extracted images unchanged because the model call failed.")
  expect(line.className).toContain("amber")
  expect(line.className).not.toContain("truncate")
  expect(line.className).not.toContain("whitespace-nowrap")
  expect(line.closest(".whitespace-nowrap")).toBeNull()
})

it("AC-26: the card shows the first warning of a step that has several", () => {
  run.states = { "page-sectioning": "done" }
  run.warnings = {
    "page-sectioning": [
      { kind: "pages-skipped", count: 2, pageIds: ["pg001", "pg002"] },
      { kind: "unrecognized", count: 1 },
    ],
  }
  render(<StageRunCard stageSlug="sectioning" isRunning={false} onRun={() => undefined} disabled={false} />)

  const row = stepRow("page-sectioning")
  expect(row.textContent).toContain("2 pages were skipped.")
  expect(row.querySelectorAll("p")).toHaveLength(1)
})

it("a step that is not done shows no warning mark", () => {
  run.states = { "image-segmentation": "error", "image-filtering": "running" }
  run.errors = { "image-segmentation": "Provider unavailable" }
  run.warnings = {
    "image-segmentation": [{ kind: "pages-skipped", count: 1, pageIds: ["pg001"] }],
    "image-filtering": [{ kind: "pages-skipped", count: 1, pageIds: ["pg001"] }],
  }
  renderExtractCard()

  expect(screen.queryByLabelText("Completed with a warning")).toBeNull()
  expect(screen.getByText("Provider unavailable")).toBeTruthy()
})
