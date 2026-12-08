import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { createProviderRegistry } from "@adt/llm"
import { createBookStorage } from "@adt/storage"
import { PageSectioningOutput, type AppConfig } from "@adt/types"
import { captureFixedStoryboardGeneration, captureReflowableStoryboardGeneration, fingerprintStoryboardReviewAssets, fingerprintStoryboardTemplate } from "./storyboard-generation-service.js"

let root: string, storage: ReturnType<typeof createBookStorage>, promptsDir: string
const config = (): AppConfig => ({ role_types: {}, structure_types: {}, default_model: "openai:gpt-4o",
  default_render_strategy: "llm", render_strategies: { llm: { render_type: "llm", config: { prompt: "render", temperature: 0.3 } } } })
const tree = () => PageSectioningOutput.parse({ reasoning: "diagnostics", sections: [1, 2].map(n => ({
  sectionId: `s${n}`, sectionType: "text", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false,
  nodes: [{ nodeId: `t${n}`, role: "text", text: `Text ${n}`, isPruned: false }],
})) })
const capture = (appConfig = config()) => captureReflowableStoryboardGeneration({ storage, label: "book", pageId: "p1", config: appConfig,
  booksDir: root, promptsDir, credentials: { openai: { apiKey: "disposable-never-sent" } } })
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-recipe-inputs-"))
  storage = createBookStorage("book", root)
  promptsDir = path.join(root, "prompts"); fs.mkdirSync(promptsDir)
  fs.writeFileSync(path.join(promptsDir, "render.liquid"), '{% chat role: "user" %}Render {{ nodes | json }}{% endchat %}')
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Text", pageImage: { imageId: "p1_page", buffer: Buffer.from("page pixels"),
    hash: "pixels", width: 100, height: 100, format: "png" }, images: [] })
  storage.putNodeData("page-sectioning", "p1", tree())
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Recipe collection must not use provider transport") }))
})
afterEach(() => { vi.unstubAllGlobals(); storage.close(); fs.rmSync(root, { recursive: true, force: true }) })

it("AC-18: real selected source versions and attempts do not replace consumed-input comparison", () => {
  const before = capture().recipe
  const same = tree(); same.reasoning = "different diagnostics"
  storage.putNodeData("page-sectioning", "p1", same)
  storage.markStepCompleted("web-rendering")
  const changedSettings = config(); changedSettings.concurrency = 2; changedSettings.start_page = 1
  expect(capture(changedSettings).recipe).toEqual(before)
  const changed = tree(); changed.sections[1].nodes[0].text = "New B"
  storage.putNodeData("page-sectioning", "p1", changed)
  const next = capture().recipe
  expect(next.owners[0]).toEqual(before.owners[0])
  expect(next.owners[1]).not.toEqual(before.owners[1])
  expect(fetch).not.toHaveBeenCalled()
})

it("AC-18: selected prompt contents override paths/history; effective model settings change evidence", () => {
  const first = capture().recipe
  const localPrompts = path.join(root, "book", "prompts"); fs.mkdirSync(localPrompts, { recursive: true })
  fs.copyFileSync(path.join(promptsDir, "render.liquid"), path.join(localPrompts, "render.liquid"))
  expect(capture().recipe).toEqual(first)
  fs.writeFileSync(path.join(localPrompts, "render.liquid"), "Changed selected prompt")
  expect(capture().recipe.signature).not.toBe(first.signature)
  fs.rmSync(path.join(localPrompts, "render.liquid"))
  const temperature = config(); temperature.render_strategies!.llm.config!.temperature = 0.8
  expect(capture(temperature).recipe.signature).not.toBe(first.signature)
  const model = config(); model.default_model = "openai:gpt-4.1"
  expect(capture(model).recipe.signature).not.toBe(first.signature)
})

it("AC-18: recipes bind effective render, answer and independent review inference settings without transport", () => {
  const transport = vi.fn(() => { throw new Error("Recipe must not generate") })
  const registry = createProviderRegistry().register({ manifest: {
    id: "fixture", displayName: "Fixture", modalities: ["structured-text"], credentialFields: [],
    capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: true,
      reasoningEfforts: [{ models: ".*", efforts: ["low", "high"], default: "low" }] } },
  }, credentialSchema: z.object({}), cacheFingerprint: () => ({ adapterVersion: "fixture" }),
  createStructuredTextBackend: () => ({ generateStructured: transport }) }).freeze()
  const webAssetsDir = path.join(root, "assets"); fs.mkdirSync(webAssetsDir)
  fs.writeFileSync(path.join(promptsDir, "answer.liquid"), "Answer")
  fs.writeFileSync(path.join(promptsDir, "review.liquid"), "Review")
  const configured: AppConfig = { ...config(), default_model: "fixture:render", default_reasoning_effort: "low",
    visual_review: { model: "fixture:review", reasoning_effort: "low" },
    render_strategies: { llm: { render_type: "activity", config: { prompt: "render", answer_prompt: "answer",
      visual_refinement: { enabled: true, prompt: "review" } } } } }
  const recipe = (appConfig: AppConfig) => captureReflowableStoryboardGeneration({ storage, label: "book", pageId: "p1",
    config: appConfig, booksDir: root, promptsDir, webAssetsDir, registry }).recipe
  const original = recipe(configured)
  const renderEffort = structuredClone(configured); renderEffort.default_reasoning_effort = "high"
  expect(recipe(renderEffort).signature).not.toBe(original.signature)
  const clamped = structuredClone(renderEffort); clamped.default_reasoning_effort = "max"
  expect(recipe(clamped)).toEqual(recipe(renderEffort))
  const strategy = structuredClone(configured); strategy.render_strategies!.llm.config!.reasoning_effort = "high"
  expect(recipe(strategy)).toEqual(recipe(renderEffort))
  const reviewEffort = structuredClone(configured); reviewEffort.visual_review!.reasoning_effort = "high"
  expect(recipe(reviewEffort).signature).not.toBe(original.signature)
  const reviewModel = structuredClone(configured); reviewModel.visual_review!.model = "fixture:other-review"
  expect(recipe(reviewModel).signature).not.toBe(original.signature)
  const disabledReview = structuredClone(reviewModel); disabledReview.render_strategies!.llm.config!.visual_refinement!.enabled = false
  const sameDisabled = structuredClone(disabledReview); sameDisabled.visual_review = configured.visual_review
  expect(recipe(disabledReview)).toEqual(recipe(sameDisabled))
  expect(transport).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled()
})

it("AC-18: actual image bytes and shared page references participate without version-only invalidation", () => {
  const first = capture().recipe
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "irrelevant extracted plain text", pageImage: { imageId: "p1_page",
    buffer: Buffer.from("new page pixels"), hash: "new", width: 100, height: 100, format: "png" }, images: [] })
  expect(capture().recipe.owners.every((owner, i) => owner.signature !== first.owners[i].signature)).toBe(true)
})

it("AC-18: templates read exact Liquid files/includes, ignoring unused LLM settings and prompt-version folders", () => {
  const dir = path.join(root, "templates"); fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, "page.liquid"), '{% include "_part" %}')
  fs.writeFileSync(path.join(dir, "_part.liquid"), "<p>one</p>")
  const template = config(); template.render_strategies = { llm: { render_type: "template", config: { template: "page" } } }
  const first = capture(template).recipe
  template.default_model = "not-a-provider:model"
  expect(capture(template).recipe).toEqual(first)
  fs.mkdirSync(path.join(dir, ".versions", "page"), { recursive: true })
  fs.writeFileSync(path.join(dir, ".versions", "page", ".current"), "2.liquid")
  fs.writeFileSync(path.join(dir, ".versions", "page", "2.liquid"), "not what Liquid.renderFile reads")
  expect(capture(template).recipe).toEqual(first)
  fs.writeFileSync(path.join(dir, "_part.liquid"), "<p>two</p>")
  expect(capture(template).recipe.signature).not.toBe(first.signature)
  expect(() => fingerprintStoryboardTemplate(dir, "../prompts/render")).toThrow("escapes")
  expect(fetch).not.toHaveBeenCalled()
})

it("AC-18: screenshot evidence covers language, nested CSS and used font bytes", () => {
  const dir = path.join(root, "web"); fs.mkdirSync(path.join(dir, "fonts"), { recursive: true })
  fs.writeFileSync(path.join(dir, "tailwind_css.css"), '@import "./theme.css";')
  fs.writeFileSync(path.join(dir, "theme.css"), ":root { --color: red; }")
  const first = fingerprintStoryboardReviewAssets(dir, "en")
  expect(fingerprintStoryboardReviewAssets(dir, "en")).toBe(first)
  expect(fingerprintStoryboardReviewAssets(dir, "ar")).not.toBe(first)
  fs.writeFileSync(path.join(dir, "theme.css"), ":root { --color: blue; }")
  const css = fingerprintStoryboardReviewAssets(dir, "en")
  expect(css).not.toBe(first)
  fs.writeFileSync(path.join(dir, "fonts", "Merriweather-VariableFont.woff2"), "changed font bytes")
  expect(fingerprintStoryboardReviewAssets(dir, "en")).not.toBe(css)
  expect(fetch).not.toHaveBeenCalled()
})

it("AC-18: compatibility: computed Liquid includes keep working with conservative dependency evidence", () => {
  const dir = path.join(root, "templates"); fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, "page.liquid"), '{% assign partial = "_part" %}{% include partial %}')
  fs.writeFileSync(path.join(dir, "_part.liquid"), "<p>one</p>")
  const before = fingerprintStoryboardTemplate(dir, "page")
  expect(fingerprintStoryboardTemplate(dir, "page")).toBe(before)
  fs.writeFileSync(path.join(dir, "_part.liquid"), "<p>two</p>")
  expect(fingerprintStoryboardTemplate(dir, "page")).not.toBe(before)
  expect(fetch).not.toHaveBeenCalled()
})

it("AC-18: fixed recipes respect the active window's shared scale and ignore semantic source", () => {
  storage.putNodeData("positioned-text", "p1", { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 200, renderHeight: 200 })
  storage.putNodeData("positioned-text", "p2", { drawItems: [], pageWidth: 200, pageHeight: 100, renderWidth: 400, renderHeight: 200 })
  storage.putNodeData("image-filtering", "p1", { images: [] })
  const first = captureFixedStoryboardGeneration(storage, "book", "p1", ["p1"])
  const semantic = tree(); semantic.sections[0].nodes[0].text = "unrelated semantic edit"
  storage.putNodeData("page-sectioning", "p1", semantic)
  expect(captureFixedStoryboardGeneration(storage, "book", "p1", ["p1"])).toEqual(first)
  expect(captureFixedStoryboardGeneration(storage, "book", "p1", ["p1", "p2"]).recipe.signature).not.toBe(first.recipe.signature)
  expect(() => captureFixedStoryboardGeneration(storage, "book", "p1", ["p2"])).toThrow("outside")
  expect(fetch).not.toHaveBeenCalled()
})
