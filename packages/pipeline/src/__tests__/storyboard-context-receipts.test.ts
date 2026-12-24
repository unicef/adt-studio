import { describe, expect, it } from "vitest"
import { StoryboardProtectionSnapshot, StoryboardRenderOrigin } from "@adt/types"
import { assertStoryboardContextClosures, storyboardContextClosureReceipt } from "../storyboard-context-receipts.js"

const hash = (char: string) => char.repeat(64)
const snapshot = () => StoryboardProtectionSnapshot.parse({
  targetLayout: "reflowable", layoutSwitch: false, inputReceipt: hash("a"), configurationReceipt: hash("b"), workCount: 1,
  pages: [{ pageId: "p1", pageNumber: 1, exists: true, classification: "manual", renderingVersion: 2, sourceVersion: 3,
    treeVersion: 0, activityVersion: 0, sectionIds: ["s1", "s2"], receipt: hash("c"), contentReceipt: hash("d") }],
})
const request = () => ({ pageId: "p1", origin: StoryboardRenderOrigin.parse({ kind: "section-rerender", scope: "section", userInstruction: " clarify ", automaticInstruction: " keep IDs " }), sectionIds: ["s1"] })
const evaluations = () => [{ sectionId: "s1", name: "web_generation_html", modelId: null, contextDigest: hash("e"), digest: hash("f"), outcome: "rendered" as const }]
const receipt = () => storyboardContextClosureReceipt(snapshot(), request(), hash("a"), evaluations(), ["s1"])

describe("additional context consent", () => {
  it("requires explicit static coverage instead of treating omitted preparation as static", () => {
    expect(() => assertStoryboardContextClosures([], undefined, ["p1"], ["p1"])).toThrow()
    expect(() => assertStoryboardContextClosures([], undefined, ["p1"], [])).toThrow()
    expect(() => assertStoryboardContextClosures([receipt()], undefined, ["p1"], [], ["p1"])).toThrow()
    expect(() => assertStoryboardContextClosures([], undefined, ["p1"], [], ["p1", "p1"])).toThrow()
  })

  it("rejects missing, failed, duplicate or out-of-scope section preparation", () => {
    expect(() => storyboardContextClosureReceipt(snapshot(), request(), hash("a"), [], ["s1"])).toThrow()
    expect(() => storyboardContextClosureReceipt(snapshot(), request(), hash("a"), evaluations(), ["s1", "s2"])).toThrow()
    expect(() => storyboardContextClosureReceipt(snapshot(), request(), hash("a"), [...evaluations(), ...evaluations()], ["s1"])).toThrow()
    expect(() => storyboardContextClosureReceipt(snapshot(), request(), hash("a"), [{ ...evaluations()[0], outcome: "missing-target" }], ["s1"])).toThrow()
  })

  it("accepts exact fresh evidence without changing the original page protection", () => {
    const state = snapshot(), original = JSON.stringify(state)
    const evidence = storyboardContextClosureReceipt(state, request(), hash("a"), evaluations(), ["s1"])
    expect(() => assertStoryboardContextClosures([evidence], [evidence], ["p1"], ["p1"])).not.toThrow()
    expect(JSON.stringify(state)).toBe(original)
    expect(Object.isFrozen(evidence)).toBe(true)
    expect(state.pages[0]).not.toHaveProperty("contextReceipt")
  })

  it("requires additional evidence for a replacement when fresh preparation discovers a closure", () => {
    expect(() => assertStoryboardContextClosures([receipt()], undefined, ["p1"], ["p1"])).toThrow("STORYBOARD_INPUT_CHANGED")
  })

  it("does not invent a client consent requirement for fresh ordinary work or static replacements", () => {
    expect(() => assertStoryboardContextClosures([receipt()], undefined, ["p1"], [])).not.toThrow()
    expect(() => assertStoryboardContextClosures([], undefined, ["p1"], ["p1"], ["p1"])).not.toThrow()
  })

  it.each(["requestDigest", "closureDigest"] as const)("rejects a mismatched %s", field => {
    const evidence = receipt()
    expect(() => assertStoryboardContextClosures([evidence], [{ ...evidence, [field]: hash("0") }], ["p1"], ["p1"])).toThrow("STORYBOARD_INPUT_CHANGED")
  })

  it("rejects duplicate, unexpected-page and no-longer-required evidence", () => {
    const evidence = receipt()
    expect(() => assertStoryboardContextClosures([evidence], [evidence, evidence], ["p1"], ["p1"])).toThrow()
    expect(() => assertStoryboardContextClosures([evidence], [{ ...evidence, pageId: "p2" }], ["p1"], ["p1"])).toThrow()
    expect(() => assertStoryboardContextClosures([], [evidence], ["p1"], ["p1"])).toThrow()
    expect(() => assertStoryboardContextClosures([evidence], [evidence], ["p1", "p1"], ["p1"])).toThrow()
    expect(() => assertStoryboardContextClosures([evidence], [evidence], ["p1"], ["p2"])).toThrow()
  })

  it("rejects replay after original protected source/output or effective base changes", () => {
    const old = receipt(), changed = snapshot()
    changed.pages[0].receipt = hash("0")
    const next = storyboardContextClosureReceipt(changed, request(), hash("a"), evaluations(), ["s1"])
    expect(() => assertStoryboardContextClosures([next], [old], ["p1"], ["p1"])).toThrow()
    const changedBase = storyboardContextClosureReceipt(snapshot(), request(), hash("0"), evaluations(), ["s1"])
    expect(() => assertStoryboardContextClosures([changedBase], [old], ["p1"], ["p1"])).toThrow()
  })

  it.each(["userInstruction", "automaticInstruction"] as const)("binds the exact validated %s and section scope", field => {
    const old = receipt(), changed = request()
    changed.origin[field] = "different"
    const next = storyboardContextClosureReceipt(snapshot(), changed, hash("a"), evaluations(), ["s1"])
    expect(() => assertStoryboardContextClosures([next], [old], ["p1"], ["p1"])).toThrow()
    changed.sectionIds = ["s2"]
    expect(() => storyboardContextClosureReceipt(snapshot(), changed, hash("a"), evaluations(), ["s1"])).toThrow("STORYBOARD_INPUT_CHANGED")
  })

  it("binds evaluated context and consumed-source/lookup evidence independently of unchanged original guards", () => {
    const old = receipt()
    for (const field of ["contextDigest", "digest"] as const) {
      const changed = evaluations()
      changed[0][field] = hash("0")
      const next = storyboardContextClosureReceipt(snapshot(), request(), hash("a"), changed, ["s1"])
      expect(next.requestDigest).toBe(old.requestDigest)
      expect(() => assertStoryboardContextClosures([next], [old], ["p1"], ["p1"])).toThrow()
    }
  })
})
