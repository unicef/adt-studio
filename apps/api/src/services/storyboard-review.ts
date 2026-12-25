import type { StoryboardProtectionSnapshot, StoryboardWorkProjection } from "@adt/types"
import { readStoryboardGenerationPlan, storyboardReviewsScreenshots } from "@adt/pipeline"
import { resolveBookPaths } from "@adt/storage"
import { REVIEW_READ_BUDGET_CEILING } from "@adt/types"
import { defaultReviewResourceSource, readStoryboardReviewDescriptor, prepareStoryboardReviewResources,
  validatePreparedReviewResources, releasePreparedReviewResources, storyboardScreenshotStagingDir,
  ReviewApplicationContextError, type ReviewApplicationContext, type StoryboardReviewSeam } from "@adt/pipeline"

export function storyboardReviewSeam(label: string, booksDir: string, webAssetsDir: string | undefined,
  applicationContext?: ReviewApplicationContext): StoryboardReviewSeam | undefined {
  if (!webAssetsDir) return undefined
  // Construction is cheap even for no-work/no-review operations. Authority is
  // required only when the operation actually observes or prepares review.
  const context = () => {
    if (!applicationContext) throw new ReviewApplicationContextError("missing", "pass the API process's review application context")
    return applicationContext
  }
  let source: StoryboardReviewSeam["source"] | undefined
  return {
    get source() { return source ??= defaultReviewResourceSource(webAssetsDir) },
    get budget() { return REVIEW_READ_BUDGET_CEILING },
    contentStagingDir: storyboardScreenshotStagingDir(resolveBookPaths(label, booksDir).bookDir),
    readDescriptor: (source, budget) => readStoryboardReviewDescriptor(source, budget, context()),
    prepare: (source, expected, options) => {
      options.signal?.throwIfAborted()
      return prepareStoryboardReviewResources(source, expected, { ...options, applicationContext: context() })
    },
    validate: validatePreparedReviewResources, release: releasePreparedReviewResources,
  }
}

/** Explicit read-only count projection over the caller's original owned pair. */
export function storyboardWorkProjector(options: {
  storage: import("@adt/storage").Storage; label: string; booksDir: string; configPath?: string;
  webAssetsDir?: string; applicationContext?: ReviewApplicationContext;
  credentials?: import("@adt/llm").ResolvedCredentials; registry?: import("@adt/llm").ProviderRegistry; signal?: AbortSignal
}): (observation: Parameters<typeof readStoryboardGenerationPlan>[0]["observation"]) => { snapshot: StoryboardProtectionSnapshot; plan: StoryboardWorkProjection } {
  return (observation: Parameters<typeof readStoryboardGenerationPlan>[0]["observation"]) => {
    options.signal?.throwIfAborted()
    // Observation without startup evidence remains uncertified; it cannot
    // acquire the strict executable seam or manufacture an application owner.
    const reviewEvidenceRequired = storyboardReviewsScreenshots(observation.captured.config)
    const seam = options.applicationContext && reviewEvidenceRequired
      ? storyboardReviewSeam(options.label, options.booksDir, options.webAssetsDir, options.applicationContext) : undefined
    const review = seam?.readDescriptor(seam.source, seam.budget)
    const result = readStoryboardGenerationPlan({ ...options, observation, review, reviewEvidenceRequired })
    return { snapshot: result.snapshot, plan: result.workProjection }
  }
}
