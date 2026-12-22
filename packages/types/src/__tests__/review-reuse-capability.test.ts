import { expect, it } from "vitest"
import { CurrentStoryboardReviewReuse } from "../review-reuse-capability.js"
const valid = { scope: "current-process", capability: { reusable: false, reason: "custom-application-code-without-identity" } }
it("clones and freezes both levels without allowing diagnostic fields to become authority", () => {
  const parsed = CurrentStoryboardReviewReuse.parse(valid)
  expect(parsed).not.toBe(valid)
  expect(parsed.capability).not.toBe(valid.capability)
  expect(Object.isFrozen(parsed)).toBe(true)
  expect(Object.isFrozen(parsed.capability)).toBe(true)
})
it.each([
  { ...valid, scope: "historical" },
  { ...valid, capability: { ...valid.capability, secret: "path" } },
  { ...valid, capability: { ...valid.capability, identityKind: "shipped-bytes" } },
  { ...valid, capability: { reusable: true, identityKind: "shipped-bytes", reason: valid.capability.reason } },
])("rejects invalid or mixed diagnostic vocabulary %j", value => {
  expect(CurrentStoryboardReviewReuse.safeParse(value).success).toBe(false)
})
