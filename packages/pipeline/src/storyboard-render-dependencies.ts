import path from "node:path"
import type { AppConfig, ReviewDescriptor } from "@adt/types"
import { createStoryboardPromptEngine, type StoryboardCapturedInputs } from "./storyboard-captured-inputs.js"
import { createTemplateEngine } from "./render-template.js"
import { buildRenderStrategyResolver } from "./web-rendering.js"
import { isFixedLayoutBook } from "./fixed-layout-rendering.js"
import type { ScreenshotReviewResources } from "./screenshot-resources.js"

/** Book-local content staging for the held review resources. */
export function storyboardScreenshotStagingDir(bookDir: string): string {
  return path.join(bookDir, ".cache", "screenshot-content")
}

/** Resolve actual mapped/default strategies, including effort overrides. */
export function storyboardReviewsScreenshots(config: AppConfig): boolean {
  if (isFixedLayoutBook(config)) return false
  const resolve = buildRenderStrategyResolver(config)
  return [...Object.keys(config.section_render_strategies ?? {}), "\u0000unmapped"].some(sectionType => {
    const render = resolve(sectionType)
    return (render.renderType === "llm" || render.renderType === "activity") && render.visualRefinement?.enabled === true
  })
}

/** Closed render engines only. Recipe digests and accepted-cache policy stay
 * outside this module. Descriptor-only observations never acquire a resource
 * handle or permit a screenshot build. */
export function createStoryboardRenderDependencies(captured: StoryboardCapturedInputs,
  review?: { readonly descriptor: ReviewDescriptor; readonly resources?: ScreenshotReviewResources }) {
  if (review?.resources) {
    if (!review.descriptor.complete || review.descriptor.digest === null) {
      throw new Error("Prepared review resources are incomplete")
    }
    review.resources.assertFrozen()
  }
  const promptEngine = createStoryboardPromptEngine(captured)
  const templateEngine = createTemplateEngine(captured.templates)
  const resolve = buildRenderStrategyResolver(captured.config)
  return Object.freeze({
    captured,
    promptEngine,
    templateEngine,
    reviewDescriptor: review?.descriptor,
    reviewResources: review?.resources && Object.freeze({
      webAssetsDir: review.resources.webAssetsDir,
      screenshotResources: review.resources,
    }),
    resolveRenderConfig: (sectionType: string) => {
      const resolved = resolve(sectionType)
      return review?.descriptor ? resolved : { ...resolved, visualRefinement: undefined }
    },
  })
}
