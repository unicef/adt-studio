import { createStoryboardImageWitness } from "./storyboard-image-witness.js"
import { SectioningSafetyError } from "./sectioning-errors.js"
import fs from "node:fs"
import { createRequire } from "node:module"
import type { Storage } from "@adt/storage"
import { resolvePromptDependencies, fingerprintStructuredTextRequest, type PromptEngine, type ProviderRegistry, type ResolvedCredentials } from "@adt/llm"
import { ImageClassificationOutput, PageSectioningOutput, PositionedTextOutput, activityAnswersLLMSchema, visualReviewLLMSchema,
  webRenderingLLMSchema, type ReasoningEffort, type StoryboardRenderResources } from "@adt/types"
import { buildStoryboardGenerationRecipe, buildFixedStoryboardGenerationRecipe } from "./storyboard-generation.js"
import { sectionFixedLayoutPage } from "./fixed-layout-rendering.js"
import { buildBookFontsPromptContext } from "./fonts-bundle.js"
import { collectReferencedImageIds, collectSourcePageImages, type RenderConfig, type RenderPageInput } from "./web-rendering.js"
import { resolveVisualReviewModelId } from "./visual-review.js"
import { inputSignature } from "./output-freshness.js"
import { readTypography } from "./typography.js"
import { resolveBookLanguage, resolvePageDirection } from "./language-context.js"
import { resolveVisualReviewPrompt } from "./render-llm.js"
import { storyboardDesignAccessFor } from "./storyboard-prompts.js"
import type { StoryboardDesignAccessMap, StoryboardDesignSnapshot } from "./web-rendering.js"
import type { TemplateEngine } from "./render-template.js"
import type { StoryboardCapturedInputs } from "./storyboard-captured-inputs.js"
import type { ScreenshotReviewResources } from "./screenshot-resources.js"
import type { ReviewDescriptor } from "./storyboard-review-seam.js"
import { createStoryboardRenderDependencies } from "./storyboard-render-dependencies.js"
export { storyboardReviewsScreenshots, storyboardScreenshotStagingDir } from "./storyboard-render-dependencies.js"

/** The supplied window is the preservation snapshot's active window. A targeted
 * action still consumes its neighbors' common fixed-layout scale. */
export function captureFixedStoryboardGeneration(storage: Storage, label: string, pageId: string, activePageIds: readonly string[],
  sharedImageWitness?: ReturnType<typeof createStoryboardImageWitness>, heldReferenceWidth?: () => number) {
  if (!activePageIds.includes(pageId)) throw new Error("Fixed recipe target is outside the captured window")
  let referenceWidth = heldReferenceWidth?.() ?? 0
  if (!heldReferenceWidth) for (const id of activePageIds) {
    let data: unknown
    try { data = storage.getLatestNodeData("positioned-text", id)?.data } catch (error) { if (!(error instanceof SyntaxError)) throw error }
    const parsed = PositionedTextOutput.safeParse(data)
    if (parsed.success && Number.isFinite(parsed.data.pageWidth) && Number.isFinite(parsed.data.pageHeight) && Math.round(parsed.data.pageWidth) > 0 && Math.round(parsed.data.pageHeight) > 0) {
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
  const imageWitness = sharedImageWitness ?? createStoryboardImageWitness(storage)
  const imageDigests = new Map<string, string>()
  for (const item of positioned.drawItems) {
    if (item.kind === "image" && availableImageIds.has(item.imageId)) imageDigests.set(item.imageId, imageWitness.digestImage(item.imageId))
  }
  return { sectioning, imageWitness: imageWitness.snapshot(), recipe: buildFixedStoryboardGenerationRecipe({ pageId, section: sectioning.sections[0],
    referenceWidth, imageUrlPrefix: `/api/books/${label}/images`, imageDigests }) }
}

/** Versions of the code that takes the screenshot. The captured resource
 * evidence covers the stylesheet build only, never the browser. */
function screenshotBrowserVersions(): { playwright: string | null; chromium: string | null } {
  let playwright: string | null = null
  try { playwright = JSON.parse(fs.readFileSync(createRequire(import.meta.url).resolve("playwright/package.json"), "utf8")).version ?? null }
  catch { /* Unknown version: still one stable value for the process. */ }
  return { playwright, chromium: process.versions.chrome ?? null }
}

/**
 * The closed dependencies one Storyboard operation renders with: the
 * producer's admitted capture (configuration, prompt, template and style guide
 * bytes) and, when the operation reviews screenshots, the review descriptor
 * with the prepared handle whose held bytes it was computed from. Nothing here
 * reads a prompt, template, style guide or web-assets file: every engine and
 * every digest is derived from the handles.
 *
 * A digest certifies reuse only where its evidence is complete. A prompt or
 * template namespace with a render-time include target, or an incomplete
 * review descriptor, yields `certified: false` and its owners are never
 * reported current.
 */
export interface StoryboardGenerationDependencies {
  readonly captured: StoryboardCapturedInputs
  /** Evidence the review recipe is composed from. Present exactly when this
   * operation's recipes include screenshot review. */
  readonly reviewDescriptor?: ReviewDescriptor
  /**
   * The resource fields of the renderer's `VisualRefinementDeps`: always the
   * explicit prepared handle, never a live directory. Undefined for planning
   * (evidence only) and for an operation without screenshot review.
   */
  readonly reviewResources?: { readonly webAssetsDir: string; readonly screenshotResources: ScreenshotReviewResources }
  readonly promptEngine: PromptEngine
  readonly templateEngine: TemplateEngine
  readonly resolveRenderConfig: (sectionType: string) => RenderConfig
  promptDigest(name: string, modelId: string): { digest: string; certified: boolean }
  templateDigest(name: string): { digest: string; certified: boolean }
  screenshotRuntime(language: string): { digest: string; certified: boolean }
}

/**
 * `review.descriptor` alone is evidence for planning. With `review.resources`
 * it is the descriptor of that prepared handle, which then serves every
 * review build of the operation.
 */
export function createStoryboardGenerationDependencies(captured: StoryboardCapturedInputs,
  review?: { readonly descriptor: ReviewDescriptor; readonly resources?: ScreenshotReviewResources }): StoryboardGenerationDependencies {
  const render = createStoryboardRenderDependencies(captured, review)
  const promptDigests = new Map<string, { digest: string; certified: boolean }>()
  const runtimes = new Map<string, string>()
  let browser: ReturnType<typeof screenshotBrowserVersions> | undefined
  const descriptor = review?.descriptor
  return {
    ...render,
    promptDigest(name, modelId) {
      const key = JSON.stringify([name, modelId])
      let evidence = promptDigests.get(key)
      if (!evidence) {
        const dependencies = resolvePromptDependencies(captured.prompts, name, { modelId })
        if (!dependencies.resolution || dependencies.missing.length) throw new Error(`Prompt dependencies were not captured: ${name}`)
        // Static request evidence is independent of unrelated dynamic requests
        // in the same capture. Exact context/selection receipts never become
        // its semantic recipe key. Dynamic phases remain uncertified.
        const digest = dependencies.dynamic
          ? inputSignature({ dynamic: [name, dependencies.resolution.resolvedName], namespace: captured.prompts.digest })
          : inputSignature({ sources: dependencies.sources })
        evidence = { digest, certified: !dependencies.dynamic }
        promptDigests.set(key, evidence)
      }
      return evidence
    },
    templateDigest(name) {
      const request = captured.templates.requests.find(request => request.name === name)
      if (!request?.resolved) throw new Error(`Storyboard template was not captured: ${name}`)
      // The capture holds exactly the configured layout templates and their
      // literal partials. Its digest is the closed basis for each of them: an
      // edit to another configured template re-renders this one for free.
      return { digest: inputSignature({ template: [request.name, request.resolved, request.missing], templates: captured.templates.digest }),
        certified: captured.templates.complete }
    },
    screenshotRuntime(language) {
      if (!descriptor) throw new Error("Screenshot review needs a review descriptor")
      const complete = descriptor.complete && descriptor.digest !== null
      let digest = runtimes.get(language)
      if (!digest) {
        // The descriptor's digest is the one canonical projection shared with
        // the materializer. Browser and language are composed here.
        digest = inputSignature({ definition: "storyboard-screenshot-v3", scope: descriptor.definition, language,
          browser: browser ??= screenshotBrowserVersions(),
          resources: complete ? descriptor.digest : { incomplete: descriptor.gaps, entries: descriptor.entries,
            namespaces: descriptor.namespaces, toolchain: descriptor.toolchain } })
        runtimes.set(language, digest)
      }
      // Complete held bytes permit rendering; process capability separately gates reuse.
      return { digest, certified: complete && descriptor.reviewReuse.reusable }
    },
  }
}

/** Narrow source acquisition for reuse evidence. This performs no prompt,
 * template, model or recipe resolution. Callers retain the returned input and
 * project section trials from it rather than acquiring source a second time. */
export function captureReflowableStoryboardInputs(options: {
  storage: Storage; label: string; pageId: string
  dependencies: Pick<StoryboardGenerationDependencies, "captured" | "resolveRenderConfig">
  sectionIds?: readonly string[]
  preparedInput?: RenderPageInput
  imageWitness?: ReturnType<typeof createStoryboardImageWitness>
  requireReferencedImages?: boolean
  language?: string
  shared?: Pick<RenderPageInput, "styleguide" | "bookFonts" | "typography" | "pageDirection" | "design">
  design?: StoryboardDesignSnapshot
}) {
  const { storage, label, pageId, dependencies } = options
  const { captured } = dependencies
  const config = captured.config
  const missingInput = () => new SectioningSafetyError("STORYBOARD_PAGE_INPUT_MISSING",
    `${pageId}; Required page inputs are unavailable. Existing output is retained.`)
  // SPEC-0003 RAC-4: an absent, null, unparseable or schema-invalid Sectioning
  // record is page-local missing input (as in context preparation). Only the
  // record read's JSON SyntaxError is converted; other storage, prompt,
  // binding and provider failures remain fatal. The record is not rewritten.
  let rawSectioning: unknown = options.preparedInput?.sectioning
  if (rawSectioning == null) {
    try { rawSectioning = storage.getLatestNodeData("page-sectioning", pageId)?.data }
    catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      const missing = missingInput()
      Object.defineProperty(missing, "cause", { value: error })
      throw missing
    }
  }
  if (rawSectioning == null) throw missingInput()
  const parsedSectioning = PageSectioningOutput.safeParse(rawSectioning)
  if (!parsedSectioning.success) throw missingInput()
  const source = parsedSectioning.data
  const sectioning = options.sectionIds ? { ...source, sections: source.sections.map(section =>
    options.sectionIds!.includes(section.sectionId) ? section : { ...section, isPruned: true }) } : source
  const resolveConfig = dependencies.resolveRenderConfig
  const activeLlmSections = sectioning.sections.filter(section => !section.isPruned &&
    ["llm", "activity"].includes(resolveConfig(section.sectionType).renderType))
  const dimensions = new Map((options.preparedInput ? [] : storage.getPageImages(pageId)).map(image => [image.imageId, image]))
  const imageWitness = options.imageWitness ?? createStoryboardImageWitness(storage)
  const images: RenderPageInput["images"] = new Map()
  const addImage = (imageId: string) => {
    const dims = dimensions.get(imageId) ?? storage.getImageDimensions(imageId)
    images.set(imageId, { base64: imageWitness.image(imageId), width: dims?.width, height: dims?.height })
  }
  for (const imageId of options.preparedInput ? [] : collectReferencedImageIds(sectioning.sections)) {
    if (images.has(imageId)) continue
    try { addImage(imageId) }
    catch (cause) {
      if (options.requireReferencedImages) {
        const error = new SectioningSafetyError("STORYBOARD_PAGE_INPUT_MISSING", `${pageId}; A referenced image could not be read. Existing output is retained.`)
        Object.defineProperty(error, "cause", { value: cause })
        throw error
      }
      // Stage/CLI keep their existing missing external-image behavior.
    }
  }
  const language = options.language ?? resolveBookLanguage(storage, config)
  const input: RenderPageInput = options.preparedInput ? { ...options.preparedInput, sectioning } : { label, pageId, sectioning, images,
    pageImageBase64: activeLlmSections.length ? imageWitness.page(pageId) : "",
    sourcePageImages: collectSourcePageImages(activeLlmSections, id => imageWitness.page(id)),
    ...(options.shared ?? { styleguide: captured.styleguide.content,
      bookFonts: buildBookFontsPromptContext(storage), typography: readTypography(storage),
      pageDirection: resolvePageDirection(language, config.output_languages),
      ...(options.design && { design: options.design }) }) }
  return { input, language, imageWitness: imageWitness.snapshot() }
}

/** Shared input collector for planning, actual rendering and publication
 * evidence. Reads selected source/asset values from the book, not step-run
 * telemetry; every resource comes from the operation's closed dependencies. */
export function captureReflowableStoryboardGeneration(options: {
  storage: Storage; label: string; pageId: string
  dependencies: StoryboardGenerationDependencies
  credentials?: ResolvedCredentials; registry?: ProviderRegistry
  sectionIds?: readonly string[]
  preparedInput?: RenderPageInput
  heldInputs?: ReturnType<typeof captureReflowableStoryboardInputs>
  imageWitness?: ReturnType<typeof createStoryboardImageWitness>
  requireReferencedImages?: boolean
  freshReviewPrompts?: ReadonlyMap<string, string>
  instructedSectionIds?: readonly string[]
  design?: StoryboardDesignSnapshot
  pendingDesignAccess?: StoryboardDesignAccessMap
}) {
  const { dependencies } = options
  const config = dependencies.captured.config
  const held = options.heldInputs ?? captureReflowableStoryboardInputs(options)
  const input = options.sectionIds ? { ...held.input, sectioning: { ...held.input.sectioning,
    sections: held.input.sectioning.sections.map(section => options.sectionIds!.includes(section.sectionId)
      ? section : { ...section, isPruned: true }) } } : held.input
  const { language } = held
  const resolveConfig = dependencies.resolveRenderConfig
  const model = (modelId: string, schema: typeof webRenderingLLMSchema | typeof activityAnswersLLMSchema | typeof visualReviewLLMSchema,
    temperature: number, maxTokens: number, timeoutMs: number, reasoningEffort?: ReasoningEffort, looseSchema = false) => fingerprintStructuredTextRequest({ modelId, registry: options.registry,
      providerCredentials: options.credentials }, { schema, temperature, maxTokens, timeoutMs, reasoningEffort, looseSchema })
  /** Owners whose recipe names a dependency that cannot certify reuse. */
  const uncertified = new Set<string>()
  const resolveResources = (render: RenderConfig, sectionType: string, sectionId: string): StoryboardRenderResources => {
    const bind = (resource: { digest: string; certified: boolean }) => {
      if (!resource.certified) uncertified.add(sectionId)
      return resource.digest
    }
    if (render.renderType === "template") return { template: bind(dependencies.templateDigest(render.templateName)) }
    if (storyboardDesignAccessFor(options.pendingDesignAccess, render)) uncertified.add(sectionId)
    const resources: StoryboardRenderResources = {
      prompt: bind(dependencies.promptDigest(render.promptName, render.modelId)),
      model: model(render.modelId, webRenderingLLMSchema, render.temperature, 32768, render.timeoutMs, render.reasoningEffort),
    }
    if (render.renderType === "activity" && render.answerPromptName && sectionType !== "activity_ordering") {
      resources.answerPrompt = bind(dependencies.promptDigest(render.answerPromptName, render.modelId))
      resources.answerModel = model(render.modelId, activityAnswersLLMSchema, render.temperature, 4096, render.timeoutMs, render.reasoningEffort, true)
    }
    if (render.visualRefinement?.enabled) {
      const reviewModel = resolveVisualReviewModelId(config)
      resources.reviewPrompt = bind(dependencies.promptDigest(render.visualRefinement.promptName, reviewModel))
      resources.reviewModel = model(reviewModel, visualReviewLLMSchema, render.visualRefinement.temperature, 16384, render.visualRefinement.timeoutMs, render.visualRefinement.reasoningEffort)
      resources.screenshotRuntime = bind(dependencies.screenshotRuntime(language))
      const instructed = options.instructedSectionIds?.includes(sectionId)
      const selected = instructed ? resolveVisualReviewPrompt(render.visualRefinement.promptName, true) : options.freshReviewPrompts?.get(sectionId)
      if (selected === "visual_review_flexible") {
        try { resources.freshReviewPrompt = { name: selected, digest: bind(dependencies.promptDigest(selected, reviewModel)) } }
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
  const recipe = buildStoryboardGenerationRecipe(input, resolveConfig, resolveResources)
  return { input, imageWitness: held.imageWitness, resolveConfig, promptEngine: dependencies.promptEngine, templateEngine: dependencies.templateEngine, recipe,
    uncertifiedSectionIds: recipe.owners.flatMap(owner => uncertified.has(owner.sectionId) ? [owner.sectionId] : []) }
}
