import { assertStoryboardImageWitness, type createStoryboardImageWitnesses } from "./storyboard-image-witness.js"
import path from "node:path"
import { createStoryboardFixedInputs } from "./storyboard-fixed-inputs.js"
import { acceptedCacheSignature, createAcceptedCacheSession, type ResolvedCredentials, type ProviderRegistry } from "@adt/llm"
import type { Storage } from "@adt/storage"
import { WebRenderingOutput, StoryboardGenerationEvidence, type StoryboardPageProtection, type StoryboardPublicationAcceptance,
  type StoryboardProtectionSnapshot, type StoryboardRenderRequest, type StoryboardConsent, type StoryboardGenerationRecipe,
  type StoryboardImageWitness } from "@adt/types"
import { canonicalJson } from "@adt/types/fingerprint"
import { acceptStoryboardGeneration, inspectStoryboardGeneration } from "./storyboard-generation.js"
import { isFixedLayoutBook } from "./fixed-layout-rendering.js"
import { readAcceptedLLMCache, readStoryboardGenerationEvidence, writeStoryboardGenerationAcceptance } from "./storyboard-generation-state.js"
import { SectioningSafetyError } from "./sectioning-errors.js"
import { preparedStoryboardPageInput, releasePreparedStoryboardPageInput } from "./storyboard-context-preparation.js"
import type { StoryboardAdmission } from "./storyboard-admission.js"
import { planStoryboardWork, projectStoryboardWork } from "./storyboard-preservation.js"
import { captureFixedStoryboardGeneration, captureReflowableStoryboardGeneration, captureReflowableStoryboardInputs, createStoryboardGenerationDependencies,
  type StoryboardGenerationDependencies } from "./storyboard-generation-inputs.js"
import type { PreparedReviewResources, ReviewDescriptor } from "./storyboard-review-seam.js"
import { observeStoryboardBookDesign, type StoryboardBookDesign } from "./storyboard-book-design.js"

/** The run was used without, or against, its one admission. This is never a
 * statement about a page: it is not caught as "freshness unknown". */
export class StoryboardGenerationBindingError extends Error {
  readonly code = "STORYBOARD_GENERATION_BINDING"
  constructor(message: string) {
    super(message)
    this.name = "StoryboardGenerationBindingError"
  }
}

interface StoryboardGenerationRunOptions {
  storage: Storage; label: string; booksDir: string; configPath?: string
  /**
   * Review resources prepared for this operation. Its descriptor (computed
   * from the bytes the handle holds) composes the review recipe, and its
   * handle serves every review build. Absent: no screenshot review.
   */
  review?: PreparedReviewResources
  /**
   * Review evidence without a handle, for planning and for an admission that
   * turns out to need no work. Recipes are composed exactly as with `review`;
   * nothing can be rendered or reviewed from it.
   */
  reviewEvidence?: ReviewDescriptor
  credentials?: ResolvedCredentials; registry?: ProviderRegistry; signal?: AbortSignal
  /** Optional per-page selection of the credentials that page's runtime model
   * uses. Every capture of the page (planning, currentness, execution)
   * composes its recipe from this selection. Absent, `credentials` applies
   * to every page. */
  credentialsForPage?: (pageId: string) => ResolvedCredentials | undefined
  cacheDir?: string
  consent?: StoryboardConsent
  imageWitnesses?: ReturnType<typeof createStoryboardImageWitnesses>
  requireReferencedImages?: boolean
  bookDesign?: StoryboardBookDesign
  assertPageAdmission?: (pageId: string) => void
  /** Internal common-session handoff. The common operation owns these sources
   * and their terminal release; this policy only projects recipes from them. */
  operationInputs?: {
    admission: StoryboardAdmission
    readHeldInputs(pageId: string): ReturnType<typeof captureReflowableStoryboardInputs>
    fixedStorage(actual: Storage): Storage
    fixedReferenceWidth?(): number
  }
}

/** One admitted operation. The producer owns protection/consent and calls accept
 * inside its guarded transaction. This adapter adds only recipes and cache policy.
 *
 * It is created before admission and bound to the producer's one
 * `{ snapshot, captured }` pair: by the producer's planning callbacks during
 * admission and, always, by the caller once the factory has returned. From
 * then on recipes, renders, retries, answers, review and acceptance use that
 * pair's capture and this operation's review handle; no prompt, template,
 * style guide or web-assets file is read again.
 *
 * A page's inputs are captured once. A page that needs work keeps them for
 * its render; a page found current keeps only its recipe and the digests of
 * the image bytes that were read. */
function createStoryboardGenerationRunInternal(options: StoryboardGenerationRunOptions, execution: boolean) {
  options = { ...options, consent: options.consent && structuredClone(options.consent) }
  const { storage, label, booksDir } = options
  let disposed = false
  let fixedInputs: ReturnType<typeof createStoryboardFixedInputs> | undefined
  let bound: { admission: StoryboardAdmission; snapshot: StoryboardProtectionSnapshot; requests?: readonly StoryboardRenderRequest[]
    dependencies: StoryboardGenerationDependencies; fixed: boolean } | undefined
  const requireBound = () => {
    if (disposed) throw new StoryboardGenerationBindingError("The Storyboard generation run has been disposed.")
    if (!bound) throw new StoryboardGenerationBindingError("The Storyboard generation run is not bound to an admission.")
    return bound
  }
  const createSession = (fresh: boolean) => createAcceptedCacheSession({ policy: fresh ? "fresh" : "ordinary",
    cacheDir: options.cacheDir ?? path.join(path.resolve(booksDir), label, ".cache"), accepted: { read: key => readAcceptedLLMCache(storage, key) } })
  const capture = (pageId: string, sectionIds?: readonly string[]) => {
    const { admission, snapshot, requests, dependencies, fixed } = requireBound()
    const request = requests?.find(request => request.pageId === pageId)
    const instructedSectionIds = request?.origin.scope === "section" &&
      (request.origin.kind === "section-rerender" || request.origin.kind === "activity-regenerate") &&
      [request.origin.automaticInstruction, request.origin.userInstruction].some(text => text?.trim()) ? request.sectionIds : undefined
    const evidence = StoryboardGenerationEvidence.safeParse(readStoryboardGenerationEvidence(storage, pageId, storage.getSelectedNodeVersion("web-rendering", pageId) ?? undefined))
    const freshReviewPrompts = new Map(evidence.success ? evidence.data.freshSections.flatMap(owner => owner.freshReviewPrompt ? [[owner.sectionId, owner.freshReviewPrompt.name] as const] : []) : [])
    return fixed
      ? { kind: "fixed" as const, uncertifiedSectionIds: [] as string[], ...captureFixedStoryboardGeneration(options.operationInputs?.fixedStorage(storage) ?? fixedInputs!.storage(storage), label, pageId, snapshot.pages.map(page => page.pageId), options.imageWitnesses?.forPage(pageId), options.operationInputs?.fixedReferenceWidth ?? fixedInputs?.referenceWidth) }
      : { kind: "reflowable" as const, ...captureReflowableStoryboardGeneration({ storage, label, pageId, dependencies, sectionIds,
        credentials: options.credentialsForPage ? options.credentialsForPage(pageId) : options.credentials,
        registry: options.registry, freshReviewPrompts, instructedSectionIds,
        heldInputs: options.operationInputs?.readHeldInputs(pageId),
        preparedInput: preparedStoryboardPageInput(admission, pageId), imageWitness: options.imageWitnesses?.forPage(pageId),
        requireReferencedImages: options.requireReferencedImages, design: options.bookDesign?.snapshot,
        pendingDesignAccess: options.bookDesign?.pendingAccess }) }
  }
  const initialize = (pageId: string) => {
    options.signal?.throwIfAborted()
    const request = requireBound().requests?.find(request => request.pageId === pageId)
    let sectionIds: readonly string[] | undefined
    let captured: ReturnType<typeof capture>
    try { captured = capture(pageId) }
    catch (error) {
      // A section trial need not resolve an unrelated neighbor's missing prompt
      // or resources. Its bounded receipt cannot certify that neighbor current.
      if (error instanceof StoryboardGenerationBindingError || request?.origin.scope !== "section" ||
        options.requireReferencedImages && error instanceof SectioningSafetyError && error.code === "STORYBOARD_PAGE_INPUT_MISSING") throw error
      sectionIds = request.sectionIds
      captured = capture(pageId, sectionIds)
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
    const session = createSession(!!freshSectionId)
    // The recipe and its certification are fixed here, with the first capture.
    return { captured: captured as ReturnType<typeof capture> | undefined, recipe: captured.recipe, imageWitness: captured.imageWitness,
      uncertifiedSectionIds: captured.uncertifiedSectionIds as readonly string[], sectionIds, request, freshSectionId, session,
      rendering: parsed.success ? parsed.data : undefined, renderingVersion: row?.version, evidence }
  }
  /** Pages with work: their one capture, kept from planning through render. */
  const pages = new Map<string, ReturnType<typeof initialize>>()
  /** Pages found current: the first capture's recipe and byte digests only. */
  const current = new Map<string, { recipe: StoryboardGenerationRecipe; uncertifiedSectionIds: readonly string[]
    imageWitness: StoryboardImageWitness; renderingVersion: number }>()
  /** One reuse decision per page and binding. */
  const decisions = new Map<string, boolean | readonly string[]>()

  /**
   * Bind this run to the producer's admission pair. The first call fixes the
   * pair and builds the operation's engines from its capture; a later call is
   * accepted only for the identical pair. Requests are bound with the pair,
   * or once afterwards while no page has been captured.
   */
  const bind = (admission: StoryboardAdmission, requests?: readonly StoryboardRenderRequest[]): void => {
    if (disposed) throw new StoryboardGenerationBindingError("The Storyboard generation run has been disposed.")
    if (!admission?.snapshot || admission.captured?.kind !== "storyboard-captured-inputs") {
      throw new StoryboardGenerationBindingError("A Storyboard generation run binds to the producer's admission pair.")
    }
    if (options.operationInputs && options.operationInputs.admission !== admission) {
      throw new StoryboardGenerationBindingError("Held inputs belong to a different admission.")
    }
    if (bound) {
      if (bound.admission !== admission) {
        throw new StoryboardGenerationBindingError("The Storyboard generation run is already bound to a different admission.")
      }
      if (requests === undefined) return
      if (bound.requests === undefined) {
        if (pages.size || current.size || decisions.size) throw new StoryboardGenerationBindingError("Rendering requests must be bound before any page is captured.")
        bound.requests = structuredClone(requests)
      } else if (canonicalJson(bound.requests) !== canonicalJson(requests)) {
        throw new StoryboardGenerationBindingError("The Storyboard generation run is already bound to different rendering requests.")
      }
      return
    }
    if (options.review && options.reviewEvidence) throw new StoryboardGenerationBindingError("Pass prepared review resources or review evidence, not both.")
    if (options.review) {
      const { descriptor, resources } = options.review
      if (!descriptor?.complete || descriptor.digest === null || !resources) throw new StoryboardGenerationBindingError("Prepared review resources are incomplete.")
      // Throws unless the handle still holds its complete capture.
      resources.assertFrozen()
    }
    const review = options.review ?? (options.reviewEvidence ? { descriptor: options.reviewEvidence } : undefined)
    bound = { admission, snapshot: admission.snapshot, requests: requests && structuredClone(requests),
      dependencies: createStoryboardGenerationDependencies(admission.captured, review), fixed: isFixedLayoutBook(admission.captured.config) }
    if (bound.fixed && !options.operationInputs) fixedInputs = createStoryboardFixedInputs(storage, admission.snapshot.pages.map(page => page.pageId))
  }
  const prepare = (pageId: string) => {
    requireBound()
    options.signal?.throwIfAborted()
    // One execution boundary for initial work, preflight, retries and resume.
    // Failed async preparation must never initialize an executable recipe.
    options.assertPageAdmission?.(pageId)
    let prepared = pages.get(pageId)
    if (!prepared && current.has(pageId)) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Current-page inputs have been released. Start a new operation.")
    if (!prepared) { prepared = initialize(pageId); pages.set(pageId, prepared) }
    if (!prepared.captured) {
      // Released payloads cannot be reconstructed from later live inputs under
      // this operation's recipe. A new render needs a fresh admitted operation.
      throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Generation inputs have been released. Start a new operation.")
    }
    return { ...prepared, captured: prepared.captured }
  }
  return {
    bind,
    prepare,
    fixedStorage(actual: Storage): Storage {
      const { fixed } = requireBound()
      if (fixed && options.operationInputs) return options.operationInputs.fixedStorage(actual)
      if (!fixedInputs) throw new StoryboardGenerationBindingError("The admitted operation is not fixed layout.")
      return fixedInputs.storage(actual)
    },
    /** The operation's closed dependencies, built from the bound capture.
     * Build every render, retry and review of this operation from these
     * engines and this handle. */
    get dependencies(): StoryboardGenerationDependencies { return requireBound().dependencies },
    /** Proof for an ordinary run's diagnostic acknowledgement of a page this
     * operation admitted but does not rewrite. `recheck` is the producer
     * publication's own (`publication.recheck`): live source, owner, output
     * and configuration guards against the admitted capture. This adds the
     * physical image bytes and the accepted evidence, both against the recipe
     * fixed at the first capture, which is not rebuilt. The caller owns the
     * book writer and performs this check and the diagnostic write in one
     * synchronous transaction. It grants no write authority. */
    verifyCurrent(pageId: string, recheck: (pageIds: readonly string[]) => StoryboardProtectionSnapshot): boolean {
      const { snapshot, requests } = requireBound()
      options.signal?.throwIfAborted()
      const admitted = snapshot.pages.find(page => page.pageId === pageId)
      const request = requests?.find(request => request.pageId === pageId)
      if (snapshot.layoutSwitch || !admitted?.exists || admitted.classification !== "ai" ||
        options.consent?.pages.some(page => page.pageId === pageId) ||
        (requests && !request) || request?.consent?.pages.some(page => page.pageId === pageId) ||
        (request && (request.origin.kind !== "stage" || request.origin.scope !== "page" ||
          request.origin.userInstruction?.trim() || request.origin.automaticInstruction?.trim()))) return false
      const first = current.get(pageId)
      if (!first) return false
      try {
        const live = recheck([pageId])
        const page = live.pages.find(page => page.pageId === pageId)
        if (live.layoutSwitch || live.inputReceipt !== snapshot.inputReceipt ||
          !page?.exists || page.classification !== "ai" || page.receipt !== admitted.receipt) return false
        // Image bytes can change without a node version.
        assertStoryboardImageWitness(storage, first.imageWitness)
        const row = storage.getLatestNodeData("web-rendering", pageId)
        if (!row || row.version !== page.renderingVersion || row.version !== first.renderingVersion) return false
        const result = inspectStoryboardGeneration({ recipe: first.recipe, rendering: row.data, uncertifiedSectionIds: first.uncertifiedSectionIds,
          renderingVersion: row.version, evidence: readStoryboardGenerationEvidence(storage, pageId, row.version) })
        options.signal?.throwIfAborted()
        return result.current
      } catch (error) {
        options.signal?.throwIfAborted()
        if (error instanceof StoryboardGenerationBindingError) throw error
        return false
      }
    },
    /** The producer planner's reuse predicate, for effective AI pages. It
     * receives the producer's own admission pair and binds to it first. */
    eligibleAi(page: StoryboardPageProtection, admission: StoryboardAdmission): boolean | readonly string[] {
      // Outside the catch: a binding or resource failure is not "unknown
      // freshness", and must stop the operation before any provider work.
      bind(admission)
      const decided = decisions.get(page.pageId)
      if (decided !== undefined) return decided
      const retained = pages.get(page.pageId)
      let prepared = retained
      let decision: boolean | readonly string[] = true
      try {
        // An operation's recipe is fixed at its first capture: freshness and
        // owners come from that one recipe.
        prepared ??= initialize(page.pageId)
        const inspection = inspectStoryboardGeneration(prepared)
        if (inspection.current) {
          if (execution) console.info(`[storyboard] ${label}/${page.pageId}: reused current accepted output; no render, answer or review work`)
          decision = false
          if (prepared.renderingVersion !== undefined) current.set(page.pageId, { recipe: prepared.recipe,
            uncertifiedSectionIds: prepared.uncertifiedSectionIds, imageWitness: prepared.imageWitness, renderingVersion: prepared.renderingVersion })
        } else {
          const remaining = prepared.recipe.owners.filter(owner => !inspection.retainedSectionIds.includes(owner.sectionId)).map(owner => owner.sectionId)
          const liveOwners = new Set(prepared.recipe.owners.map(owner => owner.sectionId))
          const sameOwners = prepared.rendering?.sections.length === liveOwners.size &&
            prepared.rendering.sections.every(section => section.sectionId && liveOwners.has(section.sectionId))
          // A prune/delete/split must reconcile the complete page's membership.
          // The reuse renderer still keeps A, but a section-only publisher cannot
          // remove a retired sibling that is no longer an eligible source owner.
          decision = sameOwners && inspection.retainedSectionIds.length && remaining.length ? remaining : true
        }
      } catch (error) {
        if (error instanceof StoryboardGenerationBindingError) throw error
        options.signal?.throwIfAborted()
        decision = true // Known AI without usable inputs/evidence cannot claim currentness.
      } finally {
        if (prepared && !retained) {
          // An operation keeps the inputs of a page it will render, so the
          // render uses the bytes its recipe was built from. Planning, and a
          // page with no work, keep no decoded input.
          if (execution && decision !== false) pages.set(page.pageId, prepared)
          else prepared.session.discard()
        }
      }
      decisions.set(page.pageId, decision)
      return decision
    },
    accept(actualStorage: Storage, accepted: StoryboardPublicationAcceptance) {
      requireBound()
      options.signal?.throwIfAborted()
      const prepared = pages.get(accepted.pageId)
      if (!prepared) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Generation inputs were not captured before rendering.")
      // Publication checks live source/owner/output guards. Physical image
      // bytes need their own witness: checking them must not rebuild a recipe
      // or redefine which resource bytes the rendered result used.
      assertStoryboardImageWitness(actualStorage, prepared.imageWitness)
      const actual = actualStorage.getLatestNodeData("web-rendering", accepted.pageId)
      if (actual?.version !== accepted.renderingVersion) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Accepted output version changed.")
      const rendering = WebRenderingOutput.parse(actual.data)
      const evidence = acceptStoryboardGeneration({ recipe: prepared.recipe, rendering, renderingVersion: actual.version,
        freshSectionId: prepared.request?.origin.userInstruction?.trim() ? undefined : prepared.freshSectionId,
        partial: prepared.request?.origin.scope === "section", uncertifiedSectionIds: prepared.uncertifiedSectionIds,
        previous: prepared.rendering && prepared.renderingVersion ? { rendering: prepared.rendering, renderingVersion: prepared.renderingVersion, evidence: prepared.evidence } : undefined })
      if (prepared.session.used()) evidence.operationId = prepared.session.cache.operationId
      writeStoryboardGenerationAcceptance(actualStorage, evidence, prepared.session.snapshot(),
        actual.version === prepared.renderingVersion ? acceptedCacheSignature(prepared.evidence) : null)
    },
    /** Drop a page's attempt session. Its original producer-held inputs stay
     * available for Skip/Resume and transaction rollback until operation-wide disposal. */
    discard(pageId?: string) {
      for (const [id, prepared] of pages) if (pageId === undefined || id === pageId) {
        prepared.session.discard()
        if (pageId === undefined) pages.delete(id)
        else prepared.session = createSession(!!prepared.freshSectionId)
      }
      if (pageId === undefined) {
        disposed = true
        fixedInputs?.dispose()
        if (bound && !options.operationInputs) for (const page of bound.snapshot.pages) releasePreparedStoryboardPageInput(bound.admission, page.pageId)
        current.clear(); decisions.clear()
      } else decisions.delete(pageId)
    },
  }
}

/**
 * Create the run for one operation, before admission. Pass `eligibleAi` (and,
 * where requests are derived from the admission, a `requests` callback that
 * calls `bind`) to `createStoryboardPublication`, then call
 * `bind(publication.admission, requests)` once the factory has returned: the
 * producer's callbacks do not run for a manual-only window or an array of
 * requests. Every other method throws until the run is bound.
 */
export function createStoryboardGenerationRun(options: StoryboardGenerationRunOptions) {
  return createStoryboardGenerationRunInternal(options, true)
}

export type StoryboardGenerationRun = ReturnType<typeof createStoryboardGenerationRun>

/** Existing dialog/count surface and execution use the same effective-origin
 * planner and recipe predicate. Missing provider/resource configuration means
 * unknown freshness for AI, never replacement authority over protected work.
 *
 * Synchronous and read-only. `observation` is a fresh
 * `observeStoryboardProtection` pair for the saved configuration or a
 * prospective one; `review` is evidence only. Nothing is compiled, staged or
 * retained, and the result is an observation, never permission. */
export function readStoryboardGenerationPlan(options: {
  storage: Storage; label: string; booksDir: string; configPath?: string
  observation: StoryboardAdmission
  review?: ReviewDescriptor
  /** The caller intends screenshot review, but may lack observation evidence.
   * Omitted for deliberate no-review consumers such as the CLI. */
  reviewEvidenceRequired?: boolean
  credentials?: ResolvedCredentials; registry?: ProviderRegistry; signal?: AbortSignal
  credentialsForPage?: (pageId: string) => ResolvedCredentials | undefined
  cacheDir?: string; consent?: StoryboardConsent
  bookDesign?: StoryboardBookDesign
}) {
  const { observation } = options
  const { snapshot } = observation
  const bookDesign = options.bookDesign ?? observeStoryboardBookDesign({ storage: options.storage, label: options.label,
    booksDir: options.booksDir, captured: observation.captured })
  const generation = createStoryboardGenerationRunInternal({ storage: options.storage, label: options.label, booksDir: options.booksDir,
    configPath: options.configPath, reviewEvidence: options.review, credentials: options.credentials,
    credentialsForPage: options.credentialsForPage, registry: options.registry,
    signal: options.signal, cacheDir: options.cacheDir, consent: options.consent, bookDesign }, false)
  generation.bind(observation)
  try {
    const eligibleAi = (page: StoryboardPageProtection) => {
      options.signal?.throwIfAborted()
      return options.reviewEvidenceRequired && !options.review ? true : generation.eligibleAi(page, observation)
    }
    // The producer's projection, narrowed by the same reuse predicate, so the
    // dialog's counts and checkbox deltas are the work a run would do.
    const workProjection = projectStoryboardWork(snapshot, eligibleAi)
    const plan = options.consent ? planStoryboardWork(snapshot, options.consent, eligibleAi) : workProjection
    return { snapshot: { ...snapshot, workCount: plan.workCount, workPageIds: plan.work.map(page => page.pageId), workProjection }, plan, workProjection, observation }
  } finally { generation.discard() }
}
