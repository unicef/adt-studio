// @vitest-environment jsdom
import { renderHook } from "@testing-library/react"
import { beforeEach, expect, it, vi } from "vitest"

const run = vi.hoisted(() => ({ stage: "done", steps: {} as Record<string, string>, source: {} as Record<string, string>, parts: {} as Record<string, number> }))
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ i18n: {}, t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStepLabelI18n: (step: string) => step }))
vi.mock("@/lib/step-warnings", () => ({ legacyCompletionNote: () => "older", mixedCompletionNote: (_i18n: unknown, parts: number) => `${parts} older parts` }))
vi.mock("@/hooks/use-book-run", () => ({
  useBookRun: () => ({ stageState: () => run.stage, stepState: (step: string) => run.steps[step] ?? "done", stepWarningSource: (step: string) => run.source[step], stepLegacyParts: (step: string) => run.parts[step] }),
}))
const { STAGE_BY_NAME } = await import("@adt/types")
const { useStepRunNotes } = await import("./useStepRunNotes")
const [first, second] = STAGE_BY_NAME.extract.steps.map((step) => step.name)
const notes = (slug = "extract") => renderHook(() => useStepRunNotes(slug)).result.current

beforeEach(() => Object.assign(run, { stage: "done", steps: {}, source: {}, parts: {} }))

it("has nothing to say of a plain finished step, or of a plugin that isn't one", () => {
  expect(notes()).toEqual([])
  expect(notes("preview")).toEqual([])
})

it("names the parts the last run skipped, and an older version's work", () => {
  run.steps = { [first]: "skipped" }
  run.source = { [second]: "legacy" }
  expect(notes()).toEqual([expect.stringMatching(new RegExp(`^${first}: not run last time`)), "older"])
})

it("says how many parts an older version completed", () => {
  run.source = { [first]: "mixed" }
  run.parts = { [first]: 3 }
  expect(notes()).toEqual(["3 older parts"])
})

it("stays quiet until the step has finished", () => {
  run.stage = "running"
  run.steps = { [first]: "skipped" }
  expect(notes()).toEqual([])
})
