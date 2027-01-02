import { z } from "zod"
import {
  LegacyFamilyProjection,
  PromptLegacyConsumer,
  PromptLegacyObservation,
  PromptRevision,
  PromptRootId,
  PromptSha256,
  PromptShippedBase,
} from "./prompt-storage.js"
import { STEP_TASK_MODEL_TARGETS, TaskModelSource } from "./task-models.js"
import { QualifiedModelId } from "./model-id.js"

/**
 * SPEC-0011 slice C (#1367): the frozen prompt input one consumer operation
 * renders, captured once at admission and shared by its execution, its input
 * fingerprint and the API prompt read.
 *
 * Before D (#1368) every production caller uses `legacy` precedence: the
 * historical model-first resolution over the book and prompts roots, with the
 * book's new-format namespace store not read at all. `namespace` precedence is
 * C's read capability for initialized families; it is reached only through an
 * explicit parameter and is not activated by this slice.
 */
export const PromptPrecedence = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("legacy") }).strict(),
  z.object({ mode: z.literal("namespace"), bookRootId: PromptRootId }).strict(),
])
export type PromptPrecedence = z.infer<typeof PromptPrecedence>

/** A prompt or variant name as the prompt routes accept it. */
export const PromptInputName = z.string().regex(/^[A-Za-z0-9_]{1,160}$/)
export type PromptInputName = z.infer<typeof PromptInputName>

/**
 * A render strategy as the API identifies its task (`render_strategies.<name>`,
 * `TaskModelEntry.id`). Strategy names are free-form config keys; the prefix
 * keeps them apart from step `configKey`s, including a strategy that shares a
 * step's name.
 */
export const RenderStrategyPromptInputTask = z.string().regex(/^render_strategies\.[^\u0000-\u001f\u007f]{1,200}$/)
export type RenderStrategyPromptInputTask = z.infer<typeof RenderStrategyPromptInputTask>

/**
 * A pre-book setup operation (SPEC-0011: "Pre-book setup uses global + bundled
 * roots; only an owned book contributes a book root"). The value is the
 * operation's existing identity, its call-log step in `@adt/storage`:
 * `SETUP_CHAT_LOG_STEP` (the Add Book assistant's chat) or
 * `SETUP_RECOMMENDER_LOG_STEP` (auto mode's two PDF readings). A setup task has
 * no book root and is never a step.
 */
export const SetupPromptInputTask = z.enum(["setup-chat", "setup-recommender"])
export type SetupPromptInputTask = z.infer<typeof SetupPromptInputTask>

/**
 * A pipeline step that runs on an image model, by its PIPELINE step name:
 * `image-translation` (also its call-log `taskType` and output identity kind).
 * It is not a `STEP_TASK_MODEL_TARGETS` task: its config pins `image_model`,
 * not `model`. Its model is that own pin (`own`), else the book/platform image
 * default (`default_image_generation_model`, else the built-in image model:
 * `default`). Nothing is inherited, so a `task` source is never true. Book-owned;
 * legacy precedence only before D.
 */
export const ImageStepPromptInputTask = z.enum(["image-translation"])
export type ImageStepPromptInputTask = z.infer<typeof ImageStepPromptInputTask>

/**
 * A book-owned page operation that is not a pipeline step, by its existing
 * call-log task type: `image-generation` is the Storyboard image generator's
 * `taskType` ("Generate new", prompt `ai_image_generation`). Its model is the
 * task-specific default (`default_image_generation_model`, else the built-in
 * image model), with no own pin and no inheritance, so its model source is
 * always `default`. Legacy precedence only before D.
 */
export const BookOperationPromptInputTask = z.enum(["image-generation"])
export type BookOperationPromptInputTask = z.infer<typeof BookOperationPromptInputTask>

/**
 * The hard-default web render, by its existing call-log task type: when no
 * render strategy is selected, web rendering falls back to the LLM render
 * (prompt `web_generation_html`, call-log `taskType` `web-rendering`). It is
 * not a strategy and never names one. Its model is `default_model`, else the
 * built-in default model, with no own pin and no inheritance, so its model
 * source is always `default`. Legacy precedence only before D. Callers take
 * this identity from the web-rendering resolver, never construct it.
 */
export const HardDefaultRenderPromptInputTask = z.enum(["web-rendering"])
export type HardDefaultRenderPromptInputTask = z.infer<typeof HardDefaultRenderPromptInputTask>

/** A step task in `STEP_TASK_MODEL_TARGETS` by its `configKey`, a render strategy, a setup task, an image step, a book operation or the hard-default render. */
export const PromptInputTask = z.union([
  PromptLegacyConsumer.shape.task.refine(
    (task) => STEP_TASK_MODEL_TARGETS.some((target) => target.configKey === task),
    "unknown step task",
  ),
  RenderStrategyPromptInputTask,
  SetupPromptInputTask,
  ImageStepPromptInputTask,
  BookOperationPromptInputTask,
  HardDefaultRenderPromptInputTask,
])

/**
 * What a caller asks the producer for. Parsed before any filesystem access;
 * the effective model is normalized as a qualified model id (provider lower-cased,
 * model part case-preserved).
 */
export const CaptureTaskPromptInputRequest = z
  .object({
    name: PromptInputName,
    task: PromptInputTask,
    model: z.object({ effective: QualifiedModelId, source: TaskModelSource }).strict(),
    basePromptModelId: QualifiedModelId,
    /** `book: null` (explicit, never omitted) is the no-book form: setup tasks only, legacy precedence only. */
    roots: z.object({ book: z.string().min(1).max(4096).nullable(), prompts: z.string().min(1).max(4096) }).strict(),
    precedence: PromptPrecedence,
  })
  .strict()
  // Only an owned book contributes a book root: a setup task has none, every other task has one.
  .refine((request) => (request.roots.book === null) === SetupPromptInputTask.safeParse(request.task).success, {
    path: ["roots", "book"], message: "a setup task has no book root (null); every other task requires one",
  })
  // Namespace precedence reads a book family, so it needs a book root.
  .refine((request) => request.roots.book !== null || request.precedence.mode === "legacy", {
    path: ["precedence"], message: "a request without a book root uses legacy precedence",
  })
  // #1495's legacy projection names step consumers only, so a render strategy
  // is read with legacy precedence until D extends that consumer identity.
  .refine((request) => request.precedence.mode === "legacy" || !RenderStrategyPromptInputTask.safeParse(request.task).success, {
    path: ["precedence"], message: "render-strategy tasks use legacy precedence before D",
  })
  // The same holds for an image step, which #1495's projection does not name either.
  .refine((request) => request.precedence.mode === "legacy" || !ImageStepPromptInputTask.safeParse(request.task).success, {
    path: ["precedence"], message: "image-step tasks use legacy precedence before D",
  })
  // An image step's model is its own pin or the image default; it inherits from no task.
  .refine((request) => !ImageStepPromptInputTask.safeParse(request.task).success || request.model.source.kind !== "task", {
    path: ["model", "source"], message: "an image-step task's model source is its own pin or the image default",
  })
  // The same holds for a book operation, which #1495's projection does not name either.
  .refine((request) => request.precedence.mode === "legacy" || !BookOperationPromptInputTask.safeParse(request.task).success, {
    path: ["precedence"], message: "book-operation tasks use legacy precedence before D",
  })
  // A book operation runs on its task-specific default model: no own pin, no inheritance.
  .refine((request) => !BookOperationPromptInputTask.safeParse(request.task).success || request.model.source.kind === "default", {
    path: ["model", "source"], message: "a book-operation task's model source is its task-specific default",
  })
  // The hard-default render is not in #1495's projection either.
  .refine((request) => request.precedence.mode === "legacy" || !HardDefaultRenderPromptInputTask.safeParse(request.task).success, {
    path: ["precedence"], message: "the hard-default render task uses legacy precedence before D",
  })
  // It runs on the default model: no own pin, no inheritance.
  .refine((request) => !HardDefaultRenderPromptInputTask.safeParse(request.task).success || request.model.source.kind === "default", {
    path: ["model", "source"], message: "the hard-default render task's model source is the default model",
  })
export type CaptureTaskPromptInputRequest = z.input<typeof CaptureTaskPromptInputRequest>

/**
 * What the reader knows about the book family's namespace. `not-observed`:
 * legacy precedence never reads it, so no absence is claimed. `no-book-root`:
 * there is no book root, either because the request has none (setup) or because the
 * namespace read found no book directory.
 */
export const PromptInputNamespace = z.discriminatedUnion("status", [
  z.object({ status: z.literal("not-observed") }).strict(),
  z.object({ status: z.literal("no-book-root") }).strict(),
  z
    .object({
      status: z.literal("observed"),
      state: z.enum(["legacy", "materialized", "unresolved"]),
      revision: PromptRevision,
      generation: z.number().int().positive().nullable(),
      selectionId: z.string().uuid().nullable(),
    })
    .strict(),
])
export type PromptInputNamespace = z.infer<typeof PromptInputNamespace>

/**
 * Read revision of the whole input: binds the precedence, namespace identity,
 * task, effective model, selection, opaque capture-root identities and the
 * captured closure (so a flat-file edit, another root or a same-byte new
 * version each change it). Content identity is kept separately in `content`.
 */
export const PromptInputRevision = z.string().regex(/^pi1-[a-f0-9]{64}$/)
export type PromptInputRevision = z.infer<typeof PromptInputRevision>

/** A legacy observation, or `not-observed` when the reader did not consult it. */
export const PromptInputLegacyObservation = z.union([
  PromptLegacyObservation,
  z.object({ status: z.literal("not-observed") }).strict(),
])
export type PromptInputLegacyObservation = z.infer<typeof PromptInputLegacyObservation>

/**
 * Which source the operation renders and why. `tier` `prompts-dir` cannot tell a
 * global override from a shipped default (both live in `PROMPTS_DIR` before D),
 * so provenance stays unknown rather than guessed. `sourceId` is a logical
 * identity, never a host path.
 */
export const PromptInputSelection = z
  .object({
    kind: z.enum(["legacy-file", "namespace-version", "namespace-unresolved-entry", "namespace-inherit"]),
    tier: z.enum(["book", "prompts-dir"]),
    sourceId: z.string().min(1).max(1024),
    resolvedName: PromptInputName,
    /** Legacy `.versions` file name, or the namespace version id. */
    version: z.string().min(1).max(256).nullable(),
  })
  .strict()
export type PromptInputSelection = z.infer<typeof PromptInputSelection>

export const CapturedPromptInput = z
  .object({
    format: z.literal(1),
    name: PromptInputName,
    task: z.union([PromptLegacyConsumer.shape.task, RenderStrategyPromptInputTask, SetupPromptInputTask, ImageStepPromptInputTask, BookOperationPromptInputTask, HardDefaultRenderPromptInputTask]),
    model: z
      .object({
        /** The model the task runs with, resolved upstream (step: `STEP_TASK_MODEL_TARGETS`; strategy: its own `model`, else the default; image step: its own image model, else the image default; book operation: its task-specific default; hard-default render: the default model). */
        effective: z.string().min(1).max(256),
        source: TaskModelSource,
        /** Canonical id used for variant lookup; null when it is the base prompt model. */
        promptModelId: z.string().min(1).max(256).nullable(),
      })
      .strict(),
    precedence: z.enum(["legacy", "namespace"]),
    namespace: PromptInputNamespace,
    selection: PromptInputSelection,
    revision: PromptInputRevision,
    /** Content identity: the selected template bytes and the whole captured closure. */
    content: z.object({ sha256: PromptSha256, closureDigest: PromptSha256 }).strict(),
    /**
     * The legacy reader's book-root result for this consumer's model edit and
     * the base family. Under legacy precedence it is taken from the execution
     * capture alone, so a base shadowed by a variant is `not-observed`; under
     * namespace precedence with no committed namespace it is a separate
     * book-only observation (`unavailable` if unreadable); for an initialized
     * family legacy files are not consulted. Evidence for D, never a selection.
     */
    legacyBookObservations: z
      .object({ modelEdit: PromptInputLegacyObservation, baseEdit: PromptInputLegacyObservation })
      .strict(),
    provenance: z.object({ shippedBase: PromptShippedBase }).strict(),
    /**
     * #1495's prediction for this single consumer, only when the namespace was
     * observed. Evidence for a later comparison, never used to choose bytes and
     * never a claim of migration or consent equivalence.
     */
    projection: LegacyFamilyProjection.nullable(),
  })
  .strict()
export type CapturedPromptInput = z.infer<typeof CapturedPromptInput>

/**
 * Revision of a consumed late-phase record. A namespace distinct from `pi1-`:
 * it binds the phase, task, effective model, selection, dependency hashes,
 * context digest, capture-root identities, capture digest and the evaluator's
 * phase digest. An input identity, never a freshness, consent or staleness key.
 */
export const PromptPhaseInputRevision = z.string().regex(/^pp1-[a-f0-9]{64}$/)
export type PromptPhaseInputRevision = z.infer<typeof PromptPhaseInputRevision>

/** The late Storyboard prompt phases the evaluator prepares and consumes. The initial render is a static admission (`CapturedPromptInput`). */
export const PromptPhaseRole = z.enum(["answer", "review"])
export type PromptPhaseRole = z.infer<typeof PromptPhaseRole>

/** answer: the activity strategy's own task; review: the `visual_review` step. */
export const PromptPhaseInputTask = z.union([RenderStrategyPromptInputTask, z.literal("visual_review")])
export type PromptPhaseInputTask = z.infer<typeof PromptPhaseInputTask>

const NotObserved = z.object({ status: z.literal("not-observed") }).strict()

/**
 * SPEC-0011 C (#1367): what one consumed late prompt phase (activity answer or
 * visual review) actually rendered, derived without reading from the evidence
 * the late phase evaluator issued and the session consumed. Distinct from
 * `CapturedPromptInput`, whose `closureDigest` describes a static closure: a
 * late phase may resolve render-time includes through the late readers, so its
 * record lists the exact dependency files it read instead.
 *
 * Hash semantics: `content.sha256` and each dependency `sha256` are of the raw
 * UTF-8 source bytes the phase read; `contextDigest` is the identity of the
 * render context copy; `capture` is the identity of the admitted capture the
 * evaluator was built from; `phaseDigest` is the evaluator's identity of all
 * phase evidence. None of them, nor the revision, is semantic freshness, and
 * none is a consent, staleness or protection key.
 *
 * It is not execution evidence: consumption means the rendered messages were
 * handed to the caller, not that a provider ran or that an output was
 * published. Only the consumer that publishes the output may attach it.
 */
export const CapturedPromptPhaseInput = z
  .object({
    format: z.literal(1),
    kind: z.literal("prompt-phase"),
    phase: PromptPhaseRole,
    name: PromptInputName,
    task: PromptPhaseInputTask,
    model: z
      .object({
        /** The model the phase ran with: the strategy's (answer) or the visual review model (review). */
        effective: z.string().min(1).max(256),
        source: TaskModelSource,
        /** Canonical id used for variant lookup; null when it is the base prompt model. */
        promptModelId: z.string().min(1).max(256).nullable(),
      })
      .strict(),
    precedence: z.literal("legacy"),
    namespace: NotObserved,
    selection: PromptInputSelection.extend({ kind: z.literal("legacy-file") }).strict(),
    revision: PromptPhaseInputRevision,
    content: z
      .object({
        /** Raw bytes of the selected entry template. */
        sha256: PromptSha256,
        /** Files the Liquid body read (includes, renders, layouts), as first observed; absences are bound by `phaseDigest` only. */
        dependencies: z
          .array(z.object({ sourceId: z.string().regex(/^\d+:/).max(1024), sha256: PromptSha256, bytes: z.number().int().nonnegative() }).strict())
          .max(4096),
        contextDigest: PromptSha256,
        phaseDigest: PromptSha256,
        capture: z
          .object({ digest: PromptSha256, kind: z.enum(["captured-liquid-sources", "captured-prompt-contexts"]), complete: z.boolean() })
          .strict(),
      })
      .strict(),
    /** Not read for a late phase; evidence for D only through a static record. */
    legacyBookObservations: z.object({ modelEdit: NotObserved, baseEdit: NotObserved }).strict(),
    provenance: z.object({ shippedBase: PromptShippedBase }).strict(),
    projection: z.null(),
  })
  .strict()
  .refine((record) => (record.phase === "review") === (record.task === "visual_review"), {
    path: ["task"], message: "an answer phase runs under its render strategy; a review phase under visual_review",
  })
export type CapturedPromptPhaseInput = z.infer<typeof CapturedPromptPhaseInput>

/**
 * Revision of an evaluated initial render record. A namespace distinct from
 * `pi1-` (static admission) and from a consumed late phase: it binds the task,
 * effective model, selection, dependency hashes, context digest, capture-root
 * identities, capture digest and the capture's own evaluation digest. An input
 * identity, never a freshness, consent or staleness key.
 */
export const PromptEvaluatedInputRevision = z.string().regex(/^pe1-[a-f0-9]{64}$/)
export type PromptEvaluatedInputRevision = z.infer<typeof PromptEvaluatedInputRevision>

const EvaluatedNotObserved = z.object({ status: z.literal("not-observed") }).strict()

/**
 * SPEC-0011 C (#1367): the initial render of a named LLM render strategy, or of
 * the hard-default web render, whose prompt reaches a render-time (dynamic) include, as the operation's context
 * capture (`capturePromptContexts`) evaluated it at admission with the exact
 * context that section renders with. Derived without reading, from that
 * factory-issued capture's own evaluation evidence. Distinct from
 * `CapturedPromptInput`, whose `closureDigest` describes a static closure that
 * a render-time target cannot have, and from a consumed late-phase record: an
 * evaluation at admission is not a consumption.
 *
 * Hash semantics: `content.sha256` and each dependency `sha256` are of the raw
 * UTF-8 source bytes the evaluation read; `contextDigest` is the identity of
 * the evaluated context copy; `capture` is the identity of the whole admitted
 * context capture; `evaluationDigest` is the capture's identity of this
 * evaluation's evidence, absences and selection lookups included. None of
 * them, nor the revision, is semantic freshness, and none is a consent,
 * staleness or protection key.
 *
 * It is not execution evidence: the capture's context-bound engine renders
 * only prepared contexts, but only the consumer that publishes the output may
 * attach the record, and it attests nothing about a provider call.
 */
export const CapturedEvaluatedPromptInput = z
  .object({
    format: z.literal(1),
    kind: z.literal("prompt-evaluated"),
    /** The initial render phase; late answer and review phases are consumed-phase records. */
    phase: z.literal("render"),
    name: PromptInputName,
    /** The render's existing identity: a named strategy, or the hard-default `web-rendering`. */
    task: z.union([RenderStrategyPromptInputTask, HardDefaultRenderPromptInputTask]),
    model: z
      .object({
        /** The model the render runs with: the strategy's own `model`, else the default (always the default for the hard-default render). */
        effective: z.string().min(1).max(256),
        source: TaskModelSource,
        /** Canonical id used for variant lookup; null when it is the base prompt model. */
        promptModelId: z.string().min(1).max(256).nullable(),
      })
      .strict(),
    precedence: z.literal("legacy"),
    namespace: EvaluatedNotObserved,
    selection: PromptInputSelection.extend({ kind: z.literal("legacy-file") }).strict(),
    revision: PromptEvaluatedInputRevision,
    content: z
      .object({
        /** Raw bytes of the selected entry template. */
        sha256: PromptSha256,
        /** Files the Liquid body read (includes, renders, layouts), as first observed; absences are bound by `evaluationDigest` only. */
        dependencies: z
          .array(z.object({ sourceId: z.string().regex(/^\d+:/).max(1024), sha256: PromptSha256, bytes: z.number().int().nonnegative() }).strict())
          .max(4096),
        contextDigest: PromptSha256,
        evaluationDigest: PromptSha256,
        capture: z.object({ digest: PromptSha256, complete: z.boolean() }).strict(),
      })
      .strict(),
    /** Not read for an evaluated render; evidence for D only through a static record. */
    legacyBookObservations: z.object({ modelEdit: EvaluatedNotObserved, baseEdit: EvaluatedNotObserved }).strict(),
    provenance: z.object({ shippedBase: PromptShippedBase }).strict(),
    projection: z.null(),
  })
  .strict()
export type CapturedEvaluatedPromptInput = z.infer<typeof CapturedEvaluatedPromptInput>
