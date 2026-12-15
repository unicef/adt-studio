import { PIPELINE, STAGE_ORDER } from "./pipeline.js"
import type { StageName, StepName } from "./pipeline.js"
import { FONT_ASSIGNMENT_NODE, FONT_REGISTRY_NODE } from "./book-fonts.js"

/** Content-addressed downstream outputs are retained until validated
 * publication. Invalidating completion never authorizes deleting their data. */
export const CATALOG_OUTPUT_NODES: readonly string[] = [
  "image-captioning", "text-catalog", "easy-read", "text-catalog-translation",
  "core-tts-catalog", "tts", "tts-timestamps", "image-translation",
]

export type PipelineNodeName =
  | StepName
  | "text-catalog-translation"
  // Sub-product of the `extract` step — written alongside the main
  // page data, not its own pipeline step.
  | "positioned-text"
  // Sub-product of the `extract` step — the source PDF assessment
  // (SPEC-0021), derived from the extraction inventory and never part of it:
  // no extraction manifest lists it and writing one never invalidates reuse.
  // It is Extract-owned (`EXTRACT_OWNED_NODES`), so a retry or a replace
  // deletes its history with the extraction it describes, but it is left out
  // of the content token (`EXTRACT_CONTENT_TOKEN_NODES`).
  | "source-assessment"
  // Sub-product of the `storyboard` step for fixed-layout books — the
  // positioned section tree used for fixed-layout rendering and the content
  // pipeline. Kept separate from `page-sectioning` (which always holds the
  // semantic tree) so switching render strategy never destroys sectioning.
  | "fixed-layout-sectioning"
  // Authored per-element scripts (SPEC-0014). Not a pipeline output; it is
  // the authoritative user input the text catalog derives from.
  | "element-audio"

/**
 * Shared, UI-agnostic cache/resource tags used by apps to derive
 * concrete query invalidation keys.
 */
export type PipelineCacheResource =
  | "books"
  | "book"
  | "pages"
  | "quizzes"
  | "glossary"
  | "toc"
  | "text-catalog"
  | "tts"
  | "step-status"
  | "debug"

const EXTRA_STAGE_OUTPUT_NODES: Partial<Record<StageName, readonly PipelineNodeName[]>> = {
  "translate": ["text-catalog-translation"],
  "extract": ["positioned-text", "source-assessment"],
  "storyboard": ["fixed-layout-sectioning"],
}

/** All node_data node names written by each stage. */
export const STAGE_OUTPUT_NODES: Record<StageName, readonly PipelineNodeName[]> = {
  "extract": [],
  "sectioning": [],
  "storyboard": [],
  "quizzes": [],
  "captions": [],
  "glossary": [],
  "toc": [],
  "easy-read": [],
  "translate": [],
  "speech": [],
  "package": [],
}

const STAGE_DIRECT_DEPENDENTS: Record<StageName, StageName[]> = {
  "extract": [],
  "sectioning": [],
  "storyboard": [],
  "quizzes": [],
  "captions": [],
  "glossary": [],
  "toc": [],
  "easy-read": [],
  "translate": [],
  "speech": [],
  "package": [],
}

/** Node data invalidated when the book's image set changes. Shared by the API
 * mutation and the Studio warning so the reset behavior and user-facing stage
 * list cannot drift apart. */
export const IMAGE_SET_CHANGE_CLEAR_NODE_TYPES = [
  "image-captioning",
  "text-catalog",
  "easy-read",
  "text-catalog-translation",
  "core-tts-catalog",
  "tts",
  "tts-timestamps",
  "accessibility-assessment",
] as const

/** Pipeline step results invalidated by an image-set change. */
export const IMAGE_SET_CHANGE_CLEAR_STEPS = [
  "image-captioning",
  "text-catalog",
  "easy-read",
  "catalog-translation",
  "core-tts-catalog",
  "image-translation",
  "tts",
  "word-timestamps",
  "package-web",
  "accessibility-assessment",
] as const satisfies readonly StepName[]

/** Ordered stages shown in the confirmation before an image-set change. */
export const IMAGE_SET_CHANGE_CLEAR_STAGES: readonly StageName[] = STAGE_ORDER.filter(
  (stageName) => {
    const stage = PIPELINE.find((candidate) => candidate.name === stageName)
    return stage?.steps.some((step) =>
      IMAGE_SET_CHANGE_CLEAR_STEPS.includes(step.name as (typeof IMAGE_SET_CHANGE_CLEAR_STEPS)[number]),
    )
  },
)

for (const stage of PIPELINE) {
  STAGE_OUTPUT_NODES[stage.name] = [
    ...stage.steps.map((step) => step.name),
    ...(EXTRA_STAGE_OUTPUT_NODES[stage.name] ?? []),
  ]

  STAGE_DIRECT_DEPENDENTS[stage.name] = PIPELINE
    .filter((candidate) => candidate.dependsOn.includes(stage.name))
    .map((candidate) => candidate.name)
}

/** Written once per book when its retained outputs are first reviewed. */
export const LEGACY_OUTPUT_BASELINE_NODE = "legacy-output-baseline"

/** Every node_data node written by the Extract stage, by PDF extraction itself
 * and by the Extract editing routes. With the retained configuration below it
 * is all an Extract-only book may hold (SPEC-0003 RAC-20). `type-scale` and
 * `typography` mirror the pipeline's node constants; a pipeline test pins them. */
export const EXTRACT_OWNED_NODES: readonly string[] = [
  ...STAGE_OUTPUT_NODES.extract,
  "extraction-debug", "spread-suggestions", "font-profile", "type-scale",
]

/** The Extract-owned nodes a retry or a replace is bound to (SPEC-0003
 * "Consent and binding"). The source assessment is left out (SPEC-0021
 * decision 34): it is derived from the extraction, never edited, and written
 * again by every attempt, so a new version of it (a Reassess, a settings
 * change) must not make a re-run request stale. */
export const EXTRACT_CONTENT_TOKEN_NODES: readonly string[] =
  EXTRACT_OWNED_NODES.filter(node => node !== "source-assessment")

/** Configuration and bookkeeping an Extract re-run keeps. */
export const EXTRACT_RETAINED_CONFIG_NODES: readonly string[] = [
  FONT_REGISTRY_NODE, FONT_ASSIGNMENT_NODE, "typography", LEGACY_OUTPUT_BASELINE_NODE,
]

/** Canonical invalidation/resource tags for each node type. */
const NODE_CACHE_RESOURCES: Record<PipelineNodeName, readonly PipelineCacheResource[]> = {
  "extract": ["books", "book", "pages"],
  "metadata": ["books", "book"],
  "book-summary": ["books", "book"],
  "book-outline": ["book", "pages"],
  "image-filtering": ["pages"],
  "image-segmentation": ["pages"],
  "image-cropping": ["pages"],
  "image-meaningfulness": ["pages"],
  "page-sectioning": ["pages"],
  "translation": ["pages"],
  "web-rendering": ["pages"],
  "quiz-generation": ["quizzes"],
  "image-captioning": ["pages"],
  "glossary": ["glossary"],
  "toc-generation": ["toc"],
  "text-catalog": ["text-catalog"],
  "easy-read": ["text-catalog"],
  "catalog-translation": ["text-catalog"],
  "core-tts-catalog": ["text-catalog", "tts"],
  "image-translation": ["pages"],
  "tts": ["tts"],
  "word-timestamps": ["tts"],
  "package-web": [],
  "accessibility-assessment": ["debug"],
  "text-catalog-translation": ["text-catalog"],
  "positioned-text": ["pages"],
  // As for `extract`: the Library's BookSummary.sourceReadiness reads it.
  "source-assessment": ["books", "book", "pages"],
  "fixed-layout-sectioning": ["pages"],
  "element-audio": [],
}

const CACHE_RESOURCE_ORDER: readonly PipelineCacheResource[] = [
  "books",
  "book",
  "pages",
  "quizzes",
  "glossary",
  "toc",
  "text-catalog",
  "tts",
  "step-status",
  "debug",
]

function orderedUniqueResources(
  resources: Iterable<PipelineCacheResource>
): PipelineCacheResource[] {
  const seen = new Set(resources)
  const ordered: PipelineCacheResource[] = []
  for (const resource of CACHE_RESOURCE_ORDER) {
    if (seen.has(resource)) ordered.push(resource)
  }
  return ordered
}

function collectTransitiveDependents(stage: StageName): StageName[] {
  const out: StageName[] = []
  const queue = [...STAGE_DIRECT_DEPENDENTS[stage]]
  const visited = new Set<StageName>()

  while (queue.length > 0) {
    const current = queue.shift()!
    if (visited.has(current)) continue
    visited.add(current)
    out.push(current)
    queue.push(...STAGE_DIRECT_DEPENDENTS[current])
  }

  return out
}

/** Stage execution order starting at `stage`, including all transitive dependents. */
export function getStageClearOrder(stage: StageName): StageName[] {
  return [stage, ...collectTransitiveDependents(stage)]
}

/** Every stage that consumes `stage`'s output, transitively — `stage` excluded.
 *  Use when a stage's own output is known to be current but the outputs derived
 *  from it are not. */
export function getStageDependents(stage: StageName): StageName[] {
  return collectTransitiveDependents(stage)
}

/** All node types that should be cleared when starting from `stage`. */
export function getStageClearNodes(stage: StageName): PipelineNodeName[] {
  const seen = new Set<PipelineNodeName>()
  const nodes: PipelineNodeName[] = []

  for (const current of getStageClearOrder(stage)) {
    for (const node of STAGE_OUTPUT_NODES[current]) {
      if (seen.has(node)) continue
      seen.add(node)
      nodes.push(node)
    }
  }

  return nodes
}

/** Keep prior output until these stages successfully write a new version.
 * Quizzes also use their history to reserve IDs across full regeneration. */
const STAGES_PRESERVING_OWN_OUTPUT: readonly StageName[] = ["glossary", "quizzes", "toc"]

/** Like getStageClearNodes(fromStage), but retains selected stages' prior output
 * until their handlers save a new version, including outside the run range. */
export function getStageRerunClearNodes(
  fromStage: StageName,
  toStage: StageName
): PipelineNodeName[] {
  const clearNodes = getStageClearNodes(fromStage)
  const fromIndex = STAGE_ORDER.indexOf(fromStage)
  const toIndex = STAGE_ORDER.indexOf(toStage)

  // Authored units remain current until successful publication, even when the
  // downstream stage is outside this run. Clearing completion is independent.
  const preservedNodes = new Set<PipelineNodeName>([
    "page-sectioning", "toc-generation", "quiz-generation", "glossary", "web-rendering", "fixed-layout-sectioning",
  ])
  for (const stage of STAGES_PRESERVING_OWN_OUTPUT) {
    for (const node of STAGE_OUTPUT_NODES[stage]) preservedNodes.add(node)
  }
  const translateIndex = STAGE_ORDER.indexOf("translate")
  if (translateIndex >= fromIndex && translateIndex <= toIndex) {
    preservedNodes.add("core-tts-catalog")
  }
  const speechIndex = STAGE_ORDER.indexOf("speech")
  if (speechIndex >= fromIndex && speechIndex <= toIndex) {
    // The speech runner merges valid cached entries and manual recordings into
    // the replacement version, so keep the prior audio manifest available for
    // that merge.
    //
    // A preserved manifest outlives the sectioning history its
    // `${sectionId}_ans_*` ids came from, so anything that clears
    // `page-sectioning` must retire those entries first — see
    // `retireSectionIds` in @adt/pipeline.
    //
    // Timestamps are not listed here and are not cleared either: the node is
    // `tts-timestamps` while STAGE_OUTPUT_NODES is derived from the step name
    // `word-timestamps`, so no clear list names it. That is load-bearing rather
    // than accidental — with `word_highlighting` off the runner deliberately
    // leaves those rows alone to preserve hand-calculated timings — which is
    // why they, too, are retired explicitly.
    preservedNodes.add("tts")
  }

  if (preservedNodes.size === 0) return clearNodes
  return clearNodes.filter((node) => !preservedNodes.has(node))
}

/** Resource tags that should be refreshed when a node is updated or cleared. */
export function getCacheResourcesForNode(node: PipelineNodeName): PipelineCacheResource[] {
  return [...NODE_CACHE_RESOURCES[node]]
}

export function getCacheResourcesForNodes(
  nodes: readonly PipelineNodeName[]
): PipelineCacheResource[] {
  const resources = new Set<PipelineCacheResource>()
  for (const node of nodes) {
    for (const resource of getCacheResourcesForNode(node)) {
      resources.add(resource)
    }
  }
  return orderedUniqueResources(resources)
}

/** Resources to refresh when a stage fully completes (its own outputs only). */
export function getCacheResourcesForStageOutput(
  stage: StageName
): PipelineCacheResource[] {
  return orderedUniqueResources([
    ...getCacheResourcesForNodes(STAGE_OUTPUT_NODES[stage]),
    "step-status",
  ])
}

/** Resources to refresh when a stage run starts and downstream data is cleared. */
export function getCacheResourcesForStageClear(
  stage: StageName
): PipelineCacheResource[] {
  return orderedUniqueResources([
    ...getCacheResourcesForNodes(getStageClearNodes(stage)),
    "step-status",
  ])
}
