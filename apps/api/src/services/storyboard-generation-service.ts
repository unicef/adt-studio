import { captureReflowableStoryboardGeneration as capture } from "@adt/pipeline"
import { loadStyleguideContent } from "./styleguide.js"
export { captureFixedStoryboardGeneration, fingerprintStoryboardTemplate, fingerprintStoryboardReviewAssets } from "@adt/pipeline"

/** Application presets are resolved here; the common reader receives their
 * consumed contents so CLI and app share recipes without a reverse dependency. */
export function captureReflowableStoryboardGeneration(options: Parameters<typeof capture>[0]) {
  return capture({ ...options, styleguideContent: loadStyleguideContent(options.config.styleguide, options.configPath, options.booksDir, options.label) })
}
