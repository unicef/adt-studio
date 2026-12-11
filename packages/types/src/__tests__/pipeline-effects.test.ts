import { describe, expect, it } from "vitest"
import {
  CATALOG_OUTPUT_NODES,
  EXTRACT_CONTENT_TOKEN_NODES,
  EXTRACT_OWNED_NODES,
  STAGE_OUTPUT_NODES,
  IMAGE_SET_CHANGE_CLEAR_NODE_TYPES,
  IMAGE_SET_CHANGE_CLEAR_STAGES,
  IMAGE_SET_CHANGE_CLEAR_STEPS,
  getStageClearNodes,
  getStageRerunClearNodes,
  getCacheResourcesForNode,
  getCacheResourcesForStageOutput,
  getCacheResourcesForStageClear,
} from "../pipeline-effects.js"
import { STAGE_ORDER } from "../pipeline.js"

describe("pipeline effects", () => {
  it("keeps image-set reset nodes, steps, and warning stages aligned", () => {
    expect(IMAGE_SET_CHANGE_CLEAR_NODE_TYPES).toContain("image-captioning")
    expect(IMAGE_SET_CHANGE_CLEAR_STEPS).toContain("image-translation")
    expect(IMAGE_SET_CHANGE_CLEAR_STAGES).toEqual([
      "captions",
      "easy-read",
      "translate",
      "speech",
      "package",
    ])
  })

  it("includes transitive downstream nodes in clear set", () => {
    expect(getStageClearNodes("quizzes")).toEqual([
      "quiz-generation",
      "catalog-translation",
      "core-tts-catalog",
      "image-translation",
      "text-catalog-translation",
      "tts",
      "word-timestamps",
      "package-web",
      "accessibility-assessment",
    ])
  })

  it("retains authored units when upstream completion is cleared", () => {
    expect(getStageClearNodes("glossary")).toContain("glossary")
    expect(getStageRerunClearNodes("glossary", "glossary")).not.toContain("glossary")
    expect(getStageRerunClearNodes("storyboard", "package")).not.toContain("glossary")
    expect(getStageClearNodes("storyboard")).toContain("glossary")
    expect(getStageRerunClearNodes("storyboard", "storyboard")).not.toContain("glossary")
    for (const node of ["page-sectioning", "toc-generation", "quiz-generation", "web-rendering"]) {
      expect(getStageRerunClearNodes("sectioning", "sectioning")).not.toContain(node)
    }
  })

  it("keeps merge inputs while clearing derived speech timestamps", () => {
    const translateRerun = getStageRerunClearNodes("translate", "translate")
    expect(translateRerun).not.toContain("core-tts-catalog")

    const speechRerun = getStageRerunClearNodes("speech", "speech")
    expect(speechRerun).not.toContain("tts")
    expect(speechRerun).toContain("word-timestamps")
  })

  it("derives stage-clear cache resources from cleared nodes", () => {
    expect(getCacheResourcesForStageClear("quizzes")).toEqual([
      "pages",
      "quizzes",
      "text-catalog",
      "tts",
      "step-status",
      "debug",
    ])
  })

  it("derives stage-output cache resources from produced nodes", () => {
    expect(getCacheResourcesForStageOutput("translate")).toEqual([
      "pages",
      "text-catalog",
      "tts",
      "step-status",
    ])
    expect(getCacheResourcesForStageOutput("speech")).toEqual([
      "tts",
      "step-status",
    ])
    expect(getCacheResourcesForNode("word-timestamps")).toEqual(["tts"])
  })

  it("maps metadata node to book/list resources", () => {
    expect(getCacheResourcesForNode("metadata")).toEqual(["books", "book"])
  })

  it("AC-7: element-audio is registered but never a catalog output or clear list", () => {
    expect(getCacheResourcesForNode("element-audio")).toEqual([])
    expect(CATALOG_OUTPUT_NODES).not.toContain("element-audio")
    expect(IMAGE_SET_CHANGE_CLEAR_NODE_TYPES).not.toContain("element-audio")
    for (const stage of STAGE_ORDER) {
      expect(getStageClearNodes(stage)).not.toContain("element-audio")
      for (const to of STAGE_ORDER) {
        expect(getStageRerunClearNodes(stage, to)).not.toContain("element-audio")
      }
    }
  })

  it("registers source-assessment as an extract output with extract's cache resources", () => {
    expect(STAGE_OUTPUT_NODES.extract).toContain("source-assessment")
    expect(getCacheResourcesForNode("source-assessment")).toEqual(["books", "book", "pages"])
    expect(getCacheResourcesForNode("source-assessment")).toEqual(getCacheResourcesForNode("extract"))
  })

  it("AC-42: source-assessment is Extract-owned but outside the content token", () => {
    expect(EXTRACT_OWNED_NODES).toContain("source-assessment")
    expect(EXTRACT_CONTENT_TOKEN_NODES).toEqual(EXTRACT_OWNED_NODES.filter(node => node !== "source-assessment"))
  })

  it("names source-assessment in a clear list only when the run starts at extract", () => {
    expect(getStageClearNodes("extract")).toContain("source-assessment")
    for (const stage of STAGE_ORDER.filter((name) => name !== "extract")) {
      expect(getStageClearNodes(stage)).not.toContain("source-assessment")
      expect(getStageRerunClearNodes(stage, "package")).not.toContain("source-assessment")
    }
  })
})
