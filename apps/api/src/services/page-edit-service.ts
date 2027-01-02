import { storyboardReviewSeam } from "./storyboard-review.js"
import { storyboardInputSources } from "./storyboard-input-sources.js"
import { prepareAndAdmitStoryboardGeneration, renderOrdinaryStoryboardPage, ensureBookGoogleFontsCached, resolveFontsCacheDir, readStoryboardProtection, assertStoryboardRenderRequest, preparedStoryboardPageFailure, isStoryboardMissingPromptPreparation } from "@adt/pipeline"
import type { StoryboardRenderOrigin, StoryboardConsent, StoryboardRenderRequest, StoryboardProtectionSnapshot } from "@adt/types"
import type { ReviewApplicationContext } from "@adt/pipeline"
import { isFixedLayoutBook } from "@adt/pipeline"
import { HTTPException } from "hono/http-exception"
import { renderedSectionId, resolveRenderedSection, withLegacyRenderingOwnership } from "@adt/pipeline"
import { withBookWriter, resolveBookPaths } from "@adt/storage"
import {
  FIXED_LAYOUT_SECTIONING_NODE, hasFixedLayoutSectioning, SectioningSafetyError,
  processFixedLayoutPages, missingStoryboardInputMessage,
} from "@adt/pipeline"
import crypto from "node:crypto"
import path from "node:path"
import { createBookStorage } from "@adt/storage"
import { createLLMModel, createPromptEngine } from "@adt/llm"
import type { LLMModel, ResolvedCredentials } from "@adt/llm"
import { renderPage, buildRenderStrategyResolver, buildBookFontsPromptContext, readTypography, buildTypographyCss, collectReferencedImageIds, collectSourcePageImages, createTemplateEngine, loadBookConfig, resolveBookLanguage, resolvePageDirection, createScreenshotRenderer, runVisualReviewLoop, resolveVisualReviewModelId, buildScreenshotHtml, SCREENSHOT_VIEWPORTS, inspectOrderingActivityHtml, validateRetainedHeadingHierarchy } from "@adt/pipeline"
import type { VisualRefinementDeps } from "@adt/pipeline"
import { PageSectioningOutput, WebRenderingOutput, htmlEditLLMSchema, editVerifyLLMSchema, DEFAULT_LLM_MODEL_ID } from "@adt/types"
import { loadStyleguideContent } from "./styleguide.js"
import { readSkippedPageIds, writeSkippedPageIds } from "./page-skips.js"

export interface ReRenderOptions {
  /** Process-owned review binding; consumed by the preservation caller migration. */
  readonly reviewApplicationContext?: ReviewApplicationContext
  label: string
  pageId: string
  targetSectionId?: string
  origin?: StoryboardRenderOrigin
  signal?: AbortSignal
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

export function prepareStoryboardRenderRequests(storage: ReturnType<typeof createBookStorage>, options: ReRenderOptions[]): StoryboardRenderRequest[] {
  if (!options.length) return []
  const { label, booksDir, configPath } = options[0]
  return storyboardRenderRequests(storage, options, readStoryboardProtection(storage, label, booksDir, configPath, storyboardInputSources(options[0].promptsDir, configPath, booksDir, label)))
}

/** Turn re-render options into validated requests against one snapshot: a
 * fresh read before enqueue, or the worker's own admission snapshot. */
function storyboardRenderRequests(storage: ReturnType<typeof createBookStorage>, options: ReRenderOptions[], snapshot: StoryboardProtectionSnapshot): StoryboardRenderRequest[] {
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
  // Own plain request evidence before the writer/font/resource awaits. Context,
  // signal and credentials retain their existing capability identity.
  options = options.map(item => ({ ...item, origin: item.origin && structuredClone(item.origin), consent: item.consent && structuredClone(item.consent) }))
  const { label, booksDir, configPath } = options[0]
  if (options.some((item) => item.label !== label || item.booksDir !== booksDir || item.configPath !== configPath)) throw new Error("A rendering batch must belong to one book")
  if (options.some(item => item.promptsDir !== options[0].promptsDir || item.webAssetsDir !== options[0].webAssetsDir || item.reviewApplicationContext !== options[0].reviewApplicationContext || item.signal !== options[0].signal)) {
    throw new Error("A rendering batch must use one review application source and context")
  }
  return withBookWriter(resolveBookPaths(label, booksDir).bookDir, async () => {
    const storage = createBookStorage(label, booksDir)
    let operation: Awaited<ReturnType<typeof prepareAndAdmitStoryboardGeneration>> | undefined
    try {
      // Publication reads the prompt, template and style guide files once and
      // owns that capture. The requests are validated against the snapshot made
      // from it, and the render below uses it; nothing reads those files later.
      operation = await prepareAndAdmitStoryboardGeneration({ storage, label, booksDir, configPath, enablePromptPhases: true,
        inputSources: storyboardInputSources(options[0].promptsDir, configPath, booksDir, label),
        review: storyboardReviewSeam(label, booksDir, options[0].webAssetsDir, options[0].reviewApplicationContext), mode: "targeted", signal: options[0].signal,
        credentials: options[0].credentials,
        // A page's recipe uses the credentials its own runtime model uses below.
        // `options` is this call's owned entry copy; duplicate pages are refused.
        credentialsForPage: pageId => (options.find(item => item.pageId === pageId) ?? options[0]).credentials,
        prepareFonts: async signal => { storage.assertHistoryEvidence?.(); await ensureBookGoogleFontsCached(storage, resolveFontsCacheDir(booksDir), { signal }); signal?.throwIfAborted() },
        requests: (snapshot, transitions) => {
          const requests = storyboardRenderRequests(storage, options, snapshot)
          for (const request of requests) if (request.origin.kind === "unprune" || request.origin.kind === "merge-render") transitions.authorize(request)
          return requests
        },
      })
      const { publication } = operation
      const pages = new Set(publication.storage.getPages().map((page) => page.pageId))
      const current = options.filter(item => !pages.has(item.pageId))
      const verifyCurrent = () => {
        for (const item of current) if (!operation!.generation.verifyCurrent(item.pageId, publication.recheck)) {
          throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Current rendering could not be verified. Existing output is kept.")
        }
      }
      verifyCurrent()
      const work = options.filter(item => pages.has(item.pageId))
      publication.assertScope([...new Set(work.map((item) => item.pageId))])
      // A page that renders again as a whole is no longer skipped (#1336):
      // drop it from the saved skips so the banner, the page-list mark and
      // step-status `skippedPages` clear together. A section-only re-render
      // renders part of a page, so it keeps the page-level skip.
      const clearSavedSkips = (renderedPageIds: Iterable<string>) => {
        const rendered = new Set(renderedPageIds)
        if (!rendered.size) return
        writeSkippedPageIds(storage, readSkippedPageIds(storage).filter((pageId) => !rendered.has(pageId)))
      }
      const results = () => storage.transaction(() => {
        // A no-op result is checked again after any neighboring page awaited work.
        verifyCurrent()
        return options.map(item => {
          const row = storage.getLatestNodeData("web-rendering", item.pageId)!
          return { version: row.version, rendering: row.data }
        })
      })
      // The admitted configuration decides the branch, as it decides the render.
      if (isFixedLayoutBook(publication.captured.config)) {
        if (options.some((item) => item.sectionIndex !== undefined)) {
          throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "A fixed-layout page must be re-rendered as a whole. Existing output is kept.")
        }
        if (options.some((item) => (item.prompt?.trim() || item.origin?.userInstruction?.trim() || item.origin?.automaticInstruction?.trim()))) {
          throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Fixed-layout rendering uses extracted positioned content and cannot apply an LLM prompt. Existing output is kept.")
        }
        const pageIds = work.map((item) => item.pageId)
        const unavailable: string[] = []
        await processFixedLayoutPages(operation.generation.fixedStorage(publication.storage), `/api/books/${label}/images`, pageIds, {
          signal: options[0].signal,
          beforePage: (id) => {
            try { operation!.generation.prepare(id); return true }
            catch (error) {
              if (!(error instanceof SectioningSafetyError) || error.code !== "STORYBOARD_PAGE_INPUT_MISSING") throw error
              unavailable.push(id)
              return false
            }
          },
          onPage: (id) => publication.publishPage(id),
          onUnavailable: (id) => unavailable.push(id),
        })
        publication.publish()
        clearSavedSkips(pageIds.filter((pageId) => !unavailable.includes(pageId)))
        if (unavailable.length) throw new SectioningSafetyError("STORYBOARD_PAGE_INPUT_MISSING", missingStoryboardInputMessage(unavailable))
        return results()
      }
      const unavailable: string[] = []
      const renderedWholePages: string[] = []
      for (const item of work) {
        try {
          const renderedIds = await reRenderAdmittedPage(item, operation)
          publication.publishPage(item.pageId, renderedIds)
          if (item.sectionIndex === undefined) renderedWholePages.push(item.pageId)
        } catch (error) {
          const preparedFailure = preparedStoryboardPageFailure(publication.admission, item.pageId)
          const missing = error !== preparedFailure || isStoryboardMissingPromptPreparation(error) ||
            preparedFailure?.cause instanceof SectioningSafetyError && preparedFailure.cause.code === "STORYBOARD_PAGE_INPUT_MISSING"
          if (!(error instanceof SectioningSafetyError) || error.code !== "STORYBOARD_PAGE_INPUT_MISSING" || !missing) throw error
          publication.discardPage(item.pageId)
          unavailable.push(item.pageId)
        }
      }
      publication.publish()
      clearSavedSkips(renderedWholePages)
      if (unavailable.length) throw new SectioningSafetyError("STORYBOARD_PAGE_INPUT_MISSING", missingStoryboardInputMessage(unavailable))
      return results()
    } finally {
      try { operation?.dispose() }
      catch (error) {
        // Resource cleanup cannot undo accepted output or turn a successful
        // task into a failed render that invalidates the already saved chain.
        console.warn(`[page-edit] ${label}: Storyboard resource cleanup failed`, error)
      } finally { storage.close() }
    }
  })
}

async function reRenderAdmittedPage(
  options: ReRenderOptions, operation: Awaited<ReturnType<typeof prepareAndAdmitStoryboardGeneration>>,
): Promise<string[]> {
  const { label, pageId, sectionIndex, booksDir, promptsDir, webAssetsDir, configPath, credentials } = options
  const prompt = [options.origin?.automaticInstruction, options.origin?.userInstruction].map(text => text?.trim()).filter(Boolean).join("\n\n") || undefined

  const { publication } = operation
  const storage = publication.storage
  let visualRefinement: VisualRefinementDeps | undefined
  let phaseAttempt: ReturnType<typeof operation.beginPageAttempt> | undefined
  const pendingCalls = new Set<Promise<unknown>>()
  const track = <T>(call: Promise<T>): Promise<T> => {
    pendingCalls.add(call)
    void call.then(() => pendingCalls.delete(call), () => pendingCalls.delete(call))
    return call
  }
  // Book typography (editable size-per-role map), shared with every rendered page.
  const prepared = operation.generation.prepare(pageId)
  if (prepared.captured.kind !== "reflowable") throw new Error("Storyboard rendering layout changed")
  const input = prepared.captured.input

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
    const sectioning = input.sectioning
    const legacyPositioned = sectioning.sections.some(section => section.sectionType === "fixed-layout-page" && section.viewport && section.placement)
    if (hasFixedTree || legacyPositioned) {
      if (sectionIndex !== undefined || legacyPositioned || isFixedLayoutBook(publication.captured.config)) {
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

    // The admitted capture, not the live files: the configuration this
    // operation was admitted with, and the prompts, templates and style
    // guide it resolves to. A saved change is refused at publication.
    const admittedInputs = publication.captured
    const config = admittedInputs.config
    const resolveRenderConfig = operation.generation.dependencies.resolveRenderConfig

    // Create LLM model resolver (model-specific, cached)
    const cacheDir = path.join(path.resolve(booksDir), label, ".cache")
    // Book templates before the shared ones (#1230): `captureStoryboardInputs`
    // captured `[<book>/templates, <shared templates>]` at admission.
    const promptEngine = operation.generation.dependencies.promptEngine
    const templateEngine = operation.generation.dependencies.templateEngine
    const makeRenderModel = (modelId: string, engine = promptEngine, assertActive?: () => void): LLMModel => {
      const model = createLLMModel({
        modelId,
        cacheDir,
        promptEngine: engine,
        cacheAccess: prepared.session.cache,
        assertActive,
        onLog: (entry) => storage.appendLlmLog(entry),
        providerCredentials: credentials,
        signal: options.signal,
      })
      return {
        generateObject: <T>(request: Parameters<LLMModel["generateObject"]>[0]) => track(model.generateObject<T>(request)),
        renderPrompt: (...args) => track(model.renderPrompt(...args)),
      }
    }
    const renderModels = new Map<string, LLMModel>()
    const resolveRenderModel = (modelId: string): LLMModel => {
      const existing = renderModels.get(modelId)
      if (existing) return existing
      const model = makeRenderModel(modelId)
      renderModels.set(modelId, model)
      return model
    }

    if (sectionIndex !== undefined && (sectionIndex < 0 || sectionIndex >= sectioning.sections.length)) {
      throw new Error(`Section index ${sectionIndex} out of range`)
    }

    // Set up visual refinement if any render strategy enables it
    if (webAssetsDir && operation.generation.dependencies.reviewResources) {
      const hasVisualRefinement = Object.values(config.render_strategies ?? {}).some(
        (s) => s.config?.visual_refinement?.enabled
      )
      if (hasVisualRefinement) {
        const screenshotRenderer = await createScreenshotRenderer()
        visualRefinement = {
          screenshotRenderer,
          ...operation.generation.dependencies.reviewResources!,
          llmModel: resolveRenderModel(resolveVisualReviewModelId(config)),
          storeScreenshot: (base64: string) => {
            const hash = crypto.createHash("sha256").update(base64).digest("hex").slice(0, 16)
            storage.putDebugImage(hash, Buffer.from(base64, "base64"))
          },
          language: operation.language,
        }
      }
    }

    phaseAttempt = operation.beginPageAttempt(pageId, makeRenderModel, options.signal)
    // Only an ordinary generated page action may keep accepted fresh owners, as
    // the stage does. Explicit section, consented, instructed and layout-switch
    // actions keep their own existing contracts.
    const request = prepared.request
    const mayReuse = sectionIndex === undefined && !publication.layoutSwitch && !!request &&
      request.origin.kind === "stage" && request.origin.scope === "page" && !request.consent?.pages.some(page => page.pageId === pageId) &&
      !request.origin.userInstruction?.trim() && !request.origin.automaticInstruction?.trim() &&
      publication.admission.snapshot.pages.find(page => page.pageId === pageId)?.classification === "ai"
    const renderOptions = { signal: options.signal, phaseModel: phaseAttempt.phaseModel }
    const result: Awaited<ReturnType<typeof renderOrdinaryStoryboardPage>> = mayReuse
      ? await renderOrdinaryStoryboardPage({ recipe: prepared.captured.recipe, rendering: prepared.rendering,
        renderingVersion: prepared.renderingVersion, evidence: prepared.evidence, uncertifiedSectionIds: prepared.uncertifiedSectionIds },
        phaseAttempt.input, resolveRenderConfig, resolveRenderModel, templateEngine, visualRefinement, renderOptions)
      : { rendering: await renderPage(phaseAttempt.input, resolveRenderConfig, resolveRenderModel, templateEngine, visualRefinement, renderOptions),
        reused: false, retainedSectionIds: [] }
    const renderResult = result.rendering
    phaseAttempt.complete()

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
      // Retained owners were not rendered by this attempt.
      return renderResult.sections.flatMap(entry => {
        const id = renderedSectionId(entry)
        return id && !result.retainedSectionIds.includes(id) ? [id] : []
      })
    })
  } finally {
    phaseAttempt?.revoke()
    while (pendingCalls.size) await Promise.allSettled([...pendingCalls])
    if (visualRefinement) {
      try { await visualRefinement.screenshotRenderer.close() }
      catch (error) { console.warn(`[page-edit] ${label}: Storyboard browser cleanup failed`, error) }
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
    // The edit and its verification both belong to the Sectioning task
    // (STEP_TASK_MODEL_TARGETS), so both run with its model and effort.
    const reasoningEffort = config.page_sectioning?.reasoning_effort ?? config.default_reasoning_effort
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
      reasoningEffort,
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
    // ask the editing (Sectioning) model, at the same effort, whether the
    // instruction was actually applied (SPEC-0011, #1304 item 2). If not, retry
    // the edit once, then re-verify so the history UI reflects the retry's real
    // outcome (turn.verify is last-write-wins in the history endpoint). Skipped
    // when webAssetsDir isn't available.
    const desktopBefore = screenshots.find((s) => s.label === "desktop")?.base64
    if (webAssetsDir && desktopBefore) {
      const assetsDir = webAssetsDir
      const desktopVp = SCREENSHOT_VIEWPORTS.find((v) => v.label === "desktop")!
      const verifyModel = createLLMModel({
        modelId,
        cacheDir,
        promptEngine,
        onLog: (entry) => storage.appendLlmLog(entry),
        providerCredentials: credentials,
        reasoningEffort,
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
