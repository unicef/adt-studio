import {
  DEFAULT_TYPOGRAPHY, StoryboardGenerationEvidence, StoryboardGenerationRecipe,
  StoryboardRenderResources, WebRenderingOutput, AUTO_FIT_SCRIPT_SRC, type SectionRendering, type PageSectioningSection,
} from "@adt/types"
import { inputSignature } from "./output-freshness.js"
import { hasRenderableContent } from "./renderable-content.js"
import { buildRenderContext, type RenderConfig, type RenderPageInput } from "./web-rendering.js"
import { getViewportBreakpoints } from "./screenshot.js"
import { consumedStoryboardDesign } from "./llm-render-context.js"

// Bump for changes to deterministic repairs, validation, IDs or rendering
// contracts which affect accepted output. Prompt/template bytes have own hashes.
export const STORYBOARD_RECIPE_DEFINITION = "storyboard-generation-v1"

/** Fixed rendering consumes the positioned tree, image assets and the widest
 * active-window page's scale, never the semantic tree or an LLM configuration. */
export function buildFixedStoryboardGenerationRecipe(options: {
  pageId: string; section: PageSectioningSection; referenceWidth: number; imageUrlPrefix: string
  imageDigests: ReadonlyMap<string, string>
}): StoryboardGenerationRecipe {
  const { section } = options
  if (!section.viewport || !section.placement) throw new Error("Missing positioned recipe input")
  const nodes = section.nodes.filter(node => !node.isPruned).flatMap(node => {
    const placement = section.placement![node.nodeId]
    if (node.role === "image" && placement?.bounds) {
      const image = options.imageDigests.get(node.nodeId)
      if (!image) throw new Error("Missing positioned image recipe")
      return [inputSignature({ nodeId: node.nodeId, role: node.role, image, placement })]
    }
    if (node.role === "text" && placement?.position) return [inputSignature({ nodeId: node.nodeId, role: node.role, text: node.text, placement })]
    return []
  })
  const signature = inputSignature({ definition: STORYBOARD_RECIPE_DEFINITION, layout: "fixed",
    sectionId: section.sectionId, viewport: section.viewport, nodes,
    referenceWidth: options.referenceWidth, imageUrlPrefix: options.imageUrlPrefix, autoFitScript: AUTO_FIT_SCRIPT_SRC })
  const owners = [{ sectionId: section.sectionId, index: 0, signature }]
  return StoryboardGenerationRecipe.parse({ version: 1, pageId: options.pageId, layout: "fixed", owners,
    signature: inputSignature({ definition: STORYBOARD_RECIPE_DEFINITION, layout: "fixed", owners }) })
}

/** Pure recipe construction over the render invocation's effective inputs.
 * Transient rerender instructions intentionally do not become recurring inputs.
 * Resource resolution/IO is owned by the API adapter. */
export function buildStoryboardGenerationRecipe(
  input: RenderPageInput,
  resolveConfig: (sectionType: string) => RenderConfig,
  resolveResources: (config: RenderConfig, sectionType: string, sectionId: string) => StoryboardRenderResources,
): StoryboardGenerationRecipe {
  const owners = input.sectioning.sections.flatMap((section, index) => {
    if (!hasRenderableContent(section)) return []
    const config = resolveConfig(section.sectionType)
    if (config.renderType === "fixed_layout") throw new Error("Fixed layout requires positioned-input recipe")
    const resources = StoryboardRenderResources.parse(resolveResources(config, section.sectionType, section.sectionId))
    const context = buildRenderContext(section, input.images, input.label)
    const common = { definition: STORYBOARD_RECIPE_DEFINITION, label: input.label,
      sectionId: section.sectionId, sectionType: section.sectionType, context }
    let consumed: unknown
    if (config.renderType === "template") {
      if (!resources.template) throw new Error("Missing resolved template recipe")
      consumed = { ...common, renderType: "template", template: resources.template,
        backgroundColor: section.backgroundColor, textColor: section.textColor }
    } else {
      if (!resources.prompt || !resources.model) throw new Error("Missing resolved generation recipe")
      const answers = config.renderType === "activity" && !!config.answerPromptName && section.sectionType !== "activity_ordering"
      const review = config.visualRefinement?.enabled === true
      if (answers && (!resources.answerPrompt || !resources.answerModel)) throw new Error("Missing resolved answer recipe")
      if (review && (!resources.reviewPrompt || !resources.reviewModel || !resources.screenshotRuntime)) throw new Error("Missing resolved review recipe")
      consumed = { ...common, renderType: config.renderType,
        prompt: resources.prompt, model: resources.model, maxRetries: config.maxRetries,
        // Effective timeout and temperature are in resolved request resources.
        allowNonHeadingFontSizes: config.renderType === "activity" || config.promptName === "web_generation_html_overlay",
        answers: answers ? { prompt: resources.answerPrompt, model: resources.answerModel } : undefined,
        review: review ? { prompt: resources.reviewPrompt, model: resources.reviewModel,
          runtime: resources.screenshotRuntime, maxIterations: config.visualRefinement!.maxIterations } : undefined,
        pageImageBase64: input.pageImageBase64,
        sourcePages: (section.sourcePageIds ?? []).flatMap(pageId => {
          const image = input.sourcePageImages?.get(pageId)
          return image ? [{ pageId, image }] : []
        }),
        styleguide: input.styleguide ?? "", bookFonts: input.bookFonts ?? [],
        typography: (input.typography ?? DEFAULT_TYPOGRAPHY).styles,
        pageDirection: input.pageDirection ?? "", viewports: getViewportBreakpoints(),
        design: consumedStoryboardDesign(input.design, config, section.sectionType, context) }
    }
    return [{ sectionId: section.sectionId, index, signature: inputSignature(consumed),
      ...(resources.freshReviewPrompt ? { freshReviewPrompt: resources.freshReviewPrompt } : {}) }]
  })
  return StoryboardGenerationRecipe.parse({ version: 1, pageId: input.pageId, layout: "reflowable",
    owners, signature: inputSignature({ definition: STORYBOARD_RECIPE_DEFINITION, layout: "reflowable",
      owners: owners.map(({ freshReviewPrompt: _transient, ...owner }) => owner) }) })
}

function freshReviewMatches(owner: StoryboardGenerationRecipe["owners"][number], accepted: StoryboardGenerationEvidence["freshSections"][number]) {
  return !accepted.freshReviewPrompt || (owner.freshReviewPrompt?.name === accepted.freshReviewPrompt.name &&
    owner.freshReviewPrompt.digest === accepted.freshReviewPrompt.digest)
}

/** Output content includes executable HTML/scripts and activity answers. Model
 * reasoning, attempt logs and provenance are deliberately not content equality. */
export function storyboardSectionOutputSignature(section: SectionRendering): string {
  return inputSignature({ sectionId: section.sectionId,
    sectionType: section.sectionType, html: section.html, activityAnswers: section.activityAnswers })
}
export function storyboardOutputSignature(rendering: WebRenderingOutput): string {
  return inputSignature(rendering.sections.map(section => ({ index: section.sectionIndex, output: storyboardSectionOutputSignature(section) })))
}

/** Storyboard source receipts are bookkeeping, not packaged content. Keep other
 * source-generator records and malformed/unknown keys in their existing policy. */
export function isStoryboardSourceReceipt(node: string, itemId: string): boolean {
  if (node !== "source-generation-state") return false
  try {
    const key: unknown = JSON.parse(itemId)
    return Array.isArray(key) && key.length === 3 && key[0] === "web-rendering" &&
      typeof key[1] === "string" && key[1].length > 0 && Number.isInteger(key[2]) && key[2] > 0
  } catch { return false }
}

function parseEvidence(raw: unknown, pageId: string, version: number | undefined) {
  const parsed = StoryboardGenerationEvidence.safeParse(raw)
  return parsed.success && parsed.data.pageId === pageId && parsed.data.renderingVersion === version ? parsed.data : undefined
}
function outputOwners(recipe: StoryboardGenerationRecipe, rendering: WebRenderingOutput) {
  const result = new Map<string, SectionRendering>()
  for (const section of rendering.sections) {
    if (!section.sectionId || !section.html.trim() || result.has(section.sectionId)) return undefined
    result.set(section.sectionId, section)
  }
  if (result.size !== recipe.owners.length || recipe.owners.some(owner => !result.has(owner.sectionId))) return undefined
  return result
}

/** No authorship decision here. A known-AI page without receipts is outdated;
 * the caller must first use the server preservation planner for permission. */
export function inspectStoryboardGeneration(options: {
  recipe: StoryboardGenerationRecipe
  rendering: unknown
  renderingVersion: number | undefined
  evidence: unknown
  /** Owners whose recipe names a dependency that cannot certify reuse (a
   * render-time include namespace, unfrozen screenshot resources). An equal
   * signature proves nothing for them: they are never current or retained. */
  uncertifiedSectionIds?: readonly string[]
}): { current: boolean; retainedSectionIds: string[] } {
  const { recipe } = options
  const uncertified = new Set(options.uncertifiedSectionIds)
  const parsed = WebRenderingOutput.safeParse(options.rendering)
  const evidence = parseEvidence(options.evidence, recipe.pageId, options.renderingVersion)
  if (!parsed.success || !evidence) return { current: false, retainedSectionIds: [] }
  const rendering = parsed.data
  const owners = outputOwners(recipe, rendering)
  const current = !!owners && evidence.freshSections.every(accepted => {
    const owner = recipe.owners.find(owner => owner.sectionId === accepted.sectionId)
    return !owner || freshReviewMatches(owner, accepted)
  }) && evidence.page?.recipe === recipe.signature &&
    evidence.page.output === storyboardOutputSignature(rendering)
  // Partial evidence can retain A even when B is absent. Ambiguous owner records
  // cannot be rebound by index. A missing neighbor never invalidates A by itself.
  const retainedSectionIds = recipe.owners.flatMap(owner => {
    if (uncertified.has(owner.sectionId)) return []
    const entries = rendering.sections.filter(section => section.sectionId === owner.sectionId)
    const accepted = evidence.freshSections.find(section => section.sectionId === owner.sectionId)
    return entries.length === 1 && accepted?.recipe === owner.signature && freshReviewMatches(owner, accepted) &&
      accepted.output === storyboardSectionOutputSignature(entries[0]) ? [owner.sectionId] : []
  })
  const allFreshCurrent = !!owners && recipe.owners.length > 0 && retainedSectionIds.length === recipe.owners.length &&
    recipe.owners.every((owner, index) => rendering.sections[index]?.sectionId === owner.sectionId && rendering.sections[index]?.sectionIndex === owner.index)
  const certified = !recipe.owners.some(owner => uncertified.has(owner.sectionId))
  return { current: certified && (current || allFreshCurrent), retainedSectionIds }
}

/** Invoke only after guarded success, binding the actual selected output version
 * (which can remain unchanged after a content no-op). Does not perform writes. */
export function acceptStoryboardGeneration(options: {
  recipe: StoryboardGenerationRecipe
  rendering: WebRenderingOutput
  renderingVersion: number
  freshSectionId?: string
  /** Automatic targeted work cannot certify untouched page owners. */
  partial?: boolean
  previous?: { rendering: WebRenderingOutput; renderingVersion: number; evidence: unknown }
  /** Owners generated from a dependency that cannot certify reuse. The output
   * is accepted, but no receipt that could later reuse it is written. */
  uncertifiedSectionIds?: readonly string[]
}): StoryboardGenerationEvidence {
  const { recipe, rendering, renderingVersion, freshSectionId, previous, partial, uncertifiedSectionIds } = options
  const uncertified = new Set(uncertifiedSectionIds)
  const certified = !recipe.owners.some(owner => uncertified.has(owner.sectionId))
  const prior = previous && parseEvidence(previous.evidence, recipe.pageId, previous.renderingVersion)
  const priorCurrent = previous && inspectStoryboardGeneration({ recipe, ...previous, uncertifiedSectionIds }).current
  const retained = prior?.freshSections.filter(accepted => {
    const owner = recipe.owners.find(owner => owner.sectionId === accepted.sectionId)
    const entries = rendering.sections.filter(section => section.sectionId === accepted.sectionId)
    return owner?.signature === accepted.recipe && freshReviewMatches(owner, accepted) && !uncertified.has(accepted.sectionId) &&
      entries.length === 1 && storyboardSectionOutputSignature(entries[0]) === accepted.output
  }) ?? []
  if (freshSectionId !== undefined) {
    const owner = recipe.owners.find(owner => owner.sectionId === freshSectionId)
    const entries = rendering.sections.filter(section => section.sectionId === freshSectionId)
    if (!owner || entries.length !== 1) throw new Error("Accepted fresh section has no unambiguous recipe/output owner")
    const withoutTarget = retained.filter(section => section.sectionId !== freshSectionId)
    retained.splice(0, retained.length, ...withoutTarget, ...(uncertified.has(freshSectionId) ? [] :
      [{ sectionId: freshSectionId, recipe: owner.signature, output: storyboardSectionOutputSignature(entries[0]),
        ...(owner.freshReviewPrompt ? { freshReviewPrompt: owner.freshReviewPrompt } : {}) }]))
  }
  const complete = outputOwners(recipe, rendering)
  const neighborsUnchanged = previous && rendering.sections.filter(section => section.sectionId !== freshSectionId).every(section => {
    const before = previous.rendering.sections.filter(old => old.sectionId === section.sectionId)
    return before.length === 1 && storyboardSectionOutputSignature(before[0]) === storyboardSectionOutputSignature(section)
  })
  if (!freshSectionId && !partial && !complete) throw new Error("Ordinary publication cannot certify incomplete owner coverage")
  return StoryboardGenerationEvidence.parse({ version: 1, pageId: recipe.pageId, renderingVersion,
    page: certified && complete && ((!freshSectionId && !partial) || (priorCurrent && neighborsUnchanged)) ?{ recipe: recipe.signature, output: storyboardOutputSignature(rendering) } : undefined,
    freshSections: retained.sort((a, b) => a.sectionId < b.sectionId ? -1 : a.sectionId > b.sectionId ? 1 : 0) })
}
