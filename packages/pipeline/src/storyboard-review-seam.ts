import type { AppConfig } from "@adt/types"
// The review descriptor and its materializer are owned by the source-scoped
// review modules (contract v2, section 4). This file names their exact
// contract shapes for the generation consumer and adds nothing to them.
import type { ReviewDescriptor, ReviewResourceSource, ReviewReadBudget } from "@adt/types"
import type { PreparedReviewResources } from "./storyboard-review-resources.js"

export type { ReviewDescriptor, ReviewResourceSource, ReviewReadBudget, PreparedReviewResources }

/**
 * The review functions one Storyboard operation is composed with, in their
 * contract signatures. The application tier supplies the real functions; the
 * generation consumer never reads review resources by any other route, and
 * there is no live fallback when one is absent.
 */
export interface StoryboardReviewSeam {
  readonly source: ReviewResourceSource
  readonly budget: ReviewReadBudget
  /** Inside the book's own directory. */
  readonly contentStagingDir: string
  /** `readStoryboardReviewDescriptor`: synchronous, bounded, evidence only. */
  readDescriptor(source: ReviewResourceSource, budget: ReviewReadBudget): ReviewDescriptor
  /** `prepareStoryboardReviewResources`: asynchronous, no provider call. */
  prepare(source: ReviewResourceSource, expected: ReviewDescriptor,
    options: { contentStagingDir: string; signal?: AbortSignal }): Promise<PreparedReviewResources>
  /** `validatePreparedReviewResources`: synchronous, reads nothing itself. */
  validate(prepared: PreparedReviewResources | undefined, freshConfig: AppConfig,
    currentDescriptor: ReviewDescriptor | undefined): void
  /** `releasePreparedReviewResources`: removes the handle's staged copies. */
  release(prepared: PreparedReviewResources | undefined): void
}
