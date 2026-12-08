import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import type { Storage } from "@adt/storage"
import { createPromptEngine, fingerprintStructuredTextRequest, type ProviderRegistry, type ResolvedCredentials } from "@adt/llm"
import { ImageClassificationOutput, PageSectioningOutput, PositionedTextOutput, activityAnswersLLMSchema, visualReviewLLMSchema,
  webRenderingLLMSchema, type AppConfig, type ReasoningEffort, type StoryboardRenderResources } from "@adt/types"
import { buildStoryboardGenerationRecipe, buildFixedStoryboardGenerationRecipe } from "./storyboard-generation.js"
import { sectionFixedLayoutPage } from "./fixed-layout-rendering.js"
import { buildBookFontsPromptContext } from "./fonts-bundle.js"
import { buildRenderStrategyResolver, collectReferencedImageIds, collectSourcePageImages, type RenderConfig, type RenderPageInput } from "./web-rendering.js"
import { resolveVisualReviewModelId } from "./visual-review.js"
import { inputSignature } from "./output-freshness.js"
import { readTypography } from "./typography.js"
import { resolveBookLanguage, resolvePageDirection } from "./language-context.js"
import { resolveVisualReviewPrompt } from "./render-llm.js"

/** Conservative compatibility basis for computed Liquid dependency names. */
function liquidDirectoryContents(root: string): Array<[string, string]> {
  const visited = new Set<string>(), contents: Array<[string, string]> = []
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return
    const real = fs.realpathSync(dir)
    if (visited.has(real)) return
    visited.add(real)
    for (const entry of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, entry), stat = fs.statSync(file)
      if (stat.isDirectory()) walk(file)
      else if (stat.isFile() && file.endsWith(".liquid")) contents.push([path.relative(root, file), fs.readFileSync(file, "utf8")])
    }
  }
  walk(root)
  return contents
}

/** The supplied window is the preservation snapshot's active window. A targeted
 * action still consumes its neighbors' common fixed-layout scale. */
export function captureFixedStoryboardGeneration(storage: Storage, label: string, pageId: string, activePageIds: readonly string[]) {
  if (!activePageIds.includes(pageId)) throw new Error("Fixed recipe target is outside the captured window")
  let referenceWidth = 0
  for (const id of activePageIds) {
    let data: unknown
    try { data = storage.getLatestNodeData("positioned-text", id)?.data } catch (error) { if (!(error instanceof SyntaxError)) throw error }
    const parsed = PositionedTextOutput.safeParse(data)
    if (parsed.success && Math.round(parsed.data.pageWidth) > 0 && Math.round(parsed.data.pageHeight) > 0) {
      referenceWidth = Math.max(referenceWidth, Math.round(parsed.data.pageWidth))
    }
  }
  const page = storage.getPages().find(page => page.pageId === pageId)
  if (!page) throw new Error("Fixed recipe page is missing")
  const positioned = PositionedTextOutput.parse(storage.getLatestNodeData("positioned-text", pageId)?.data)
  const classification = ImageClassificationOutput.parse(storage.getLatestNodeData("image-filtering", pageId)?.data)
  const availableImageIds = new Set(classification.images.filter(image => !image.isPruned).map(image => image.imageId))
  const sectioning = sectionFixedLayoutPage({ pageId, pageNumber: page.pageNumber,
    viewport: { width: Math.round(positioned.pageWidth), height: Math.round(positioned.pageHeight) },
    drawItems: positioned.drawItems, availableImageIds })
  const imageDigests = new Map<string, string>()
  for (const item of positioned.drawItems) {
    if (item.kind === "image" && availableImageIds.has(item.imageId)) imageDigests.set(item.imageId, inputSignature(storage.getImageBase64(item.imageId)))
  }
  return { sectioning, recipe: buildFixedStoryboardGenerationRecipe({ pageId, section: sectioning.sections[0],
    referenceWidth, imageUrlPrefix: `/api/books/${label}/images`, imageDigests }) }
}

/** Template rendering uses Liquid.renderFile directly, without prompt variant or
 * .versions resolution. Fingerprint that exact root and its static partials. */
export function fingerprintStoryboardTemplate(templatesDir: string, name: string): string {
  const sources = new Map<string, string>()
  let dynamic = false
  const visit = (template: string) => {
    const file = path.resolve(templatesDir, template.replace(/\.liquid$/, "") + ".liquid")
    if (!file.startsWith(path.resolve(templatesDir) + path.sep)) throw new Error("Template path escapes template directory")
    if (sources.has(file)) return
    const content = fs.readFileSync(file, "utf8")
    sources.set(file, content)
    if (/{%-?\s*(?:include|render|layout)\s+[^"'\s]/.test(content)) dynamic = true
    for (const match of content.matchAll(/{%-?\s*(?:include|render|layout)\s+["']([^"']+)["']/g)) visit(match[1])
  }
  visit(name)
  if (dynamic) {
    // Liquid permits computed partial names. Keep that existing capability:
    // without executing the template during a reuse check, conservatively bind
    // all possible Liquid dependencies. Static shipped templates stay precise.
    // This fallback can invalidate on an unused partial edit, never claim a
    // changed computed dependency current or prevent ordinary rendering.
    return inputSignature({ selected: [...sources.values()], dynamic: liquidDirectoryContents(templatesDir) })
  }
  return inputSignature([...sources.values()])
}

/** Rendering dependencies read by buildPreviewTailwindCss/buildScreenshotHtml.
 * File paths/timestamps and output bundles are not freshness inputs. */
export function fingerprintStoryboardReviewAssets(webAssetsDir: string, language: string): string {
  const contents: Array<[string, string | null]> = []
  const seen = new Set<string>()
  const css = (file: string) => {
    file = path.resolve(file)
    if (seen.has(file)) return
    seen.add(file)
    const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null
    contents.push(["css", text])
    if (text) for (const match of text.matchAll(/@import\s+["'](\.[^"']+)["']/g)) css(path.resolve(path.dirname(file), match[1]))
  }
  css(path.join(webAssetsDir, "tailwind_css.css"))
  for (const file of ["base.bundle.min.js", "fonts/Merriweather-VariableFont.woff2", "fonts/Merriweather-Italic-VariableFont.woff2"]) {
    const absolute = path.join(webAssetsDir, file)
    contents.push([file, fs.existsSync(absolute) ? fs.readFileSync(absolute).toString("base64") : null])
  }
  const sourceRoot = path.resolve(webAssetsDir, "../../apps/adt-runtime/src")
  const visit = (dir: string) => {
    if (!fs.existsSync(dir)) return
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) visit(file)
      else if (entry.isFile()) contents.push([path.relative(sourceRoot, file), fs.readFileSync(file).toString("base64")])
    }
  }
  visit(sourceRoot)
  const require = createRequire(import.meta.url)
  // This stylesheet package exposes only a CSS "style" condition, so Node's
  // package.json export resolution cannot fingerprint it. Use the same upward
  // node_modules lookup as CSS import resolution and hash the consumed bytes.
  const animationCss = (require.resolve.paths("tw-animate-css") ?? []).map(root => path.join(root, "tw-animate-css/dist/tw-animate.css"))
    .find(file => fs.existsSync(file))
  contents.push(["tw-animate-css", animationCss ? fs.readFileSync(animationCss, "utf8") : null])
  const versions = ["postcss", "tailwindcss", "@tailwindcss/postcss", "playwright"].map(name => {
    try { return [name, JSON.parse(fs.readFileSync(require.resolve(`${name}/package.json`), "utf8")).version] }
    catch { return [name, null] }
  })
  return inputSignature({ definition: "storyboard-screenshot-v1", language, contents, versions,
    chromium: process.versions.chrome ?? null })
}

/** Shared input collector for planning, actual rendering and publication
 * revalidation. Reads selected source/asset values, not step-run telemetry. */
export function captureReflowableStoryboardGeneration(options: {
  storage: Storage; label: string; pageId: string; config: AppConfig
  booksDir: string; promptsDir: string; configPath?: string; webAssetsDir?: string
  credentials?: ResolvedCredentials; registry?: ProviderRegistry
  sectionIds?: readonly string[]
  templatesDir?: string
  styleguideContent?: string
  freshReviewPrompts?: ReadonlyMap<string, string>
  instructedSectionIds?: readonly string[]
  fingerprintReviewAssets?: typeof fingerprintStoryboardReviewAssets
}) {
  const { storage, label, pageId, config } = options
  const source = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", pageId)?.data)
  const sectioning = options.sectionIds ? { ...source, sections: source.sections.map(section =>
    options.sectionIds!.includes(section.sectionId) ? section : { ...section, isPruned: true }) } : source
  const baseResolver = buildRenderStrategyResolver(config)
  const activeLlmSections = sectioning.sections.filter(section => !section.isPruned &&
    ["llm", "activity"].includes(baseResolver(section.sectionType).renderType))
  const dimensions = new Map(storage.getPageImages(pageId).map(image => [image.imageId, image]))
  const images: RenderPageInput["images"] = new Map()
  const addImage = (imageId: string) => {
    const dims = dimensions.get(imageId) ?? storage.getImageDimensions(imageId)
    images.set(imageId, { base64: storage.getImageBase64(imageId), width: dims?.width, height: dims?.height })
  }
  for (const imageId of collectReferencedImageIds(sectioning.sections)) {
    if (images.has(imageId)) continue
    try { addImage(imageId) } catch { /* Preserve the renderer's missing-byte validation. */ }
  }
  const language = resolveBookLanguage(storage, config)
  const input: RenderPageInput = { label, pageId, sectioning, images,
    pageImageBase64: activeLlmSections.length ? storage.getPageImageBase64(pageId) : "",
    sourcePageImages: collectSourcePageImages(activeLlmSections, id => storage.getPageImageBase64(id)),
    styleguide: options.styleguideContent,
    bookFonts: buildBookFontsPromptContext(storage), typography: readTypography(storage),
    pageDirection: resolvePageDirection(language, config.output_languages) }
  // Without screenshot infrastructure the existing renderer does no review.
  const resolveConfig = (sectionType: string): RenderConfig => {
    const resolved = baseResolver(sectionType)
    return options.webAssetsDir ? resolved : { ...resolved, visualRefinement: undefined }
  }
  const promptRoots = [path.join(path.resolve(options.booksDir), label, "prompts"), options.promptsDir]
  const promptEngine = createPromptEngine(promptRoots,
    { basePromptModelId: config.base_prompt_model })
  const promptFingerprint = (name: string, modelId: string) => {
    try { return promptEngine.fingerprint(name, { modelId }) }
    catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith("Dynamic prompt includes need")) throw error
      // The catalog fingerprint cannot certify computed includes, but existing
      // Storyboard rendering can execute them. Preserve that capability without
      // assuming currentness from the root alone; bind all reachable Liquid
      // candidates, including selected version/model folders, conservatively.
      const selected = promptEngine.resolvePrompt(name, { modelId })
      return inputSignature({ selected: fs.readFileSync(selected.filePath, "utf8"), roots: promptRoots.map(liquidDirectoryContents) })
    }
  }
  const model = (modelId: string, schema: typeof webRenderingLLMSchema | typeof activityAnswersLLMSchema | typeof visualReviewLLMSchema,
    temperature: number, maxTokens: number, timeoutMs: number, reasoningEffort?: ReasoningEffort, looseSchema = false) => fingerprintStructuredTextRequest({ modelId, registry: options.registry,
      providerCredentials: options.credentials }, { schema, temperature, maxTokens, timeoutMs, reasoningEffort, looseSchema })
  let reviewAssets: string | undefined
  const resolveResources = (render: RenderConfig, sectionType: string, sectionId: string): StoryboardRenderResources => {
    if (render.renderType === "template") return { template: fingerprintStoryboardTemplate(options.templatesDir ?? path.join(path.dirname(options.promptsDir), "templates"), render.templateName) }
    const resources: StoryboardRenderResources = {
      prompt: promptFingerprint(render.promptName, render.modelId),
      model: model(render.modelId, webRenderingLLMSchema, render.temperature, 32768, render.timeoutMs, render.reasoningEffort),
    }
    if (render.renderType === "activity" && render.answerPromptName && sectionType !== "activity_ordering") {
      resources.answerPrompt = promptFingerprint(render.answerPromptName, render.modelId)
      resources.answerModel = model(render.modelId, activityAnswersLLMSchema, render.temperature, 4096, render.timeoutMs, render.reasoningEffort, true)
    }
    if (render.visualRefinement?.enabled && options.webAssetsDir) {
      const reviewModel = resolveVisualReviewModelId(config)
      resources.reviewPrompt = promptFingerprint(render.visualRefinement.promptName, reviewModel)
      resources.reviewModel = model(reviewModel, visualReviewLLMSchema, render.visualRefinement.temperature, 16384, render.visualRefinement.timeoutMs, render.visualRefinement.reasoningEffort)
      resources.screenshotRuntime = reviewAssets ??= (options.fingerprintReviewAssets ?? fingerprintStoryboardReviewAssets)(options.webAssetsDir, language)
      const instructed = options.instructedSectionIds?.includes(sectionId)
      const selected = instructed ? resolveVisualReviewPrompt(render.visualRefinement.promptName, true) : options.freshReviewPrompts?.get(sectionId)
      if (selected === "visual_review_flexible") {
        try { resources.freshReviewPrompt = { name: selected, digest: promptFingerprint(selected, reviewModel) } }
        catch (error) {
          // Missing old one-shot resources invalidate that fresh receipt, not
          // today's ordinary strict render. An actual instructed trial still
          // requires its selected prompt before paid work.
          if (instructed) throw error
        }
      }
    }
    return resources
  }
  return { input, resolveConfig, promptEngine, recipe: buildStoryboardGenerationRecipe(input, resolveConfig, resolveResources) }
}
