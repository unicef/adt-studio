/**
 * SPEC-0001 B6 (#1205) whole-document glossary reuse, shared by the API stage
 * runner and the pipeline DAG executor. The unit is the whole glossary; there
 * is no per-batch reuse. A glossary is reused only through a receipt written in
 * the same transaction as the generation publication it names. Missing,
 * corrupt or unprovable evidence is ordinary work. C1 Keep baselines,
 * request-cache hits and version numbers never certify output.
 */
import type { PageData, Storage } from "@adt/storage"
import {
  captureTaskPromptInput,
  fingerprintStructuredTextRequest,
  type FrozenPromptInput,
  type ProviderRegistry,
  type ResolvedCredentials,
} from "@adt/llm"
import {
  DEFAULT_BASE_PROMPT_MODEL_ID,
  GLOSSARY_GENERATION_EVIDENCE_NODE,
  GlossaryGenerationEvidence,
  GlossaryOutput,
  SourceGenerationState,
  glossaryLLMSchema,
  resolveTaskModel,
  type AppConfig,
  type CapturedPromptInput,
  type GlossaryItem,
  type ReasoningEffort,
  type SourceGenerationReceipt,
} from "@adt/types"
import { inputSignature } from "./output-freshness.js"
import { captureSourceGeneration, publishSourceGeneration, SOURCE_GENERATION_STATE_NODE } from "./source-generation-state.js"
import { buildLanguageContext } from "./language-context.js"
import { LEGACY_PROMPT_PRECEDENCE } from "./easy-read.js"
import { collectSpentContentIds } from "./content-ids.js"
import {
  collectPageTexts,
  getGlossaryItemTextId,
  isPrunedGlossaryItem,
  materializeGlossaryIds,
  projectMaterializedGlossary,
  type GlossaryConfig,
  type PageText,
} from "./glossary.js"

/** Bump when the schema, deduplication, sort, seed pinning or merge rules of
 * the glossary generator change what the same inputs produce. */
const GLOSSARY_RECIPE_DEFINITION = 1
/** The token limit `generateGlossary` sends with every batch request. */
export const GLOSSARY_BATCH_MAX_TOKENS = 16384

const EVIDENCE_ITEM = "book"
const SOURCE_CHANGED = "Source inputs changed during generation. Run this stage again."

/** Everything one glossary generation consumes from the book, read once. */
export interface PreparedGlossaryRun {
  pages: PageData[]
  /** Ordered `collectPageTexts` result; generation consumes exactly this. */
  pageTexts: PageText[]
  /** The selected glossary version, or null when absent or invalidated. */
  previous: { version: number; items: GlossaryItem[] } | null
}

/**
 * Read the consumed inputs and the selected glossary once. Stored glossary
 * data that does not parse is refused before any prompt read, provider call or
 * write, with the glossary GET route's existing errors, so its protected terms
 * are never merged from a partial read.
 */
export function prepareGlossaryRun(storage: Storage, label: string): PreparedGlossaryRun {
  const pages = storage.getPages()
  const pageTexts = collectPageTexts(storage, pages)
  let row
  try { row = storage.getLatestNodeData("glossary", "book") } catch (error) {
    if (error instanceof SyntaxError) throw new Error(`Stored glossary data is corrupted for book: ${label}`)
    throw error
  }
  if (!row || row.data === null) return { pages, pageTexts, previous: null }
  const parsed = GlossaryOutput.safeParse(row.data)
  if (!parsed.success) throw new Error(`Stored glossary data is invalid for book: ${label}`)
  // The same deterministic ID projection GET, PUT and generation use.
  const projected = projectMaterializedGlossary(storage, parsed.data) ?? parsed.data
  return { pages, pageTexts, previous: { version: row.version, items: projected.items.map((item, index) => ({ ...item, id: getGlossaryItemTextId(item, index) })) } }
}

/** SPEC-0011 captured prompt for the glossary batch request, with legacy
 * precedence, as the TOC and targeted-term generators use. */
export function captureGlossaryPromptInput(
  appConfig: AppConfig,
  config: GlossaryConfig,
  roots: { book: string; prompts: string },
): FrozenPromptInput {
  return captureTaskPromptInput({
    name: config.promptName,
    task: "glossary",
    model: { effective: config.modelId, source: resolveTaskModel(appConfig, "glossary", config.modelId).source },
    basePromptModelId: appConfig.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID,
    roots,
    precedence: LEGACY_PROMPT_PRECEDENCE,
  })
}

/** Secret-free identity of the backend, effective options, schema and token
 * limit of the batch request, without its timeout (B6.3). Undefined when it
 * cannot be resolved; then nothing is certified. */
export function glossaryBackendFingerprint(options: {
  modelId: string; reasoningEffort?: ReasoningEffort; registry?: ProviderRegistry; providerCredentials?: ResolvedCredentials
}): string | undefined {
  try { return fingerprintStructuredTextRequest(options, { schema: glossaryLLMSchema, maxTokens: GLOSSARY_BATCH_MAX_TOKENS }, { timeout: false }) }
  catch { return undefined }
}

/**
 * Digest of the ordered inputs the whole-document generation consumes. With no
 * page text the generator makes no request and reads no prompt, model or
 * setting, and pins no seed term: the recipe is the empty text list. With a
 * request, a missing prompt capture or backend identity yields null. Pruned
 * words are sent as excluded words but are not compared (B6.5 item 6). Not
 * compared: `generatedAt`, `pageCount`, timeout.
 */
export function glossaryGenerationRecipe(input: {
  config: GlossaryConfig
  prepared: Pick<PreparedGlossaryRun, "pageTexts">
  prompt?: CapturedPromptInput
  backend?: string
}): string | null {
  const { config, prepared, prompt, backend } = input
  const pages = prepared.pageTexts.map(({ pageNumber, text }) => ({ pageNumber, text }))
  if (pages.length === 0) return inputSignature({ definition: GLOSSARY_RECIPE_DEFINITION, pages })
  if (!prompt || !backend) return null
  return inputSignature({
    definition: GLOSSARY_RECIPE_DEFINITION,
    pages,
    request: {
      batchSize: config.batchSize,
      context: {
        ...buildLanguageContext(config.language),
        amount: config.amount ?? "",
        user_instructions: config.userPrompt ?? "",
        seed_terms: config.seedTerms?.map((term) => term.word) ?? [],
      },
      // Seed terms are also pinned into the output as manual items.
      seedTerms: config.seedTerms ?? [],
      language: config.language,
      promptName: config.promptName,
      maxRetries: config.maxRetries,
      maxTokens: GLOSSARY_BATCH_MAX_TOKENS,
      prompt: {
        name: prompt.name,
        promptModelId: prompt.model.promptModelId,
        resolvedName: prompt.selection.resolvedName,
        sha256: prompt.content.sha256,
        closureDigest: prompt.content.closureDigest,
      },
      modelId: config.modelId,
      backend,
    },
  })
}

/** Accepted generated content of one term: exactly the fields the generator
 * produces (`glossaryLLMSchema`: word, definition, variations, emojis). Not
 * `source` (`ai` by selection), `pruned` (a prune may change it), nor
 * author-attached media: the image (`imageId`) and sign-language video
 * assignment are carried by ID and never invalidate reuse. */
function termDigest(item: GlossaryItem): string {
  return inputSignature({ word: item.word, definition: item.definition, variations: item.variations, emojis: item.emojis })
}

/** Current `ai` terms the binding covers: pruned terms are excluded (a prune
 * alone never invalidates); manual and unknown terms are protected. */
function currentAiTerms(items: readonly GlossaryItem[]): Array<{ id: string; content: string }> {
  return items.flatMap((item, index) => item.source === "ai" && !isPrunedGlossaryItem(item)
    ? [{ id: getGlossaryItemTextId(item, index), content: termDigest(item) }] : [])
}

/**
 * True when the selected (non-invalidated) glossary is certified by a receipt:
 * a receipt with the current recipe, naming a glossary version that exists in
 * history with output, whose accepted `ai` set contains every current `ai`
 * term with equal content. Author additions, manual edits, deletions and
 * prunes keep it; an `ai` term whose content differs does not. Read-only.
 */
export function isGlossaryReusable(storage: Storage, prepared: PreparedGlossaryRun, recipe: string | null): boolean {
  if (recipe === null || !prepared.previous) return false
  const current = currentAiTerms(prepared.previous.items)
  const published = new Set(storage.getAllNodeVersionsRaw("glossary", "book").flatMap((row) => row.data === null ? [] : [row.version]))
  let rows
  try { rows = storage.getAllNodeVersions(GLOSSARY_GENERATION_EVIDENCE_NODE, EVIDENCE_ITEM) }
  catch (error) { if (error instanceof SyntaxError) return false; throw error }
  return rows.some((row) => {
    const evidence = GlossaryGenerationEvidence.safeParse(row.data)
    if (!evidence.success || evidence.data.recipe !== recipe || !published.has(evidence.data.glossaryVersion)) return false
    const accepted = new Set(evidence.data.items.map((item) => `${item.id}\u0000${item.content}`))
    return current.every((item) => accepted.has(`${item.id}\u0000${item.content}`))
  })
}

/**
 * Before work: prove identity history and materialize legacy IDs exactly as
 * `regenerateGlossaryPreservingEdits` does first (it repeats this without a
 * further write). Returns the glossary version the run publishes over.
 */
export function prepareGlossaryWork(storage: Storage): number {
  collectSpentContentIds(storage)
  return materializeGlossaryIds(storage)?.version ?? 0
}

/**
 * Publish a generated glossary and, when its recipe is certifiable, its
 * receipt (the published `ai` set), in the C1 publication transaction.
 */
export function publishGeneratedGlossary(
  storage: Storage,
  receipt: SourceGenerationReceipt,
  glossary: GlossaryOutput,
  recipe: string | null,
  assertCurrent: () => void = () => undefined,
): number {
  return publishSourceGeneration(storage, receipt, () => {
    assertCurrent()
    const glossaryVersion = storage.putNodeData("glossary", "book", glossary)
    if (recipe !== null) {
      storage.putNodeData(GLOSSARY_GENERATION_EVIDENCE_NODE, EVIDENCE_ITEM, GlossaryGenerationEvidence.parse({
        version: 1, glossaryVersion, recipe, items: currentAiTerms(glossary.items),
      }))
    }
    return glossaryVersion
  })
}

/**
 * Complete an ordinary run by reusing the selected glossary: no content or
 * evidence write. In one transaction the caller's guard runs, the binding and
 * the C1 source receipt are rechecked, and Glossary's C1 rule (record on every
 * successful run) applies, writing the baseline only when it differs.
 */
export function retainReusedGlossary(
  storage: Storage,
  receipt: SourceGenerationReceipt,
  recipe: string,
  label: string,
  assertCurrent: () => void = () => undefined,
): void {
  storage.transaction(() => {
    assertCurrent()
    if (!isGlossaryReusable(storage, prepareGlossaryRun(storage, label), recipe)) throw new Error(SOURCE_CHANGED)
    let stored: unknown
    try { stored = storage.getLatestNodeData(SOURCE_GENERATION_STATE_NODE, receipt.step)?.data }
    catch (error) { if (!(error instanceof SyntaxError)) throw error }
    const state = SourceGenerationState.safeParse(stored)
    const recorded = state.success && !state.data.needsUpdate && state.data.inputSignature === receipt.inputSignature &&
      inputSignature(state.data.policy) === inputSignature(receipt.policy)
    if (!recorded) {
      publishSourceGeneration(storage, receipt, () => undefined)
    } else if (captureSourceGeneration(storage, receipt.step, receipt.policy).inputSignature !== receipt.inputSignature) {
      throw new Error(SOURCE_CHANGED)
    }
  })
}
