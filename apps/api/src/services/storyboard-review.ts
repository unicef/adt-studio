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
