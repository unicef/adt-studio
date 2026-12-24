import path from "node:path"
import type { StoryboardInputSources } from "@adt/pipeline"
import { loadStyleguideContent } from "./styleguide.js"

/**
 * The API's own resolution of Storyboard's editable inputs, injected into the
 * pipeline so receipts and admitted captures bind the files a render uses:
 * the layout templates beside the prompts directory, and the style guide the
 * book/uploaded/bundled search order selects for this book.
 */
export function storyboardInputSources(
  promptsDir: string | undefined, configPath: string | undefined, booksDir: string, label: string,
): StoryboardInputSources {
  return {
    promptsDir,
    templatesDir: promptsDir ? path.join(path.dirname(promptsDir), "templates") : undefined,
    resolveStyleguide: (name) => loadStyleguideContent(name, configPath, booksDir, label),
  }
}
