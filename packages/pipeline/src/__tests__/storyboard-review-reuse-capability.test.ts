import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, expect, it } from "vitest"
import { createBookStorage } from "@adt/storage"
import { PageSectioningOutput, REVIEW_READ_BUDGET_CEILING, type AppConfig } from "@adt/types"
import { captureStoryboardInputs } from "../storyboard-captured-inputs.js"
import { createStoryboardGenerationDependencies, captureReflowableStoryboardGeneration } from "../storyboard-generation-inputs.js"
import { acceptStoryboardGeneration, inspectStoryboardGeneration } from "../storyboard-generation.js"
import { createReviewApplicationContext, defaultReviewResourceSource, readStoryboardReviewDescriptor,
  prepareStoryboardReviewResources, releasePreparedReviewResources } from "../storyboard-review-resources.js"

const cleanups: Array<() => void> = []
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup() })

it.each([
  { custom: false, outside: false, identity: undefined, reusable: true, review: true },
  { custom: true, outside: false, identity: undefined, reusable: false, review: true },
  { custom: true, outside: false, identity: "fixed-custom-v1", reusable: true, review: true },
  { custom: true, outside: true, identity: undefined, reusable: false, review: true },
  { custom: true, outside: true, identity: "fixed-custom-v1", reusable: false, review: true },
  { custom: true, outside: false, identity: undefined, reusable: false, review: false },
  { custom: true, outside: true, identity: "fixed-custom-v1", reusable: false, review: false },
  { custom: false, outside: false, identity: undefined, reusable: true, review: true, incomplete: true },
])("required bytes and process capability independently gate review currentness: %j", async scenario => {
  const incomplete = "incomplete" in scenario && scenario.incomplete === true
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "reuse-review-capability-")))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  const assets = path.join(root, "assets", "adt")
  const runtime = path.join(root, "apps", "adt-runtime", "src")
  const prompts = path.join(root, "prompts")
  for (const dir of [path.join(assets, "fonts"), runtime, prompts]) fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(assets, "base.bundle.min.js"), 'const classes = "underline"')
  fs.writeFileSync(path.join(assets, "fonts", "Merriweather-VariableFont.woff2"), "fixture-font")
  fs.writeFileSync(path.join(runtime, "held.tsx"), '<p className="italic" />')
  const outside = path.join(root, "private-book.html")
  fs.writeFileSync(outside, '<p class="p-[211px]">private</p>')
  fs.writeFileSync(path.join(assets, "custom.cjs"), `module.exports = { content: ${JSON.stringify(scenario.outside ? [outside] : [])} }`)
  fs.writeFileSync(path.join(assets, "tailwind_css.css"), '@import "tailwindcss";\n' + (scenario.custom ? `@config ${JSON.stringify(path.join(assets, "custom.cjs"))};\n` : ""))
  for (const name of ["render", "review"]) fs.writeFileSync(path.join(prompts, `${name}.liquid`), `{% chat role: "user" %}${name}{% endchat %}`)
  const storage = createBookStorage("book", root)
  cleanups.push(() => storage.close())
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Text", images: [], positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 },
    pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("pixels"), hash: "pixels", width: 100, height: 100, format: "png" } })
  storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse({ reasoning: "fixture", sections: [{
    sectionId: "s1", sectionType: "text", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false,
    nodes: [{ nodeId: "t1", role: "text", text: "Text", isPruned: false }],
  }] }))
  const config: AppConfig = { role_types: {}, structure_types: {}, default_model: "openai:gpt-4o", default_render_strategy: "llm",
    render_strategies: { llm: { render_type: "llm", config: { prompt: "render", visual_refinement: { enabled: scenario.review, prompt: "review" } } } } }
  const captured = captureStoryboardInputs(path.join(root, "book"), config, { promptsDir: prompts, resolveStyleguide: () => undefined })
  const context = await createReviewApplicationContext({ webAssetsDir: assets, suppliedIdentity: scenario.identity })
  const source = defaultReviewResourceSource(assets)
  const descriptor = readStoryboardReviewDescriptor(source,
    incomplete ? { ...REVIEW_READ_BUDGET_CEILING, maxBytes: 1 } : REVIEW_READ_BUDGET_CEILING, context)
  expect(descriptor.complete, JSON.stringify(descriptor.gaps)).toBe(!incomplete)
  expect(descriptor.reviewReuse.reusable).toBe(scenario.reusable)
  const prepare = () => prepareStoryboardReviewResources(source, descriptor,
    { contentStagingDir: path.join(root, "book", ".cache", "review"), applicationContext: context })
  const held = incomplete ? undefined : await prepare()
  if (held) {
    cleanups.push(() => releasePreparedReviewResources(held))
    expect(await held.resources.buildTailwindCss('<p class="p-[31px]">Text</p>')).toContain("31px")
  } else await expect(prepare()).rejects.toThrow()
  const dependencies = createStoryboardGenerationDependencies(captured, { descriptor, resources: held?.resources })
  expect(dependencies.screenshotRuntime("en").certified).toBe(scenario.reusable && !incomplete)
  const result = captureReflowableStoryboardGeneration({ storage, label: "book", pageId: "p1", dependencies,
    credentials: { openai: { apiKey: "fixture-never-sent" } } })
  const recipeReusable = (scenario.reusable && !incomplete) || !scenario.review
  expect(result.uncertifiedSectionIds).toEqual(recipeReusable ? [] : ["s1"])
  const rendering = { sections: [{ sectionId: "s1", sectionIndex: 0, sectionType: "text", reasoning: "fixture", html: "<p>Text</p>" }] }
  const accepted = acceptStoryboardGeneration({ recipe: result.recipe, rendering, renderingVersion: 1 })
  // Even a matching accepted output cannot hide an uncertified review owner.
  expect(inspectStoryboardGeneration({ recipe: result.recipe, rendering, renderingVersion: 1, evidence: accepted,
    uncertifiedSectionIds: result.uncertifiedSectionIds }).current).toBe(recipeReusable)
  const next = acceptStoryboardGeneration({ recipe: result.recipe, rendering, renderingVersion: 2,
    uncertifiedSectionIds: result.uncertifiedSectionIds })
  expect(Boolean(next.page)).toBe(recipeReusable)
})
