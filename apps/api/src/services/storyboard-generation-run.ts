import { createStoryboardGenerationRun as createRun, readStoryboardGenerationPlan as readPlan } from "@adt/pipeline"
import { loadStyleguideContent } from "./styleguide.js"
const withStyleguide = <T extends { configPath?: string; booksDir: string; label: string }>(options: T) => ({ ...options,
  readStyleguide: (config: import("@adt/types").AppConfig) => loadStyleguideContent(config.styleguide, options.configPath, options.booksDir, options.label) })
export function createStoryboardGenerationRun(options: Parameters<typeof createRun>[0]) { return createRun(withStyleguide(options)) }
export function readStoryboardGenerationPlan(options: Parameters<typeof readPlan>[0]) { return readPlan(withStyleguide(options)) }
