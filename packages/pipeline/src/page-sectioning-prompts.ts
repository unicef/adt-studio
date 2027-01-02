/**
 * SPEC-0011 slice D (#1368): the pipeline's read-only view of the activated book
 * family (`page_sectioning`). The Sectioning receipt and the CLI pipeline
 * capture through the same function the stage admission uses, so every
 * consumer of these requests sees one selection. Read-only: it never writes
 * (only a stage admission attempts the one migration, in apps/api).
 */
import path from "node:path"
import { captureBookPrompts, type BookPromptCapture } from "@adt/storage/internal/book-prompt-family"
import { DEFAULT_BASE_PROMPT_MODEL_ID } from "@adt/types"

export type { BookPromptCapture }

export function captureSectioningPrompts(
  bookDir: string,
  label: string,
  promptsDir: string,
  requests: ReadonlyArray<{ name: string; modelId: string }>,
  basePromptModelId: string | undefined,
): BookPromptCapture {
  return captureBookPrompts({ bookDir: path.resolve(bookDir), rootId: label }, promptsDir, requests, basePromptModelId ?? DEFAULT_BASE_PROMPT_MODEL_ID)
}
