import { expect, it } from "vitest"
import type { MergePreview } from "@/api/client"
import { differingSettings, includedStages, stagesToRerun } from "./partsText"

it("names what a part holds by step, in pipeline order", () => {
  const preview = {
    addedPageNumbers: [4, 5],
    replacedPageNumbers: [6],
    coverage: [
      { node: "web-rendering", pages: 2 },
      { node: "image-filtering", pages: 3 },
      { node: "page-sectioning", pages: 3 },
      { node: "something-internal", pages: 3 },
    ],
  } as unknown as MergePreview
  expect(includedStages(preview)).toEqual([
    { slug: "extract", pages: 3 },
    { slug: "sectioning", pages: 3 },
    { slug: "storyboard", pages: 2 },
  ])
})

it("puts the stages to run again in pipeline order, with packaging as the accessibility check", () => {
  expect(stagesToRerun(["package", "storyboard", "sectioning"])).toEqual(["sectioning", "storyboard", "validation"])
})

it("tells which steps' settings differ, never the raw keys", () => {
  expect(differingSettings(["editing_language", "render_strategies", "role_types", "a_new_key"])).toEqual({ slugs: ["sectioning", "storyboard"], language: true })
})
