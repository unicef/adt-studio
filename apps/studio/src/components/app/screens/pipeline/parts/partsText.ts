import type { MergePreview } from "@/api/client"
import { STAGE_ORDER, STEP_TO_STAGE, type StageName, type StepName } from "@adt/types"

/** The dock's name for a pipeline stage: packaging shows there as the Accessibility check. */
const dockSlug = (stage: StageName): string => (stage === "package" ? "validation" : stage)

export interface IncludedStage {
  slug: string
  pages: number
}

/**
 * What a returned part holds, by the steps people know: the server lists its internal data (`page-sectioning`,
 * `web-rendering`…). Every page in the part was extracted; another step covers as many pages as its widest data.
 */
export function includedStages(preview: MergePreview): IncludedStage[] {
  const pages = new Map<StageName, number>()
  const extracted = preview.addedPageNumbers.length + preview.replacedPageNumbers.length
  if (extracted > 0) pages.set("extract", extracted)
  for (const entry of preview.coverage) {
    const stage = STEP_TO_STAGE[entry.node as StepName] as StageName | undefined
    if (stage && stage !== "extract") pages.set(stage, Math.max(pages.get(stage) ?? 0, entry.pages))
  }
  return STAGE_ORDER.filter((stage) => pages.has(stage)).map((stage) => ({ slug: dockSlug(stage), pages: pages.get(stage)! }))
}

/** The stages to run again after a merge, as dock slugs in pipeline order. */
export function stagesToRerun(staleSteps: readonly string[]): string[] {
  return STAGE_ORDER.filter((stage) => staleSteps.includes(stage)).map(dockSlug)
}

/** The config keys the server compares per page, by the step whose settings they are. */
const SETTINGS_OF: Record<string, StageName> = {
  image_filters: "extract",
  image_meaningfulness: "extract",
  image_segmentation: "extract",
  image_cropping: "extract",
  structure_types: "sectioning",
  role_types: "sectioning",
  section_types: "sectioning",
  pruned_role_types: "sectioning",
  pruned_section_types: "sectioning",
  disabled_section_types: "sectioning",
  generate_activities: "sectioning",
  page_sectioning: "sectioning",
  translation: "sectioning",
  default_render_strategy: "storyboard",
  render_strategies: "storyboard",
  section_render_strategies: "storyboard",
  visual_review_prompt: "storyboard",
  visual_review_max_iterations: "storyboard",
  storyboard_effort: "storyboard",
  storyboard_activity_mode: "storyboard",
}

/** Which steps' settings differ between the part and the book, and whether the editing language does. */
export function differingSettings(semanticsDiff: readonly string[]): { slugs: string[]; language: boolean } {
  const stages = new Set(semanticsDiff.map((key) => SETTINGS_OF[key]).filter(Boolean))
  return { slugs: STAGE_ORDER.filter((stage) => stages.has(stage)).map(dockSlug), language: semanticsDiff.includes("editing_language") }
}
