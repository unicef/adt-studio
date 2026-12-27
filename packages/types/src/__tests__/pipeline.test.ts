import { describe, expect, it } from "vitest"
import { CORE_STAGE_ORDER, IMPORTED_ADT_LOCKED_STAGES, IMPORTED_ADT_UNAVAILABLE_STAGES, PIPELINE } from "../pipeline.js"

describe("CORE_STAGE_ORDER", () => {
  it("contains the single pipeline path before the DAG branches", () => {
    expect(CORE_STAGE_ORDER).toEqual(["extract", "sectioning", "storyboard"])
  })

  it("preserves pipeline order", () => {
    const pipelineOrder = PIPELINE.map((stage) => stage.name)
    expect(CORE_STAGE_ORDER.map((stage) => pipelineOrder.indexOf(stage))).toEqual([0, 1, 2])
  })
})

describe("IMPORTED_ADT_LOCKED_STAGES", () => {
  // SPEC-0002: importing a bundle never creates a permanent Storyboard lock;
  // imported pages are protected per page, not by refusing the whole stage.
  it("locks only the stages that need the source PDF", () => {
    expect([...IMPORTED_ADT_LOCKED_STAGES]).toEqual(["extract", "sectioning"])
    expect([...IMPORTED_ADT_LOCKED_STAGES]).toEqual([...IMPORTED_ADT_UNAVAILABLE_STAGES])
    expect(IMPORTED_ADT_LOCKED_STAGES.has("storyboard")).toBe(false)
  })
})
