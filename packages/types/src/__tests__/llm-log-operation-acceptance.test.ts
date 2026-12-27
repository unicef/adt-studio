import { describe, expect, it } from "vitest"
import { LlmLogOperationAcceptance } from "../index.js"

describe("LlmLogOperationAcceptance", () => {
  const valid = { scope: "operation", operationId: "3063e59c-901b-4617-af23-dd1bc886483d", pageId: "p1", renderingVersions: [2, 5] }

  it("accepts the operation-level projection exactly", () => {
    expect(LlmLogOperationAcceptance.parse(valid)).toEqual(valid)
  })

  it.each([
    ["response-level scope", { ...valid, scope: "response" }],
    ["non-UUID operation", { ...valid, operationId: "not-a-uuid" }],
    ["empty page", { ...valid, pageId: "" }],
    ["no versions", { ...valid, renderingVersions: [] }],
    ["non-positive version", { ...valid, renderingVersions: [0] }],
    ["fractional version", { ...valid, renderingVersions: [1.5] }],
    ["response/cache claim", { ...valid, key: "a".repeat(64), acceptance: "accepted" }],
  ])("rejects %s", (_name, value) => {
    expect(LlmLogOperationAcceptance.safeParse(value).success).toBe(false)
  })
})
