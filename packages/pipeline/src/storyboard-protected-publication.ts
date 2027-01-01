import path from "node:path"
import { deriveAdmittedPromptInput, deriveEvaluatedPromptInput, derivePromptPhaseInput, isCapturedPromptContexts, PromptInputRequestError } from "@adt/llm"
import { PageSectioningOutput, WebRenderingOutput, type StoryboardConsent, type StoryboardRenderRequest, type StoryboardPublicationAcceptance, type StoryboardPageProtection, type StoryboardProtectionSnapshot } from "@adt/types"
import { canonicalJson } from "@adt/types/fingerprint"
import { admitStoryboardInputs, recheckAdmittedStoryboardProtection, selectStoryboardPages, assertStoryboardRenderRequest, type StoryboardAdmission } from "./storyboard-admission.js"
import { stampStoryboardRendering, storyboardContentEqual, planStoryboardWork } from "./storyboard-preservation.js"
import { renderedSectionId, withLegacyRenderingOwnership } from "./render-sectioning.js"
import {
  recoverSectioningTransition, assertExtractionReadable, resolveBookPaths,
  configHash, type Storage,
} from "@adt/storage"
import { captureStoryboardSource, publishStoryboardSource } from "./storyboard-source-state.js"
import { withSourceGenerationTracking } from "./source-generation-state.js"
import { storyboardConfigInputs } from "./generation-config.js"
import { loadBookConfig } from "./config.js"
import { isFixedLayoutBook } from "./fixed-layout-rendering.js"
import { FIXED_LAYOUT_SECTIONING_NODE, hasFixedLayoutSectioning, publishedPageLayouts } from "./render-sectioning.js"
import { activeSectioningPages } from "./sectioning-window.js"
import { buildRenderStrategyResolver, resolveRenderStrategyIdentity } from "./web-rendering.js"
import { resolveVisualReviewModelId } from "./visual-review.js"
import type { StoryboardSettledPhase } from "./storyboard-prompt-phases.js"
import { storyboardSectionOutputSignature } from "./storyboard-generation.js"
import { SectioningSafetyError } from "./sectioning-errors.js"
import type { StoryboardInputSources } from "./storyboard-captured-inputs.js"
import { prepareStoryboardOperationEvidence, preparedStoryboardContextSections, preparedStoryboardOperationRequests, validatePreparedStoryboardOperation, assertPreparedStoryboardPage, type StoryboardInternalTransitions } from "./storyboard-context-preparation.js"

type StoryboardPromptPhases = NonNullable<NonNullable<WebRenderingOutput["sections"][number]["promptInputs"]>["phases"]>
const pageDiagnostic = (pageIds: readonly string[]) => `${pageIds.slice(0, 20).join(", ")}; total=${pageIds.length}`
const incompletePublication = (pageIds: readonly string[]) => new SectioningSafetyError(
  "STORYBOARD_PUBLICATION_INCOMPLETE", `${pageDiagnostic(pageIds)}; A layout switch requires every active page to finish. Previous output is retained.`,
)

/**
 * Protected publication prerequisite. Existing application callers retain the
 * legacy publisher until their complete admission/lifetime wiring is installed.
 * This module is intentionally absent from the package barrel.
 *
 * Admit one Storyboard operation, then buffer each page until its HTML/tree
 * pair is ready. Only a real layout switch buffers the full active window;
 * ordinary publication is incremental.
 *
 * Admission is always fresh. This function reads the prompt, template and
 * style guide bytes itself, once, and returns them as `captured`. A caller
 * cannot hand in a capture taken earlier, so consent is always compared with
 * receipts made from the files as they are when the operation starts. From
 * then on the operation keeps those bytes: rendering, retries, review and
 * publication use `captured` and never compare it with the disk again.
 */
type StoryboardPublicationOptions = {
  /** The caller's explicit prompt/template and effective guide-content sources. */
  promptsDir: StoryboardInputSources
  consent?: StoryboardConsent
  /**
   * Targeted rendering requests. A function receives this admission's own
   * snapshot, for a caller that derives its requests from current receipts
   * (the page re-render worker): they are then built from the same single
   * capture that admits and renders them. Its errors propagate unchanged.
   */
  requests?: readonly StoryboardRenderRequest[] | ((admission: StoryboardAdmission) => readonly StoryboardRenderRequest[])
  eligibleAi?: (page: StoryboardPageProtection, admission: StoryboardAdmission) => boolean | readonly string[]
  /** Runs inside the guarded publication transaction, after the selected output
   * version is known. Persist typed evidence here; post-commit cache delivery
   * needs the consumer's own durable acceptance/recovery journal. */
  accept?: (storage: Storage, accepted: StoryboardPublicationAcceptance) => undefined
  requiresOutputVersion?: (pageId: string) => boolean
}

const operationAdmissions = new WeakMap<StoryboardAdmission, { storage: Storage; label: string; bookDir: string; configPath: string | undefined; sources: StoryboardPublicationOptions["promptsDir"] }>()

type PreparedStoryboardPublicationOptions = Omit<StoryboardPublicationOptions, "requests"> & {
  requests?: readonly StoryboardRenderRequest[] | ((snapshot: StoryboardProtectionSnapshot, transitions: StoryboardInternalTransitions) => readonly StoryboardRenderRequest[])
  mode?: "stage" | "targeted" | "cli"
  signal?: AbortSignal
  /** Only image bytes are delegated; protected metadata always comes from
   * the operation's original storage. Scope evidence stays per page. */
  pageInputStorage?: (pageId: string) => Pick<Storage, "getImageBase64" | "getPageImageBase64">
  /** Always called once after the last await and producer validation, before
   * eligibility. Consumers validate review resources and bind this exact pair.
   * Undefined-return typing rejects async functions; runtime also checks. */
  onPrepared?: (admission: StoryboardAdmission, requests: readonly StoryboardRenderRequest[] | undefined) => undefined
  /** Operation-internal: the late phases of the page's settled publishing
   * attempt (throws when it is not settled), or undefined without phases. */
  settledPhases?: (pageId: string) => readonly StoryboardSettledPhase[] | undefined
}

export async function prepareStoryboardPublication(
  storage: Storage, label: string, booksRoot: string, configPath: string | undefined,
  options: PreparedStoryboardPublicationOptions,
) {
  options = { ...options, consent: options.consent && structuredClone(options.consent),
    requests: Array.isArray(options.requests) ? structuredClone(options.requests) : options.requests }
  const { bookDir } = resolveBookPaths(label, booksRoot)
  recoverSectioningTransition(bookDir)
  assertExtractionReadable(bookDir)
  const admission = await prepareStoryboardOperationEvidence(storage, label, booksRoot, configPath, options.promptsDir, {
    requests: options.requests, consent: options.consent, mode: options.mode ?? "stage", signal: options.signal,
    pageInputStorage: options.pageInputStorage,
  })
  options.signal?.throwIfAborted()
  validatePreparedStoryboardOperation(admission)
  const requests = preparedStoryboardOperationRequests(admission)
  const callbackResult: unknown = options.onPrepared?.(admission, requests)
  if (callbackResult !== undefined) {
    // Observe rejection without awaiting an invalid async callback. Neither
    // eligibility nor providers may proceed under its unfinished validation.
    if (callbackResult && typeof (callbackResult as { then?: unknown }).then === "function") {
      void Promise.resolve(callbackResult).catch(() => undefined)
    }
    throw new TypeError("Storyboard final admission callback must be synchronous and return undefined")
  }
  operationAdmissions.set(admission, { storage, label, bookDir, configPath, sources: options.promptsDir })
  return createAdmittedStoryboardPublication(storage, label, booksRoot, configPath, { ...options, requests }, admission,
    pageId => assertPreparedStoryboardPage(admission, pageId), options.mode ?? "stage", options.settledPhases)
}

export function createProtectedStoryboardPublication(storage: Storage, label: string, booksRoot: string, configPath: string | undefined, options: StoryboardPublicationOptions) {
  const { bookDir } = resolveBookPaths(label, booksRoot)
  recoverSectioningTransition(bookDir)
  assertExtractionReadable(bookDir)
  const config = loadBookConfig(label, booksRoot, configPath)
  // The one read of prompt, template and style guide bytes for this operation,
  // and the snapshot whose receipts are made from exactly those bytes.
  const admission = admitStoryboardInputs(storage, label, booksRoot, configPath, options.promptsDir, config)
  operationAdmissions.set(admission, { storage, label, bookDir, configPath, sources: options.promptsDir })
  return createAdmittedStoryboardPublication(storage, label, booksRoot, configPath, options, admission)
}

/** Only operation-owned factories in this module can bind an admission.
 * A public caller never supplies an earlier capture or observation. */
function createAdmittedStoryboardPublication(
  storage: Storage, label: string, booksRoot: string, configPath: string | undefined,
  options: StoryboardPublicationOptions, admission: StoryboardAdmission,
  assertPrepared?: (pageId: string) => void,
  /** The prepared operation's admitted mode. Without an explicit request
   * origin, only an operation prepared for the API Storyboard stage ("stage"),
   * a targeted ("targeted") default page request or the CLI ("cli") records
   * the sections it generated; the unprepared factory records none. */
  mode?: PreparedStoryboardPublicationOptions["mode"],
  settledPhases?: PreparedStoryboardPublicationOptions["settledPhases"],
) {
  const owner = operationAdmissions.get(admission)
  operationAdmissions.delete(admission)
  const { bookDir } = resolveBookPaths(label, booksRoot)
  if (!owner || owner.storage !== storage || owner.label !== label || owner.bookDir !== bookDir || owner.configPath !== configPath || owner.sources !== options.promptsDir) {
    throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "The rendering operation must be admitted again.")
  }
  const config = admission.captured.config
  const { snapshot, captured } = admission
  const supplied = typeof options.requests === "function" ? options.requests(admission) : options.requests
  const requests = supplied ? structuredClone(supplied) : undefined
  if (requests && new Set(requests.map(r => r.pageId)).size !== requests.length) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Duplicate rendering scope.")
  for (const request of requests ?? []) assertStoryboardRenderRequest(storage, snapshot, request)
  const requestedWork = requests?.map(r => ({ pageId: r.pageId, ...(r.origin.scope === "section" ? { sectionIds: r.sectionIds } : {}) }))
  const ordinaryRequests = new Set(requests?.filter(request => request.origin.kind === "stage" && request.origin.scope === "page" && !snapshot.layoutSwitch &&
    !request.consent?.pages.some(page => page.pageId === request.pageId) &&
    !options.consent?.pages.some(page => page.pageId === request.pageId)).map(request => request.pageId))
  const ordinaryPlan = planStoryboardWork(snapshot, options.consent, page => {
    if (requests && !ordinaryRequests.has(page.pageId)) return false
    if (!options.eligibleAi) return true
    const value: unknown = options.eligibleAi(page, admission)
    if (typeof value === "boolean" || Array.isArray(value) && value.every(id => typeof id === "string")) return value as boolean | readonly string[]
    if (value && typeof (value as { then?: unknown }).then === "function") void Promise.resolve(value).catch(() => undefined)
    throw new TypeError("Storyboard eligibility callback must synchronously return a boolean or string array")
  })
  const plan = requests ? { work: requests.flatMap((request, index) =>
    ordinaryRequests.has(request.pageId) ? ordinaryPlan.work.filter(page => page.pageId === request.pageId) : [requestedWork![index]]) } : ordinaryPlan
  if (!requests) selectStoryboardPages(snapshot, options.consent)
  const admitted = new Set((requestedWork ?? planStoryboardWork(snapshot, options.consent).work).map(p => p.pageId))
  const workIds = new Set(plan.work.map(p => p.pageId))
  const admittedPages = activeSectioningPages(storage, config, bookDir).filter(p => admitted.has(p.pageId))
  const pages = admittedPages.filter(p => workIds.has(p.pageId))
  // Also covers targeted rendering and the fresh CLI DAG. Publication retains
  // its transactional witness validation if damage occurs after admission.
  if (pages.length) storage.assertHistoryEvidence?.()
  const fixed = isFixedLayoutBook(config)
  const layoutSwitch = snapshot.layoutSwitch || pages.some(({ pageId }) => {
    try {
      return [...publishedPageLayouts(storage, pageId)].some(layout => (layout === "fixed") !== fixed)
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      // Unreadable output is not usable evidence of a prior layout. Publication
      // still compares exact selected versions before replacing this page.
      return false
    }
  })
  // A request subset never defines switch completeness. Only a server-proven
  // no-content legacy blank may stay outside the complete window's writes.
  const requiredWindowIds = snapshot.pages.filter(page => page.legacyBlank !== "no-content").map(page => page.pageId)
  const sharedInputs = () => {
    const currentConfig = loadBookConfig(label, booksRoot, configPath)
    return configHash(JSON.stringify({ config: storyboardConfigInputs(currentConfig), pages: activeSectioningPages(storage, currentConfig, bookDir) }))
  }
  const pageInputs = (pageId: string) => configHash(JSON.stringify([
    storage.getSelectedNodeVersion("page-sectioning", pageId),
    storage.getSelectedNodeVersion("positioned-text", pageId),
    storage.getSelectedNodeVersion("image-filtering", pageId), storage.getPageImages(pageId),
  ]))
  const capturedShared = sharedInputs()
  const guardedIds = layoutSwitch ? snapshot.pages.map(page => page.pageId) : admittedPages.map(page => page.pageId)
  const capturedPages = new Map(guardedIds.map(id => [id, pageInputs(id)]))
  const outputVersion = (pageId: string) => configHash(JSON.stringify([
    storage.getSelectedNodeVersion("web-rendering", pageId),
    storage.getSelectedNodeVersion(FIXED_LAYOUT_SECTIONING_NODE, pageId),
  ]))
  const outputs = new Map(guardedIds.map(id => [id, outputVersion(id)]))
  const pending = new Map<string, Map<string, unknown>>()
  const published = new Set<string>()
  const refreshedOwners = new Map<string, readonly string[]>()
  const staged: Storage = {
    ...storage,
    getPages: () => pages,
    putNodeData(node, itemId, data) {
      assertPrepared?.(itemId)
      if (!workIds.has(itemId) || !["web-rendering", FIXED_LAYOUT_SECTIONING_NODE].includes(node)) {
        throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Invalid Storyboard publication scope.")
      }
      const writes = pending.get(itemId) ?? new Map<string, unknown>()
      writes.set(node, structuredClone(data))
      pending.set(itemId, writes)
      return (storage.getSelectedNodeVersion(node, itemId) ?? 0) + 1
    },
    getLatestNodeData(node, itemId) {
      const writes = pending.get(itemId)
      return writes?.has(node) ? { version: 0, data: writes.get(node) } : storage.getLatestNodeData(node, itemId)
    },
  }
  // A same-run resume is still the original admission, never a fresh grant.
  // Recheck it before retrying provider work as well as inside publication.
  function assertPageAdmission(pageIds: readonly string[]) {
    if (pageIds.some(id => !admitted.has(id))) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Invalid Storyboard publication scope.")
    for (const pageId of pageIds) assertPrepared?.(pageId)
    assertUnchanged(pageIds)
  }
  function assertUnchanged(pageIds: readonly string[]) {
    const changed = sharedInputs() !== capturedShared ? pageIds : pageIds.filter((id) =>
      pageInputs(id) !== capturedPages.get(id) || outputVersion(id) !== outputs.get(id))
    if (changed.length) {
      throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", `${pageDiagnostic(changed)}; Storyboard inputs changed during rendering. Retry using the current saved content.`)
    }
    // Live: configuration, window, fonts, shared nodes, page source, owners,
    // layout and output versions. Frozen: the admitted capture's bytes.
    const current = recheckAdmittedStoryboardProtection(storage, label, booksRoot, configPath, pageIds, captured)
    if (current.inputReceipt !== snapshot.inputReceipt || current.pages.some(page => page.receipt !== snapshot.pages.find(p => p.pageId === page.pageId)?.receipt)) {
      throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Saved content or replacement permission changed during rendering.")
    }
    return current
  }
  function requiresOutputVersion(pageId: string): boolean {
    if (!options.requiresOutputVersion) return false
    const value: unknown = options.requiresOutputVersion(pageId)
    if (typeof value === "boolean") return value
    if (value && typeof (value as { then?: unknown }).then === "function") void Promise.resolve(value).catch(() => undefined)
    throw new TypeError("Storyboard version callback must synchronously return a boolean")
  }
  /**
   * SPEC-0011 AC-12: the prompt input records of each section an explicit
   * section or page re-render, an activity regeneration, a missing-section
   * fill, an automatic section request or a merge continuation rendered, or
   * that an API Storyboard stage operation, a targeted default page request or
   * a CLI Storyboard run generated in this attempt, attached after the stamp
   * has dropped every other record. `render` is the initial phase, derived
   * from the admitted static capture alone (no read), for a named LLM or
   * activity strategy. When the admission holds a context capture (a prompt
   * reaches a render-time include), `render` is instead the evaluated record of
   * the evaluation the operation prepared for this section (its page's prepared
   * scope, this section's own context digest; nothing is rebuilt here). A
   * section without such an evaluation (a static strategy inside that capture)
   * gets the capture's static record when the producer verifies its request
   * was admitted without a render-time include; otherwise it keeps no record.
   * `phases` holds each late phase (activity answer, visual review) the settled
   * publishing attempt was granted: the record of the evidence it consumed
   * exactly once, or an explicit unrecorded state. A single prompts root keeps
   * no record and renders as before. Only the producer's refusal is a missing
   * record; any other derivation fault fails the publication closed. The
   * closure digest and revisions identify inputs, not consent, freshness or
   * provider execution.
   */
  function withAdmittedPromptInputs(pageId: string, sectionIds: readonly string[], rendering: WebRenderingOutput): WebRenderingOutput {
    const promptsRoot = options.promptsDir.promptsDir
    if (!promptsRoot) return rendering
    const prompts = captured.prompts
    // The evaluations this operation prepared for the page, keyed by section.
    const evaluations = isCapturedPromptContexts(prompts)
      ? new Map(preparedStoryboardContextSections(admission).find(scope => scope.request.pageId === pageId)?.evaluations.map(evaluation => [evaluation.sectionId, evaluation]) ?? [])
      : undefined
    const source = PageSectioningOutput.safeParse(storage.getLatestNodeData("page-sectioning", pageId)?.data)
    if (!source.success) return rendering
    const resolve = buildRenderStrategyResolver(config)
    const roots = { book: path.join(bookDir, "prompts"), prompts: promptsRoot }
    const settled = settledPhases?.(pageId)
    const refused = <T>(derive: () => T): T | null => {
      try { return derive() } catch (error) { if (error instanceof PromptInputRequestError) return null; throw error }
    }
    return { ...rendering, sections: rendering.sections.map(entry => {
      const id = renderedSectionId(entry)
      const sectionType = id && sectionIds.includes(id) ? source.data.sections.find(section => section.sectionId === id)?.sectionType : undefined
      if (!id || !sectionType) return entry
      const identity = resolveRenderStrategyIdentity(config, sectionType)
      const render = resolve(sectionType)
      if (!identity || render.renderType !== "llm" && render.renderType !== "activity") return entry
      const model = { effective: render.modelId, source: identity.modelSource }
      let record: NonNullable<WebRenderingOutput["sections"][number]["promptInputs"]>["render"] | null
      if (isCapturedPromptContexts(prompts)) {
        const evaluation = evaluations?.get(id)
        // A section with a prepared evaluation records that evaluation only;
        // its refusal is final (no static fallback, no digest invented). A
        // section without one is a static request of the same capture only if
        // the producer positively verifies it was admitted without a
        // render-time include; a dynamic request is refused and stays unrecorded.
        record = evaluation ? refused(() => deriveEvaluatedPromptInput(prompts, { name: render.promptName, task: identity.task, model, roots,
          contextDigest: evaluation.contextDigest }))
          : refused(() => deriveAdmittedPromptInput(prompts, { name: render.promptName, task: identity.task, model, roots }))
      } else {
        record = refused(() => deriveAdmittedPromptInput(prompts, { name: render.promptName, task: identity.task, model, roots }))
      }
      if (!record) return entry
      // Without an attempt's own observations, every phase the configuration
      // can run is unrecorded: nothing is inferred from configuration alone.
      const granted: readonly StoryboardSettledPhase[] = settled?.filter(phase => phase.sectionId === id) ?? [
        ...render.renderType === "activity" && render.answerPromptName && sectionType !== "activity_ordering"
          ? [{ sectionId: id, role: "answer" as const, modelId: render.modelId, renders: 0, evidence: undefined }] : [],
        ...render.visualRefinement?.enabled && mode !== "cli"
          ? [{ sectionId: id, role: "review" as const, modelId: resolveVisualReviewModelId(config), renders: 0, evidence: undefined }] : [],
      ]
      const phases: StoryboardPromptPhases = {}
      for (const phase of granted) {
        if (phase.renders !== 1 || phase.evidence === undefined) {
          phases[phase.role] = { status: "unrecorded", reason: phase.renders > 1 ? "multiple-renders" : "not-consumed" }
          continue
        }
        // Answer: the strategy's identity and its grant model. Review: the
        // visual_review step, its model source by truthiness (no normalization).
        const model = phase.role === "answer" ? { effective: phase.modelId, source: identity.modelSource }
          : { effective: resolveVisualReviewModelId(config), source: config.visual_review?.model ? { kind: "own" as const } : { kind: "default" as const } }
        phases[phase.role] = refused(() => derivePromptPhaseInput(phase.evidence, { scope: { pageId, sectionId: id, role: phase.role },
          task: phase.role === "answer" ? identity.task : "visual_review", model, roots })) ?? { status: "unrecorded", reason: "unsupported" }
      }
      return { ...entry, promptInputs: { render: record, ...(granted.length ? { phases } : {}), output: storyboardSectionOutputSignature(entry) } }
    }) }
  }
  function commit(pageIds: readonly string[]) {
    withSourceGenerationTracking(storage, () => {
      // Every publication checks shared configuration/window plus its own page
      // inputs and output version. A layout switch still checks all pages in
      // one transaction; an incremental run does not rescan unrelated images.
      assertUnchanged(layoutSwitch ? guardedIds : pageIds)
      const missing = pageIds.filter(pageId => !pending.get(pageId)?.has("web-rendering"))
      if (missing.length) throw incompletePublication(missing)
      for (const pageId of pageIds) {
        const priorSource = captureStoryboardSource(storage, pageId)
        const writes = pending.get(pageId)
        if (!writes) throw incompletePublication([pageId])
        if (!writes.has(FIXED_LAYOUT_SECTIONING_NODE) && hasFixedLayoutSectioning(storage, pageId)) {
          storage.putNodeData(FIXED_LAYOUT_SECTIONING_NODE, pageId, null)
        }
        const request = requests?.find(r => r.pageId === pageId)
        const previousRow = storage.getLatestNodeData("web-rendering", pageId)
        const previous = WebRenderingOutput.safeParse(previousRow?.data)
        const normalized = previous.success ? withLegacyRenderingOwnership(storage, pageId, previous.data) : previousRow?.data
        const generated = WebRenderingOutput.parse(writes.get("web-rendering"))
        const scopedOwners = request?.origin.scope === "section" ? request.sectionIds : plan.work.find(p => p.pageId === pageId)?.sectionIds
        const origin = request?.origin ?? (scopedOwners ? { kind: "automatic" as const, scope: "section" as const } : { kind: "stage" as const, scope: "page" as const })
        let next = stampStoryboardRendering(normalized, generated, origin, snapshot.pages.find(page => page.pageId === pageId)?.legacyBlank === "fillable")
        if (origin.scope === "section") {
          // Sibling content, not the server-owned captured-input record a stamped write drops (SPEC-0011 AC-12).
          const targets = new Set(scopedOwners)
          const siblings = (data: WebRenderingOutput) => data.sections.filter(s => !targets.has(renderedSectionId(s) ?? "")).map(({ sectionIndex: _index, promptInputs: _record, ...section }) => section).sort((a, b) => (renderedSectionId(a as WebRenderingOutput["sections"][number]) ?? "").localeCompare(renderedSectionId(b as WebRenderingOutput["sections"][number]) ?? ""))
          if (canonicalJson(siblings(previous.success ? normalized as WebRenderingOutput : { sections: [] })) !== canonicalJson(siblings(next))) {
            throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "A section render cannot replace sibling content.")
          }
        }
        // A supported manual retry through the existing section box completes
        // that same pending merge too; never let a sibling render consume it.
        if (next.mergeState?.scope === "section" && scopedOwners
          && canonicalJson([...next.mergeState.sectionIds].sort()) === canonicalJson([...scopedOwners].sort())) {
          const { mergeState: _completed, ...completed } = next
          next = completed
        }
        if (request?.origin.kind === "section-rerender" && request.origin.scope === "section") next = withAdmittedPromptInputs(pageId, request.sectionIds, next)
        // An explicit activity regeneration renders exactly the requested owners.
        else if (request?.origin.kind === "activity-regenerate" && request.origin.scope === "section") next = withAdmittedPromptInputs(pageId, request.sectionIds, next)
        // A missing-section fill replaces only its admitted missing owner; the
        // retained siblings it publishes are never certified by it.
        else if (request?.origin.kind === "unprune" && request.origin.scope === "section") next = withAdmittedPromptInputs(pageId, request.sectionIds, next)
        // A requested automatic section render replaces only its admitted
        // owner; the siblings it publishes are never certified by it.
        else if (request?.origin.kind === "automatic" && request.origin.scope === "section") next = withAdmittedPromptInputs(pageId, request.sectionIds, next)
        // A merge continuation: a same-page merge renders only its admitted
        // merged owner (siblings are never certified); a merge-invalidated page
        // has no prior content and no reuse, so its rendered owners are all
        // generated in this attempt.
        else if (request?.origin.kind === "merge-render") next = withAdmittedPromptInputs(pageId, request.origin.scope === "section" ? request.sectionIds : refreshedOwners.get(pageId) ?? [], next)
        // An explicit page re-render names the owners this attempt rendered
        // (never retained ones).
        else if (request?.origin.kind === "page-rerender" && request.origin.scope === "page") next = withAdmittedPromptInputs(pageId, refreshedOwners.get(pageId) ?? [], next)
        // The API stage, and a targeted page request's default (ordinary) page
        // origin, name the owners generated in this attempt; retained owners are
        // excluded. A page reused whole carries no new content and gets no
        // record: retained content is never certified as regenerated.
        else if ((mode === "stage" || mode === "targeted" && request?.origin.kind === "stage" && request.origin.scope === "page")
          && !storyboardContentEqual(normalized, generated)) next = withAdmittedPromptInputs(pageId, refreshedOwners.get(pageId) ?? [], next)
        // The CLI executor likewise names only the owners this attempt rendered;
        // a page it reuses whole gets no record.
        else if (mode === "cli" && !storyboardContentEqual(normalized, generated)) next = withAdmittedPromptInputs(pageId, refreshedOwners.get(pageId) ?? [], next)
        // Persist the tree first, then bind HTML to that exact selected partner.
        // Revert can restore this pair without inferring a historical owner.
        if (writes.has(FIXED_LAYOUT_SECTIONING_NODE)) {
          const tree = writes.get(FIXED_LAYOUT_SECTIONING_NODE)
          if (canonicalJson(storage.getLatestNodeData(FIXED_LAYOUT_SECTIONING_NODE, pageId)?.data) !== canonicalJson(tree)) storage.putNodeData(FIXED_LAYOUT_SECTIONING_NODE, pageId, tree)
          const treeVersion = storage.getSelectedNodeVersion(FIXED_LAYOUT_SECTIONING_NODE, pageId)
          if (treeVersion) next = { ...next, renderTreeVersion: treeVersion }
        }
        const contentChanged = !storyboardContentEqual(normalized, next)
        const metadata = (data: unknown) => {
          const parsed = WebRenderingOutput.safeParse(data)
          return parsed.success ? [parsed.data.source, parsed.data.imported, parsed.data.mergeState, parsed.data.renderTreeVersion] : null
        }
        let renderingVersion = previousRow?.version ?? 0
        for (const [node, data] of writes) {
          if (node === "web-rendering") {
            if (contentChanged || canonicalJson(metadata(normalized)) !== canonicalJson(metadata(next)) || requiresOutputVersion(pageId)) {
              renderingVersion = storage.putNodeData(node, pageId, next)
            }
          } else if (canonicalJson(storage.getLatestNodeData(node, pageId)?.data) !== canonicalJson(data)) storage.putNodeData(node, pageId, data)
        }
        publishStoryboardSource(storage, pageId, priorSource, refreshedOwners.get(pageId))
        const callbackResult: unknown = options.accept?.(storage, { pageId, renderingVersion, sectionIds: next.sections.flatMap(s => renderedSectionId(s) ?? []), contentChanged })
        if (callbackResult !== undefined) {
          if (callbackResult && typeof (callbackResult as { then?: unknown }).then === "function") void Promise.resolve(callbackResult).catch(() => undefined)
          throw new TypeError("Storyboard acceptance callback must be synchronous and return undefined")
        }
      }
      storage.clearNodesByType(["accessibility-assessment"])
      // The shared source-input comparison invalidates only affected source
      // generators. Catalog outputs/attempts keep their own freshness evidence;
      // a Storyboard rerun does not erase unrelated completion telemetry.
    }, [])
    for (const id of pageIds) {
      pending.delete(id)
      published.add(id)
      outputs.set(id, outputVersion(id))
    }
  }
  return {
    storage: staged,
    /** The admitted inputs. Build prompt and template engines from this, and
     * read the style guide from it, for every render of this operation. */
    captured,
    admission,
    admittedPageIds: Object.freeze([...admitted]),
    recheck(pageIds: readonly string[]): StoryboardProtectionSnapshot {
      if (pageIds.some(id => !admitted.has(id))) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Invalid Storyboard publication scope.")
      return assertUnchanged(pageIds)
    },
    assertPageAdmission,
    layoutSwitch,
    work: plan.work,
    activePages: activeSectioningPages(storage, config, bookDir),
    assertScope(pageIds: readonly string[]) {
      if (layoutSwitch && (pageIds.length !== requiredWindowIds.length || requiredWindowIds.some(id => !pageIds.includes(id)))) {
        throw incompletePublication(requiredWindowIds.filter(id => !pageIds.includes(id)))
      }
    },
    discardPage(pageId: string) { pending.delete(pageId) },
    publishPage(pageId: string, sectionIds?: readonly string[]) {
      if (sectionIds) refreshedOwners.set(pageId, sectionIds)
      if (!layoutSwitch) commit([pageId])
    },
    publish(expectedPageIds: readonly string[] = [...pending.keys()]) {
      if (layoutSwitch) {
        const missing = requiredWindowIds.filter(id => !pending.get(id)?.has("web-rendering"))
        if (missing.length) throw incompletePublication(missing)
        commit(pages.map((page) => page.pageId))
      } else {
        const remaining = expectedPageIds.filter((id) => !published.has(id))
        if (remaining.length) commit(remaining)
      }
    },
  }
}
