import { describe, expect, it } from "vitest"
import {
  DERIVED_STEP_WARNING_KINDS,
  LEGACY_SKIP_MESSAGE,
  LEGACY_UNREADABLE_SECTIONING_MESSAGE,
  STEP_WARNING_KINDS,
  StepWarning,
  StepWarningSource,
  StoredStepWarnings,
} from "../step-warning.js"

describe("StepWarning (SPEC-0021 §Step warnings)", () => {
  it("AC-39: sectioning-unreadable carries at most 20 page ids and a positive total", () => {
    const ids = Array.from({ length: 20 }, (_, i) => `pg${String(i + 1).padStart(3, "0")}`)
    expect(StepWarning.parse({ kind: "sectioning-unreadable", pageIds: ["pg004", "pg007"], total: 2 })).toEqual({
      kind: "sectioning-unreadable", pageIds: ["pg004", "pg007"], total: 2,
    })
    expect(StepWarning.safeParse({ kind: "sectioning-unreadable", pageIds: ids, total: 23 }).success).toBe(true)
    expect(StepWarning.safeParse({ kind: "sectioning-unreadable", pageIds: [...ids, "pg021"], total: 23 }).success).toBe(false)
    expect(StepWarning.safeParse({ kind: "sectioning-unreadable", pageIds: [], total: 0 }).success).toBe(false)
  })

  it("AC-43: source-assessment-outdated is a kind without counts", () => {
    expect(StepWarning.parse({ kind: "source-assessment-outdated", warning: 3 })).toEqual({ kind: "source-assessment-outdated" })
  })

  it("AC-25: the two source-assessment kinds are the derived ones, and every kind is listed", () => {
    expect(DERIVED_STEP_WARNING_KINDS).toEqual(["source-assessment", "source-assessment-outdated"])
    expect([...STEP_WARNING_KINDS].sort()).toEqual([
      "pages-skipped", "pages-unchanged", "sectioning-unreadable", "source-assessment", "source-assessment-outdated", "summary-missing",
    ])
  })

  it("AC-36: the envelope keeps the count of legacy parts apart from the warnings, and a step can read as mixed", () => {
    expect(StoredStepWarnings.parse({ completedAt: "t", items: [], legacyParts: 1 }).legacyParts).toBe(1)
    expect(StoredStepWarnings.parse({ completedAt: "t", items: [] }).legacyParts).toBeUndefined()
    expect(StoredStepWarnings.safeParse({ completedAt: "t", items: [], legacyParts: 0 }).success).toBe(false)
    expect(StepWarningSource.options).toEqual(["recorded", "legacy", "mixed"])
  })

  it("AC-27: the two frozen legacy patterns are anchored", () => {
    expect("Completed — 3 page(s) skipped".match(LEGACY_SKIP_MESSAGE)?.[1]).toBe("3")
    const released = "SECTIONING_INPUT_UNREADABLE: pg004, pg007; total=2"
    expect(released.match(LEGACY_UNREADABLE_SECTIONING_MESSAGE)?.slice(1)).toEqual(["pg004, pg007", "2"])
    expect(LEGACY_UNREADABLE_SECTIONING_MESSAGE.test(`Completed with unreadable sectioning input. ${released}`)).toBe(false)
    expect(LEGACY_UNREADABLE_SECTIONING_MESSAGE.test(`${released}.`)).toBe(false)
    expect(LEGACY_UNREADABLE_SECTIONING_MESSAGE.test("SECTIONING_INPUT_UNREADABLE: pg004; total=0")).toBe(false)
  })
})
