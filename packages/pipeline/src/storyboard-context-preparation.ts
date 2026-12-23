import { configHash, type Storage } from "@adt/storage"
import { capturePromptContexts, assertPromptContextCaptureCurrent, resolvePromptDependencies, promptContextEvaluationError, type PromptContextEvidence } from "@adt/llm"
import { PageSectioningOutput, type AppConfig, type StoryboardConsent, type StoryboardContextPreparationIntent, type StoryboardProtectionSnapshot, type StoryboardRenderRequest } from "@adt/types"
import { canonicalJson } from "@adt/types/fingerprint"
import { observeStoryboardProtection, assertStoryboardRenderRequest, selectStoryboardPages, type StoryboardAdmission } from "./storyboard-admission.js"
import { assertStoryboardSnapshotConsent, planStoryboardWork } from "./storyboard-preservation.js"
import { storyboardInputRequests, storyboardInputSources, type StoryboardInputSources } from "./storyboard-captured-inputs.js"
import { readStoryboardRenderPageInput } from "./storyboard-render-input.js"
import { buildRenderSectionInputs, buildRenderStrategyResolver, type RenderPageInput } from "./web-rendering.js"
import { buildLlmRenderPromptContext } from "./llm-render-context.js"
import { buildBookFontsPromptContext } from "./fonts-bundle.js"
import { readTypography } from "./typography.js"
import { resolveBookLanguage, resolvePageDirection } from "./language-context.js"
import { storyboardContextClosureReceipt, assertStoryboardContextClosures } from "./storyboard-context-receipts.js"
import { SectioningSafetyError } from "./sectioning-errors.js"
import { hasRenderableContent } from "./renderable-content.js"

type PreparedContextScope = {
  request: Pick<StoryboardRenderRequest, "pageId" | "origin" | "sectionIds">
  evaluations: readonly (PromptContextEvidence & { sectionId: string })[]
}
const preparedContextScopes = new WeakMap<StoryboardAdmission, readonly PreparedContextScope[]>()

/** Producer-owned Settings proof input; no execution payload or authority. */
export function preparedStoryboardContextSections(admission: StoryboardAdmission): readonly PreparedContextScope[] {
  return structuredClone(preparedContextScopes.get(admission) ?? [])
}

const missingPromptPreparations = new WeakSet<object>()
/** Internal diagnostic classification; no serialized error can claim it. */
export function isStoryboardMissingPromptPreparation(error: unknown): boolean {
  return typeof error === "object" && error !== null && missingPromptPreparations.has(error)
}

const preparedPages = new WeakMap<StoryboardAdmission, Map<string, RenderPageInput>>()
const operationValidators = new WeakMap<StoryboardAdmission, () => void>()
const operationPreparation = new WeakMap<StoryboardAdmission, {
  requests: readonly StoryboardRenderRequest[] | undefined;
  intended: readonly string[];
  failures: ReadonlyMap<string, Error>;
}>()

export type StoryboardInternalTransitions = {
  /** Valid only during this operation's synchronous scope callback. */
  authorize(request: StoryboardRenderRequest): void
}

type OperationContextOptions = {
  requests?: readonly StoryboardRenderRequest[] | ((snapshot: StoryboardProtectionSnapshot, transitions: StoryboardInternalTransitions) => readonly StoryboardRenderRequest[])
  consent?: StoryboardConsent
  mode: "stage" | "targeted" | "cli"
  signal?: AbortSignal
  pageInputStorage?: (pageId: string) => Pick<Storage, "getImageBase64" | "getPageImageBase64">
}

/** Internal factory seam. Always owns a fresh capture; never accepts an
 * admission made by a preview or earlier operation. */
export function prepareStoryboardOperationEvidence(
  storage: Storage, label: string, booksRoot: string, configPath: string | undefined,
  inputSources: string | StoryboardInputSources | undefined, operation: OperationContextOptions,
): Promise<StoryboardAdmission> {
  return prepareContextEvidence(storage, label, booksRoot, configPath, inputSources,
    { intent: { kind: "stage", priorConsent: operation.consent }, signal: operation.signal }, operation)
}

export function preparedStoryboardOperationRequests(admission: StoryboardAdmission) {
  const prepared = operationPreparation.get(admission)
  if (!prepared) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "The operation has not been prepared.")
  return prepared.requests
}

/** The async publication factory calls this after its final await, before any
 * resource binding or eligibility callback. A failed or consumed preparation
 * cannot be reused for another admission. */
export function validatePreparedStoryboardOperation(admission: StoryboardAdmission): void {
  const validate = operationValidators.get(admission)
  operationValidators.delete(admission)
  if (!validate) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "The operation must be prepared again.")
  try { validate() } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "CONTEXT_INPUT_CHANGED") {
      const changed = new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Prompt inputs changed while preparing the operation. Review it again.")
      Object.defineProperty(changed, "cause", { value: error })
      throw changed
    }
    throw error
  }
}

export function assertPreparedStoryboardPage(admission: StoryboardAdmission, pageId: string): void {
  const prepared = operationPreparation.get(admission)
  if (!prepared || !prepared.intended.includes(pageId)) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "The page is outside the prepared operation.")
  const failure = prepared.failures.get(pageId)
  if (failure) throw failure
}

export function preparedStoryboardPageFailure(admission: StoryboardAdmission, pageId: string): Error | undefined {
  return operationPreparation.get(admission)?.failures.get(pageId)
}

/** Internal execution handoff. Return an owned view of the original held
 * bytes; renderer mutation cannot modify the retained preparation evidence. */
export function preparedStoryboardPageInput(admission: StoryboardAdmission, pageId: string): RenderPageInput | undefined {
  const input = preparedPages.get(admission)?.get(pageId)
  return input ? structuredClone(input) : undefined
}

/** Release only once the consumer owns the execution payload or the page is
 * terminal. A retry still needing this input must not release it first. */
export function releasePreparedStoryboardPageInput(admission: StoryboardAdmission, pageId: string): void {
  preparedPages.get(admission)?.delete(pageId)
}

/** Explicit consent preparation, never polling or permission for a later
 * operation. Execution must prepare its own fresh pair and compare the joint
 * receipt before binding it. No caller-supplied capture is accepted.
 * Initial contexts only: provider-derived answer/review targets remain outside
 * this preparation's coverage. This module has no active route callers yet. */
export async function prepareStoryboardContextEvidence(
  storage: Storage, label: string, booksRoot: string, configPath: string | undefined,
  inputSources: string | StoryboardInputSources | undefined,
  options: { intent: StoryboardContextPreparationIntent; targetConfig?: AppConfig; signal?: AbortSignal; requestPageIds?: readonly string[] },
): Promise<StoryboardAdmission> {
  return prepareContextEvidence(storage, label, booksRoot, configPath, inputSources, options)
}

async function prepareContextEvidence(
  storage: Storage, label: string, booksRoot: string, configPath: string | undefined,
  inputSources: string | StoryboardInputSources | undefined,
  options: { intent: StoryboardContextPreparationIntent; targetConfig?: AppConfig; signal?: AbortSignal; requestPageIds?: readonly string[] },
  operation?: OperationContextOptions,
): Promise<StoryboardAdmission> {
  options.signal?.throwIfAborted()
  const provided = storyboardInputSources(inputSources)
  const sources = { ...provided,
    promptSourceOverrides: provided.promptSourceOverrides && { ...provided.promptSourceOverrides },
    templateSourceOverrides: provided.templateSourceOverrides && { ...provided.templateSourceOverrides },
  }
  const base = observeStoryboardProtection(storage, label, booksRoot, configPath, sources, options.targetConfig)
  const intent = structuredClone(options.intent)
  // Internal Settings scope selects evidence only, never replacement authority.
  // Current saved replacement preparation derives its scope from prior consent.
  const requestedIds = options.requestPageIds && [...options.requestPageIds]
  if (requestedIds && (operation || intent.kind !== "stage" || intent.priorConsent ||
      !requestedIds.length || (base.snapshot.layoutSwitch && requestedIds.length !== base.snapshot.pages.length) ||
      new Set(requestedIds).size !== requestedIds.length || requestedIds.some(id => !base.snapshot.pages.some(page => page.pageId === id)))) {
    throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Invalid context preparation scope.")
  }
  const previewIds = intent.kind === "stage" && intent.priorConsent
    ? new Set(intent.priorConsent.pages.map(page => page.pageId))
    : requestedIds ? new Set(requestedIds) : undefined
  const registered = new Map<string, StoryboardRenderRequest>()
  let registrationOpen = false
  const transitions: StoryboardInternalTransitions = Object.freeze({ authorize(request: StoryboardRenderRequest) {
    if (!registrationOpen) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Invalid internal transition scope.")
    const owned = structuredClone(request)
    if (!["unprune", "merge-render"].includes(owned.origin.kind) || registered.has(owned.pageId)) {
      throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Invalid internal transition scope.")
    }
    assertStoryboardRenderRequest(storage, base.snapshot, owned)
    registered.set(owned.pageId, owned)
  } })
  let planned: readonly StoryboardRenderRequest[] | undefined
  if (operation && typeof operation.requests === "function") {
    registrationOpen = true
    try { planned = operation.requests(structuredClone(base.snapshot), transitions) }
    finally { registrationOpen = false }
  } else if (operation && typeof operation.requests !== "function") planned = operation.requests

  if (planned && typeof (planned as unknown as { then?: unknown }).then === "function") {
    void Promise.resolve(planned).catch(() => undefined)
    throw new TypeError("Storyboard scope planning must be synchronous")
  }
  const supplied = planned ? structuredClone(planned) : undefined
  for (const request of registered.values()) {
    const returned = supplied?.filter(value => value.pageId === request.pageId)
    if (returned?.length !== 1 || canonicalJson(returned[0]) !== canonicalJson(request)) {
      throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "The registered transition request changed.")
    }
  }
  let preparedRequests = supplied
  const freeze = (value: unknown): void => {
    if (!value || typeof value !== "object" || Object.isFrozen(value)) return
    Object.freeze(value)
    for (const child of Object.values(value)) freeze(child)
  }
  freeze(supplied)
  if (supplied && new Set(supplied.map(request => request.pageId)).size !== supplied.length) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Duplicate rendering scope.")
  const assertOriginal = (admission: StoryboardAdmission) => {
    if (intent.priorConsent) assertStoryboardSnapshotConsent(admission.snapshot, intent.priorConsent,
      !operation && intent.kind === "stage" ? admission.snapshot.layoutSwitch ? "layout-switch" : "stage" : intent.priorConsent.action)
    if (intent.kind === "targeted") assertStoryboardRenderRequest(storage, admission.snapshot, { ...intent.request, consent: intent.priorConsent })
    for (const request of supplied ?? []) assertStoryboardRenderRequest(storage, admission.snapshot, request)
  }
  assertOriginal(base)
  if (operation && !supplied) selectStoryboardPages(base.snapshot, operation.consent)
  const requests: Pick<StoryboardRenderRequest, "pageId" | "origin" | "sectionIds">[] = operation
    ? supplied ? [...supplied] : planStoryboardWork(base.snapshot, operation.consent).work.map(page => ({ pageId: page.pageId, origin: { kind: "stage", scope: "page" }, sectionIds: [] }))
    : intent.kind === "targeted"
    ? [intent.request]
    : base.snapshot.pages.filter(page => page.legacyBlank !== "no-content" && (!previewIds || previewIds.has(page.pageId))).map(page => ({ pageId: page.pageId, origin: { kind: "stage", scope: "page" }, sectionIds: [] }))
  const failures = new Map<string, Error>()
  const recordFailure = (pageId: string, cause: unknown) => {
    const failure = new SectioningSafetyError("STORYBOARD_PAGE_INPUT_MISSING", `${pageId}; Required rendering inputs could not be prepared. Existing output is retained.`)
    Object.defineProperty(failure, "cause", { value: cause })
    failures.set(pageId, failure)
  }
  const validateBase = () => {
    options.signal?.throwIfAborted()
    const current = observeStoryboardProtection(storage, label, booksRoot, configPath, sources, options.targetConfig)
    assertOriginal(current)
    if (canonicalJson(current.snapshot) !== canonicalJson(base.snapshot)) {
      throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Inputs changed while preparing the requested operation. Review it again.")
    }
  }
  const retainOperation = (admission: StoryboardAdmission, validate = validateBase) => {
    if (operation) {
      operationPreparation.set(admission, { requests: preparedRequests, intended: requests.map(request => request.pageId), failures })
      operationValidators.set(admission, validate)
    }
    return admission
  }
  const augmentRegisteredConsent = (consent: StoryboardConsent, closures: NonNullable<StoryboardAdmission["snapshot"]["contextClosures"]>) => {
    const additions = closures.filter(closure => {
      const request = registered.get(closure.pageId)
      return request?.consent && canonicalJson(request.consent) === canonicalJson(consent) &&
        !consent.contextClosures?.some(existing => existing.pageId === closure.pageId)
    })
    return additions.length ? { ...consent, contextClosures: [...(consent.contextClosures ?? []), ...additions] } : consent
  }
  const validateExistingClosures = (closures: NonNullable<StoryboardAdmission["snapshot"]["contextClosures"]>) => {
    const consents = operation ? [operation.consent, ...(supplied ?? []).map(request => request.consent)].filter((consent): consent is StoryboardConsent => !!consent) : [intent.priorConsent].filter((consent): consent is StoryboardConsent => !!consent)
    const dynamic = new Set(closures.map(closure => closure.pageId))
    const successful = requests.filter(request => !failures.has(request.pageId))
    for (const consent of consents) {
      if (!operation && consent.contextClosures === undefined) continue
      const received = augmentRegisteredConsent(consent, closures).contextClosures ?? []
      const authorizedReceiptPages = new Set([...requests.map(request => request.pageId), ...consent.pages.map(page => page.pageId)])
      if (new Set(received.map(closure => closure.pageId)).size !== received.length || received.some(closure => !authorizedReceiptPages.has(closure.pageId))) {
        throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Invalid context receipt scope.")
      }
      const inScope = new Set(successful.map(request => request.pageId))
      assertStoryboardContextClosures(closures, received.filter(closure => inScope.has(closure.pageId)), [...inScope],
        consent.pages.filter(page => inScope.has(page.pageId)).map(page => page.pageId), successful.filter(request => !dynamic.has(request.pageId)).map(request => request.pageId))
    }
  }
  // Static/literal inputs already have a closed source basis. No images,
  // typography scan or async Liquid evaluation are needed for their preview.
  if (!requests.length || !base.captured.prompts.requests.some(request => request.dynamic)) {
    validateExistingClosures([])
    return retainOperation(base)
  }
  const config = base.captured.config
  const resolve = buildRenderStrategyResolver(config)
  let shared: Pick<RenderPageInput, "styleguide" | "bookFonts" | "typography" | "pageDirection"> | undefined
  const evaluations: { name: string; modelId: string; context: Record<string, unknown> }[] = []
  const scopes: { request: typeof requests[number]; sections: { sectionId: string; index: number }[] }[] = []
  const heldPages = new Map<string, RenderPageInput>()
  for (const request of requests) {
    options.signal?.throwIfAborted()
    try {
    // Only actual initial dynamic work needs materialized page images. A
    // configured but unused review/activity prompt must not broaden this read.
    let source: unknown
    try { source = storage.getLatestNodeData("page-sectioning", request.pageId)?.data }
    catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      const missing = new SectioningSafetyError("STORYBOARD_PAGE_INPUT_MISSING", "Required page inputs are unavailable.")
      Object.defineProperty(missing, "cause", { value: error })
      throw missing
    }
    const sectioning = PageSectioningOutput.safeParse(source)
    if (!sectioning.success) throw new SectioningSafetyError("STORYBOARD_PAGE_INPUT_MISSING", "Required page inputs are unavailable.")
    const needsPreparation = sectioning.data.sections.some(section => {
      if (!hasRenderableContent(section) || (request.origin.scope === "section" && !request.sectionIds.includes(section.sectionId))) return false
      const strategy = resolve(section.sectionType)
      return (strategy.renderType === "llm" || strategy.renderType === "activity") &&
        resolvePromptDependencies(base.captured.prompts, strategy.promptName, { modelId: strategy.modelId }).dynamic
    })
    if (!needsPreparation) continue
    shared ??= {
      styleguide: base.captured.styleguide.content,
      bookFonts: buildBookFontsPromptContext(storage), typography: readTypography(storage),
      pageDirection: resolvePageDirection(resolveBookLanguage(storage, config), config.output_languages),
    }
    const imageReader = operation?.pageInputStorage?.(request.pageId)
    const inputStorage = imageReader ? { ...storage,
      getImageBase64: (imageId: string) => imageReader.getImageBase64(imageId),
      getPageImageBase64: (pageId: string) => imageReader.getPageImageBase64(pageId),
    } : storage
    const input = readStoryboardRenderPageInput(inputStorage, label, request, {
      mode: operation?.mode ?? (intent.kind === "targeted" ? "targeted" : "stage"), shared, signal: options.signal,
    })
    heldPages.set(request.pageId, structuredClone(input))
    const sections: { sectionId: string; index: number }[] = []
    for (const section of buildRenderSectionInputs(input, resolve, { signal: options.signal })) {
      if (section.config.renderType !== "llm" && section.config.renderType !== "activity") continue
      if (!resolvePromptDependencies(base.captured.prompts, section.config.promptName, { modelId: section.config.modelId }).dynamic) continue
      const index = evaluations.length
      evaluations.push({ name: section.config.promptName, modelId: section.config.modelId,
        context: buildLlmRenderPromptContext(section.sectionInput, section.config).promptContext })
      sections.push({ sectionId: section.section.sectionId, index })
    }
    if (sections.length) scopes.push({ request, sections })
    } catch (error) {
      options.signal?.throwIfAborted()
      if (!operation) throw error
      recordFailure(request.pageId, error)
    }
  }
  if (!evaluations.length) {
    validateExistingClosures([])
    return retainOperation(base)
  }
  const prompts = await capturePromptContexts(base.captured.prompts.roots, {
    requests: storyboardInputRequests(config).prompts, evaluations,
    basePromptModelId: config.base_prompt_model, sourceOverrides: sources.promptSourceOverrides, signal: options.signal,
    continueOnEvaluationError: !!operation,
  })
  options.signal?.throwIfAborted()
  for (const { request, sections } of scopes) {
    const failed = sections.find(section => prompts.evaluations[section.index].outcome !== "rendered")
    if (failed) {
      recordFailure(request.pageId, promptContextEvaluationError(prompts, failed.index))
      const outcome = prompts.evaluations[failed.index].outcome
      if (outcome === "missing-target" || outcome === "missing-template") missingPromptPreparations.add(failures.get(request.pageId)!)
      if (!operation) throw failures.get(request.pageId)!
    }
  }
  const contextClosures = scopes.filter(scope => !failures.has(scope.request.pageId)).map(({ request, sections }) => storyboardContextClosureReceipt(
    base.snapshot, request, base.captured.digest,
    sections.map(({ sectionId, index }) => ({ sectionId, ...prompts.evaluations[index] })),
    sections.map(section => section.sectionId),
  ))
  validateExistingClosures(contextClosures)
  preparedRequests = supplied?.map(request => registered.has(request.pageId) && request.consent
    ? { ...request, consent: augmentRegisteredConsent(request.consent, contextClosures) } : request)
  freeze(preparedRequests)
  // Final validation occurs synchronously after the last await. Keep the
  // originally held inputs; this fresh observation grants no refreshed scope.
  const validate = () => {
    try { assertPromptContextCaptureCurrent(prompts) } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "CONTEXT_INPUT_CHANGED") {
        const changed = new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Prompt inputs changed while preparing the operation. Review it again.")
        Object.defineProperty(changed, "cause", { value: error })
        throw changed
      }
      throw error
    }
    validateBase()
  }
  if (!operation) validate()
  Object.freeze(contextClosures)
  const admission = Object.freeze({
    snapshot: Object.freeze({ ...base.snapshot, contextClosures }),
    captured: Object.freeze({ ...base.captured, prompts, protectionDigest: base.captured.digest,
      complete: base.captured.complete && prompts.complete,
      // Dynamic evidence is intentionally not a certified ordinary reuse key.
      digest: configHash(canonicalJson({ base: base.captured.digest, context: prompts.digest })),
    }),
  })
  preparedContextScopes.set(admission, scopes.filter(scope => !failures.has(scope.request.pageId)).map(({ request, sections }) => ({
    request: structuredClone(request), evaluations: sections.map(({ sectionId, index }) => ({ sectionId, ...prompts.evaluations[index] })),
  })))
  if (operation) {
    for (const pageId of failures.keys()) heldPages.delete(pageId)
    preparedPages.set(admission, heldPages)
  }
  return retainOperation(admission, validate)
}
