import { firstCatalogEntries, conflictingCatalogHashes } from "./output-sources.js"
import type { OutputReference } from "@adt/types"
import { outputSkipped } from "./output-freshness.js"
import { z } from "zod"
import type { AppConfig, TextCatalogEntry, TextCatalogOutput, OutputRunScope } from "@adt/types"
import { DEFAULT_LLM_MAX_RETRIES } from "@adt/types"
import type { LLMModel, ValidationResult } from "@adt/llm"
import {
  buildTranslationLanguageContext,
  getBaseLanguage,
  normalizeLocale,
} from "./language-context.js"

import { inputSignature, outputEvidence, deriveOutputStatus, withOutputLocations, selectedForGeneration } from "./output-freshness.js"
import { processWithConcurrency } from "./concurrency.js"

export interface CatalogTranslationConfig {
  promptSignature?: string
  sourceLanguage: string
  promptName: string
  modelId: string
  maxRetries: number
  batchSize: number
}

export function buildCatalogTranslationConfig(
  appConfig: AppConfig,
  sourceLanguage: string
): CatalogTranslationConfig {
  return {
    sourceLanguage: normalizeLocale(sourceLanguage),
    promptName: appConfig.translation?.prompt ?? "translation",
    modelId:
      appConfig.translation?.model ??
      appConfig.page_sectioning?.model ??
      appConfig.default_model ??
      "openai:gpt-4.1",
    maxRetries: appConfig.translation?.max_retries ?? DEFAULT_LLM_MAX_RETRIES,
    batchSize: 50,
  }
}

/**
 * Filter output languages to only those that differ from the source language.
 */
export function getTargetLanguages(
  outputLanguages: string[] | undefined,
  sourceLanguage: string
): string[] {
  if (!outputLanguages || outputLanguages.length === 0) return []
  const sourceBase = getBaseLanguage(sourceLanguage)
  return outputLanguages.filter(
    (lang) => getBaseLanguage(lang) !== sourceBase
  )
}

const translationSchema = z.object({
  translations: z.array(z.string()),
})

function isTranslationCountMismatchError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /Expected \d+ translations but got \d+/i.test(message)
}

async function translateCatalogBatchOnce(
  entries: TextCatalogEntry[],
  targetLanguage: string,
  config: CatalogTranslationConfig,
  llmModel: LLMModel
): Promise<TextCatalogEntry[]> {
  const texts = entries.map((e, i) => ({ index: i, text: e.text }))
  const normalizedTargetLanguage = normalizeLocale(targetLanguage)

  const result = await llmModel.generateObject<{
    translations: string[]
  }>({
    schema: translationSchema,
    prompt: config.promptName,
    context: {
      ...buildTranslationLanguageContext(
        config.sourceLanguage,
        normalizedTargetLanguage
      ),
      texts,
    },
    validate: (raw: unknown): ValidationResult => {
      const r = raw as { translations: string[] }
      if (r.translations.length !== entries.length) {
        return {
          valid: false,
          errors: [
            `Expected ${entries.length} translations but got ${r.translations.length}. You must return exactly one translation for each input text, in the same order.`,
          ],
        }
      }
      return { valid: true, errors: [] }
    },
    maxRetries: config.maxRetries,
    maxTokens: 16384,
    log: {
      taskType: "catalog-translation",
      promptName: config.promptName,
    },
  })

  return entries.map((entry, i) => ({
    id: entry.id,
    text: result.object.translations[i],
  }))
}

/**
 * Translate a single batch of catalog entries to a target language.
 * Returns the entries with same IDs and translated text.
 */
export async function translateCatalogBatch(
  entries: TextCatalogEntry[],
  targetLanguage: string,
  config: CatalogTranslationConfig,
  llmModel: LLMModel
): Promise<TextCatalogEntry[]> {
  if (entries.length === 0) return []

  try {
    return await translateCatalogBatchOnce(
      entries,
      targetLanguage,
      config,
      llmModel
    )
  } catch (err) {
    if (entries.length <= 1 || !isTranslationCountMismatchError(err)) {
      throw err
    }

    const midpoint = Math.ceil(entries.length / 2)
    const first = await translateCatalogBatch(
      entries.slice(0, midpoint),
      targetLanguage,
      config,
      llmModel
    )
    const second = await translateCatalogBatch(
      entries.slice(midpoint),
      targetLanguage,
      config,
      llmModel
    )
    return [...first, ...second]
  }
}

/** Translation batching is a transport boundary, not semantic context. */
export function translationInputSignature(entry: TextCatalogEntry, targetLanguage: string, config: CatalogTranslationConfig): string {
  return inputSignature({ text: entry.text, sourceLanguage: config.sourceLanguage,
    targetLanguage: normalizeLocale(targetLanguage), model: config.modelId,
    prompt: config.promptSignature ?? config.promptName })
}

export async function translateCatalog(options: {
  entries: TextCatalogEntry[]
  previous?: TextCatalogOutput
  language: string
  config: CatalogTranslationConfig
  llmModel: LLMModel
  scope?: OutputRunScope
  excluded?: ReadonlySet<string>
  signal?: AbortSignal
  references?: OutputReference[]
  concurrency?: number
  /** Eligible windows completed, not provider calls (which may retry or hit cache). */
  onProgress?: (completed: number, total: number) => void
}): Promise<TextCatalogOutput> {
  const { entries, config, language, llmModel } = options
  options.signal?.throwIfAborted()
  // Count-mismatch recovery can make several sequential requests per window.
  // Check cancellation before each one, including calls after a failed attempt.
  const model: LLMModel = {
    ...llmModel,
    generateObject: request => {
      options.signal?.throwIfAborted()
      return llmModel.generateObject({ ...request, signal: options.signal })
    },
  }
  const previous = firstCatalogEntries(options.previous?.entries ?? [])
  const conflicts = conflictingCatalogHashes(options.previous?.entries ?? [])
  const pending = new Set(entries.filter((entry) => {
    if (!entry.text.trim()) return false
    const prior = previous.get(entry.id)
    const status = withOutputLocations(deriveOutputStatus({
      identity: { kind: "translation", id: entry.id, language },
      signature: translationInputSignature(entry, language, config), content: prior?.text,
      metadata: prior, usable: !!prior?.text.trim(), excluded: options.excluded?.has(entry.id),
    }), entry)
    if (conflicts.has(entry.id)) {
      status.protected = true
      status.contentHash = conflicts.get(entry.id)!
    }
    return selectedForGeneration(status, prior, options.scope)
  }).map((entry) => entry.id))
  const batches: TextCatalogEntry[][] = []
  for (let offset = 0; offset < entries.length; offset += config.batchSize) {
    // Form windows before eligibility filtering so edits never shift later requests.
    const batch = entries.slice(offset, offset + config.batchSize).filter((entry) => pending.has(entry.id) && !outputSkipped(options.scope, { kind: "translation", id: entry.id, language }))
    if (batch.length) batches.push(batch)
  }
  let completed = 0
  let total = batches.length
  const results: TextCatalogEntry[][] = []
  options.onProgress?.(completed, total)
  await processWithConcurrency(batches.map((batch, index) => ({ batch, index })), options.concurrency ?? 1, async ({ batch: planned, index }) => {
    const batch = planned.filter(entry => !outputSkipped(options.scope, { kind: "translation", id: entry.id, language }))
    // A queued window skipped during the run no longer requires a request.
    if (!batch.length) {
      options.onProgress?.(completed, --total)
      return
    }
    const translated = await translateCatalogBatch(batch, language, config, model)
    options.signal?.throwIfAborted()
    results[index] = translated.flatMap(entry => {
      if (outputSkipped(options.scope, { kind: "translation", id: entry.id, language })) return []
      const source = batch.find((item) => item.id === entry.id)!
      return [{ ...entry, locations: source.locations, source: "ai" as const, input: outputEvidence(translationInputSignature(source, language, config), entry.text, options.references) }]
    })
    options.onProgress?.(++completed, total)
  }, options.signal)
  // Completion order must not change catalog order or duplicate-ID precedence.
  const generated = new Map(results.flat().map(entry => [entry.id, entry]))
  const activeIds = new Set(entries.map((entry) => entry.id))
  const retired = (options.previous?.entries ?? []).some((entry) => !activeIds.has(entry.id))
  if (!generated.size && !retired) return options.previous ?? { entries: [], generatedAt: new Date().toISOString() }
  // Retire removed sources from current output; prior versions remain restorable.
  // An unrelated generation cannot discard a noncanonical legacy correction.
  // Explicit replacement resolves all copies of its ID into one new version.
  const replaced = new Set<string>()
  const merged = (options.previous?.entries ?? []).flatMap((entry) => {
    if (!activeIds.has(entry.id)) return []
    const replacement = generated.get(entry.id)
    if (!replacement) return [entry]
    if (replaced.has(entry.id)) return []
    replaced.add(entry.id)
    return [replacement]
  })
  for (const [id, entry] of generated) if (!replaced.has(id)) merged.push(entry)
  return { entries: merged, generatedAt: new Date().toISOString() }
}
