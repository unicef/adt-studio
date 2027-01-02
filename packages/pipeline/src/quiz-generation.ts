import { z } from "zod"
import { renderedText } from "./rendered-text.js"
import type { Storage } from "@adt/storage"
import { getSemanticSectioning } from "./render-sectioning.js"
import type {
  AppConfig,
  PageSectioningOutput,
  PromptPrecedence,
  QuizGenerationOutput,
  Quiz,
} from "@adt/types"
import { quizLLMSchema, DEFAULT_BASE_PROMPT_MODEL_ID, DEFAULT_LLM_MAX_RETRIES, DEFAULT_LLM_MODEL_ID, WebRenderingOutput as WebRenderingSchema } from "@adt/types"
import { captureTaskPromptInput, type FrozenPromptInput, type LLMModel, type ValidationResult } from "@adt/llm"
import { processWithConcurrency } from "./concurrency.js"
import { buildLanguageContext, normalizeLocale } from "./language-context.js"
import { LEGACY_PROMPT_PRECEDENCE } from "./easy-read.js"

export interface QuizConfig {
  language: string
  pagesPerQuiz: number
  quizSectionTypes?: string[]
  promptName: string
  modelId: string
  maxRetries: number
  timeoutMs: number
}

export interface QuizPageInput {
  pageId: string
  // Validate only after eligibility/batching. An invalid excluded page must
  // not prevent quizzes for pages whose inputs are usable.
  rendering: unknown
  sectioning: PageSectioningOutput
}

function renumberOptionText(text: string, index: number): string {
  const stripped = text.replace(/^\s*\d+\)\s*/u, "").trim()
  const label = `${index + 1})`
  return stripped ? `${label} ${stripped}` : label
}

function shuffleQuizOptions(
  options: Array<{ text: string; explanation: string }>,
  answerIndex: number,
  rng: () => number = Math.random
): { options: Array<{ text: string; explanation: string }>; answerIndex: number } {
  const withCorrect = options.map((option, index) => ({
    option,
    isCorrect: index === answerIndex,
  }))
  const shuffled = withCorrect.slice()

  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }

  const newAnswerIndex = shuffled.findIndex((entry) => entry.isCorrect)
  const renumbered = shuffled.map((entry, index) => ({
    text: renumberOptionText(entry.option.text, index),
    explanation: entry.option.explanation,
  }))

  return { options: renumbered, answerIndex: newAnswerIndex }
}

/**
 * Build quiz generation config from AppConfig and detected language.
 * Returns null if no language is available.
 */
export function buildQuizGenerationConfig(
  appConfig: AppConfig,
  detectedLanguage: string | null
): QuizConfig | null {
  const language = appConfig.editing_language ?? detectedLanguage
  if (!language) return null

  return {
    language: normalizeLocale(language),
    pagesPerQuiz: appConfig.quiz_generation?.pages_per_quiz ?? 3,
    quizSectionTypes: appConfig.quiz_generation?.quiz_section_types,
    promptName: appConfig.quiz_generation?.prompt ?? "quiz_generation",
    modelId:
      appConfig.quiz_generation?.model ??
      appConfig.default_model ??
      DEFAULT_LLM_MODEL_ID,
    maxRetries:
      appConfig.quiz_generation?.max_retries ?? DEFAULT_LLM_MAX_RETRIES,
    timeoutMs: (appConfig.quiz_generation?.timeout ?? 90) * 1000,
  }
}

/**
 * SPEC-0001 B6 / SPEC-0011: read the configured quiz prompt once. Generation
 * renders exactly these bytes (through `engine`) and the recipe names them.
 */
export function captureQuizPromptInput(
  appConfig: AppConfig,
  config: QuizConfig,
  roots: { book: string; prompts: string },
  precedence: PromptPrecedence = LEGACY_PROMPT_PRECEDENCE,
): FrozenPromptInput {
  return captureTaskPromptInput({
    name: config.promptName,
    task: "quiz_generation",
    model: { effective: config.modelId, source: appConfig.quiz_generation?.model ? { kind: "own" } : { kind: "default" } },
    basePromptModelId: appConfig.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID,
    roots,
    precedence,
  })
}

/**
 * Extract plain text from rendered HTML by stripping tags.
 * Uses htmlparser2 (already an @adt/pipeline dependency).
 */
export function extractTextFromHtml(html: string): string {
  return renderedText(html)
}

/** Shared by Studio, CLI and source-edit tracking. Fixed-layout eligibility
 * comes from semantic sectioning, just as it does for reflowed books. */
export function collectQuizPages(storage: Storage): QuizPageInput[] {
  return storage.getPages().flatMap(page => {
    const rendering = storage.getLatestNodeData("web-rendering", page.pageId)
    const sectioning = getSemanticSectioning(storage, page.pageId)
    if (rendering?.data == null || !sectioning) return []
    return [{ pageId: page.pageId, rendering: rendering.data, sectioning }]
  })
}

export function collectQuizPageTexts(batch: QuizPageInput[]) {
  return batch.map(page => {
    const parsed = WebRenderingSchema.safeParse(page.rendering)
    if (!parsed.success) throw new Error(`Invalid web-rendering output for page: ${page.pageId}: ${parsed.error.message}`)
    return { pageId: page.pageId, text: extractTextFromHtml(parsed.data.sections.map(section => section.html).join("\n")) }
  })
}

/**
 * Determine if a page has at least one non-pruned section.
 * If quizSectionTypes is undefined, all non-pruned sections count.
 * If quizSectionTypes is provided (including empty), only sections
 * matching those types are considered.
 */
export function isContentPage(
  sectioning: PageSectioningOutput,
  quizSectionTypes?: string[]
): boolean {
  return sectioning.sections.some((s) => {
    if (s.isPruned) return false
    if (quizSectionTypes === undefined) return true
    return quizSectionTypes.includes(s.sectionType)
  })
}

/** Source coverage, independent of the quiz's placement or page selection order. */
export function quizPageGroupKey(pageIds: readonly string[]): string {
  return JSON.stringify([...new Set(pageIds)].sort())
}

/**
 * Batch content pages into groups of N for quiz generation.
 * Non-content pages (all sections pruned) are skipped.
 * When quizSectionTypes is provided, only pages with matching section types count.
 * Form every batch before excluding protected groups so neighboring batches
 * keep their original inputs and cache keys.
 */
export function batchPages(
  pages: QuizPageInput[],
  pagesPerQuiz: number,
  quizSectionTypes?: string[],
  protectedPageGroups: readonly (readonly string[])[] = [],
): QuizPageInput[][] {
  const contentPages = pages.filter((p) => isContentPage(p.sectioning, quizSectionTypes))
  const batches: QuizPageInput[][] = []
  for (let i = 0; i < contentPages.length; i += pagesPerQuiz) {
    batches.push(contentPages.slice(i, i + pagesPerQuiz))
  }
  const protectedKeys = new Set(protectedPageGroups.map(quizPageGroupKey))
  return batches.filter((batch) => !protectedKeys.has(quizPageGroupKey(batch.map((page) => page.pageId))))
}

/**
 * Generate a single quiz for a batch of pages.
 */
export async function generateQuiz(
  batch: QuizPageInput[],
  quizIndex: number,
  config: QuizConfig,
  llmModel: LLMModel
): Promise<Quiz> {
  const pageTexts = collectQuizPageTexts(batch)

  const result = await llmModel.generateObject<{
    reasoning: string
    question: string
    options: Array<{ text: string; explanation: string }>
    answer_index: number
  }>({
    schema: quizLLMSchema,
    prompt: config.promptName,
    context: {
      ...buildLanguageContext(config.language),
      page_texts: pageTexts,
    },
    validate: (raw: unknown): ValidationResult => {
      const r = raw as {
        question: string
        options: Array<{ text: string; explanation: string }>
        answer_index: number
      }
      const errors: string[] = []
      if (r.question.length > 200) {
        errors.push("Question exceeds 200 characters")
      }
      if (r.options.length !== 3) {
        errors.push(`Must provide exactly 3 options, got ${r.options.length}`)
      }
      for (const opt of r.options) {
        if (opt.text.length > 80)
          errors.push(
            `Option text exceeds 80 characters: "${opt.text.slice(0, 30)}..."`
          )
        if (opt.explanation.length > 400)
          errors.push("Explanation exceeds 400 characters")
        if (!opt.text) errors.push("Option text is missing")
        if (!opt.explanation) errors.push("Option explanation is missing")
      }
      if (r.answer_index < 0 || r.answer_index >= r.options.length) {
        errors.push(
          `answer_index ${r.answer_index} is out of range [0, ${r.options.length - 1}]`
        )
      }
      return { valid: errors.length === 0, errors }
    },
    maxRetries: config.maxRetries,
    timeoutMs: config.timeoutMs,
    log: {
      taskType: "quiz-generation",
      promptName: config.promptName,
    },
  })

  const shuffled = shuffleQuizOptions(
    result.object.options,
    result.object.answer_index
  )

  return {
    quizIndex,
    afterPageId: batch[batch.length - 1].pageId,
    pageIds: batch.map((p) => p.pageId),
    question: result.object.question,
    options: shuffled.options,
    answerIndex: shuffled.answerIndex,
    reasoning: result.object.reasoning,
  }
}

/**
 * Generate all quizzes for a book.
 * Pure function — all dependencies provided as parameters.
 */
export async function generateAllQuizzes(
  pages: QuizPageInput[],
  config: QuizConfig,
  llmModel: LLMModel,
  options?: {
    concurrency?: number
    protectedPageGroups?: readonly (readonly string[])[]
    /** Generate exactly these batches, already formed by `batchPages` (B6
     * planned work). Omitted: every unprotected batch, as before. */
    batches?: readonly QuizPageInput[][]
    onQuizComplete?: (completed: number, total: number) => void
    /** Called after each quiz with every quiz finished so far, in book order (a live view while the run goes). */
    onPartial?: (output: QuizGenerationOutput) => void
  }
): Promise<QuizGenerationOutput> {
  const batches = options?.batches ?? batchPages(pages, config.pagesPerQuiz, config.quizSectionTypes, options?.protectedPageGroups)
  const quizzes: Quiz[] = []
  const concurrency = options?.concurrency ?? 1
  let completed = 0

  await processWithConcurrency(
    batches.map((batch, index) => ({ batch, index })),
    concurrency,
    async ({ batch, index }) => {
      const quiz = await generateQuiz(batch, index, config, llmModel)
      quizzes.push(quiz)
      completed++
      options?.onQuizComplete?.(completed, batches.length)
      options?.onPartial?.({
        generatedAt: new Date().toISOString(),
        language: config.language,
        pagesPerQuiz: config.pagesPerQuiz,
        quizzes: [...quizzes].sort((x, y) => x.quizIndex - y.quizIndex),
      })
    }
  )

  // Sort by index since parallel execution may complete out of order
  quizzes.sort((a, b) => a.quizIndex - b.quizIndex)

  // Identity is allocated by saveQuizOutput at persistence, against the book's
  // complete history. A cached LLM result is still a new quiz on regeneration.
  return {
    generatedAt: new Date().toISOString(),
    language: config.language,
    pagesPerQuiz: config.pagesPerQuiz,
    quizzes,
  }
}
