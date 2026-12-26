import { captureCurrentBookWriter } from "@adt/storage/internal/book-writer"
import { createStoryboardPromptPhases, type StoryboardPhaseModelFactory } from "./storyboard-prompt-phases.js"
import { resolveBookPaths, type Storage } from "@adt/storage"
import { PositionedTextOutput, ImageClassificationOutput, type StoryboardConsent, StoryboardPageProtection, StoryboardPublicationAcceptance, StoryboardRenderRequest } from "@adt/types"
import { observeStoryboardProtection, selectStoryboardPages, type StoryboardAdmission } from "./storyboard-admission.js"
import { loadBookConfig } from "./config.js"
import { planStoryboardWork } from "./storyboard-preservation.js"
import type { StoryboardInputSources } from "./storyboard-captured-inputs.js"
import { prepareStoryboardPublication } from "./storyboard-protected-publication.js"
import { createStoryboardSourceObservations } from "./storyboard-source-observations.js"
import { createStoryboardRenderSession } from "./storyboard-render-session.js"
import { createStoryboardRenderDependencies, storyboardReviewsScreenshots } from "./storyboard-render-dependencies.js"
import { createStoryboardImageWitnesses, assertStoryboardImageWitness } from "./storyboard-image-witness.js"
import { createStoryboardFixedInputs } from "./storyboard-fixed-inputs.js"
import { readStoryboardRenderPageInput } from "./storyboard-render-input.js"
import { buildBookFontsPromptContext } from "./fonts-bundle.js"
import { readTypography } from "./typography.js"
import { resolveBookLanguage, resolvePageDirection } from "./language-context.js"
import { SectioningSafetyError } from "./sectioning-errors.js"
import { isFixedLayoutBook } from "./fixed-layout-rendering.js"
import type { RenderPageInput } from "./web-rendering.js"
import { prepareStoryboardBookDesign, storyboardBookDesign, type StoryboardBookDesign, type StoryboardDesignPreparation } from "./storyboard-book-design.js"
import type { StoryboardDesignResolution } from "./storyboard-design.js"
import type { PreparedReviewResources, ReviewDescriptor, StoryboardReviewSeam } from "./storyboard-review-seam.js"

type Publication = Awaited<ReturnType<typeof prepareStoryboardPublication>>
type Session = ReturnType<typeof createStoryboardRenderSession>
type Dependencies = ReturnType<typeof createStoryboardRenderDependencies>
type ProducerOptions = NonNullable<Parameters<typeof prepareStoryboardPublication>[4]>

export interface StoryboardOperationPolicy {
  bind(context: { admission: StoryboardAdmission; requests: readonly StoryboardRenderRequest[] | undefined;
    sources: Session["sources"]; dependencies: Dependencies;
    imageWitnesses: ReturnType<typeof createStoryboardImageWitnesses>;
    fixedStorage: (actual: Storage) => Storage; fixedReferenceWidth: () => number; language: () => string }): undefined
  eligibleAi(page: StoryboardPageProtection, admission: StoryboardAdmission): boolean | readonly string[]
  accept(actual: Storage, accepted: StoryboardPublicationAcceptance): undefined
  dispose(): void
}
export interface StoryboardOperationOptions {
  storage: Storage; label: string; booksDir: string; configPath?: string
  inputSources: StoryboardInputSources
  consent?: StoryboardConsent
  requests?: ProducerOptions["requests"]
  mode?: "stage" | "targeted" | "cli"
  signal?: AbortSignal
  /** Trusted internal execution setting, snapshotted at entry. */
  enablePromptPhases?: boolean
  review?: StoryboardReviewSeam
  prepareFonts?: (signal?: AbortSignal) => Promise<unknown>
  /** Read-only observation. No session, provider, or review materialization. */
  needsWork?: (observation: StoryboardAdmission, review?: ReviewDescriptor, design?: StoryboardBookDesign) => boolean
  design?: StoryboardDesignPreparation
  /** A new policy for each admission attempt; absent means preservation policy. */
  createPolicy?: () => StoryboardOperationPolicy
  /** Optional raw evidence collector. No recipes/providers; execution still
   * supplements through the original mode reader over these same observations. */
  acquireStaticInput?: (context: { storage: Storage; label: string; pageId: string;
    dependencies: Dependencies; language: string;
    shared: Pick<RenderPageInput, "styleguide" | "bookFonts" | "typography" | "pageDirection" | "design">;
    imageWitness: ReturnType<ReturnType<typeof createStoryboardImageWitnesses>["forPage"]>;
    request: Pick<StoryboardRenderRequest, "pageId" | "origin" | "sectionIds"> }) => RenderPageInput
  accept?: ProducerOptions["accept"]
  requiresOutputVersion?: ProducerOptions["requiresOutputVersion"]
}

export class StoryboardPreparationStaleError extends Error {
  readonly code = "STORYBOARD_PREPARATION_STALE"
  readonly reprepare = true
  constructor(message: string) { super(message); this.name = "StoryboardPreparationStaleError" }
}
function synchronousUndefined(value: unknown): void {
  if (value === undefined) return
  if (value && typeof (value as { then?: unknown }).then === "function") void Promise.resolve(value).catch(() => undefined)
  throw new TypeError("Storyboard operation hooks must be synchronous and return undefined")
}

function readReviewDescriptor(review: StoryboardReviewSeam): ReviewDescriptor {
  const result = review.readDescriptor(review.source, review.budget)
  if (result && typeof (result as { then?: unknown }).then === "function") {
    void Promise.resolve(result).catch(() => undefined)
    throw new TypeError("Storyboard review descriptors must be synchronous")
  }
  return result
}

/** Expensive preparation is outside active SQLite transactions. The caller's
 * existing whole-operation writer lease remains in place. */
export async function prepareAndAdmitStoryboardOperation(options: StoryboardOperationOptions) {
  const enablePromptPhases = options.enablePromptPhases === true
  const admittedAtMs = Date.now()
  const requestSource = options.requests
  const ownedRequests = Array.isArray(requestSource) ? structuredClone(requestSource) : requestSource
  const consentSource = options.consent
  const ownedConsent = consentSource && structuredClone(consentSource)
  let writer: ReturnType<typeof captureCurrentBookWriter> | undefined
  let designResolution: StoryboardDesignResolution | undefined
  for (let attempt = 0; ; attempt++) {
    options.signal?.throwIfAborted()
    const targeted = options.mode === "targeted"
    const observation = targeted ? undefined : observeStoryboardProtection(options.storage, options.label, options.booksDir, options.configPath, options.inputSources)
    let observedConfig = observation?.captured.config
    if (!observedConfig) {
      try { observedConfig = loadBookConfig(options.label, options.booksDir, options.configPath) }
      catch (cause) {
        options.signal?.throwIfAborted()
        const error = new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Saved content could not be verified. Try again.")
        Object.defineProperty(error, "cause", { value: cause })
        throw error
      }
    }
    const preparesFonts = !!options.prepareFonts && (!observation || selectStoryboardPages(observation.snapshot, ownedConsent).length > 0) && !isFixedLayoutBook(observedConfig)
    let fontsPrepared = false
    if (options.design && !designResolution && (!observation || selectStoryboardPages(observation.snapshot, ownedConsent).length > 0)) {
      if (preparesFonts && !targeted) {
        await options.prepareFonts!(options.signal)
        fontsPrepared = true
        options.signal?.throwIfAborted()
      }
      designResolution = await prepareStoryboardBookDesign({ storage: options.storage, label: options.label, booksDir: options.booksDir,
        config: observedConfig, captured: observation?.captured, inputSources: options.inputSources, reuseOnly: targeted,
        preparation: options.design, signal: options.signal })
      options.signal?.throwIfAborted()
    }
    const reviews = !!options.review && storyboardReviewsScreenshots(observedConfig)
    const descriptor = observation && ownedRequests === undefined && reviews && options.needsWork
      && selectStoryboardPages(observation.snapshot, ownedConsent).length > 0
      ? readReviewDescriptor(options.review!) : undefined
    const observedWork: unknown = !observation || ownedRequests !== undefined || (options.needsWork
      ? options.needsWork(observation, descriptor, storyboardBookDesign(designResolution, observation.captured))
      : planStoryboardWork(observation.snapshot, ownedConsent).work.length > 0)
    if (typeof observedWork !== "boolean") {
      if (observedWork && typeof (observedWork as { then?: unknown }).then === "function") void Promise.resolve(observedWork).catch(() => undefined)
      throw new TypeError("Storyboard work observation must synchronously return a boolean")
    }
    const work = observedWork
    if (enablePromptPhases && work && !writer) writer = captureCurrentBookWriter(resolveBookPaths(options.label, options.booksDir).bookDir)
    writer?.assertActive()
    let prepared: PreparedReviewResources | undefined
    let session: Session | undefined
    let fixed: ReturnType<typeof createStoryboardFixedInputs> | undefined
    let dependencies: Dependencies | undefined
    let policy: StoryboardOperationPolicy | undefined
    let phases: ReturnType<typeof createStoryboardPromptPhases> | undefined
    const witnesses = createStoryboardImageWitnesses(options.storage)
    const observations = createStoryboardSourceObservations(options.storage)
    const staticPages = new Set<string>()
    const executionInputs = new Map<string, { input: RenderPageInput } | { error: unknown }>()
    let disposed = false
    const dispose = () => {
      if (disposed) return
      disposed = true
      let failure: { error: unknown } | undefined
      for (const release of [
        () => policy && synchronousUndefined(policy.dispose()),
        () => phases?.dispose(), () => session?.dispose(), () => fixed?.dispose(),
        () => witnesses.dispose(), () => observations.dispose(),
        () => { executionInputs.clear(); staticPages.clear() },
        () => synchronousUndefined(options.review?.release(prepared)),
      ]) {
        try { release() } catch (error) { failure ??= { error } }
      }
      if (failure) throw failure.error
    }
    try {
      const fontsNeeded = preparesFonts
      if (fontsNeeded && !fontsPrepared) await options.prepareFonts!(options.signal)
      options.signal?.throwIfAborted()
      writer?.assertActive()
      if (work && reviews) {
        const fresh = readReviewDescriptor(options.review!)
        prepared = await options.review!.prepare(options.review!.source, fresh, { contentStagingDir: options.review!.contentStagingDir, signal: options.signal })
      }
      options.signal?.throwIfAborted()
      writer?.assertActive()
      let pair: StoryboardAdmission | undefined
      let requests: readonly StoryboardRenderRequest[] | undefined
      let evidence: ReviewDescriptor | undefined
      let shared: Pick<RenderPageInput, "styleguide" | "bookFonts" | "typography" | "pageDirection" | "design"> | undefined
      let language: string | undefined
      const sourceStorage = (pageId: string) => observations.storage(witnesses.forPage(pageId).storage)
      const getLanguage = () => {
        if (!pair) throw new Error("Storyboard source binding has not completed")
        return language ??= resolveBookLanguage(observations.storage(options.storage), pair.captured.config)
      }
      const getShared = () => {
        if (!pair) throw new Error("Storyboard source binding has not completed")
        if (!shared) {
          const source = observations.storage(options.storage)
          getLanguage()
          const design = storyboardBookDesign(designResolution, pair.captured).snapshot
          shared = { ...(design && { design }), styleguide: pair.captured.styleguide.content,
            bookFonts: buildBookFontsPromptContext(source), typography: readTypography(source),
            pageDirection: resolvePageDirection(getLanguage(), pair.captured.config.output_languages) }
          observations.finishTypographyScan()
        }
        return shared
      }
      const requestFor = (pageId: string) => requests?.find(item => item.pageId === pageId) ??
        { pageId, origin: { kind: "stage" as const, scope: "page" as const }, sectionIds: [] }
      const ensureSession = () => {
        if (!pair) throw new Error("Storyboard source binding has not completed")
        dependencies ??= createStoryboardRenderDependencies(pair.captured, prepared ?? (evidence ? { descriptor: evidence } : undefined))
        fixed ??= createStoryboardFixedInputs(options.storage, pair.snapshot.pages.map(page => page.pageId))
        session ??= createStoryboardRenderSession(pair, pageId => {
          staticPages.add(pageId)
          const context = { storage: sourceStorage(pageId), label: options.label, pageId,
            dependencies: dependencies!, shared: getShared(), language: language!,
            imageWitness: witnesses.forPage(pageId), request: requestFor(pageId) }
          return options.acquireStaticInput ? options.acquireStaticInput(context)
            : readStoryboardRenderPageInput(context.storage, options.label, context.request,
              { mode: options.mode ?? "stage", shared: context.shared, signal: options.signal })
        }, () => getShared().design)
        return session
      }
      if (options.createPolicy) {
        const candidate: unknown = options.createPolicy()
        if (candidate && typeof (candidate as { then?: unknown }).then === "function") {
          void Promise.resolve(candidate).catch(() => undefined)
          throw new TypeError("Storyboard policy factory must be synchronous")
        }
        if (!candidate || typeof candidate !== "object" ||
          !["bind", "eligibleAi", "accept", "dispose"].every(key => typeof (candidate as Record<string, unknown>)[key] === "function")) {
          throw new TypeError("Storyboard policy factory must return a complete policy")
        }
        policy = candidate as StoryboardOperationPolicy
      }
      const publication = await prepareStoryboardPublication(options.storage, options.label, options.booksDir, options.configPath, {
        promptsDir: options.inputSources, consent: ownedConsent, requests: ownedRequests,
        mode: options.mode, signal: options.signal,
        pageInputStorage: pageId => witnesses.forPage(pageId).storage,
        onPrepared(admission, derived) {
          options.signal?.throwIfAborted()
          pair = admission; requests = derived
          const enabled = !!options.review && storyboardReviewsScreenshots(admission.captured.config)
          evidence = options.review && (prepared || policy && enabled
            && (derived !== undefined ? derived.length > 0 : selectStoryboardPages(admission.snapshot, ownedConsent).length > 0))
            ? readReviewDescriptor(options.review) : undefined
          if (prepared && enabled) {
            try { synchronousUndefined(options.review!.validate(prepared, admission.captured.config, evidence)) }
            catch (error) {
              if ((error as { reprepare?: unknown } | null)?.reprepare === true) throw new StoryboardPreparationStaleError("Storyboard review preparation changed")
              throw error
            }
          }
          if (policy) synchronousUndefined(policy.bind({ admission, requests: derived,
            sources: ensureSession().sources, dependencies: dependencies!, imageWitnesses: witnesses,
            fixedStorage: actual => fixed!.storage(actual), fixedReferenceWidth: () => fixed!.referenceWidth(), language: getLanguage }))
          return undefined
        },
        eligibleAi: policy && ((page, admission) => {
          const result = policy!.eligibleAi(page, admission)
          const thenable = result && typeof (result as { then?: unknown }).then === "function"
          if (thenable || typeof result !== "boolean" && !(Array.isArray(result) && result.every(id => typeof id === "string"))) {
            if (result && typeof (result as { then?: unknown }).then === "function") void Promise.resolve(result).catch(() => undefined)
            throw new TypeError("Storyboard eligibility must be synchronous")
          }
          if (result === false || Array.isArray(result) && result.length === 0) {
            session?.forgetDecodedCurrent(page.pageId)
            observations.forgetPage(page.pageId)
          }
          return result
        }),
        accept(actual, accepted) {
          options.signal?.throwIfAborted()
          writer?.assertActive()
          if (enablePromptPhases && pair && !isFixedLayoutBook(pair.captured.config)) {
            if (!phases) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "A checked rendering attempt is required before publication.")
            phases.assertPage(accepted.pageId)
          }
          assertStoryboardImageWitness(actual, witnesses.forPage(accepted.pageId).snapshot())
          if (policy) synchronousUndefined(policy.accept(actual, accepted))
          synchronousUndefined(options.accept?.(actual, accepted))
          return undefined
        },
        requiresOutputVersion: options.requiresOutputVersion,
      })
      writer?.assertActive()
      if (enablePromptPhases && publication.work.length && !writer) throw new StoryboardPreparationStaleError("Storyboard phase work now requires original writer preparation")
      const needsReview = options.review && storyboardReviewsScreenshots(publication.captured.config) && publication.work.length > 0
      if (needsReview && !prepared) throw new StoryboardPreparationStaleError("Storyboard work now requires review preparation")
      if (options.prepareFonts && publication.admittedPageIds.length && !isFixedLayoutBook(publication.captured.config) && !fontsNeeded) {
        throw new StoryboardPreparationStaleError("Storyboard work now requires font preparation")
      }
      if (publication.work.length) ensureSession().open(publication)
      const preparePage = (pageId: string): RenderPageInput => {
          if (disposed || !session) throw new Error("Storyboard execution is unavailable")
          options.signal?.throwIfAborted()
          const input = session.preparePage(pageId)
          getLanguage()
          if (!options.acquireStaticInput || !staticPages.has(pageId)) return input
          let executable = executionInputs.get(pageId)
          if (!executable) {
            try {
              executable = { input: readStoryboardRenderPageInput(sourceStorage(pageId), options.label, requestFor(pageId),
                { mode: options.mode ?? "stage", shared: getShared(), signal: options.signal }) }
            } catch (error) { executable = { error } }
            executionInputs.set(pageId, executable)
          }
          if ("error" in executable) throw executable.error
          return structuredClone(executable.input)
      }
      const operation = {
        publication,
        preparePage,
        beginPageAttempt(pageId: string, createModel: StoryboardPhaseModelFactory, signal?: AbortSignal) {
          if (!enablePromptPhases || !writer || disposed) throw new Error("Storyboard prompt phases are unavailable")
          writer.assertActive()
          phases?.revokePage(pageId)
          const work = publication.work.find(item => item.pageId === pageId)
          if (!work || isFixedLayoutBook(publication.captured.config)) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "This page has no admitted phase work.")
          const input = preparePage(pageId)
          const request = requestFor(pageId)
          const selected = work.sectionIds && new Set(work.sectionIds)
          const requested = request.origin.scope === "section" ? new Set(request.sectionIds) : undefined
          for (const section of input.sectioning.sections) {
            if (selected && !selected.has(section.sectionId) || requested && !requested.has(section.sectionId)) section.isPruned = true
          }
          phases ??= createStoryboardPromptPhases(publication.admission, writer, admittedAtMs, publication.admittedPageIds, dependencies!.promptEngine,
            dependencies!.resolveRenderConfig, options.mode ?? "stage", options.signal)
          return phases.begin(input, createModel, signal)
        },
        get language(): string {
          if (disposed) throw new Error("Storyboard execution is unavailable")
          return getLanguage()
        },
        get dependencies(): Dependencies { if (disposed) throw new Error("Storyboard execution is unavailable"); if (!dependencies) throw new Error("A no-work operation has no render dependencies"); return dependencies },
        /** Memory-only terminal exclusion after a caller's current decision;
         * it cannot alter publication authority or revive the page later. */
        forgetDecodedCurrent(pageId: string) {
          if (disposed || !session) throw new Error("Storyboard execution is unavailable")
          session.forgetUnexecutedCurrent(pageId)
          observations.forgetPage(pageId)
          executionInputs.delete(pageId)
          staticPages.delete(pageId)
        },
        prepareFixedPage(pageId: string) {
          if (disposed || !fixed) throw new Error("Storyboard execution is unavailable")
          options.signal?.throwIfAborted()
          publication.assertPageAdmission([pageId])
          const source = fixed.storage(options.storage)
          // Retain the same active-window source basis used by the processor's
          // reference-width pass. A neighbor does not gain publication authority.
          fixed.referenceWidth()
          let positionedRow, classifiedRow
          try {
            positionedRow = source.getLatestNodeData("positioned-text", pageId)
            classifiedRow = source.getLatestNodeData("image-filtering", pageId)
          } catch (cause) {
            options.signal?.throwIfAborted()
            if (!(cause instanceof SyntaxError)) throw cause
            const error = new SectioningSafetyError("STORYBOARD_PAGE_INPUT_MISSING", `${pageId}; Required fixed-layout inputs are unavailable. Existing output is retained.`)
            Object.defineProperty(error, "cause", { value: cause })
            throw error
          }
          const positioned = PositionedTextOutput.safeParse(positionedRow?.data)
          const classified = ImageClassificationOutput.safeParse(classifiedRow?.data)
          if (!positioned.success || !classified.success) throw new SectioningSafetyError("STORYBOARD_PAGE_INPUT_MISSING", `${pageId}; Required fixed-layout inputs are unavailable. Existing output is retained.`)
          const available = new Set(classified.data.images.filter(image => !image.isPruned).map(image => image.imageId))
          for (const item of positioned.data.drawItems) if (item.kind === "image" && available.has(item.imageId)) {
            try {
              const witness = witnesses.forPage(pageId)
              // Reflowable execution can later need these exact image bytes.
              // Original fixed-only work keeps its compact digest observation.
              if (isFixedLayoutBook(publication.captured.config)) witness.digestImage(item.imageId)
              else witness.image(item.imageId)
            }
            catch (cause) {
              options.signal?.throwIfAborted()
              const error = new SectioningSafetyError("STORYBOARD_PAGE_INPUT_MISSING", `${pageId}; A required fixed-layout image is unavailable. Existing output is retained.`)
              Object.defineProperty(error, "cause", { value: cause })
              throw error
            }
          }
        },
        fixedReferenceWidth() {
          if (disposed || !fixed) throw new Error("Storyboard execution is unavailable")
          return fixed.referenceWidth()
        },
        fixedStorage(actual: Storage) {
          if (disposed || !fixed) throw new Error("Storyboard execution is unavailable")
          return fixed.storage(actual)
        },
        dispose,
      }
      return operation
    } catch (error) {
      try { dispose() } catch { /* Keep the original admission/preparation error. */ }
      if (!(error instanceof StoryboardPreparationStaleError) || attempt > 0) throw error
    }
  }
}
