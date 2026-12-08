import { describe, expect, it } from "vitest"
import { stepAt, stepShown, type StepFacts } from "./steps"

const facts = (f: Partial<StepFacts>): StepFacts => ({ ready: true, read: true, run: null, checkAt: "kind", ...f })

describe("stepAt", () => {
  it("is Upload until a PDF is ready, then Reading until the book is read", () => {
    expect(stepAt(facts({ ready: false, read: false }))).toBe("upload")
    expect(stepAt(facts({ read: false }))).toBe("reading")
  })
  it("is Check on its screens and Set up on the summary", () => {
    expect(stepAt(facts({ checkAt: "pages" }))).toBe("check")
    expect(stepAt(facts({ checkAt: "name" }))).toBe("create")
  })
  it("stays at Set up while setting up and once done", () => {
    expect(stepAt(facts({ checkAt: "name", run: "saving" }))).toBe("create")
    expect(stepAt(facts({ checkAt: "name", run: "done" }))).toBe("create")
  })
  it("treats a failed set-up like none: an Edit opens Check again", () => {
    expect(stepAt(facts({ checkAt: "name", run: "failed" }))).toBe("create")
    expect(stepAt(facts({ checkAt: "kind", run: "failed" }))).toBe("check")
  })
})

describe("stepShown", () => {
  it("shows a passed step opened from the stepper", () => {
    expect(stepShown("upload", "check")).toBe("upload")
  })
  it("never shows a step past the one the flow is at", () => {
    expect(stepShown("check", "check")).toBe("check")
    expect(stepShown("create", "check")).toBe("check")
    expect(stepShown(null, "create")).toBe("create")
  })
})
