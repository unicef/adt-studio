import type { LLMModel, PromptEngine } from "@adt/llm"
import { createLatePromptPhaseEvaluator, globalPromptAmbiguity } from "@adt/llm/internal/prompt-phases"
import type { captureCurrentBookWriter } from "@adt/storage/internal/book-writer"
import type { StoryboardAdmission } from "./storyboard-admission.js"
import { storyboardInputRequests } from "./storyboard-captured-inputs.js"
import { buildRenderSectionInputs, type RenderPageInput, type RenderExecutionOptions } from "./web-rendering.js"
import { resolveVisualReviewModelId } from "./visual-review.js"
import { resolveVisualReviewPrompt } from "./render-llm.js"
import { buildLlmRenderPromptContext } from "./llm-render-context.js"
import { SectioningSafetyError, StoryboardGlobalPromptAmbiguityError } from "./sectioning-errors.js"

type Role = "initial" | "answer" | "review"
type Scope = { pageId: string; sectionId: string; role: Role }
type Request = { name: string; modelId: string }
export type StoryboardPhaseModelFactory = (modelId: string, promptEngine: PromptEngine, assertActive: () => void) => LLMModel
/**
 * One late phase (activity answer or visual review) a settled attempt was
 * granted, as that attempt observed it: how many times it rendered the
 * phase's prompt and, after the only render returned to the caller, the
 * evaluator's original prepared evidence. Attempt-local: never carried across
 * attempts. Input identity only; no execution, freshness or consent claim.
 */
export type StoryboardSettledPhase = Readonly<{ sectionId: string; role: "answer" | "review"; modelId: string; renders: number; evidence: unknown }>
const refuse = () => new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "The rendering attempt is no longer active. Try again.")

/** Operation-owned state. Neither renderer context nor wire fields issue scope. */
export function createStoryboardPromptPhases(pair: StoryboardAdmission, witness: ReturnType<typeof captureCurrentBookWriter>,
  admittedAtMs: number, admittedPageIds: readonly string[], originalEngine: PromptEngine,
  resolveConfig: Parameters<typeof buildRenderSectionInputs>[1], mode: "stage" | "targeted" | "cli", signal?: AbortSignal) {
  const owner = Object.freeze({})
  const requests = storyboardInputRequests(pair.captured.config).prompts
  const evaluator = createLatePromptPhaseEvaluator(pair.captured.prompts, owner,
    pair.snapshot.pages.filter(page => admittedPageIds.includes(page.pageId)).flatMap(page => page.sectionIds.flatMap(sectionId =>
      (["initial", "answer", "review"] as const).map(role => ({ pageId: page.pageId, sectionId, role, requests })))),
    witness, { admittedAtMs }, signal)
  const attempts = new Map<string, { revoke(): void; assertActive(): void; assertSettled(): void; settledPhases(): readonly StoryboardSettledPhase[] }>()
  let disposed = false
  const assertOperation = () => { signal?.throwIfAborted(); if (disposed) throw refuse(); witness.assertActive() }
  return {
    begin(input: RenderPageInput, createModel: StoryboardPhaseModelFactory, attemptSignal?: AbortSignal) {
      assertOperation()
      attempts.get(input.pageId)?.revoke()
      attempts.delete(input.pageId)
      let revoked = false, sealed = false, pending = 0, failed = false
      const assertActive = () => { assertOperation(); attemptSignal?.throwIfAborted(); if (revoked || sealed) throw refuse() }
      const grants = new Map<string, Request>()
      const key = (scope: Scope) => JSON.stringify([scope.pageId, scope.sectionId, scope.role])
      // Per granted late role of THIS attempt only. Dropped on failure and on
      // revoking an unsealed attempt. A sealed attempt can render nothing more;
      // revoking it is cleanup (a section re-render revokes before its
      // publication commits), so it keeps exactly what it settled with, as its
      // existing publication authority (`assertPage`) does.
      const observed = new Map<string, { renders: number; evidence?: unknown }>()
      for (const { section, config, sectionInput } of buildRenderSectionInputs(input, resolveConfig, { signal: attemptSignal })) {
        if (config.renderType !== "llm" && config.renderType !== "activity") continue
        const scope = { pageId: input.pageId, sectionId: section.sectionId }
        grants.set(key({ ...scope, role: "initial" }), { name: config.promptName, modelId: config.modelId })
        if (config.renderType === "activity" && config.answerPromptName && section.sectionType !== "activity_ordering")
          grants.set(key({ ...scope, role: "answer" }), { name: config.answerPromptName, modelId: config.modelId })
        if (mode !== "cli" && config.visualRefinement?.enabled) {
          const { userInstructions } = buildLlmRenderPromptContext(sectionInput, config)
          grants.set(key({ ...scope, role: "review" }), {
            name: resolveVisualReviewPrompt(config.visualRefinement.promptName, !!userInstructions),
            modelId: resolveVisualReviewModelId(pair.captured.config),
          })
        }
      }
      const models = new Map<string, LLMModel>()
      const attempt = { revoke() { revoked = true; if (!sealed) observed.clear() }, assertActive,
        complete() { assertActive(); if (pending || failed) throw refuse(); sealed = true },
        assertSettled() { assertOperation(); attemptSignal?.throwIfAborted(); if (!sealed || pending || failed) throw refuse() },
        settledPhases(): readonly StoryboardSettledPhase[] {
          attempt.assertSettled()
          return Object.freeze([...grants].flatMap(([id, grant]) => {
            const [, sectionId, role] = JSON.parse(id) as [string, string, Role]
            if (role === "initial") return []
            const seen = observed.get(id)
            return [Object.freeze({ sectionId, role, modelId: grant.modelId, renders: seen?.renders ?? 0, evidence: seen?.evidence })]
          }))
        } }
      attempts.set(input.pageId, attempt)
      const phaseModel: NonNullable<RenderExecutionOptions["phaseModel"]> = candidate => {
        const scope = { ...candidate }
        assertActive()
        const grant = grants.get(key(scope))
        if (!grant || scope.pageId !== input.pageId) throw refuse()
        const old = models.get(key(scope)); if (old) return old
        const checkRequest = (name: string, modelId?: string) => {
          assertActive(); if (name !== grant.name || modelId !== undefined && modelId !== grant.modelId) throw refuse()
        }
        const engine: PromptEngine = {
          fingerprint(name, options) { checkRequest(name, options?.modelId); return originalEngine.fingerprint(name, { ...options, modelId: grant.modelId }) },
          resolvePrompt(name, options) { checkRequest(name, options?.modelId); return originalEngine.resolvePrompt(name, { ...options, modelId: grant.modelId }) },
          async renderText(name, context, options) {
            checkRequest(name, options?.modelId)
            if (scope.role !== "initial") throw new Error("Text rendering is unavailable for this prompt phase")
            const text = await originalEngine.renderText(name, context, { ...options, modelId: grant.modelId })
            assertActive(); return text
          },
          async renderPrompt(name, context, options) {
            checkRequest(name, options?.modelId)
            // The evaluator snapshots context before its first await; use an
            // owned copy again for exact consume identity after asynchronous work.
            const copy = structuredClone(context)
            pending++
            // Every render of a late role counts, whether or not it completes.
            const seen = scope.role === "initial" ? undefined : observed.get(key(scope)) ?? { renders: 0 }
            if (seen) { seen.renders++; observed.set(key(scope), seen) }
            try {
              if (scope.role === "initial") {
                const messages = await originalEngine.renderPrompt(name, copy, { ...options, modelId: grant.modelId })
                assertActive(); return messages
              }
              const prepared = await evaluator.prepare(owner, scope, grant, copy)
              assertActive()
              const messages = evaluator.consume(owner, scope, grant, copy, prepared)
              assertActive()
              // Retained only once consume returned for this still-active attempt.
              seen!.evidence ??= prepared.evidence
              return messages
            } catch (error) {
              failed = true
              observed.clear()
              assertActive()
              const ambiguity = globalPromptAmbiguity(error)
              if (ambiguity) throw new StoryboardGlobalPromptAmbiguityError({ kind: "global-prompt-ambiguous", promptName: ambiguity.logicalName })
              throw error
            } finally { pending-- }
          },
        }
        const model = createModel(grant.modelId, engine, assertActive)
        models.set(key(scope), model)
        return model
      }
      return { input, phaseModel, assertActive, complete: attempt.complete, revoke: attempt.revoke }
    },
    revokePage(pageId: string) { attempts.get(pageId)?.revoke(); attempts.delete(pageId) },
    assertPage(pageId: string) { const attempt = attempts.get(pageId); if (!attempt) throw refuse(); attempt.assertSettled() },
    /** The late phases of the page's current attempt, only once it is settled. */
    settledPhases(pageId: string) { const attempt = attempts.get(pageId); if (!attempt) throw refuse(); return attempt.settledPhases() },
    dispose() { if (disposed) return; disposed = true; for (const attempt of attempts.values()) attempt.revoke(); attempts.clear(); evaluator.dispose() },
  }
}
