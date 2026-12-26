import type { ProviderRegistry, ResolvedCredentials } from "@adt/llm"
import { prepareAndAdmitStoryboardOperation, type StoryboardOperationOptions } from "./storyboard-operation.js"
import { createStoryboardGenerationRun, readStoryboardGenerationPlan, type StoryboardGenerationRun } from "./storyboard-generation-run.js"
import { captureReflowableStoryboardInputs } from "./storyboard-generation-inputs.js"
import { preparedStoryboardPageFailure } from "./storyboard-context-preparation.js"
import { isFixedLayoutBook } from "./fixed-layout-rendering.js"

/** Reuse is an explicit policy over the preservation operation. The common
 * operation owns capture, checked execution, live guards and terminal cleanup. */
export async function prepareAndAdmitStoryboardGeneration(options: Omit<StoryboardOperationOptions,
  "createPolicy" | "acquireStaticInput" | "needsWork"> & {
  credentials?: ResolvedCredentials; registry?: ProviderRegistry; cacheDir?: string
  /** Per-page credential selection; it reaches every recipe capture through the
   * plan and run below. Absent, `credentials` applies to every page. */
  credentialsForPage?: (pageId: string) => ResolvedCredentials | undefined
}) {
  options = { ...options, consent: options.consent && structuredClone(options.consent) }
  let generation: StoryboardGenerationRun | undefined
  let operation: Awaited<ReturnType<typeof prepareAndAdmitStoryboardOperation>> | undefined
  operation = await prepareAndAdmitStoryboardOperation({ ...options,
    needsWork: (observation, review, bookDesign) => readStoryboardGenerationPlan({ ...options, observation, review, bookDesign }).plan.workCount > 0,
    acquireStaticInput: context => captureReflowableStoryboardInputs({
      storage: context.storage, label: context.label, pageId: context.pageId,
      dependencies: context.dependencies, shared: context.shared, language: context.language,
      imageWitness: context.imageWitness, requireReferencedImages: options.mode === "targeted",
    }).input,
    createPolicy: () => {
      let run: StoryboardGenerationRun | undefined
      const requireRun = () => {
        if (!run) throw new Error("Storyboard reuse policy is not bound")
        return run
      }
      return {
        bind(context) {
          if (run) throw new Error("Storyboard reuse policy is already bound")
          const { dependencies } = context
          run = createStoryboardGenerationRun({ ...options,
            review: dependencies.reviewResources && dependencies.reviewDescriptor
              ? { descriptor: dependencies.reviewDescriptor, resources: dependencies.reviewResources.screenshotResources } : undefined,
            reviewEvidence: dependencies.reviewResources ? undefined : dependencies.reviewDescriptor,
            imageWitnesses: context.imageWitnesses,
            requireReferencedImages: options.mode === "targeted",
            operationInputs: { admission: context.admission,
              readHeldInputs: pageId => ({ input: context.sources.holdPageInput(pageId), language: context.language(),
                imageWitness: context.imageWitnesses.forPage(pageId).snapshot() }),
              fixedStorage: context.fixedStorage, fixedReferenceWidth: context.fixedReferenceWidth },
            assertPageAdmission: pageId => {
              if (!operation) throw new Error("Storyboard execution started before admission completed")
              operation.publication.assertPageAdmission([pageId])
            },
          })
          run.bind(context.admission, context.requests)
          generation = run
          return undefined
        },
        eligibleAi: (page, admission) => preparedStoryboardPageFailure(admission, page.pageId)
          ? true : requireRun().eligibleAi(page, admission),
        accept(actual, accepted) { requireRun().accept(actual, accepted); return undefined },
        dispose() { run?.discard() },
      }
    },
  })
  if (!generation) { operation.dispose(); throw new Error("Storyboard admission omitted reuse binding") }
  const common = operation
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    common.dispose()
  }
  const run = generation
  const checked: StoryboardGenerationRun = {
    bind: run.bind,
    get dependencies() { return run.dependencies },
    eligibleAi(page, admission) {
      const decision = run.eligibleAi(page, admission)
      if (decision === false || Array.isArray(decision) && decision.length === 0) common.forgetDecodedCurrent(page.pageId)
      return decision
    },
    verifyCurrent: run.verifyCurrent,
    accept: run.accept,
    prepare(pageId) {
      if (isFixedLayoutBook(common.publication.captured.config)) {
        common.prepareFixedPage(pageId)
        return run.prepare(pageId)
      }
      const input = common.preparePage(pageId)
      const prepared = run.prepare(pageId)
      if (prepared.captured.kind !== "reflowable") throw new Error("Storyboard rendering layout changed")
      return { ...prepared, captured: { ...prepared.captured, input } }
    },
    fixedStorage: actual => common.fixedStorage(actual),
    discard(pageId) { if (pageId === undefined) dispose(); else run.discard(pageId) },
  }
  return { publication: common.publication, generation: checked,
    get language() { return common.language },
    preparePage: common.preparePage, prepareFixedPage: common.prepareFixedPage,
    beginPageAttempt: common.beginPageAttempt,
    dispose, preparation: { release: dispose } }
}
