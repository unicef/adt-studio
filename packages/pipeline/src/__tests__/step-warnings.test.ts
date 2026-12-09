import { describe, expect, it } from "vitest"
import { LEGACY_SKIP_MESSAGE, LEGACY_UNREADABLE_SECTIONING_MESSAGE, STEP_WARNING_KINDS, type StepWarning } from "@adt/types"
import { formatStepWarnings, pagesSkippedWarning, persistStepCompletion, sectioningUnreadableWarning } from "../step-warnings.js"

const every: StepWarning[] = [
  { kind: "pages-skipped", count: 3 },
  { kind: "pages-unchanged", pages: [{ pageId: "pg002", error: "HTTP 500" }] },
  { kind: "summary-missing", error: "timeout" },
  { kind: "sectioning-unreadable", pageIds: ["pg004", "pg007"], total: 2 },
  { kind: "source-assessment", warning: 2, critical: 1, incompletePages: 4 },
  { kind: "source-assessment-outdated" },
]
const RELEASED_UNREADABLE = "SECTIONING_INPUT_UNREADABLE: pg004, pg007; total=2"

describe("pagesSkippedWarning (SPEC-0021 §Step warnings, AC-30)", () => {
  it("names the skipped pages in page order, or gives no warning when none were skipped", () => {
    expect(pagesSkippedWarning(new Set())).toBeUndefined()
    expect(pagesSkippedWarning(undefined)).toBeUndefined()
    expect(pagesSkippedWarning(new Set(["pg010", "pg002"]))).toEqual({ kind: "pages-skipped", count: 2, pageIds: ["pg002", "pg010"] })
    // A spread's id joins both page numbers (pg002003): it sorts between its neighbours.
    expect(pagesSkippedWarning(["pg010", "pg002003", "pg001"])?.pageIds).toEqual(["pg001", "pg002003", "pg010"])
  })
})

describe("sectioningUnreadableWarning (SPEC-0021 §Step warnings, AC-39)", () => {
  it("AC-39: names the first 20 unreadable pages, in the page order it is given, and counts them all", () => {
    expect(sectioningUnreadableWarning([])).toBeUndefined()
    expect(sectioningUnreadableWarning(["pg004", "pg007"])).toEqual({ kind: "sectioning-unreadable", pageIds: ["pg004", "pg007"], total: 2 })
    // The caller's order is the book's page order; ids are not sorted (a spread is pg002003).
    expect(sectioningUnreadableWarning(["pg001", "pg002003", "pg010"])).toMatchObject({ pageIds: ["pg001", "pg002003", "pg010"] })
    const many = Array.from({ length: 23 }, (_, i) => `pg${String(i + 1).padStart(3, "0")}`)
    const warning = sectioningUnreadableWarning(many)
    expect(warning).toMatchObject({ kind: "sectioning-unreadable", total: 23 })
    expect(warning?.kind === "sectioning-unreadable" && warning.pageIds).toEqual(many.slice(0, 20))
  })
})

describe("formatStepWarnings (SPEC-0021 §Step warnings)", () => {
  it("renders nothing for no warnings", () => {
    expect(formatStepWarnings(undefined)).toBeUndefined()
    expect(formatStepWarnings([])).toBeUndefined()
  })

  it("renders one English sentence for all of a step's warnings", () => {
    expect(formatStepWarnings([{ kind: "pages-skipped", count: 3 }])).toBe("Completed with 3 page(s) skipped.")
    expect(formatStepWarnings([{ kind: "pages-skipped", count: 2, pageIds: ["pg002", "pg010"] }])).toBe("Completed with 2 page(s) skipped: pg002, pg010.")
    expect(formatStepWarnings(every)).toBe(
      "Completed with 3 page(s) skipped; 1 page(s) kept their extracted images unchanged after a failure: pg002 (HTTP 500); " +
      "no book summary after a failure: timeout; unreadable sectioning input; " +
      "source assessment: 2 warning(s), 1 critical, not fully assessed on 4 page(s); " +
      `an outdated source assessment (the pages changed after it). ${RELEASED_UNREADABLE}`,
    )
  })

  it("every kind has an English rendering", () => {
    expect(every.map((warning) => warning.kind).sort()).toEqual([...STEP_WARNING_KINDS].sort())
    for (const warning of every) expect(formatStepWarnings([warning])).toMatch(/^Completed with \S/)
  })

  it("AC-39: unreadable sectioning input keeps the released text after a leading sentence", () => {
    const unreadable: StepWarning = { kind: "sectioning-unreadable", pageIds: ["pg004", "pg007"], total: 2 }
    expect(formatStepWarnings([unreadable])).toBe(`Completed with unreadable sectioning input. ${RELEASED_UNREADABLE}`)
    // With a skip next to it, the step's message carries both and still ends with the released text.
    expect(formatStepWarnings([{ kind: "pages-skipped", count: 1, pageIds: ["pg002"] }, unreadable])).toBe(
      `Completed with 1 page(s) skipped: pg002; unreadable sectioning input. ${RELEASED_UNREADABLE}`,
    )
    // All of the (at most 20) ids are printed, as the released text does, with the full total.
    const twenty = Array.from({ length: 20 }, (_, i) => `pg${String(i + 1).padStart(3, "0")}`)
    expect(formatStepWarnings([{ kind: "sectioning-unreadable", pageIds: twenty, total: 23 }])).toContain(
      `SECTIONING_INPUT_UNREADABLE: ${twenty.join(", ")}; total=23`,
    )
  })

  it("AC-27: never matches either frozen legacy pattern, so only text an older app wrote is adapted", () => {
    for (const warning of every) {
      expect(formatStepWarnings([warning])).not.toMatch(LEGACY_SKIP_MESSAGE)
      expect(formatStepWarnings([warning])).not.toMatch(LEGACY_UNREADABLE_SECTIONING_MESSAGE)
    }
    expect(formatStepWarnings(every)).not.toMatch(LEGACY_UNREADABLE_SECTIONING_MESSAGE)
  })

  it("never equals the frozen legacy skip literal, so only text an older app wrote is adapted", () => {
    for (const warning of every) {
      expect(formatStepWarnings([warning])).not.toMatch(LEGACY_SKIP_MESSAGE)
    }
    for (const count of [1, 2, 99]) {
      expect(formatStepWarnings([{ kind: "pages-skipped", count }])).not.toMatch(LEGACY_SKIP_MESSAGE)
    }
  })
})

describe("persistStepCompletion (SPEC-0021 §Step warnings, AC-25)", () => {
  const record = () => {
    const calls: unknown[][] = []
    return { calls, storage: { markStepCompleted: (...args: unknown[]) => { calls.push(args) } } }
  }
  const skip: StepWarning = { kind: "pages-skipped", count: 1, pageIds: ["pg002"] }
  const assessment: StepWarning = { kind: "source-assessment", warning: 2, critical: 0, incompletePages: 0 }

  it("AC-25: writes the persisted warnings and a message that renders only them", () => {
    const { calls, storage } = record()
    const warnings = [skip, assessment]
    persistStepCompletion(storage, { step: "extract", warnings, message: formatStepWarnings(warnings) })
    expect(calls).toEqual([["extract", "Completed with 1 page(s) skipped: pg002.", [skip]]])
  })

  it("AC-25: a completion whose only warnings are derived is stored clean, with no message", () => {
    const { calls, storage } = record()
    for (const derived of [assessment, { kind: "source-assessment-outdated" } as const]) {
      persistStepCompletion(storage, { step: "extract", warnings: [derived], message: formatStepWarnings([derived]) })
    }
    expect(calls).toEqual([["extract", undefined, []], ["extract", undefined, []]])
  })

  it("AC-25: a clean completion keeps the message its step gave, if any", () => {
    const { calls, storage } = record()
    persistStepCompletion(storage, { step: "glossary" })
    persistStepCompletion(storage, { step: "glossary", message: "13 terms" })
    expect(calls).toEqual([["glossary", undefined, []], ["glossary", "13 terms", []]])
  })
})
