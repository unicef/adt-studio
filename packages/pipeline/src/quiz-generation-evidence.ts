/**
 * SPEC-0001 B6 (#1205) quiz group reuse, shared by the API stage runner and the
 * pipeline DAG executor. A unit is one `batchPages` batch formed before
 * protected-group filtering. An AI quiz is reused only through its own receipt,
 * written in the same transaction as the publication that generated it.
 * Missing, corrupt, ambiguous or unprovable evidence is ordinary work. C1 Keep
 * baselines, request-cache hits, version numbers and matching `pageIds` never
 * certify output.
 */
import type { Storage } from "@adt/storage"
import { fingerprintStructuredTextRequest, type ProviderRegistry, type ResolvedCredentials } from "@adt/llm"
import {
  QUIZ_GENERATION_EVIDENCE_NODE,
  QuizEmptyEvidence,
  QuizGroupEvidence,
  SourceGenerationState,
  quizLLMSchema,
  withResolvedQuizIds,
  type CapturedPromptInput,
  type Quiz,
  type QuizGenerationOutput,
  type ReasoningEffort,
  type SourceGenerationReceipt,
} from "@adt/types"
import { inputSignature } from "./output-freshness.js"
import { captureSourceGeneration, publishSourceGeneration, SOURCE_GENERATION_STATE_NODE } from "./source-generation-state.js"
import { isProtectedContent } from "./manual-edits.js"
import { buildLanguageContext } from "./language-context.js"
import { batchPages, collectQuizPageTexts, quizPageGroupKey, type QuizConfig, type QuizPageInput } from "./quiz-generation.js"
import { saveQuizOutput, type QuizReplaceRetention } from "./quiz-ids.js"

/** Bump when the schema, validation, option shuffling or output shaping of
 * `generateQuiz` changes what the same inputs produce. */
const QUIZ_RECIPE_DEFINITION = 1

const SOURCE_CHANGED = "Source inputs changed during generation. Run this stage again."
const groupKey = (group: readonly string[]) => JSON.stringify(group)
/** One book-level item for the accepted empty unit set (no group). */
const EMPTY_ITEM = "empty"

/** Secret-free identity of the backend, effective options and schema a quiz
 * request would use, without its timeout (B6.3: timeouts are not compared).
 * Undefined when the backend cannot be resolved; then nothing is certified. */
export function quizBackendFingerprint(options: {
  modelId: string; reasoningEffort?: ReasoningEffort; registry?: ProviderRegistry; providerCredentials?: ResolvedCredentials
}): string | undefined {
  try { return fingerprintStructuredTextRequest(options, { schema: quizLLMSchema }, { timeout: false }) }
  catch { return undefined }
}

/** Digest of everything one group's request consumes. Null (no certifying
 * evidence) when the prompt capture or backend identity is missing or the
 * group's rendering cannot be read. Not compared: timeout, `quizIndex`,
 * `generatedAt`. */
export function quizGroupRecipe(input: {
  config: QuizConfig
  batch: readonly QuizPageInput[]
  prompt?: CapturedPromptInput
  backend?: string
}): string | null {
  const { config, batch, prompt, backend } = input
  if (!prompt || !backend) return null
  let pageTexts: ReturnType<typeof collectQuizPageTexts>
  try { pageTexts = collectQuizPageTexts([...batch]) } catch { return null }
  return inputSignature({
    definition: QUIZ_RECIPE_DEFINITION,
    group: batch.map((page) => page.pageId),
    membership: { pagesPerQuiz: config.pagesPerQuiz, quizSectionTypes: config.quizSectionTypes ?? null },
    request: {
      context: { ...buildLanguageContext(config.language), page_texts: pageTexts },
      language: config.language,
      promptName: config.promptName,
      maxRetries: config.maxRetries,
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

/** With no group the generator makes no request and reads no prompt, model or
 * setting; its generated contribution is deterministically empty. */
function emptyQuizRecipe(): string {
  return inputSignature({ definition: QUIZ_RECIPE_DEFINITION, groups: [] })
}

/** Accepted-content digest: every authored field except `quizIndex`. */
export function quizContentDigest(quiz: Quiz): string {
  const { quizIndex: _position, ...authored } = quiz
  return inputSignature(authored)
}

function readEvidence(storage: Storage, itemId: string): unknown {
  try { return storage.getLatestNodeData(QUIZ_GENERATION_EVIDENCE_NODE, itemId)?.data }
  catch (error) { if (error instanceof SyntaxError) return null; throw error }
}

export interface QuizUnit {
  batch: QuizPageInput[]
  /** Ordered page IDs as batched. */
  group: string[]
  protected: boolean
}

/** One read of the current quizzes and the units this run covers. */
export interface PreparedQuizRun {
  /** The selected quiz version with output; null when absent or invalidated. */
  previous: { version: number; quizzes: Quiz[] } | null
  protectedPageGroups: string[][]
  units: QuizUnit[]
}

/** Read the selected quizzes and form the units. Current quiz or option IDs
 * that do not resolve uniquely refuse the run with the existing typed
 * `QuizIdentityError` (as GET and PUT already do), before any prompt read,
 * provider call or write: extras, protected quizzes, history and evidence stay
 * exactly as stored. Nothing is repaired. */
export function prepareQuizRun(storage: Storage, quizPages: QuizPageInput[], config: QuizConfig): PreparedQuizRun {
  const row = storage.getLatestNodeData("quiz-generation", "book")
  const data = row?.data as QuizGenerationOutput | null | undefined
  const quizzes: Quiz[] = data ? withResolvedQuizIds(data).quizzes : []
  const protectedPageGroups = (data?.quizzes ?? []).filter(isProtectedContent).map((quiz) => quiz.pageIds)
  const protectedKeys = new Set(protectedPageGroups.map(quizPageGroupKey))
  const units = batchPages(quizPages, config.pagesPerQuiz, config.quizSectionTypes).map((batch) => {
    const group = batch.map((page) => page.pageId)
    return { batch, group, protected: protectedKeys.has(quizPageGroupKey(group)) }
  })
  return { previous: row && data ? { version: row.version, quizzes } : null, protectedPageGroups, units }
}

export interface QuizUnitDecision extends QuizUnit {
  outcome: "protected" | "reuse" | "work"
  recipe: string | null
  /** The group's evidenced quiz: the quiz of its single valid receipt. */
  evidenced?: string
}

export interface QuizRunPlan {
  units: QuizUnitDecision[]
  work: QuizUnitDecision[]
  /** Set only for a run with no group at all. */
  empty: { recipe: string; reuse: boolean } | null
  /** Unedited evidenced quizzes retiring because their receipt's captured group
   * is no current batch: quizId → captured group key. */
  obsolete: Map<string, string>
  /** Retention for `saveQuizOutput`. */
  retention: QuizReplaceRetention
  previousIds: string[]
  publish: boolean
}

/** Valid receipts per ordered group: a receipt is valid when its quizId is a
 * current `ai` quiz whose accepted content still matches. Grouped by the
 * captured group; matching `pageIds` alone selects nothing. */
function validReceipts(storage: Storage, quizzes: readonly Quiz[]): Map<string, QuizGroupEvidence[]> {
  const byGroup = new Map<string, QuizGroupEvidence[]>()
  for (const quiz of quizzes) {
    if (quiz.source !== "ai" || !quiz.quizId) continue
    const evidence = QuizGroupEvidence.safeParse(readEvidence(storage, quiz.quizId))
    if (!evidence.success || evidence.data.quizId !== quiz.quizId || evidence.data.content !== quizContentDigest(quiz)) continue
    const key = groupKey(evidence.data.group)
    byGroup.set(key, [...byGroup.get(key) ?? [], evidence.data])
  }
  return byGroup
}

/** The accepted empty unit set: the book-level empty receipt holds the empty
 * recipe and names the quiz version its publication actually wrote (which must
 * exist in history with output). It is not bound to the selected version, so an
 * author Save or a restore keeps reuse; an absent or invalidated selection
 * (`previous` null) is never certified by it. Retained quizzes do not matter:
 * an empty unit set regenerates nothing (obsolete evidenced quizzes still
 * retire, as in any run). */
function validEmpty(storage: Storage, previous: PreparedQuizRun["previous"], recipe: string): boolean {
  if (!previous) return false
  const evidence = QuizEmptyEvidence.safeParse(readEvidence(storage, EMPTY_ITEM))
  if (!evidence.success || evidence.data.recipe !== recipe) return false
  const published = evidence.data.quizVersion
  return storage.getAllNodeVersionsRaw("quiz-generation", "book").some((row) => row.version === published && row.data !== null)
}

/** Decide every unit. Protected units are decided first and never consult a
 * receipt. Read-only. */
export function planQuizRun(storage: Storage, prepared: PreparedQuizRun, input: {
  config: QuizConfig; prompt?: CapturedPromptInput; backend?: string
}): QuizRunPlan {
  const current = prepared.previous?.quizzes ?? []
  const receipts = validReceipts(storage, current)
  const units = prepared.units.map((unit): QuizUnitDecision => {
    if (unit.protected) return { ...unit, outcome: "protected", recipe: null }
    const recipe = quizGroupRecipe({ config: input.config, batch: unit.batch, prompt: input.prompt, backend: input.backend })
    const valid = receipts.get(groupKey(unit.group)) ?? []
    // Zero valid receipts, or several naming different quizzes: fail closed.
    const evidenced = valid.length === 1 ? valid[0] : undefined
    const reuse = evidenced !== undefined && recipe !== null && evidenced.recipe === recipe
    return { ...unit, outcome: reuse ? "reuse" : "work", recipe, evidenced: evidenced?.quizId }
  })
  const work = units.filter((unit) => unit.outcome === "work")
  const retiring = new Map(work.flatMap((unit) => unit.evidenced ? [[unit.evidenced, groupKey(unit.group)] as const] : []))
  // An unedited evidenced quiz (its own single, content-matching receipt) whose
  // captured group is no current batch (batches are formed before protection,
  // so a protected group is still current) retires without a successor.
  // Ambiguous receipts for a group fail closed and retain.
  const batched = new Set(units.map((unit) => groupKey(unit.group)))
  const obsolete = new Map([...receipts].flatMap(([key, valid]) => !batched.has(key) && valid.length === 1 ? [[valid[0].quizId, key] as const] : []))
  const retention = {
    // Every current AI quiz except a regenerating group's evidenced quiz and an
    // obsolete evidenced quiz: reused quizzes and extras (Add Quiz results,
    // legacy duplicates, edited or receipt-less quizzes) stay exactly as stored.
    retain: current.filter((quiz) => quiz.source === "ai" && !retiring.has(quiz.quizId!) && !obsolete.has(quiz.quizId!)).map((quiz) => quiz.quizId!),
    successors: retiring,
  }
  const empty = units.length === 0 ? (() => {
    const recipe = emptyQuizRecipe()
    return { recipe, reuse: validEmpty(storage, prepared.previous, recipe) }
  })() : null
  return {
    units, work, empty, obsolete, retention,
    previousIds: (prepared.previous?.quizzes ?? []).flatMap((quiz) => quiz.quizId ? [quiz.quizId] : []),
    publish: work.length > 0 || obsolete.size > 0 || (empty !== null && !empty.reuse),
  }
}

/** Recheck, at publication, that every reused unit's binding and every
 * obsolete retirement's single valid receipt still hold. */
function assertReusedCurrent(storage: Storage, plan: QuizRunPlan): void {
  const row = storage.getLatestNodeData("quiz-generation", "book")
  const data = row?.data as QuizGenerationOutput | null | undefined
  const quizzes: Quiz[] = data ? withResolvedQuizIds(data).quizzes : []
  const receipts = validReceipts(storage, quizzes)
  for (const unit of plan.units) {
    if (unit.outcome !== "reuse") continue
    const valid = receipts.get(groupKey(unit.group)) ?? []
    if (valid.length !== 1 || valid[0].quizId !== unit.evidenced || valid[0].recipe !== unit.recipe) throw new Error(SOURCE_CHANGED)
  }
  for (const [quizId, key] of plan.obsolete) {
    const valid = receipts.get(key) ?? []
    if (valid.length !== 1 || valid[0].quizId !== quizId) throw new Error(SOURCE_CHANGED)
  }
  if (plan.empty?.reuse && !validEmpty(storage, row && data ? { version: row.version, quizzes } : null, plan.empty.recipe)) {
    throw new Error(SOURCE_CHANGED)
  }
}

/**
 * Publish one quiz version holding protected, reused, extra and regenerated
 * quizzes, and the regenerated groups' receipts (or the empty receipt), in the
 * C1 publication transaction. Reused bindings are rechecked first.
 */
export function publishQuizRun(
  storage: Storage,
  receipt: SourceGenerationReceipt,
  plan: QuizRunPlan,
  generated: QuizGenerationOutput,
  completeOutput: boolean,
  assertCurrent: () => void = () => undefined,
): { output: QuizGenerationOutput; version: number } {
  return publishSourceGeneration(storage, receipt, () => {
    assertCurrent()
    assertReusedCurrent(storage, plan)
    const saved = saveQuizOutput(storage, generated, "replace", plan.retention)
    const earlier = new Set(plan.previousIds)
    const work = new Map(plan.work.flatMap((unit) => unit.recipe ? [[groupKey(unit.group), unit] as const] : []))
    for (const quiz of saved.output.quizzes) {
      if (quiz.source !== "ai" || !quiz.quizId || earlier.has(quiz.quizId)) continue
      const unit = work.get(groupKey(quiz.pageIds))
      if (!unit) continue
      work.delete(groupKey(quiz.pageIds))
      storage.putNodeData(QUIZ_GENERATION_EVIDENCE_NODE, quiz.quizId, QuizGroupEvidence.parse({
        version: 1, kind: "group", quizId: quiz.quizId, group: unit.group, content: quizContentDigest(quiz), recipe: unit.recipe,
      }))
    }
    if (plan.empty) {
      storage.putNodeData(QUIZ_GENERATION_EVIDENCE_NODE, EMPTY_ITEM, QuizEmptyEvidence.parse({
        version: 1, kind: "empty", quizVersion: saved.version, recipe: plan.empty.recipe,
      }))
    }
    return saved
  }, completeOutput)
}

/**
 * Complete a run in which every unit is reused or protected: no content or
 * evidence write. In one transaction the caller's version guard runs, reused
 * bindings and the C1 source receipt are rechecked, and the quiz C1 rule
 * applies as a publication would: the baseline is recorded (only when the
 * stored state differs) only when there is no protected group.
 */
export function retainQuizRun(
  storage: Storage,
  receipt: SourceGenerationReceipt,
  plan: QuizRunPlan,
  completeOutput: boolean,
  assertCurrent: () => void = () => undefined,
): void {
  storage.transaction(() => {
    assertCurrent()
    assertReusedCurrent(storage, plan)
    let stored: unknown
    try { stored = storage.getLatestNodeData(SOURCE_GENERATION_STATE_NODE, receipt.step)?.data }
    catch (error) { if (!(error instanceof SyntaxError)) throw error }
    const state = SourceGenerationState.safeParse(stored)
    const recorded = state.success && !state.data.needsUpdate && state.data.inputSignature === receipt.inputSignature &&
      inputSignature(state.data.policy) === inputSignature(receipt.policy)
    if (completeOutput && !recorded) {
      publishSourceGeneration(storage, receipt, () => undefined)
    } else if (captureSourceGeneration(storage, receipt.step, receipt.policy).inputSignature !== receipt.inputSignature) {
      throw new Error(SOURCE_CHANGED)
    }
  })
}
