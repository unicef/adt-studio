import { type ReviewResourceSource } from "@adt/types"
import { createReviewApplicationContext } from "../storyboard-review-resources.js"
import { type ReviewApplicationContext } from "../review-application-context.js"
const contexts = new WeakMap<ReviewResourceSource, ReviewApplicationContext>()
export async function startContext(source: ReviewResourceSource): Promise<ReviewApplicationContext> {
  const context = await createReviewApplicationContext({ webAssetsDir: source.webAssetsDir, source })
  contexts.set(source, context)
  return context
}
export function contextOf(source: ReviewResourceSource): ReviewApplicationContext {
  const context = contexts.get(source)
  if (!context) throw new Error("no review application context was started for this source")
  return context
}
