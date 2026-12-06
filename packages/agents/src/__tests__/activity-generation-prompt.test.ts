import { describe, expect, it } from "vitest"
import { ACTIVITY_GENERATION_SYSTEM_PROMPT } from "../prompts/activity-generation.js"

describe("custom-activity contract", () => {
  it("AC-13: limits case-insensitive grading to while the reader's uppercase setting is on", () => {
    const prompt = ACTIVITY_GENERATION_SYSTEM_PROMPT
    expect(prompt).toContain("document.documentElement.hasAttribute('data-uppercase')")
    expect(prompt).toContain("compare without regard to case")
    expect(prompt).toContain("When the attribute is absent, compare exactly as the activity requires.")
  })
})
