import { PageSectioningOutput, WebRenderingOutput, type StoryboardLegacyBlankState } from "@adt/types"
import type { Storage } from "@adt/storage"
import { classifyStoryboardRendering } from "./storyboard-preservation.js"
import { hasRenderableContent } from "./renderable-content.js"

/** Eligibility is not historical authorship. Never infer a merge, migration or
 * generated baseline from an old blank. Unknown source is not proof of pruning. */
export function classifyStoryboardLegacyBlank(rendering: unknown, semantic: unknown): StoryboardLegacyBlankState {
  const output = WebRenderingOutput.safeParse(rendering)
  if (!output.success || output.data.imported || output.data.mergeState || output.data.sections.length
    || classifyStoryboardRendering(output.data) !== "unknown") return "none"
  const source = PageSectioningOutput.safeParse(semantic)
  if (!source.success) return "none"
  return source.data.sections.some(section => !section.isPruned && (
    hasRenderableContent(section)
    // Old fixed producers stored positioned content in the semantic slot.
    || section.sectionType === "fixed-layout-page" && !!section.viewport && !!section.placement
  )) ? "fillable" : "no-content"
}

/** Page-local read, shared with coverage. A retained dedicated fixed tree may
 * not resurrect output requirements for proved pruned semantic content. */
export function readStoryboardLegacyBlankState(storage: Storage, pageId: string): StoryboardLegacyBlankState {
  try {
    return classifyStoryboardLegacyBlank(storage.getLatestNodeData("web-rendering", pageId)?.data,
      storage.getLatestNodeData("page-sectioning", pageId)?.data)
  } catch (error) {
    if (error instanceof SyntaxError) return "none"
    throw error
  }
}
