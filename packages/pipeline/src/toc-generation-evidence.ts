/**
 * SPEC-0001 B6 (#1205) TOC document reuse, shared by the API stage runner and
 * the pipeline DAG executor. A TOC version is reused only through its own
 * receipt, written in the same transaction as that generated `ai` version.
 * Missing, corrupt or unprovable evidence is ordinary work. C1 Keep baselines,
 * request-cache hits and version numbers never certify output.
 */
import type { Storage } from "@adt/storage"
import { fingerprintStructuredTextRequest, type ProviderRegistry, type ResolvedCredentials } from "@adt/llm"
import {
  SourceGenerationState,
  TOC_GENERATION_EVIDENCE_NODE,
  TocGenerationEvidence,
  TocGenerationOutput,
  tocLLMSchema,
  type CapturedPromptInput,
  type ReasoningEffort,
  type SourceGenerationReceipt,
} from "@adt/types"
import { inputSignature } from "./output-freshness.js"
import { captureSourceGeneration, publishSourceGeneration, SOURCE_GENERATION_STATE_NODE } from "./source-generation-state.js"
import type { PreparedTocGeneration, TocGenerationConfig } from "./toc-generation.js"

/** Bump when the schema, entry filtering, positional ID format or level rule
 * of `generateToc` changes what the same inputs produce. */
const TOC_RECIPE_DEFINITION = 1

const evidenceKey = (tocVersion: number) => JSON.stringify(["book", tocVersion])

/** Secret-free identity of the backend, effective options, schema and token
 * limit the TOC request would use, without its timeout. Undefined when no request is made or the
 * backend cannot be resolved (then nothing can be certified). */
export function tocBackendFingerprint(
  options: { modelId: string; reasoningEffort?: ReasoningEffort; registry?: ProviderRegistry; providerCredentials?: ResolvedCredentials },
  prepared: PreparedTocGeneration,
): string | undefined {
  if (!prepared.request) return undefined
  try {
    // B6.3: timeouts are not compared, so a timeout-only change keeps reuse.
    return fingerprintStructuredTextRequest(options, { schema: tocLLMSchema, maxTokens: prepared.request.maxTokens }, { timeout: false })
  } catch {
    return undefined
  }
}

/**
 * Digest of the ordered inputs one generation consumes. With no heading the
 * generator reads nothing else and makes no call. With a request, a missing
 * prompt capture or backend identity yields null: no certifying evidence.
 * Not compared: `generatedAt`, `pageCount`, timeouts.
 */
export function tocGenerationRecipe(input: {
  config: TocGenerationConfig
  prepared: PreparedTocGeneration
  prompt?: CapturedPromptInput
  backend?: string
}): string | null {
  const { config, prepared, prompt, backend } = input
  const headings = prepared.headings.map((h) => ({
    sectionId: h.sectionId, title: h.title, textType: h.roleType, headingLevel: h.headingLevel, textId: h.textId,
  }))
  if (!prepared.request) return inputSignature({ definition: TOC_RECIPE_DEFINITION, headings })
  if (!prompt || !backend) return null
  return inputSignature({
    definition: TOC_RECIPE_DEFINITION,
    headings,
    request: {
      context: prepared.request.context,
      language: config.language,
      mode: config.mode,
      promptName: config.promptName,
      maxRetries: config.maxRetries,
      maxTokens: prepared.request.maxTokens,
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

function outputDigest(data: unknown): string | null {
  const parsed = TocGenerationOutput.safeParse(data)
  return parsed.success ? inputSignature({ source: parsed.data.source, entries: parsed.data.entries }) : null
}

function readEvidence(storage: Storage, tocVersion: number): unknown {
  try { return storage.getLatestNodeData(TOC_GENERATION_EVIDENCE_NODE, evidenceKey(tocVersion))?.data }
  catch (error) { if (error instanceof SyntaxError) return null; throw error }
}

/** The selected TOC version when it is `ai` and its own receipt matches both
 * its content and `recipe`; otherwise null (ordinary work). Read-only. */
export function reusableTocVersion(storage: Storage, recipe: string | null): number | null {
  if (recipe === null) return null
  const row = storage.getLatestNodeData("toc-generation", "book")
  if (!row) return null
  const parsed = TocGenerationOutput.safeParse(row.data)
  if (!parsed.success || parsed.data.source !== "ai") return null
  const evidence = TocGenerationEvidence.safeParse(readEvidence(storage, row.version))
  if (!evidence.success || evidence.data.tocVersion !== row.version) return null
  return evidence.data.recipe === recipe && evidence.data.output === outputDigest(row.data) ? row.version : null
}

/** Publish a generated TOC and, when its recipe is certifiable, its receipt,
 * in the C1 publication transaction. Returns the new TOC version. */
export function publishGeneratedToc(
  storage: Storage,
  receipt: SourceGenerationReceipt,
  toc: TocGenerationOutput,
  recipe: string | null,
  assertCurrent: () => void = () => undefined,
): number {
  return publishSourceGeneration(storage, receipt, () => {
    assertCurrent()
    const data = { ...toc, source: "ai" as const }
    const tocVersion = storage.putNodeData("toc-generation", "book", data)
    const output = outputDigest(data)
    if (recipe !== null && output !== null) {
      storage.putNodeData(TOC_GENERATION_EVIDENCE_NODE, evidenceKey(tocVersion),
        TocGenerationEvidence.parse({ version: 1, tocVersion, recipe, output }))
    }
    return tocVersion
  })
}

const SOURCE_CHANGED = "Source inputs changed during generation. Run this stage again."

/**
 * Complete an ordinary run by reusing `tocVersion`: no content or evidence
 * write. In one transaction the caller's version guard (the one publication
 * uses) runs, then the binding and the C1 source receipt are rechecked with
 * the existing C1 error; TOC's C1 rule then records the baseline exactly as a
 * publication would, writing it only when the stored state differs.
 */
export function retainReusedToc(
  storage: Storage,
  receipt: SourceGenerationReceipt,
  recipe: string,
  tocVersion: number,
  assertCurrent: () => void = () => undefined,
): void {
  storage.transaction(() => {
    assertCurrent()
    if (reusableTocVersion(storage, recipe) !== tocVersion) throw new Error(SOURCE_CHANGED)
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
