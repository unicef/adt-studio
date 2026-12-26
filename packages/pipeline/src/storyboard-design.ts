import type { LLMModel } from "@adt/llm"
import type { PageData, Storage } from "@adt/storage"
import {
  PageSectioningOutput,
  STORYBOARD_COMPONENTS_MIN_SECTIONS,
  STORYBOARD_DESIGN_ITEM_ID,
  STORYBOARD_DESIGN_LIMITS,
  STORYBOARD_DESIGN_MIN_SECTIONS,
  STORYBOARD_DESIGN_NODE,
  STORYBOARD_DESIGN_SCHEMA_VERSION,
  StoryboardDesign,
  StoryboardDesignProgress,
  type AppConfig,
  type BookTypography,
  type StoryboardDesignAvailability,
} from "@adt/types"
import type { BookFontPromptEntry } from "./fonts-bundle.js"
import { isFixedLayoutBook } from "./fixed-layout-rendering.js"
import { inputSignature } from "./output-freshness.js"
import { hasRenderableContent } from "./renderable-content.js"
import {
  buildStoryboardDesignConfig,
  errorMessage,
  generateStoryboardDesign,
  isAbortError,
  type GeneratedStoryboardDesign,
  type StoryboardDesignConfig,
} from "./storyboard-design-generation.js"
import {
  buildStoryboardDesignInventory,
  inventorySectionCount,
  patternFrequencyBand,
  selectRepresentativePages,
  type DesignPageInput,
  type SampledDesignPage,
  type StoryboardDesignInventory,
} from "./storyboard-design-inventory.js"
import { storyboardDesignAccess, type StoryboardPrompts } from "./storyboard-prompts.js"
import { buildRenderStrategyResolver, type StoryboardDesignSnapshot } from "./web-rendering.js"

function patternBands(inventory: StoryboardDesignInventory): Array<{ key: string; band: number }> {
  return inventory.patterns
    .map(({ key, count }) => ({ key, band: patternFrequencyBand(count) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

export function storyboardDesignFingerprint(input: {
  inventory: StoryboardDesignInventory
  componentInventory?: StoryboardDesignInventory
  sampledImageHashes: Array<{ pageId: string; imageHash: string }>
  styleguide?: string
  typography?: BookTypography
  bookFonts?: BookFontPromptEntry[]
  config: StoryboardDesignConfig
  promptIdentity: string
}): string {
  return inputSignature({
    contract: STORYBOARD_DESIGN_SCHEMA_VERSION,
    limits: STORYBOARD_DESIGN_LIMITS,
    patterns: patternBands(input.inventory),
    componentPatterns: input.componentInventory ? patternBands(input.componentInventory) : null,
    images: input.sampledImageHashes,
    styleguide: input.styleguide ?? "",
    typography: input.typography?.styles ?? [],
    fonts: input.bookFonts ?? [],
    model: {
      prompts: input.promptIdentity,
      modelId: input.config.modelId,
      temperature: input.config.temperature,
      reasoningEffort: input.config.reasoningEffort,
    },
  })
}

export type StoryboardDesignResolution =
  | { mode: "disabled" }
  | { mode: "components"; design: StoryboardDesign; version: number; reused: boolean }
  | { mode: "legacy"; reason: "no-content" | "not-applicable" | "too-few-sections" | "not-prepared" | "preparation-failed" | "sources-changed"; error?: string }

export interface ResolveStoryboardDesignOptions {
  storage: Storage
  config: AppConfig
  resolveModel: (modelId: string) => LLMModel
  prompts: StoryboardPrompts
  pages?: PageData[]
  styleguide?: string
  typography?: BookTypography
  bookFonts?: BookFontPromptEntry[]
  signal?: AbortSignal
  onProgress?: (message: string) => void
  reuseOnly?: boolean
}

export function storyboardDesignSnapshot(
  resolution: StoryboardDesignResolution,
  prompts: Pick<StoryboardPrompts, "receivesDesign" | "supportsComponents">,
  config: AppConfig,
): StoryboardDesignSnapshot | undefined {
  return resolution.mode === "components"
    ? { design: resolution.design, version: resolution.version, access: storyboardDesignAccess(prompts, config) }
    : undefined
}

export function storyboardDesignFallbackMessage(resolution: StoryboardDesignResolution): string | undefined {
  if (resolution.mode !== "legacy") return undefined
  if (resolution.reason === "no-content" || resolution.reason === "not-applicable" || resolution.reason === "too-few-sections") return undefined
  return `${StoryboardDesignProgress.fallback}: ${resolution.reason}`
}

export function storyboardComponentsEnabled(config: AppConfig): boolean {
  return config.storyboard_components !== false && !isFixedLayoutBook(config)
}

export function storyboardDesignAvailability(
  config: AppConfig,
  prompts: StoryboardPrompts,
  storage?: Storage,
  pages?: PageData[],
): StoryboardDesignAvailability {
  if (config.storyboard_components === false) return "turned-off"
  if (isFixedLayoutBook(config)) return "fixed-layout"
  if (!hasDesignAwareStrategy(config, prompts)) return "not-applicable"
  const scope = storage && storyboardDesignScope(readDesignPages(storage, pages ?? storage.getPages()).pages, config, prompts).scope
  return scope === "not-applicable" || scope === "too-few-sections" ? scope : "available"
}

function hasDesignAwareStrategy(config: AppConfig, prompts: StoryboardPrompts): boolean {
  const resolveRenderConfig = buildRenderStrategyResolver(config)
  return ["", ...Object.keys(config.section_render_strategies ?? {})].some((sectionType) => prompts.receivesDesign(resolveRenderConfig(sectionType)))
}

function readDesignPages(storage: Storage, pages: PageData[]): { pages: DesignPageInput[]; sectioningVersions: Record<string, number> } {
  const sectioningVersions: Record<string, number> = {}
  const designPages: DesignPageInput[] = []
  for (const page of pages) {
    let row: ReturnType<Storage["getLatestNodeData"]> = null
    try {
      row = storage.getLatestNodeData("page-sectioning", page.pageId)
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
    }
    const parsed = PageSectioningOutput.safeParse(row?.data)
    if (!parsed.success || !row) continue
    sectioningVersions[page.pageId] = row.version
    designPages.push({ pageId: page.pageId, pageNumber: page.pageNumber, sectioning: parsed.data })
  }
  return { pages: designPages, sectioningVersions }
}

type StoryboardDesignScope = "no-content" | "not-applicable" | "too-few-sections" | "foundation" | "components"

function storyboardDesignScope(
  pages: DesignPageInput[],
  config: AppConfig,
  prompts: StoryboardPrompts,
): { scope: StoryboardDesignScope; inventory: StoryboardDesignInventory; componentInventory: StoryboardDesignInventory } {
  const resolveRenderConfig = buildRenderStrategyResolver(config)
  const inventory = buildStoryboardDesignInventory(pages, (sectionType) => prompts.receivesDesign(resolveRenderConfig(sectionType)))
  const componentInventory = buildStoryboardDesignInventory(pages, (sectionType) => prompts.supportsComponents(resolveRenderConfig(sectionType)))
  const scope = (): StoryboardDesignScope => {
    const designSections = inventorySectionCount(inventory)
    if (designSections === 0) {
      return pages.some((page) => page.sectioning.sections.some(hasRenderableContent)) ? "not-applicable" : "no-content"
    }
    if (designSections < STORYBOARD_DESIGN_MIN_SECTIONS) return "too-few-sections"
    return inventorySectionCount(componentInventory) < STORYBOARD_COMPONENTS_MIN_SECTIONS ? "foundation" : "components"
  }
  return { scope: scope(), inventory, componentInventory }
}

export function readStoryboardDesign(storage: Storage): { design: StoryboardDesign; version: number } | null {
  let row: ReturnType<Storage["getLatestNodeData"]> = null
  try {
    row = storage.getLatestNodeData(STORYBOARD_DESIGN_NODE, STORYBOARD_DESIGN_ITEM_ID)
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }
  const parsed = StoryboardDesign.safeParse(row?.data)
  return parsed.success && row ? { design: parsed.data, version: row.version } : null
}

type StoryboardDesignSources = Omit<ResolveStoryboardDesignOptions, "resolveModel" | "signal" | "onProgress" | "reuseOnly">

interface StoryboardDesignInputs {
  designConfig: StoryboardDesignConfig
  sectioningVersions: Record<string, number>
  inventory: StoryboardDesignInventory
  componentInventory: StoryboardDesignInventory
  sampledPages: SampledDesignPage[]
  componentPages: SampledDesignPage[]
  sampledIds: Set<string>
  evidencePages: SampledDesignPage[]
  fingerprint: string
  loadPageImage: (pageId: string) => string | undefined
  pageImageHash: (pageId: string) => string | undefined
}

type StoryboardDesignInspection =
  | { settled: StoryboardDesignResolution; buildsComponents?: boolean }
  | { settled?: undefined; buildsComponents: boolean; inputs: StoryboardDesignInputs }

function inspectStoryboardDesign(options: StoryboardDesignSources): StoryboardDesignInspection {
  const { storage, config } = options
  const designConfig = buildStoryboardDesignConfig(config)
  const { pages: designPages, sectioningVersions } = readDesignPages(storage, options.pages ?? storage.getPages())
  const { scope, inventory, componentInventory } = storyboardDesignScope(designPages, config, options.prompts)
  if (scope !== "foundation" && scope !== "components") return { settled: { mode: "legacy", reason: scope } }
  const buildsComponents = scope === "components"

  let promptIdentity: string
  try {
    promptIdentity = options.prompts.identity(
      [designConfig.foundationPromptName, ...(buildsComponents ? [designConfig.planPromptName, designConfig.componentsPromptName] : [])],
      designConfig.modelId,
    )
  } catch (error) {
    return { settled: { mode: "legacy", reason: "preparation-failed", error: errorMessage(error) } }
  }

  const loadedImages = new Map<string, string | undefined>()
  const loadPageImage = (pageId: string): string | undefined => {
    if (!loadedImages.has(pageId)) {
      try {
        loadedImages.set(pageId, storage.getPageImageBase64(pageId))
      } catch {
        loadedImages.set(pageId, undefined)
      }
    }
    return loadedImages.get(pageId)
  }
  const imageHashes = new Map<string, string | undefined>()
  const pageImageHash = (pageId: string): string | undefined => {
    if (!imageHashes.has(pageId)) {
      const image = loadPageImage(pageId)
      imageHashes.set(pageId, image === undefined ? undefined : inputSignature(image))
    }
    return imageHashes.get(pageId)
  }

  const pageNumbers = new Map(designPages.map((page) => [page.pageId, page.pageNumber]))
  const samplePages = (source: StoryboardDesignInventory): SampledDesignPage[] =>
    selectRepresentativePages(source).pageIds.flatMap((pageId) => {
      const imageBase64 = loadPageImage(pageId)
      return imageBase64 === undefined ? [] : [{ pageId, pageNumber: pageNumbers.get(pageId) ?? 0, imageBase64 }]
    })
  const sampledPages = samplePages(inventory)
  const componentPages = buildsComponents ? samplePages(componentInventory) : []
  const sampledIds = new Set(sampledPages.map((page) => page.pageId))
  const evidencePages = [...sampledPages, ...componentPages.filter((page) => !sampledIds.has(page.pageId))]
  const sampledImageHashes = evidencePages.map((page) => ({ pageId: page.pageId, imageHash: pageImageHash(page.pageId) ?? "" }))
  const fingerprint = storyboardDesignFingerprint({
    inventory,
    ...(buildsComponents && { componentInventory }),
    sampledImageHashes,
    styleguide: options.styleguide,
    typography: options.typography,
    bookFonts: options.bookFonts,
    config: designConfig,
    promptIdentity,
  })

  const existing = readStoryboardDesign(storage)
  if (
    existing
    && existing.design.fingerprint === fingerprint
    && existing.design.coverage.failedComponents.length === 0
    && existing.design.sources.every((source) => pageImageHash(source.pageId) === source.imageHash)
  ) {
    return { settled: { mode: "components", design: existing.design, version: existing.version, reused: true }, buildsComponents }
  }
  return {
    buildsComponents,
    inputs: {
      designConfig, sectioningVersions, inventory, componentInventory, sampledPages, componentPages, sampledIds, evidencePages,
      fingerprint, loadPageImage, pageImageHash,
    },
  }
}

export function observeStoryboardDesign(
  options: StoryboardDesignSources & { part?: { design?: StoryboardDesign } },
): StoryboardDesignResolution | "pending" {
  if (!storyboardComponentsEnabled(options.config)) return { mode: "disabled" }
  if (options.part) {
    const { design } = options.part
    return design ? { mode: "components", design, version: 1, reused: true } : { mode: "legacy", reason: "not-prepared" }
  }
  return inspectStoryboardDesign(options).settled ?? "pending"
}

export async function resolveStoryboardDesign(options: ResolveStoryboardDesignOptions): Promise<StoryboardDesignResolution> {
  const { storage, config, signal } = options
  if (!storyboardComponentsEnabled(config)) return { mode: "disabled" }

  if (options.reuseOnly) {
    const stored = readStoryboardDesign(storage)
    return stored
      ? { mode: "components", design: stored.design, version: stored.version, reused: true }
      : { mode: "legacy", reason: hasDesignAwareStrategy(config, options.prompts) ? "not-prepared" : "not-applicable" }
  }

  const inspection = inspectStoryboardDesign(options)
  const { settled, buildsComponents } = inspection
  if (settled?.mode === "legacy" && settled.reason === "too-few-sections") options.onProgress?.(`${StoryboardDesignProgress.skipped}: design`)
  const reportSkippedComponents = (): void => {
    if (buildsComponents === false) options.onProgress?.(`${StoryboardDesignProgress.skipped}: components`)
  }
  if (inspection.settled) {
    if (inspection.settled.mode === "components") reportSkippedComponents()
    return inspection.settled
  }
  const {
    designConfig, sectioningVersions, inventory, componentInventory, sampledPages, componentPages, sampledIds, evidencePages,
    fingerprint, loadPageImage, pageImageHash,
  } = inspection.inputs

  options.onProgress?.(StoryboardDesignProgress.preparing)
  let generated: GeneratedStoryboardDesign
  try {
    generated = await generateStoryboardDesign(
      {
        inventory,
        sampledPages,
        ...(buildsComponents && { components: { inventory: componentInventory, sampledPages: componentPages } }),
        loadPageImage,
        styleguide: options.styleguide,
        typography: options.typography,
        bookFonts: options.bookFonts,
      },
      designConfig,
      options.resolveModel(designConfig.modelId),
      {
        signal,
        onComponentsProgress: (done, total) => options.onProgress?.(`${StoryboardDesignProgress.components}: ${done}/${total}`),
      },
    )
  } catch (error) {
    if (isAbortError(signal, error)) throw error
    return { mode: "legacy", reason: "preparation-failed", error: errorMessage(error) }
  }
  signal?.throwIfAborted()

  const evidenceIds = new Set(evidencePages.map((page) => page.pageId))
  const inspectedPages = [...evidencePages, ...generated.referencePages.filter((page) => !evidenceIds.has(page.pageId))]
  const inspectedIds = new Set(inspectedPages.map((page) => page.pageId))
  const pageOrder = new Map(inventory.pages.map((page, index) => [page.pageId, index]))
  const design: StoryboardDesign = {
    schemaVersion: STORYBOARD_DESIGN_SCHEMA_VERSION,
    fingerprint,
    sectioningVersions,
    provenance: {
      modelId: designConfig.modelId,
      foundationPromptName: designConfig.foundationPromptName,
      planPromptName: designConfig.planPromptName,
      componentsPromptName: designConfig.componentsPromptName,
      contractVersion: STORYBOARD_DESIGN_SCHEMA_VERSION,
    },
    sources: inspectedPages
      .sort((a, b) => (pageOrder.get(a.pageId) ?? 0) - (pageOrder.get(b.pageId) ?? 0))
      .map((page) => ({ pageId: page.pageId, pageNumber: page.pageNumber, imageHash: pageImageHash(page.pageId) ?? inputSignature(page.imageBase64) })),
    coverage: {
      totalPages: inventory.pages.length,
      sampledPageIds: sampledPages.map((page) => page.pageId),
      referencePageIds: inspectedPages.map((page) => page.pageId).filter((pageId) => !sampledIds.has(pageId)),
      patternCount: inventory.patterns.length,
      coveredPatternCount: inventory.patterns.filter((pattern) => pattern.pageIds.some((id) => inspectedIds.has(id))).length,
      omittedPatterns: inventory.patterns.filter((pattern) => !pattern.pageIds.some((id) => inspectedIds.has(id))).map((pattern) => pattern.key).slice(0, 50),
      plannedComponents: generated.plannedComponents,
      failedComponents: generated.failedComponents,
      ...(!buildsComponents && { componentsSkipped: "too-few-sections" as const }),
    },
    styleGuide: generated.styleGuide,
    tokens: generated.tokens,
    components: generated.components,
  }

  const resolution = storage.transaction((): StoryboardDesignResolution => {
    for (const [pageId, version] of Object.entries(sectioningVersions)) {
      if (storage.getLatestNodeData("page-sectioning", pageId)?.version !== version) {
        return { mode: "legacy", reason: "sources-changed" }
      }
    }
    const version = storage.putNodeData(STORYBOARD_DESIGN_NODE, STORYBOARD_DESIGN_ITEM_ID, StoryboardDesign.parse(design))
    return { mode: "components", design, version, reused: false }
  })
  if (resolution.mode === "components") reportSkippedComponents()
  return resolution
}
