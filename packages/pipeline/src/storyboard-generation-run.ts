import path from "node:path"
import { acceptedCacheSignature, createAcceptedCacheSession, type ResolvedCredentials, type ProviderRegistry } from "@adt/llm"
import type { Storage } from "@adt/storage"
import { WebRenderingOutput, StoryboardGenerationEvidence, type StoryboardPageProtection, type StoryboardPublicationAcceptance,
  type StoryboardProtectionSnapshot, type StoryboardRenderRequest, type StoryboardConsent } from "@adt/types"
import { acceptStoryboardGeneration, inspectStoryboardGeneration } from "./storyboard-generation.js"
import { isFixedLayoutBook } from "./fixed-layout-rendering.js"
import { loadBookConfig } from "./config.js"
import { readAcceptedLLMCache, readStoryboardGenerationEvidence, writeStoryboardGenerationAcceptance } from "./storyboard-generation-state.js"
import { SectioningSafetyError } from "./sectioning-errors.js"
import { readStoryboardProtection } from "./storyboard-admission.js"
import { planStoryboardWork } from "./storyboard-preservation.js"
import { captureFixedStoryboardGeneration, captureReflowableStoryboardGeneration, fingerprintStoryboardReviewAssets } from "./storyboard-generation-inputs.js"
import type { AppConfig } from "@adt/types"

/** One admitted operation. The producer owns protection/consent and calls accept
 * inside its guarded transaction. This adapter adds only recipes and cache policy. */
function createStoryboardGenerationRunInternal(options: {
  storage: Storage; label: string; booksDir: string; promptsDir: string; configPath?: string; webAssetsDir?: string
  credentials?: ResolvedCredentials; registry?: ProviderRegistry; signal?: AbortSignal
  templatesDir?: string; cacheDir?: string
  readStyleguide?: (config: AppConfig) => string | undefined
  snapshot: StoryboardProtectionSnapshot; requests?: readonly StoryboardRenderRequest[]; consent?: StoryboardConsent
}, targetConfig?: AppConfig, reportExecution = false) {
  const { storage, label, booksDir, promptsDir, configPath, snapshot } = options
  // The producer plans synchronously. Share only asset digests within that
  // planning phase, never decoded inputs or preparation/acceptance snapshots.
  // A later phase/run re-reads bytes; actual work and acceptance always do so.
  const planningAssets = new Map<string, string>()
  const planningFingerprint: typeof fingerprintStoryboardReviewAssets = (dir, language) => {
    const key = JSON.stringify([path.resolve(dir), language])
    if (!planningAssets.has(key)) {
      if (!planningAssets.size) queueMicrotask(() => planningAssets.clear())
      planningAssets.set(key, fingerprintStoryboardReviewAssets(dir, language))
    }
    return planningAssets.get(key)!
  }
  const capture = (pageId: string, sectionIds?: readonly string[], freshReviewPrompts?: ReadonlyMap<string, string>,
    fingerprintReviewAssets?: typeof fingerprintStoryboardReviewAssets) => {
    const config = targetConfig ?? loadBookConfig(label, booksDir, configPath)
    const request = options.requests?.find(request => request.pageId === pageId)
    const instructedSectionIds = request?.origin.scope === "section" &&
      (request.origin.kind === "section-rerender" || request.origin.kind === "activity-regenerate") &&
      [request.origin.automaticInstruction, request.origin.userInstruction].some(text => text?.trim()) ? request.sectionIds : undefined
    if (!freshReviewPrompts) {
      const evidence = StoryboardGenerationEvidence.safeParse(readStoryboardGenerationEvidence(storage, pageId, storage.getSelectedNodeVersion("web-rendering", pageId) ?? undefined))
      freshReviewPrompts = new Map(evidence.success ? evidence.data.freshSections.flatMap(owner => owner.freshReviewPrompt ? [[owner.sectionId, owner.freshReviewPrompt.name] as const] : []) : [])
    }
    return isFixedLayoutBook(config)
      ? { kind: "fixed" as const, ...captureFixedStoryboardGeneration(storage, label, pageId, snapshot.pages.map(page => page.pageId)) }
      : { kind: "reflowable" as const, ...captureReflowableStoryboardGeneration({ ...options, config, pageId, sectionIds,
        freshReviewPrompts, instructedSectionIds, fingerprintReviewAssets, styleguideContent: options.readStyleguide?.(config) }) }
  }
  const initialize = (pageId: string, fingerprintReviewAssets?: typeof fingerprintStoryboardReviewAssets) => {
    options.signal?.throwIfAborted()
    const request = options.requests?.find(request => request.pageId === pageId)
    let sectionIds: readonly string[] | undefined
    let captured: ReturnType<typeof capture>
    try { captured = capture(pageId, undefined, undefined, fingerprintReviewAssets) }
    catch (error) {
      // A section trial need not resolve an unrelated neighbor's missing prompt
      // or resources. Its bounded receipt cannot certify that neighbor current.
      if (request?.origin.scope !== "section") throw error
      sectionIds = request.sectionIds
      captured = capture(pageId, sectionIds, undefined, fingerprintReviewAssets)
    }
    const row = storage.getLatestNodeData("web-rendering", pageId)
    const parsed = WebRenderingOutput.safeParse(row?.data)
    const evidence = readStoryboardGenerationEvidence(storage, pageId, row?.version)
    const explicitSection = request?.origin.scope === "section" &&
      (request.origin.kind === "section-rerender" || request.origin.kind === "activity-regenerate")
    let freshSectionId: string | undefined
    if (explicitSection && captured.kind === "reflowable") {
      if (request.sectionIds.length !== 1) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "A section trial must have one stable target.")
      const target = captured.input.sectioning.sections.find(section => section.sectionId === request.sectionIds[0])
      if (!target) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Section trial ownership changed.")
      if (target.sectionType.startsWith("activity_custom")) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Custom activities do not support section regeneration.")
      const type = captured.resolveConfig(target.sectionType).renderType
      if (type === "llm" || type === "activity") freshSectionId = target.sectionId
    }
    const session = createAcceptedCacheSession({ policy: freshSectionId ? "fresh" : "ordinary",
      cacheDir: options.cacheDir ?? path.join(path.resolve(booksDir), label, ".cache"), accepted: { read: key => readAcceptedLLMCache(storage, key) } })
    return { captured: captured as ReturnType<typeof capture> | undefined, recipe: captured.recipe, sectionIds, request, freshSectionId, session,
      rendering: parsed.success ? parsed.data : undefined, renderingVersion: row?.version, evidence }
  }
  const pages = new Map<string, ReturnType<typeof initialize>>()
  const prepare = (pageId: string) => {
    let prepared = pages.get(pageId)
    if (!prepared) { prepared = initialize(pageId); pages.set(pageId, prepared) }
    return { ...prepared, captured: prepared.captured ??= capture(pageId, prepared.sectionIds) }
  }
  return {
    prepare,
    /** Proof for an ordinary run's diagnostic acknowledgement. The caller owns
     * the book writer and must assert the producer's original admission, then perform
     * this check and the diagnostic write in one synchronous transaction.
     * Planning eligibility or attempt completion is not acceptance evidence. */
    verifyCurrent(pageId: string): boolean {
      options.signal?.throwIfAborted()
      const admitted = snapshot.pages.find(page => page.pageId === pageId)
      const request = options.requests?.find(request => request.pageId === pageId)
      if (snapshot.layoutSwitch || !admitted?.exists || admitted.classification !== "ai" ||
        options.consent?.pages.some(page => page.pageId === pageId) ||
        (options.requests && !request) || request?.consent?.pages.some(page => page.pageId === pageId) ||
        (request && (request.origin.kind !== "stage" || request.origin.scope !== "page" ||
          request.origin.userInstruction?.trim() || request.origin.automaticInstruction?.trim()))) return false
      try {
        const current = readStoryboardProtection(storage, label, booksDir, configPath, promptsDir, undefined, [pageId])
        const page = current.pages.find(page => page.pageId === pageId)
        if (current.layoutSwitch || current.inputReceipt !== snapshot.inputReceipt ||
          !page?.exists || page.classification !== "ai" || page.receipt !== admitted.receipt) return false
        // Never use a previously prepared session or a planning asset digest:
        // changed bytes can invalidate evidence without changing node versions.
        const captured = capture(pageId)
        const row = storage.getLatestNodeData("web-rendering", pageId)
        if (row?.version !== page.renderingVersion) return false
        const result = inspectStoryboardGeneration({ recipe: captured.recipe, rendering: row.data,
          renderingVersion: row.version, evidence: readStoryboardGenerationEvidence(storage, pageId, row.version) })
        options.signal?.throwIfAborted()
        return result.current
      } catch {
        options.signal?.throwIfAborted()
        return false
      }
    },
    /** Only the producer planner may call this, and only for effective AI pages. */
    eligibleAi(page: StoryboardPageProtection): boolean | readonly string[] {
      const previouslyPrepared = pages.has(page.pageId)
      try {
        const initialized = pages.get(page.pageId) ?? initialize(page.pageId, planningFingerprint)
        const prepared = { ...initialized, captured: initialized.captured ?? capture(page.pageId, initialized.sectionIds, undefined, planningFingerprint) }
        const current = inspectStoryboardGeneration(prepared)
        if (current.current) {
          if (reportExecution) console.info(`[storyboard] ${label}/${page.pageId}: reused current accepted output; no render, answer or review work`)
          return false
        }
        const remaining = prepared.captured.recipe.owners.filter(owner => !current.retainedSectionIds.includes(owner.sectionId)).map(owner => owner.sectionId)
        const liveOwners = new Set(prepared.captured.recipe.owners.map(owner => owner.sectionId))
        const sameOwners = prepared.rendering?.sections.length === liveOwners.size &&
          prepared.rendering.sections.every(section => section.sectionId && liveOwners.has(section.sectionId))
        // A prune/delete/split must reconcile the complete page's membership.
        // The reuse renderer still keeps A, but a section-only publisher cannot
        // remove a retired sibling that is no longer an eligible source owner.
        return sameOwners && current.retainedSectionIds.length && remaining.length ? remaining : true
      } catch { return true } // Known AI without usable inputs/evidence cannot claim currentness.
      finally {
        // Planning/counts retain no book-wide base64 input inventory. Actual
        // admitted work captures again before any request; publication still
        // revalidates it under the producer's frozen guards.
        if (!previouslyPrepared) { pages.get(page.pageId)?.session.discard(); pages.delete(page.pageId) }
      }
    },
    accept(actualStorage: Storage, accepted: StoryboardPublicationAcceptance) {
      options.signal?.throwIfAborted()
      const prepared = pages.get(accepted.pageId)
      if (!prepared) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Generation inputs were not captured before rendering.")
      const current = capture(accepted.pageId, prepared.sectionIds, new Map(prepared.recipe.owners.flatMap(owner =>
        owner.freshReviewPrompt ? [[owner.sectionId, owner.freshReviewPrompt.name] as const] : [])))
      if (acceptedCacheSignature(current.recipe) !== acceptedCacheSignature(prepared.recipe)) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Generation inputs changed during rendering. Existing output is retained.")
      const actual = actualStorage.getLatestNodeData("web-rendering", accepted.pageId)
      if (actual?.version !== accepted.renderingVersion) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Accepted output version changed.")
      const rendering = WebRenderingOutput.parse(actual.data)
      const evidence = acceptStoryboardGeneration({ recipe: prepared.recipe, rendering, renderingVersion: actual.version,
        freshSectionId: prepared.request?.origin.userInstruction?.trim() ? undefined : prepared.freshSectionId,
        partial: prepared.request?.origin.scope === "section",
        previous: prepared.rendering && prepared.renderingVersion ? { rendering: prepared.rendering, renderingVersion: prepared.renderingVersion, evidence: prepared.evidence } : undefined })
      if (prepared.session.used()) evidence.operationId = prepared.session.cache.operationId
      writeStoryboardGenerationAcceptance(actualStorage, evidence, prepared.session.snapshot(),
        actual.version === prepared.renderingVersion ? acceptedCacheSignature(prepared.evidence) : null)
    },
    /** Staged layout switches need recipes/cache candidates until atomic commit,
     * but no longer need decoded image inputs after rendering each page. */
    releaseInputs(pageId: string) { const prepared = pages.get(pageId); if (prepared) prepared.captured = undefined },
    discard(pageId?: string) {
      planningAssets.clear()
      for (const [id, prepared] of pages) if (pageId === undefined || id === pageId) { prepared.session.discard(); pages.delete(id) }
    },
  }
}

export function createStoryboardGenerationRun(options: Parameters<typeof createStoryboardGenerationRunInternal>[0]) {
  return createStoryboardGenerationRunInternal(options, undefined, true)
}

/** Existing dialog/count surface and execution use the same effective-origin
 * planner and recipe predicate. Missing provider/resource configuration means
 * unknown freshness for AI, never replacement authority over protected work. */
export function readStoryboardGenerationPlan(options: Omit<Parameters<typeof createStoryboardGenerationRun>[0], "snapshot" | "requests"> & {
  snapshot?: StoryboardProtectionSnapshot; consent?: StoryboardConsent; targetConfig?: AppConfig
}) {
  const snapshot = options.snapshot ?? readStoryboardProtection(options.storage, options.label, options.booksDir, options.configPath, options.promptsDir, options.targetConfig)
  const generation = createStoryboardGenerationRunInternal({ ...options, snapshot }, options.targetConfig)
  try {
    const plan = planStoryboardWork(snapshot, options.consent, generation.eligibleAi)
    return { snapshot: { ...snapshot, workCount: plan.workCount, workPageIds: plan.work.map(page => page.pageId) }, plan }
  } finally { generation.discard() }
}
