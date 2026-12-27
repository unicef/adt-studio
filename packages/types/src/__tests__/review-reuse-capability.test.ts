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

const outside = {
  scope: "current-process",
  capability: {
    reusable: false,
    reason: "declared-sources-outside-application",
    excludedDeclarations: [{ entryStylesheet: "web-assets/styles/custom.css", sourceOrdinal: 2 }],
    outputDifference: "unused-class-rules-and-theme-variables-omitted",
  },
}
it("retains immutable logical declaration labels without claiming config attribution", () => {
  const parsed = CurrentStoryboardReviewReuse.parse(outside)
  expect(parsed).toEqual(outside)
  if (parsed.capability.reusable || parsed.capability.reason !== "declared-sources-outside-application") throw new Error("wrong branch")
  expect(Object.isFrozen(parsed.capability.excludedDeclarations)).toBe(true)
  expect(Object.isFrozen(parsed.capability.excludedDeclarations[0])).toBe(true)
  expect(parsed.capability.excludedDeclarations[0]).not.toBe(outside.capability.excludedDeclarations[0])
})
it.each(["/Users/name/custom.css", "web-assets/../private.css", "web-assets/a/../../private.css", "web-assets//x.css", "web-assets/./x.css", "web-assets/C:/x.css", "web-assets/%2e%2e/x.css", "web-assets/a\\b.css", "web-assets/a\nb.css", "runtime-source/x.css"])("rejects unsafe or unsupported entry label %j", entryStylesheet => {
  expect(CurrentStoryboardReviewReuse.safeParse({ ...outside, capability: { ...outside.capability,
    excludedDeclarations: [{ entryStylesheet, sourceOrdinal: 1 }] } }).success).toBe(false)
})
it.each([
  { identityKind: "supplied-custom" },
  { reusable: true },
  { excludedDeclarations: [] },
  { excludedDeclarations: [outside.capability.excludedDeclarations[0], outside.capability.excludedDeclarations[0]] },
  { excludedDeclarations: [{ entryStylesheet: "web-assets/a.css", sourceOrdinal: 0 }] },
  { excludedDeclarations: [{ entryStylesheet: "web-assets/a.css", sourceOrdinal: 1, target: "/private/book" }] },
  { outputDifference: "identical" },
])("rejects incomplete, mixed-authority or leaking exclusion projection %j", amendment => {
  expect(CurrentStoryboardReviewReuse.safeParse({ ...outside, capability: { ...outside.capability, ...amendment } }).success).toBe(false)
})
