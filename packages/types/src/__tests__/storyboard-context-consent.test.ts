import { describe, expect, it } from "vitest"
import { StoryboardContextClosureReceipt, StoryboardContextPreparationIntent, StoryboardContextPreparationRequest, StoryboardPageProtection, StoryboardRenderRequest, StoryboardConsent } from "../storyboard-preservation.js"

describe("Storyboard context consent transport", () => {

  it("keeps request instruction normalization and optional consent separate", () => {
    const request = { pageId: "p1", origin: { kind: "section-rerender", scope: "section", userInstruction: "  user  ", automaticInstruction: "  automatic  " } }
    expect(StoryboardRenderRequest.parse(request)).toEqual({ ...request, origin: { ...request.origin, userInstruction: "user" }, sectionIds: [] })
    expect(StoryboardRenderRequest.safeParse({ ...request, origin: { ...request.origin, captured: {} } }).success).toBe(false)
    expect(StoryboardConsent.safeParse({ action: "stage", inputReceipt: "a".repeat(64), pages: [], captured: {} }).success).toBe(false)
  })

  it("rejects unrecognized evidence and malformed receipt identities", () => {
    const receipt = { definition: "storyboard-context-closure-v1", pageId: "p1", requestDigest: "a".repeat(64), closureDigest: "b".repeat(64) }
    expect(StoryboardContextClosureReceipt.parse(receipt)).toEqual(receipt)
    expect(StoryboardContextClosureReceipt.safeParse({ ...receipt, captured: {} }).success).toBe(false)
    expect(StoryboardContextClosureReceipt.safeParse({ ...receipt, closureDigest: "invalid" }).success).toBe(false)
    expect(StoryboardContextClosureReceipt.safeParse({ ...receipt, definition: "future" }).success).toBe(false)
  })

  it("does not accept capture authority or targeted preparation without prior consent", () => {
    expect(StoryboardContextPreparationIntent.safeParse({ kind: "stage" }).success).toBe(true)
    expect(StoryboardContextPreparationIntent.safeParse({ kind: "stage", captured: {} }).success).toBe(false)
    expect(StoryboardContextPreparationIntent.safeParse({ kind: "targeted", request: {
      pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["s1"],
    } }).success).toBe(false)
    const consent = { action: "section", inputReceipt: "a".repeat(64), pages: [], sectionIds: ["s1"] }
    const intent = { kind: "targeted", request: { pageId: "p1", origin: { kind: "section-rerender", scope: "section" }, sectionIds: ["s1"] }, priorConsent: consent }
    expect(StoryboardContextPreparationRequest.safeParse({ intent }).success).toBe(true)
    expect(StoryboardContextPreparationRequest.safeParse({ intent, snapshot: {} }).success).toBe(false)
    expect("contextReceipt" in StoryboardPageProtection.shape).toBe(false)
  })

})
