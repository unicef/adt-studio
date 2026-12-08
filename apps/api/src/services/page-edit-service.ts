import { createStoryboardGenerationRun } from "./storyboard-generation-run.js"
import { renderOrdinaryStoryboardPage } from "@adt/pipeline"
import { readStoryboardProtection, assertStoryboardRenderRequest } from "@adt/pipeline"
import type { StoryboardRenderOrigin, StoryboardConsent, StoryboardRenderRequest } from "@adt/types"
import { isFixedLayoutBook } from "@adt/pipeline"
import { HTTPException } from "hono/http-exception"
import { renderedSectionId, resolveRenderedSection, withLegacyRenderingOwnership } from "@adt/pipeline"
import { withBookWriter, resolveBookPaths } from "@adt/storage"
import {
  createStoryboardPublication, FIXED_LAYOUT_SECTIONING_NODE, hasFixedLayoutSectioning, SectioningSafetyError,
  processFixedLayoutPages, missingStoryboardInputMessage,
} from "@adt/pipeline"
import crypto from "node:crypto"
import path from "node:path"
import { createBookStorage } from "@adt/storage"
import { createLLMModel, createPromptEngine } from "@adt/llm"
import type { LLMModel, ResolvedCredentials, ProviderRegistry } from "@adt/llm"
import { renderPage, readTypography, buildTypographyCss, createTemplateEngine, loadBookConfig, resolveBookLanguage, resolvePageDirection, createScreenshotRenderer, runVisualReviewLoop, DEFAULT_VISUAL_REVIEW_MODEL_ID, resolveVisualReviewModelId, buildScreenshotHtml, SCREENSHOT_VIEWPORTS, inspectOrderingActivityHtml, validateRetainedHeadingHierarchy } from "@adt/pipeline"
import type { VisualRefinementDeps } from "@adt/pipeline"
import { PageSectioningOutput, WebRenderingOutput, htmlEditLLMSchema, editVerifyLLMSchema, DEFAULT_LLM_MODEL_ID } from "@adt/types"

export interface ReRenderOptions {
  label: string
  pageId: string
  targetSectionId?: string
  origin?: StoryboardRenderOrigin
  signal?: AbortSignal
  registry?: ProviderRegistry
  consent?: StoryboardConsent
  sectionIndex?: number
  /** Optional user prompt/instructions to guide the LLM during re-render */
  prompt?: string
  booksDir: string
  promptsDir: string
  webAssetsDir?: string
  configPath?: string
  credentials: ResolvedCredentials
}

export interface ReRenderResult {
  version: number
  rendering: unknown
}

export interface AiEditSectionOptions {
  label: string
  pageId: string
  sectionIndex: number
  instruction: string
  /** Optional: current HTML from the frontend (for successive edits on unsaved changes) */
  currentHtml?: string
  booksDir: string
  promptsDir: string
  webAssetsDir?: string
  configPath?: string
  credentials: ResolvedCredentials
}

export interface AiEditVerification {
  applied: boolean
  reason: string
}

export type AiEditSectionResult =
  | {
      status: "applied"
      html: string
      reasoning: string
      activityAnswers?: Record<string, string>
      verification?: AiEditVerification
    }
  | {
      status: "unsupported"
      reason: string
      reasoning: string
    }

interface HtmlEditResponse {
  reasoning: string
  feasible: boolean
  unsupported_reason: string
  content: string
}

const IMAGE_TAG_REGEX = /<(img|source|image)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi
const CSS_URL_REGEX = /url\(\s*(["']?)(.*?)\1\s*\)/gi
const SVG_DATA_URI_REGEX = /^data:image\/svg\+xml([^,]*),(.*)$/is
const HTML_ENTITY_REGEX = /&(?:quot|apos|amp|#34|#39|#x27);/gi
const HTML_ENTITIES: Record<string, string> = {
  "&quot;": '"',
  "&#34;": '"',
  "&apos;": "'",
  "&#39;": "'",
  "&#x27;": "'",
  "&amp;": "&",
}

interface ImageReferences {
  ids: Set<string>
  urls: Set<string>
  hasImgWithoutSource: boolean
}

function decodeEntities(value: string): string {
  return value.replace(HTML_ENTITY_REGEX, (entity) => HTML_ENTITIES[entity.toLowerCase()] ?? entity)
}

function readAttribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, "i").exec(tag)
  return match ? decodeEntities(match[1] ?? match[2] ?? match[3]) : undefined
}

function imageTagUrls(tagName: string, tag: string): string[] {
  const attributes = tagName === "image" ? ["href", "xlink:href"] : ["src"]
  const urls = attributes
    .map((attribute) => readAttribute(tag, attribute)?.trim())
    .filter((url): url is string => !!url)
  const srcset = readAttribute(tag, "srcset")
  if (srcset) {
    urls.push(...srcset.split(",").map((candidate) => candidate.trim().split(/\s+/)[0]).filter(Boolean))
  }
  return urls
}

function cssImageUrls(html: string): string[] {
  return [...decodeEntities(html).matchAll(CSS_URL_REGEX)]
    .map((match) => match[2].trim())
    .filter((url) => url && !url.startsWith("#"))
}

function svgDataUriContent(url: string): string | undefined {
  const match = SVG_DATA_URI_REGEX.exec(url)
  if (!match) return undefined
  const [, parameters, data] = match
  try {
    return /;base64$/i.test(parameters) ? Buffer.from(data, "base64").toString("utf8") : decodeURIComponent(data)
  } catch {
    return undefined
  }
}

function collectImageReferences(html: string): ImageReferences {
  const references: ImageReferences = {
    ids: new Set<string>(),
    urls: new Set(cssImageUrls(html)),
    hasImgWithoutSource: false,
  }
  for (const [tag, rawTagName] of html.matchAll(IMAGE_TAG_REGEX)) {
    const tagName = rawTagName.toLowerCase()
    const urls = imageTagUrls(tagName, tag)
    for (const url of urls) references.urls.add(url)
    if (tagName !== "img") continue
    const id = readAttribute(tag, "data-id")
    if (id !== undefined) references.ids.add(id)
    if (urls.length === 0) references.hasImgWithoutSource = true
  }
  return references
}

export function findInventedImages(originalHtml: string, editedHtml: string): string[] {
  const original = collectImageReferences(originalHtml)
  const invented = new Set<string>()
  for (const [tag, rawTagName] of editedHtml.matchAll(IMAGE_TAG_REGEX)) {
    const tagName = rawTagName.toLowerCase()
    const urls = imageTagUrls(tagName, tag)
    if (tagName === "img") {
      const id = readAttribute(tag, "data-id")
      if (id !== undefined && !original.ids.has(id)) invented.add(urls[0] ?? id)
      if (urls.length === 0 && !original.hasImgWithoutSource) invented.add(id ?? tag)
    }
    for (const url of urls) {
      if (!original.urls.has(url)) invented.add(url)
    }
  }
  for (const url of cssImageUrls(editedHtml)) {
    if (original.urls.has(url)) continue
    const svg = svgDataUriContent(url)
    if (svg === undefined) {
      invented.add(url)
      continue
    }
    for (const nested of findInventedImages(originalHtml, svg)) invented.add(nested)
  }
  return [...invented]
}

/** Capture/validate before enqueue; the worker repeats this against the frozen
 * client consent, and the publication transaction compares the same receipts. */
export function prepareStoryboardRenderRequests(storage: ReturnType<typeof createBookStorage>, options: ReRenderOptions[]): StoryboardRenderRequest[] {
  if (!options.length) return []
  const { label, booksDir, configPath } = options[0]
  const snapshot = readStoryboardProtection(storage, label, booksDir, configPath, options[0].promptsDir)
  const outside = options.filter(item => !snapshot.pages.some(p => p.pageId === item.pageId)).map(item => item.pageId)
  if (outside.length) throw new SectioningSafetyError("STORYBOARD_PAGE_OUTSIDE_WINDOW", `${outside.slice(0, 20).join(", ")}; total=${outside.length}`)
  const requests: StoryboardRenderRequest[] = options.map(item => {
    if (item.prompt?.trim()) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Legacy prompt is not accepted; send instructions on an explicit rendering operation.")
    let sourceData: unknown
    try { sourceData = storage.getLatestNodeData("page-sectioning", item.pageId)?.data }
    catch (error) { if (!(error instanceof SyntaxError)) throw error }
    const source = PageSectioningOutput.safeParse(sourceData)
    const owner = item.sectionIndex === undefined ? undefined : source.success ? source.data.sections[item.sectionIndex]?.sectionId : undefined
    if (item.sectionIndex !== undefined && !owner) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Section ownership is unavailable.")
    const request = { pageId: item.pageId, origin: item.origin ?? { kind: item.sectionIndex === undefined ? "stage" as const : "automatic" as const, scope: item.sectionIndex === undefined ? "page" as const : "section" as const }, sectionIds: owner ? [owner] : [], consent: item.consent }
    if (item.targetSectionId && owner !== item.targetSectionId) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "The section owner changed.")
    if (request.origin.kind === "unprune" && (!item.targetSectionId || !owner)) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "A missing-section fill requires its stable owner.")
    if (request.origin.kind === "unprune" && !request.consent) {
      if (!owner) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "A missing-section fill requires its stable owner.")
      const page = snapshot.pages.find(p => p.pageId === item.pageId)
      if (!page) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "The page is unavailable.")
      request.consent = { action: "unprune", inputReceipt: snapshot.inputReceipt, pages: [page], sectionIds: [owner] }
    }
    assertStoryboardRenderRequest(storage, snapshot, request)
    if (request.origin.kind === "unprune") {
      // Optional client evidence must match before using freshly captured
      // server state. This does not turn stale consent into new authority.
      request.consent = { action: "unprune", inputReceipt: snapshot.inputReceipt, pages: [snapshot.pages.find(p => p.pageId === item.pageId)!], sectionIds: request.sectionIds }
    }
    return request
  })
  return requests
}

export async function reRenderPage(options: ReRenderOptions): Promise<ReRenderResult> {
  return (await reRenderPages([options]))[0]
}

export async function reRenderPages(options: ReRenderOptions[]): Promise<ReRenderResult[]> {
  if (!options.length) return []
  const { label, booksDir, configPath } = options[0]
  if (options.some((item) => item.label !== label || item.booksDir !== booksDir || item.configPath !== configPath)) throw new Error("A rendering batch must belong to one book")
  return withBookWriter(resolveBookPaths(label, booksDir).bookDir, async () => {
    const storage = createBookStorage(label, booksDir)
    let generation: ReturnType<typeof createStoryboardGenerationRun> | undefined
    try {
      const signals = options.flatMap(item => item.signal ? [item.signal] : [])
      const signal = signals.length ? AbortSignal.any(signals) : undefined
      signal?.throwIfAborted()
      const snapshot = readStoryboardProtection(storage, label, booksDir, configPath, options[0].promptsDir)
      const requests = prepareStoryboardRenderRequests(storage, options)
      generation = createStoryboardGenerationRun({ storage, label, booksDir, configPath, promptsDir: options[0].promptsDir,
        webAssetsDir: options[0].webAssetsDir, credentials: options[0].credentials, registry: options[0].registry, signal, snapshot, requests })
      const publication = createStoryboardPublication(storage, label, booksDir, configPath, { promptsDir: options[0].promptsDir,
        requests, accept: generation.accept })
      const mayReuse = (item: ReRenderOptions) => !snapshot.layoutSwitch && item.sectionIndex === undefined && !item.prompt?.trim() && !item.origin?.userInstruction?.trim() && !item.origin?.automaticInstruction?.trim() &&
        !item.consent && snapshot.pages.find(page => page.pageId === item.pageId)?.classification === "ai"
      const needsWork = (item: ReRenderOptions) => !mayReuse(item) ||
        generation!.eligibleAi(snapshot.pages.find(page => page.pageId === item.pageId)!) !== false
      const pages = new Set(publication.storage.getPages().map((page) => page.pageId))
      const outside = options.filter(item => !pages.has(item.pageId)).map(item => item.pageId)
      if (outside.length) throw new SectioningSafetyError("STORYBOARD_PAGE_OUTSIDE_WINDOW", `${outside.slice(0, 20).join(", ")}; total=${outside.length}`)
      publication.assertScope([...new Set(options.map((item) => item.pageId))])
      if (isFixedLayoutBook(loadBookConfig(label, booksDir, configPath))) {
        if (options.some((item) => item.sectionIndex !== undefined)) {
          throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "A fixed-layout page must be re-rendered as a whole. Existing output is kept.")
        }
        if (options.some((item) => (item.prompt?.trim() || item.origin?.userInstruction?.trim() || item.origin?.automaticInstruction?.trim()))) {
          throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Fixed-layout rendering uses extracted positioned content and cannot apply an LLM prompt. Existing output is kept.")
        }
        const pageIds = options.map((item) => item.pageId)
        const unavailable: string[] = []
        const targets: string[] = []
        for (const item of options.filter(needsWork)) {
          signal?.throwIfAborted()
          try { generation.prepare(item.pageId); targets.push(item.pageId) } catch { unavailable.push(item.pageId) }
        }
        await processFixedLayoutPages({ ...publication.storage, getPages: () => publication.activePages }, `/api/books/${label}/images`, targets, {
          signal,
          onPage: (id) => publication.publishPage(id),
          onUnavailable: (id) => unavailable.push(id),
        })
        publication.publish()
        if (unavailable.length) throw new SectioningSafetyError("STORYBOARD_PAGE_INPUT_MISSING", missingStoryboardInputMessage(unavailable))
        return pageIds.map((pageId) => {
          const row = storage.getLatestNodeData("web-rendering", pageId)!
          return { version: row.version, rendering: row.data }
        })
      }
      const unavailable: string[] = []
      for (const item of options.filter(needsWork)) {
        try {
          signal?.throwIfAborted()
          const renderedIds = await reRenderAdmittedPage({ ...item, signal }, publication, generation, mayReuse(item))
          generation.releaseInputs(item.pageId)
          publication.publishPage(item.pageId, renderedIds)
        } catch (error) {
          if (!(error instanceof SectioningSafetyError) || error.code !== "STORYBOARD_PAGE_INPUT_MISSING") throw error
          publication.discardPage(item.pageId)
          generation.discard(item.pageId)
          unavailable.push(item.pageId)
        }
      }
      publication.publish()
      if (unavailable.length) throw new SectioningSafetyError("STORYBOARD_PAGE_INPUT_MISSING", missingStoryboardInputMessage(unavailable))
      return options.map((item) => {
        const row = storage.getLatestNodeData("web-rendering", item.pageId)!
        return { version: row.version, rendering: row.data }
      })
    } catch (error) {
      // This is an operation disposition, not a fabricated model/cache hit.
      // Earlier pages in a batch may already be accepted; unpublished work is
      // retained by the guarded publisher. Never print request/provider secrets.
      if (error instanceof SectioningSafetyError) console.warn(`[storyboard] ${label}: rendering/publication refused (${error.code}); unpublished output retained`)
      else if (options.some(item => item.signal?.aborted)) console.info(`[storyboard] ${label}: rendering cancelled; unpublished output retained`)
      throw error
    } finally { generation?.discard(); storage.close() }
  })
}

async function reRenderAdmittedPage(
  options: ReRenderOptions, publication: ReturnType<typeof createStoryboardPublication>,
  generation: ReturnType<typeof createStoryboardGenerationRun>, mayReuse: boolean,
): Promise<string[]> {
  const { label, pageId, sectionIndex, booksDir, promptsDir, webAssetsDir, configPath, credentials } = options
  const prompt = [options.origin?.automaticInstruction, options.origin?.userInstruction].map(text => text?.trim()).filter(Boolean).join("\n\n") || undefined

  const storage = publication.storage
  let visualRefinement: VisualRefinementDeps | undefined
  try {
    const hasFixedTree = hasFixedLayoutSectioning(storage, pageId)
    const fixedVersion = storage.getSelectedNodeVersion(FIXED_LAYOUT_SECTIONING_NODE, pageId)
    if (sectionIndex !== undefined && hasFixedTree) {
      throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "A positioned page must be re-rendered as a whole before re-rendering a semantic section. Existing output is kept.")
    }
    let structuringRow: ReturnType<typeof storage.getLatestNodeData> = null
    try { structuringRow = storage.getLatestNodeData("page-sectioning", pageId) }
    catch (error) { if (!(error instanceof SyntaxError)) throw error }
    const structuringParsed = PageSectioningOutput.safeParse(structuringRow?.data)
    if (!structuringParsed.success) {
      throw new SectioningSafetyError("STORYBOARD_PAGE_INPUT_MISSING", missingStoryboardInputMessage([pageId]))
    }
    const sectioning = structuringParsed.data
    const legacyPositioned = sectioning.sections.some(section => section.sectionType === "fixed-layout-page" && section.viewport && section.placement)
    if (hasFixedTree || legacyPositioned) {
      const config = loadBookConfig(label, booksDir, configPath)
      if (sectionIndex !== undefined || legacyPositioned || isFixedLayoutBook(config)) {
        throw new HTTPException(409, { message: "This page uses fixed layout. Run Sectioning and Storyboard after selecting a reflowable layout, or run Storyboard to rebuild fixed layout. Existing content has been preserved." })
      }
    }
    const initialRenderingRow = storage.getLatestNodeData("web-rendering", pageId)
    const initialRendering = WebRenderingOutput.safeParse(initialRenderingRow?.data)
    if (initialRendering.success) initialRendering.data = withLegacyRenderingOwnership(storage, pageId, initialRendering.data)
    const targetId = sectionIndex === undefined ? undefined : sectioning.sections[sectionIndex]?.sectionId
    if (sectionIndex !== undefined && !targetId) throw new HTTPException(400, { message: "Section index out of range" })
    if (sectionIndex !== undefined && initialRendering.success) {
      const owners = initialRendering.data.sections.filter((entry) => renderedSectionId(entry) === targetId)
      if (owners.length > 1 || (!owners.length && initialRendering.data.sections.some((entry) => entry.sectionIndex === sectionIndex && !renderedSectionId(entry)))) {
        throw new HTTPException(409, { message: "Section ownership is ambiguous. The existing rendering has been preserved." })
      }
    }

    const prepared = generation.prepare(pageId)
    if (prepared.captured.kind !== "reflowable") throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Rendering layout changed.")
    const captured = prepared.captured
    const config = loadBookConfig(label, booksDir, configPath)
    const resolveRenderConfig = captured.resolveConfig

    // Create LLM model resolver (model-specific, cached)
    const cacheDir = path.join(path.resolve(booksDir), label, ".cache")
    const promptEngine = captured.promptEngine
    const templatesDir = path.join(path.dirname(promptsDir), "templates")
    const templateEngine = createTemplateEngine(templatesDir)
    const renderModels = new Map<string, LLMModel>()
    const resolveRenderModel = (modelId: string): LLMModel => {
      const existing = renderModels.get(modelId)
      if (existing) return existing
      const model = createLLMModel({
        modelId,
        cacheDir,
        promptEngine,
        cacheAccess: prepared.session.cache,
        signal: options.signal,
        registry: options.registry,
        onLog: (entry) => storage.appendLlmLog(entry),
        providerCredentials: credentials,
      })
      renderModels.set(modelId, model)
      return model
    }

    // Set up visual refinement if any render strategy enables it
    if (webAssetsDir) {
      const hasVisualRefinement = Object.values(config.render_strategies ?? {}).some(
        (s) => s.config?.visual_refinement?.enabled
      )
      if (hasVisualRefinement) {
        const screenshotRenderer = await createScreenshotRenderer()
        visualRefinement = {
          screenshotRenderer,
          webAssetsDir,
          llmModel: resolveRenderModel(resolveVisualReviewModelId(config)),
          storeScreenshot: (base64: string) => {
            const hash = crypto.createHash("sha256").update(base64).digest("hex").slice(0, 16)
            storage.putDebugImage(hash, Buffer.from(base64, "base64"))
          },
          language: resolveBookLanguage(storage, config),
        }
      }
    }

    // Render either a single section (preferred) or the full page.
    // For section re-render we force all other sections to pruned in-memory so
    // renderPage preserves the original sectionIndex while skipping extra LLM calls.
    const structuringForRender = sectionIndex === undefined
      ? sectioning
      : {
          ...sectioning,
          sections: sectioning.sections.map((section, idx) =>
            idx === sectionIndex ? section : { ...section, isPruned: true }
          ),
        }

    const input = { ...captured.input, sectioning: structuringForRender, userPrompt: prompt }
    const result = mayReuse
      ? await renderOrdinaryStoryboardPage({ recipe: captured.recipe, rendering: prepared.rendering,
        renderingVersion: prepared.renderingVersion, evidence: prepared.evidence },
        input, resolveRenderConfig, resolveRenderModel, templateEngine, visualRefinement, { signal: options.signal })
      : { rendering: await renderPage(input, resolveRenderConfig, resolveRenderModel, templateEngine, visualRefinement, { signal: options.signal }),
        retainedSectionIds: [] as string[] }
    const renderResult = result.rendering
    options.signal?.throwIfAborted()

    return storage.transaction(() => {
      if (storage.getLatestNodeData("page-sectioning", pageId)?.version !== structuringRow?.version ||
          storage.getLatestNodeData("web-rendering", pageId)?.version !== initialRenderingRow?.version ||
          storage.getSelectedNodeVersion(FIXED_LAYOUT_SECTIONING_NODE, pageId) !== fixedVersion) {
        throw new HTTPException(409, { message: "Page changed during re-rendering. The existing rendering has been preserved." })
      }
      let rendering = renderResult
      if (sectionIndex !== undefined) {
        const existing = initialRendering.success ? initialRendering.data.sections : []
        const replacement = renderResult.sections.find((entry) => renderedSectionId(entry) === targetId)
        if (!replacement) throw new HTTPException(409, { message: "The requested section was not rendered. Existing content has been preserved." })
        const retained = existing.filter((entry) => renderedSectionId(entry) !== targetId)
        const merged = [...retained, replacement]
        rendering = { sections: merged.map((entry) => {
          const owner = resolveRenderedSection(entry, sectioning.sections, merged)
          return owner ? { ...entry, sectionIndex: sectioning.sections.indexOf(owner) } : entry
        }).sort((a, b) => a.sectionIndex - b.sectionIndex) }
      }
      storage.putNodeData("web-rendering", pageId, rendering)
      return renderResult.sections.flatMap(entry => {
        const id = renderedSectionId(entry)
        return id && !result.retainedSectionIds.includes(id) ? [id] : []
      })
    })
  } finally {
    if (visualRefinement) {
      await visualRefinement.screenshotRenderer.close()
    }
  }
}

/**
 * Use LLM to edit a single section's HTML based on a natural language instruction.
 * Returns the edited HTML and reasoning without saving — the frontend previews first.
 */
export async function aiEditSection(
  options: AiEditSectionOptions
): Promise<AiEditSectionResult> {
  const { label, pageId, sectionIndex, instruction, currentHtml: providedHtml, booksDir, promptsDir, webAssetsDir, configPath, credentials } = options

  const storage = createBookStorage(label, booksDir)
  // Book typography CSS so edit screenshots match the packaged book's sizes.
  const typographyCss = buildTypographyCss(readTypography(storage))

  try {
    // Use provided HTML (from frontend pending state) or read from DB
    let currentHtml: string
    if (providedHtml) {
      currentHtml = providedHtml
    } else {
      const renderingRow = storage.getLatestNodeData("web-rendering", pageId)
      if (!renderingRow) {
        throw new Error("Page must have web-rendering data before AI editing")
      }
      const renderingParsed = WebRenderingOutput.safeParse(renderingRow.data)
      if (!renderingParsed.success) {
        throw new Error("Invalid web-rendering data")
      }
      const section = withLegacyRenderingOwnership(storage, pageId, renderingParsed.data, true).sections.find((s) => s.sectionIndex === sectionIndex)
      if (!section) {
        throw new Error(`Section ${sectionIndex} not found in rendering`)
      }
      currentHtml = section.html
    }
    const originalOrdering = inspectOrderingActivityHtml(currentHtml)

    // Load config to get model ID for editing. Same fallback chain every other
    // "thoughtful" LLM step uses — `page_sectioning` may exist without a `model`
    // key, so never key the fallback off the section's presence.
    const config = loadBookConfig(label, booksDir, configPath)
    const modelId =
      config.page_sectioning?.model ?? config.default_model ?? DEFAULT_LLM_MODEL_ID
    // Screenshots follow the book's writing direction, as the reader does.
    const language = resolveBookLanguage(storage, config)
    const pageDirection = resolvePageDirection(language, config.output_languages) ?? ""

    // Build LLM model
    const cacheDir = path.join(path.resolve(booksDir), label, ".cache")
    const bookPromptsDir = path.join(path.resolve(booksDir), label, "prompts")
    const promptEngine = createPromptEngine([bookPromptsDir, promptsDir], { basePromptModelId: config.base_prompt_model })
    const model = createLLMModel({
      modelId,
      cacheDir,
      promptEngine,
      onLog: (entry) => storage.appendLlmLog(entry),
      providerCredentials: credentials,
      reasoningEffort: config.page_sectioning?.reasoning_effort ?? config.default_reasoning_effort,
    })

    // Gather the imageIds referenced in the HTML so screenshots render their
    // actual pixels instead of broken tags.
    const referencedImageIds = new Set<string>()
    const imgDataIdRegex = /<img\s[^>]*data-id="([^"]+)"/g
    let m: RegExpExecArray | null
    while ((m = imgDataIdRegex.exec(currentHtml)) !== null) {
      referencedImageIds.add(m[1])
    }
    const imagesForScreenshot = new Map<string, { base64: string }>()
    for (const id of referencedImageIds) {
      try {
        imagesForScreenshot.set(id, { base64: storage.getImageBase64(id) })
      } catch {
        // image not in storage — screenshot will show a broken image but that's fine
      }
    }

    // Screenshot the CURRENT HTML at all three viewports so the LLM sees what the
    // user sees in the preview — not the original PDF page (which would anchor
    // edits toward the book's layout and fight the user's instruction).
    // We deliberately do NOT run the visual-review loop on the edit output: that
    // reviewer compares against the original page and would revert user-requested
    // changes. AI edits are final — users can roll back via entity versioning.
    const screenshots: { label: string; width: number; base64: string }[] = []
    if (webAssetsDir) {
      const screenshotHtml = await buildScreenshotHtml({
        sectionHtml: currentHtml,
        label,
        images: imagesForScreenshot,
        webAssetsDir,
        typographyCss,
        language,
      })
      const renderer = await createScreenshotRenderer()
      try {
        for (const vp of SCREENSHOT_VIEWPORTS) {
          const base64 = await renderer.screenshot(screenshotHtml, {
            width: vp.width,
            height: vp.height,
          })
          const hash = crypto.createHash("sha256").update(base64).digest("hex").slice(0, 16)
          storage.putDebugImage(hash, Buffer.from(base64, "base64"))
          screenshots.push({ label: vp.label, width: vp.width, base64 })
        }
      } finally {
        await renderer.close()
      }
    }

    // Only invented images are rejected; removing or reordering existing images stays allowed.
    const validateEditedHtml = (rawHtml: string) => {
      const cleanedHtml = rawHtml
        .replace(/^```(?:html)?\s*\n?/i, "")
        .replace(/\n?```\s*$/, "")
      const errors: string[] = []
      if (!cleanedHtml.includes("<section")) {
        errors.push("Result must contain a <section> element")
      }
      errors.push(...validateRetainedHeadingHierarchy(currentHtml, cleanedHtml))
      const inventedImages = findInventedImages(currentHtml, cleanedHtml)
      if (inventedImages.length > 0) {
        errors.push(
          `AI editing cannot create or change images, but the result references images that are not in the current HTML: ${inventedImages.join(", ")}. Reuse only the images already in the section, or set feasible to false if the instruction needs new or changed images.`
        )
      }
      if (originalOrdering.isOrdering) {
        const ordering = inspectOrderingActivityHtml(cleanedHtml)
        if (!ordering.isOrdering) {
          errors.push("AI editing must preserve the activity_ordering section type")
        } else {
          errors.push(...ordering.errors)
        }
      }
      return { valid: errors.length === 0, errors, cleanedHtml }
    }

    // One correlationId groups every LLM call produced by this single user
    // edit (first edit + verify + optional retry) so the history UI can show
    // them as a single conversation turn.
    const correlationId = crypto.randomUUID()

    const runEditPass = async (previousAttemptFailure?: string) => {
      const r = await model.generateObject<HtmlEditResponse>({
        schema: htmlEditLLMSchema,
        prompt: "html_edit",
        context: {
          current_html: currentHtml,
          instruction,
          screenshots,
          previous_attempt_failure: previousAttemptFailure,
          page_direction: pageDirection,
        },
        validate: (obj) => {
          const resp = obj as HtmlEditResponse
          if (!resp.feasible) {
            return resp.unsupported_reason.trim()
              ? { valid: true, errors: [] }
              : { valid: false, errors: ["unsupported_reason must explain why the instruction is not feasible"] }
          }
          const check = validateEditedHtml(resp.content)
          return { valid: check.valid, errors: check.errors }
        },
        maxRetries: 3,
        log: {
          taskType: "web-rendering",
          pageId,
          promptName: "html_edit",
          sectionIndex,
          correlationId,
        },
      })
      return {
        feasible: r.object.feasible,
        unsupportedReason: r.object.unsupported_reason.trim(),
        html: validateEditedHtml(r.object.content).cleanedHtml,
        reasoning: r.object.reasoning,
      }
    }

    const unsupported = (pass: { unsupportedReason: string; reasoning: string }): AiEditSectionResult => ({
      status: "unsupported",
      reason: pass.unsupportedReason,
      reasoning: pass.reasoning,
    })

    const firstPass = await runEditPass()
    if (!firstPass.feasible) return unsupported(firstPass)
    let { html, reasoning } = firstPass
    let verification: AiEditVerification | undefined

    // Lightweight verification: screenshot the edited HTML at desktop width and
    // ask a small vision model whether the instruction was actually applied.
    // If not, retry the edit once, then re-verify so the history UI reflects
    // the retry's real outcome (turn.verify is last-write-wins in the history
    // endpoint). Skipped when webAssetsDir isn't available.
    const desktopBefore = screenshots.find((s) => s.label === "desktop")?.base64
    if (webAssetsDir && desktopBefore) {
      const assetsDir = webAssetsDir
      const desktopVp = SCREENSHOT_VIEWPORTS.find((v) => v.label === "desktop")!
      const verifyModel = createLLMModel({
        modelId: config.default_model ?? DEFAULT_VISUAL_REVIEW_MODEL_ID,
        cacheDir,
        promptEngine,
        onLog: (entry) => storage.appendLlmLog(entry),
        providerCredentials: credentials,
      })

      const runVerify = async (candidateHtml: string) => {
        const afterImageIds = new Set<string>()
        let am: RegExpExecArray | null
        imgDataIdRegex.lastIndex = 0
        while ((am = imgDataIdRegex.exec(candidateHtml)) !== null) {
          afterImageIds.add(am[1])
        }
        const afterImages = new Map<string, { base64: string }>()
        for (const id of afterImageIds) {
          const existing = imagesForScreenshot.get(id)
          if (existing) {
            afterImages.set(id, existing)
            continue
          }
          try {
            afterImages.set(id, { base64: storage.getImageBase64(id) })
          } catch {
            // image not in storage — will show broken in screenshot
          }
        }

        const afterHtmlDoc = await buildScreenshotHtml({
          sectionHtml: candidateHtml,
          label,
          images: afterImages,
          webAssetsDir: assetsDir,
          typographyCss,
          language,
        })
        const renderer = await createScreenshotRenderer()
        let desktopAfter: string
        try {
          desktopAfter = await renderer.screenshot(afterHtmlDoc, {
            width: desktopVp.width,
            height: desktopVp.height,
          })
        } finally {
          await renderer.close()
        }
        const hash = crypto.createHash("sha256").update(desktopAfter).digest("hex").slice(0, 16)
        storage.putDebugImage(hash, Buffer.from(desktopAfter, "base64"))

        return verifyModel.generateObject<{ applied: boolean; reason: string }>({
          schema: editVerifyLLMSchema,
          prompt: "html_edit_verify",
          context: {
            instruction,
            before_base64: desktopBefore,
            after_base64: desktopAfter,
            page_direction: pageDirection,
          },
          maxRetries: 1,
          log: {
            taskType: "web-rendering",
            pageId,
            promptName: "html_edit_verify",
            sectionIndex,
            correlationId,
          },
        })
      }

      verification = (await runVerify(html)).object

      if (!verification.applied) {
        const retry = await runEditPass(verification.reason)
        if (!retry.feasible) return unsupported(retry)
        html = retry.html
        reasoning = retry.reasoning
        verification = (await runVerify(html)).object
      }
    }

    const ordering = inspectOrderingActivityHtml(html)
    return {
      status: "applied",
      html,
      reasoning,
      ...(ordering.contract ? { activityAnswers: ordering.contract.answers } : {}),
      ...(verification ? { verification } : {}),
    }
  } finally {
    storage.close()
  }
}
