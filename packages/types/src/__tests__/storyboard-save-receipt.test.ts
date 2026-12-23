import { describe, expect, it } from "vitest"
import { BookConfigSaveReceipt, StoryboardSettingsContextTransition } from "../book-config-save.js"
import { AppConfig } from "../config.js"

describe("Storyboard saved configuration receipts", () => {
  it("preserves the existing successful Save response without transition fields", () => {
    const saved = { config: {}, activeConfig: { merged: AppConfig.parse({ structure_types: {}, role_types: {} }), hasBookOverride: false } }
    expect(BookConfigSaveReceipt.parse(saved)).toEqual(saved)
  })

  it("forbids authoritative fields in unavailable acknowledgement branches", () => {
    expect(BookConfigSaveReceipt.parse({ savedState: "unavailable" })).toEqual({ savedState: "unavailable" })
    expect(BookConfigSaveReceipt.safeParse({ savedState: "unavailable", config: {} }).success).toBe(false)
    expect(BookConfigSaveReceipt.safeParse({ savedState: "unavailable", storyboardContextTransition: { status: "review-required" } }).success).toBe(false)
    const protectionUnavailable = { config: {}, activeConfig: { merged: AppConfig.parse({ structure_types: {}, role_types: {} }), hasBookOverride: true }, storyboardProtectionUnavailable: true }
    expect(BookConfigSaveReceipt.safeParse(protectionUnavailable).success).toBe(true)
    expect(BookConfigSaveReceipt.safeParse({ ...protectionUnavailable, storyboardContextTransition: { status: "review-required" } }).success).toBe(false)
  })

  it("cannot attach replacement authority to acknowledged refusal outcomes", () => {
    for (const status of ["review-required", "conflict", "preparation-failed"]) {
      expect(StoryboardSettingsContextTransition.parse({ status })).toEqual({ status })
      expect(StoryboardSettingsContextTransition.safeParse({ status, consent: {} }).success).toBe(false)
    }
    expect(StoryboardSettingsContextTransition.safeParse({ status: "ready" }).success).toBe(false)
  })
})
