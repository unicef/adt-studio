import type { LLMModel, ValidationResult } from "@adt/llm"
import {
  DEFAULT_LLM_MODEL_ID,
  STORYBOARD_DESIGN_LIMITS,
  STORYBOARD_DESIGN_FOUNDATION_PROMPT,
  STORYBOARD_DESIGN_PLAN_PROMPT,
  STORYBOARD_DESIGN_COMPONENTS_PROMPT,
  STORYBOARD_DESIGN_TASK_TYPE,
  STORYBOARD_COMPONENT_CATEGORIES,
  StoryboardComponentBuildLLMOutput,
  StoryboardDesignFoundationLLMOutput,
  StoryboardDesignPlanLLMOutput,
  type AppConfig,
  type BookTypography,
  type ReasoningEffort,
  type StoryboardComponentCategory,
  type StoryboardComponentDefinition,
  type StoryboardDesignToken,
} from "@adt/types"
import type { BookFontPromptEntry } from "./fonts-bundle.js"
import {
  componentDefinitionErrors,
  componentFromBuild,
  componentLibraryErrors,
  componentPlanErrors,
  componentTag,
  contentClassErrors,
  plannedComponentsFromLLMOutput,
  type PlannedComponent,
} from "./storyboard-components.js"
import {
  componentUsageScore,
  selectBatchPages,
  type SampledDesignPage,
  type StoryboardDesignInventory,
} from "./storyboard-design-inventory.js"
export interface StoryboardDesignConfig {
  foundationPromptName: string
  planPromptName: string
  componentsPromptName: string
  modelId: string
  maxRetries: number
  batchMaxRetries: number
  timeoutMs: number
  temperature?: number
  reasoningEffort?: ReasoningEffort
}

const DEFAULT_DESIGN_TIMEOUT_SECONDS = 300
const DEFAULT_DESIGN_MAX_RETRIES = 3
const MAX_BATCH_RETRIES = 2
const FOUNDATION_MAX_TOKENS = 8192
const PLAN_MAX_TOKENS = 32768
const BUILD_MAX_TOKENS = 16384

export function buildStoryboardDesignConfig(appConfig: AppConfig): StoryboardDesignConfig {
  const step = appConfig.storyboard_design
  const maxRetries = step?.max_retries ?? DEFAULT_DESIGN_MAX_RETRIES
  return {
    foundationPromptName: STORYBOARD_DESIGN_FOUNDATION_PROMPT,
    planPromptName: STORYBOARD_DESIGN_PLAN_PROMPT,
    componentsPromptName: STORYBOARD_DESIGN_COMPONENTS_PROMPT,
    modelId: step?.model ?? appConfig.default_model ?? DEFAULT_LLM_MODEL_ID,
    maxRetries,
    batchMaxRetries: Math.min(maxRetries, MAX_BATCH_RETRIES),
    timeoutMs: (step?.timeout ?? DEFAULT_DESIGN_TIMEOUT_SECONDS) * 1000,
    temperature: step?.temperature ?? 0.2,
    reasoningEffort: step?.reasoning_effort ?? appConfig.default_reasoning_effort,
  }
}

export interface DesignPageEvidence {
  inventory: StoryboardDesignInventory
  sampledPages: SampledDesignPage[]
}

export interface StoryboardDesignGenerationInput extends DesignPageEvidence {
  components?: DesignPageEvidence
  loadPageImage?: (pageId: string) => string | undefined
  styleguide?: string
  typography?: BookTypography
  bookFonts?: BookFontPromptEntry[]
}

export interface StoryboardDesignFoundation {
  styleGuide: string
  tokens: StoryboardDesignToken[]
}

export interface StoryboardDesignPlan {
  components: PlannedComponent[]
}

export interface ComponentBuildBatch {
  stage: "anchor" | "batch"
  category?: StoryboardComponentCategory
  components: PlannedComponent[]
}

export interface GeneratedStoryboardDesign {
  styleGuide: string
  tokens: StoryboardDesignToken[]
  plannedComponents: number
  components: StoryboardComponentDefinition[]
  failedComponents: string[]
  referencePages: SampledDesignPage[]
}

export interface StoryboardDesignGenerationHooks {
  signal?: AbortSignal
  onComponentsProgress?: (done: number, total: number) => void
}

const PROMPT_PATTERN_LIMIT = 40
const DESIGN_TOKEN_NAME = /^[a-z][a-z0-9-]*$/

export function isAbortError(signal: AbortSignal | undefined, error: unknown): boolean {
  return signal?.aborted === true || (error instanceof Error && error.name === "AbortError")
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function issues(error: { issues: Array<{ path: Array<string | number>; message: string }> }): string[] {
  return error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
}

function pageSectionTypes(inventory: StoryboardDesignInventory, pageId: string): string[] {
  const keys = inventory.pages.find((page) => page.pageId === pageId)?.patternKeys ?? []
  return [...new Set(keys.map((key) => key.split("|")[0]))]
}

function sharedContext(input: StoryboardDesignGenerationInput) {
  return {
    patterns: input.inventory.patterns.slice(0, PROMPT_PATTERN_LIMIT).map((pattern) => ({
      section_type: pattern.sectionType,
      roles: pattern.roles.join(", "),
      structures: pattern.structures.join(", "),
      count: pattern.count,
      pages: pattern.pageIds.length,
    })),
    total_pages: input.inventory.pages.length,
    styleguide: input.styleguide ?? "",
    typography: input.typography?.styles ?? [],
    book_fonts: input.bookFonts ?? [],
    max_slots: STORYBOARD_DESIGN_LIMITS.maxSlots,
    max_variants: STORYBOARD_DESIGN_LIMITS.maxVariants,
    max_variant_parts: STORYBOARD_DESIGN_LIMITS.maxVariantParts,
    max_class_chars: STORYBOARD_DESIGN_LIMITS.maxClassChars,
    max_template_chars: STORYBOARD_DESIGN_LIMITS.maxTemplateChars,
    max_template_elements: STORYBOARD_DESIGN_LIMITS.maxTemplateElements,
    max_template_depth: STORYBOARD_DESIGN_LIMITS.maxTemplateDepth,
    max_example_chars: STORYBOARD_DESIGN_LIMITS.maxExampleChars,
    max_description_chars: STORYBOARD_DESIGN_LIMITS.maxDescriptionChars,
    max_part_description_chars: STORYBOARD_DESIGN_LIMITS.maxPartDescriptionChars,
  }
}

function pageContext(input: StoryboardDesignGenerationInput, pages: SampledDesignPage[]) {
  return pages.map((page) => ({
    page_id: page.pageId,
    page_number: page.pageNumber,
    image_base64: page.imageBase64,
    section_types: pageSectionTypes(input.inventory, page.pageId).join(", "),
  }))
}

function foundationContext(foundation: StoryboardDesignFoundation) {
  return {
    design_guide: foundation.styleGuide,
    design_tokens: foundation.tokens.map(({ name, classes, description }) => ({ name, classes, description })),
  }
}

export function designTokenErrors(tokens: StoryboardDesignToken[]): string[] {
  const { minDesignTokens, maxDesignTokens, maxDesignTokenClassChars, maxDesignTokenDescriptionChars } = STORYBOARD_DESIGN_LIMITS
  const errors: string[] = []
  if (tokens.length < minDesignTokens || tokens.length > maxDesignTokens) {
    errors.push(`tokens: between ${minDesignTokens} and ${maxDesignTokens} design tokens are required (found ${tokens.length})`)
  }
  const names = new Set<string>()
  for (const token of tokens) {
    const where = `token "${token.name}"`
    if (!DESIGN_TOKEN_NAME.test(token.name) || token.name.length > 32) errors.push(`${where}: name must be lowercase kebab-case (at most 32 characters)`)
    if (names.has(token.name)) errors.push(`duplicate token "${token.name}"`)
    names.add(token.name)
    if (token.classes === "") errors.push(`${where}: classes must not be empty`)
    errors.push(...contentClassErrors(token.classes, where, maxDesignTokenClassChars))
    if (token.description.length > maxDesignTokenDescriptionChars) {
      errors.push(`${where}: description is too long (${token.description.length} characters; limit ${maxDesignTokenDescriptionChars})`)
    }
  }
  return errors
}

function foundationFromLLMOutput(output: StoryboardDesignFoundationLLMOutput): StoryboardDesignFoundation {
  return {
    styleGuide: output.style_guide.trim(),
    tokens: output.tokens.map((token) => ({
      name: token.name.trim(),
      classes: token.classes.trim().split(/\s+/).filter(Boolean).join(" "),
      description: token.description.trim(),
    })),
  }
}

export function validateStoryboardDesignFoundation(result: unknown): ValidationResult {
  const parsed = StoryboardDesignFoundationLLMOutput.safeParse(result)
  if (!parsed.success) return { valid: false, errors: issues(parsed.error) }
  const foundation = foundationFromLLMOutput(parsed.data)
  const errors: string[] = []
  if (foundation.styleGuide === "") errors.push("style_guide must not be empty")
  if (foundation.styleGuide.length > STORYBOARD_DESIGN_LIMITS.maxStyleGuideChars) {
    errors.push(`style_guide is too long (${foundation.styleGuide.length} characters; limit ${STORYBOARD_DESIGN_LIMITS.maxStyleGuideChars})`)
  }
  errors.push(...designTokenErrors(foundation.tokens))
  if (errors.length > 0) return { valid: false, errors }
  return { valid: true, errors: [], cleaned: { ...parsed.data, style_guide: foundation.styleGuide, tokens: foundation.tokens } }
}

export async function prepareStoryboardFoundation(
  input: StoryboardDesignGenerationInput,
  config: StoryboardDesignConfig,
  llmModel: LLMModel,
  signal?: AbortSignal,
): Promise<StoryboardDesignFoundation> {
  const result = await llmModel.generateObject<StoryboardDesignFoundationLLMOutput>({
    schema: StoryboardDesignFoundationLLMOutput,
    prompt: config.foundationPromptName,
    context: {
      ...sharedContext(input),
      sampled_pages: pageContext(input, input.sampledPages),
      max_style_guide_chars: STORYBOARD_DESIGN_LIMITS.maxStyleGuideChars,
      min_tokens: STORYBOARD_DESIGN_LIMITS.minDesignTokens,
      max_tokens: STORYBOARD_DESIGN_LIMITS.maxDesignTokens,
      max_token_class_chars: STORYBOARD_DESIGN_LIMITS.maxDesignTokenClassChars,
      max_token_description_chars: STORYBOARD_DESIGN_LIMITS.maxDesignTokenDescriptionChars,
    },
    validate: validateStoryboardDesignFoundation,
    maxRetries: config.maxRetries,
    maxTokens: FOUNDATION_MAX_TOKENS,
    temperature: config.temperature,
    reasoningEffort: config.reasoningEffort,
    timeoutMs: config.timeoutMs,
    signal,
    log: { taskType: STORYBOARD_DESIGN_TASK_TYPE, promptName: config.foundationPromptName },
  })
  return foundationFromLLMOutput(result.object)
}

export function validateStoryboardDesignPlan(result: unknown, inventory?: StoryboardDesignInventory): ValidationResult {
  const parsed = StoryboardDesignPlanLLMOutput.safeParse(result)
  if (!parsed.success) return { valid: false, errors: issues(parsed.error) }
  const knownTypes = inventory && new Set(inventory.patterns.map((pattern) => pattern.sectionType))
  const knownRoles = inventory && new Set(inventory.patterns.flatMap((pattern) => pattern.roles))
  const components = parsed.data.components.map((component) => ({
    ...component,
    section_types: component.section_types.map((type) => type.trim()).filter((type) => type !== "" && (!knownTypes || knownTypes.has(type))),
    roles: component.roles.map((role) => role.trim()).filter((role) => role !== "" && (!knownRoles || knownRoles.has(role))),
  }))
  const errors = componentPlanErrors(plannedComponentsFromLLMOutput({ ...parsed.data, components }))
  for (const component of components) {
    if (component.section_types.length === 0 && component.roles.length === 0) {
      errors.push(`component "${component.key.trim()}": section_types and roles must name at least one section type or role that exists in the inventory`)
    }
  }
  if (errors.length > 0) return { valid: false, errors }
  return { valid: true, errors: [], cleaned: { ...parsed.data, components } }
}

export async function planStoryboardDesign(
  input: StoryboardDesignGenerationInput,
  foundation: StoryboardDesignFoundation,
  config: StoryboardDesignConfig,
  llmModel: LLMModel,
  signal?: AbortSignal,
): Promise<StoryboardDesignPlan> {
  const result = await llmModel.generateObject<StoryboardDesignPlanLLMOutput>({
    schema: StoryboardDesignPlanLLMOutput,
    prompt: config.planPromptName,
    context: {
      ...sharedContext(input),
      ...foundationContext(foundation),
      sampled_pages: pageContext(input, input.sampledPages),
      categories: STORYBOARD_COMPONENT_CATEGORIES,
      max_components: STORYBOARD_DESIGN_LIMITS.maxComponents,
      max_per_category: STORYBOARD_DESIGN_LIMITS.maxComponentsPerCategory,
      max_pattern_refs: STORYBOARD_DESIGN_LIMITS.maxPatternRefs,
      max_pattern_ref_chars: STORYBOARD_DESIGN_LIMITS.maxPatternRefChars,
    },
    validate: (candidate) => validateStoryboardDesignPlan(candidate, input.inventory),
    maxRetries: config.maxRetries,
    maxTokens: PLAN_MAX_TOKENS,
    temperature: config.temperature,
    reasoningEffort: config.reasoningEffort,
    timeoutMs: config.timeoutMs,
    signal,
    log: { taskType: STORYBOARD_DESIGN_TASK_TYPE, promptName: config.planPromptName },
  })
  return { components: plannedComponentsFromLLMOutput(result.object) }
}

export function selectAnchorComponents(inventory: StoryboardDesignInventory, planned: PlannedComponent[]): PlannedComponent[] {
  return STORYBOARD_COMPONENT_CATEGORIES.flatMap((category) => {
    let anchor: PlannedComponent | undefined
    let anchorScore = -1
    for (const component of planned) {
      if (component.category !== category) continue
      const score = componentUsageScore(inventory, component)
      if (score > anchorScore) {
        anchor = component
        anchorScore = score
      }
    }
    return anchor ? [anchor] : []
  })
}

export function planComponentBatches(
  planned: PlannedComponent[],
  anchors: PlannedComponent[],
  maxPerBatch: number = STORYBOARD_DESIGN_LIMITS.maxComponentsPerBatch,
): ComponentBuildBatch[] {
  const anchorKeys = new Set(anchors.map((component) => component.key))
  return STORYBOARD_COMPONENT_CATEGORIES.flatMap((category) => {
    const remaining = planned.filter((component) => component.category === category && !anchorKeys.has(component.key))
    const batchCount = Math.ceil(remaining.length / maxPerBatch)
    const batches: ComponentBuildBatch[] = []
    let start = 0
    for (let index = 0; index < batchCount; index++) {
      const size = Math.ceil((remaining.length - start) / (batchCount - index))
      batches.push({ stage: "batch", category, components: remaining.slice(start, start + size) })
      start += size
    }
    return batches
  })
}

export function validateComponentBatch(planned: PlannedComponent[]) {
  return (result: unknown): ValidationResult => {
    const parsed = StoryboardComponentBuildLLMOutput.safeParse(result)
    if (!parsed.success) return { valid: false, errors: issues(parsed.error) }
    const errors: string[] = []
    const built = new Map<string, StoryboardComponentBuildLLMOutput["components"][number]>()
    for (const component of parsed.data.components) {
      const key = component.key.trim()
      if (built.has(key)) errors.push(`component "${key}" was returned more than once`)
      built.set(key, component)
    }
    for (const key of built.keys()) {
      if (!planned.some((component) => component.key === key)) errors.push(`component "${key}" was not requested; return only the requested components`)
    }
    for (const component of planned) {
      const output = built.get(component.key)
      if (!output) {
        errors.push(`component "${component.key}" is missing`)
        continue
      }
      errors.push(...componentDefinitionErrors(componentFromBuild(component, output)))
    }
    return errors.length > 0 ? { valid: false, errors } : { valid: true, errors: [] }
  }
}

export interface ComponentBatchBuildInput {
  input: StoryboardDesignGenerationInput
  foundation: StoryboardDesignFoundation
  plan: StoryboardDesignPlan
  batch: ComponentBuildBatch
  anchors: StoryboardComponentDefinition[]
  pages: SampledDesignPage[]
}

export async function buildComponentBatch(
  build: ComponentBatchBuildInput,
  config: StoryboardDesignConfig,
  llmModel: LLMModel,
  signal?: AbortSignal,
): Promise<StoryboardComponentDefinition[]> {
  const { input, foundation, plan, batch, anchors, pages } = build
  const planned = batch.components
  if (planned.length === 0) return []
  const excluded = new Set([...planned, ...anchors].map((component) => component.key))
  const result = await llmModel.generateObject<StoryboardComponentBuildLLMOutput>({
    schema: StoryboardComponentBuildLLMOutput,
    prompt: config.componentsPromptName,
    context: {
      ...sharedContext(input),
      ...foundationContext(foundation),
      stage: batch.stage,
      category: batch.category ?? "",
      has_exercise: planned.some((component) => component.category === "exercise"),
      anchors: anchors.map((component) => ({
        tag: component.tag,
        category: component.category,
        description: component.description,
        host_classes: component.hostClasses,
        template: component.template,
        variants: component.variants.map((variant) => ({
          name: variant.name,
          parts: variant.parts.map(({ part, classes }) => ({ part, classes })),
        })),
      })),
      other_components: plan.components
        .filter((component) => !excluded.has(component.key))
        .map((component) => ({ tag: componentTag(component.key), category: component.category, description: component.description })),
      components: planned.map((component) => ({
        key: component.key,
        tag: componentTag(component.key),
        category: component.category,
        description: component.description,
        section_types: component.sectionTypes.join(", "),
        roles: component.roles.join(", "),
        slots: component.slots,
      })),
      sampled_pages: pageContext(input, pages),
    },
    validate: validateComponentBatch(planned),
    maxRetries: batch.stage === "anchor" ? config.maxRetries : config.batchMaxRetries,
    maxTokens: BUILD_MAX_TOKENS,
    temperature: config.temperature,
    reasoningEffort: config.reasoningEffort,
    timeoutMs: config.timeoutMs,
    signal,
    log: { taskType: STORYBOARD_DESIGN_TASK_TYPE, promptName: config.componentsPromptName },
  })
  const built = new Map(result.object.components.map((component) => [component.key.trim(), component]))
  return planned.flatMap((component) => {
    const output = built.get(component.key)
    return output ? [componentFromBuild(component, output)] : []
  })
}

async function settleWithConcurrency<Item, Result>(
  items: Item[],
  limit: number,
  signal: AbortSignal | undefined,
  run: (item: Item) => Promise<Result>,
): Promise<Array<PromiseSettledResult<Result> | undefined>> {
  const outcomes: Array<PromiseSettledResult<Result> | undefined> = items.map(() => undefined)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length && !signal?.aborted) {
      const index = next++
      try {
        outcomes[index] = { status: "fulfilled", value: await run(items[index]) }
      } catch (reason) {
        outcomes[index] = { status: "rejected", reason }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker))
  return outcomes
}

export async function generateStoryboardDesign(
  foundationInput: StoryboardDesignGenerationInput,
  config: StoryboardDesignConfig,
  llmModel: LLMModel,
  hooks: StoryboardDesignGenerationHooks = {},
): Promise<GeneratedStoryboardDesign> {
  const { signal } = hooks
  const foundation = await prepareStoryboardFoundation(foundationInput, config, llmModel, signal)
  signal?.throwIfAborted()
  if (!foundationInput.components) {
    return { ...foundation, plannedComponents: 0, components: [], failedComponents: [], referencePages: [] }
  }

  const input = { ...foundationInput, ...foundationInput.components }
  const plan = await planStoryboardDesign(input, foundation, config, llmModel, signal)
  signal?.throwIfAborted()

  const anchorComponents = selectAnchorComponents(input.inventory, plan.components)
  const batches = planComponentBatches(plan.components, anchorComponents)
  const total = (anchorComponents.length > 0 ? 1 : 0) + batches.length
  let done = 0
  const reportProgress = (): void => {
    if (total > 0) hooks.onComponentsProgress?.(done, total)
  }
  const referencePages = new Map<string, SampledDesignPage>()
  const build = (batch: ComponentBuildBatch, anchors: StoryboardComponentDefinition[], maxPages: number): Promise<StoryboardComponentDefinition[]> => {
    const pages = selectBatchPages(input, batch.components, maxPages)
    for (const page of pages) referencePages.set(page.pageId, page)
    return buildComponentBatch({ input, foundation, plan, batch, anchors, pages }, config, llmModel, signal)
  }
  reportProgress()

  let anchors: StoryboardComponentDefinition[] = []
  if (anchorComponents.length > 0) {
    try {
      anchors = await build({ stage: "anchor", components: anchorComponents }, [], STORYBOARD_DESIGN_LIMITS.maxPagesPerAnchorBuild)
    } catch (error) {
      if (isAbortError(signal, error)) throw error
      throw new Error(`Anchor components could not be built: ${errorMessage(error)}`, { cause: error })
    }
    signal?.throwIfAborted()
    done++
    reportProgress()
  }

  const outcomes = await settleWithConcurrency(batches, STORYBOARD_DESIGN_LIMITS.maxBuildConcurrency, signal, async (batch) => {
    try {
      return await build(batch, anchors, STORYBOARD_DESIGN_LIMITS.maxPagesPerBatch)
    } finally {
      if (!signal?.aborted) {
        done++
        reportProgress()
      }
    }
  })
  signal?.throwIfAborted()

  const built = new Map(anchors.map((component) => [component.key, component]))
  outcomes.forEach((outcome, index) => {
    if (!outcome) return
    if (outcome.status === "fulfilled") {
      for (const component of outcome.value) built.set(component.key, component)
      return
    }
    if (isAbortError(signal, outcome.reason)) throw outcome.reason
    const batch = batches[index]
    console.warn(`[storyboard-design] ${batch.category} batch (${batch.components.map((component) => component.key).join(", ")}) failed: ${errorMessage(outcome.reason)}`)
  })

  const ordered = STORYBOARD_COMPONENT_CATEGORIES.flatMap((category) => plan.components.filter((component) => component.category === category))
  const components = ordered.flatMap((component) => built.get(component.key) ?? [])
  const libraryErrors = componentLibraryErrors(components)
  if (libraryErrors.length > 0) throw new Error(`Invalid component library: ${libraryErrors.join("; ")}`)
  const pageOrder = new Map(input.inventory.pages.map((page, index) => [page.pageId, index]))
  return {
    styleGuide: foundation.styleGuide,
    tokens: foundation.tokens,
    plannedComponents: plan.components.length,
    components,
    failedComponents: plan.components.filter((component) => !built.has(component.key)).map((component) => component.key),
    referencePages: [...referencePages.values()].sort((a, b) => (pageOrder.get(a.pageId) ?? 0) - (pageOrder.get(b.pageId) ?? 0)),
  }
}
