import { describe, expect, it } from "vitest"
import { protectedStagesFor } from "./protectedStages"

describe("protectedStagesFor", () => {
  it.each([
    ["extract", "extract", []],
    ["sectioning", "sectioning", ["sectioning"]],
    ["extract", "sectioning", ["sectioning"]],
    ["extract", "storyboard", ["sectioning"]],
    ["storyboard", "storyboard", ["storyboard"]],
    ["storyboard", "speech", ["storyboard", "toc"]],
    ["toc", "toc", ["toc"]],
    ["captions", "glossary", []],
    ["extract", "speech", ["sectioning", "toc"]],
    ["nonsense", "toc", ["sectioning", "storyboard", "toc"]],
  ])("%s → %s goes through %j", (from, to, expected) => {
    expect(protectedStagesFor(from, to)).toEqual(expected)
  })
})
