/**
 * SPEC-0011 slice C (#1367): the one producer of a consumer's frozen prompt
 * input. It captures the selected template and its literal includes once
 * (`capturePromptSources`), returns an engine that can only render and
 * fingerprint those captured bytes, and a Zod-validated record of what was
 * selected, from where, for which effective model, with selection identity
 * kept apart from content identity.
 *
 * Precedence is an explicit parameter. Production passes `legacy` until D
 * (#1368) activates the new precedence: the historical model-first lookup over
 * [book prompts, PROMPTS_DIR], with the book's `.prompt-store` never read.
 * `namespace` is C's read of an initialized book family (selected version,
 * inherit, unresolved snapshot) and is reached only when a caller asks for it.
 * Reads take no gate and write nothing; an unreadable or corrupt required input
 * throws before any provider call and is never treated as absent.
 *
 * No book root (`roots.book: null`, setup tasks only, legacy only): the capture
 * runs over the shared prompts root alone, as pre-book setup does. The record
 * says `no-book-root`, claims no book evidence (`not-observed`, never `absent`
 * under a root that does not exist), tier `prompts-dir` and no projection.
 * `sourceId` keeps the resolver's root-index form (`<index>:<path>`): with no
 * book the prompts root is index 0, so a sourceId alone never implies a tier.
 *
 * An operation that admitted one static capture for several prompts (e.g. one
 * per render strategy) derives each executed prompt's legacy record from that
 * capture with `deriveAdmittedPromptInput`, without re-reading: its closure is
 * the whole admission, not one request. Only non-dynamic requests are derivable.
 *
 * Compatibility boundary:
 * - legacy: only the lookup that execution needs is captured. Evidence about the
 *   book's model edit and base is read back from that capture, so a base that a
 *   variant shadows is `not-observed`, never read and never able to block.
 * - namespace, family still legacy: execution is the legacy capture; a separate
 *   book-only observation feeds #1495's projection and records `unavailable`
 *   (never absence) when it cannot be read.
 * - namespace, family initialized: the committed selection decides. No legacy
 *   discovery runs, so an unused legacy file cannot block it; includes resolve
 *   through the normal roots. Inherit suppresses only the book's copy of the
 *   requested family, never the book's partials.
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import {
  CapturedEvaluatedPromptInput,
  CapturedPromptInput,
  CapturedPromptPhaseInput,
  CaptureTaskPromptInputRequest,
  PromptPhaseRole,
  HardDefaultRenderPromptInputTask,
  RenderStrategyPromptInputTask,
  PROMPT_LEGACY_EVIDENCE_FORMAT,
  PromptLegacyEvidence,
  promptLegacyEvidenceCanonical,
  type LegacyFamilyProjection,
  type PromptLegacyCopySource,
  type PromptLegacyEvidenceEntry,
  type PromptInputLegacyObservation,
  type PromptInputNamespace,
  type PromptInputSelection,
  type PromptLegacyObservation,
  type PromptNamespaceState,
  type TaskModelSource,
} from "@adt/types"
import {
  capturePromptSources,
  capturedRootIdentities,
  consumedPromptPhaseEvidence,
  createPromptEngine,
  evaluatedContextCaptureEvidence,
  isCapturedLiquidSources,
  isCapturedPromptContexts,
  promptNameForModel,
  resolvePromptDependencies,
  resolvePromptModelId,
  type CapturedPromptContexts,
  type CapturedPromptSources,
  type PromptEngine,
} from "./prompt.js"
import { readPromptNamespace } from "./prompt-store-read.js"
import { projectLegacyFamilySelection } from "./legacy-family-projection.js"

/**
 * `legacy-diverged`: an initialized book family's legacy files no longer match
 * the evidence recorded when it was first published (a write by a pre-D build).
 */
export type PromptInputUnavailableReason = "missing" | "unreadable" | "namespace-unavailable" | "legacy-diverged"

/** A required prompt input could not be read coherently. Raised before any provider call. */
export class PromptInputUnavailableError extends Error {
  readonly code = "PROMPT_INPUT_UNAVAILABLE"
  constructor(readonly prompt: string, readonly reason: PromptInputUnavailableReason, options?: { cause?: unknown }) {
    super(reason === "missing"
      ? `Prompt not found: ${prompt}`
      : reason === "legacy-diverged"
        ? `Prompt ${prompt} was changed outside its saved history. Reload it, then retry.`
        : `Prompt ${prompt} could not be read. Fix or restore the saved prompt, then retry.`, options)
    this.name = "PromptInputUnavailableError"
  }
}

/** The request itself is invalid (name, task, model or roots). Raised before any filesystem access. */
export class PromptInputRequestError extends Error {
  readonly code = "PROMPT_INPUT_INVALID"
  constructor(readonly issues: readonly string[]) {
    super(`Invalid prompt input request: ${issues.join("; ")}`)
    this.name = "PromptInputRequestError"
  }
}

export interface CaptureTaskPromptInputOptions {
  /** Prompt (family) name the task renders. */
  name: string
  /** The consuming task's `configKey` in `STEP_TASK_MODEL_TARGETS`, a render strategy, or a setup task. */
  task: string
  /** Effective model and its source, resolved upstream (`resolveTaskModel`). */
  model: { effective: string; source: TaskModelSource }
  basePromptModelId: string
  /** `book: null` only for a setup task: the operation has no book. */
  roots: { book: string | null; prompts: string }
  precedence: CaptureTaskPromptInputRequest["precedence"]
}

export interface FrozenPromptInput {
  readonly input: CapturedPromptInput
  readonly capture: CapturedPromptSources
  /** The selected template bytes (`input.content.sha256` is their digest). */
  readonly content: string
  /** Renders and fingerprints only the captured bytes. */
  readonly engine: PromptEngine
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")
const BOOK_ROOT = "0:"
const NO_BOUND_INPUTS = "0".repeat(64)
const NOT_OBSERVED = Object.freeze({ status: "not-observed" as const })

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

function capture(name: string, roots: string[], options: Parameters<typeof capturePromptSources>[1]): CapturedPromptSources {
  try { return capturePromptSources(roots, options) }
  catch (cause) { throw new PromptInputUnavailableError(name, "unreadable", { cause }) }
}

/**
 * What the capture resolved for `modelId`, read back from the capture alone.
 * `resolver` is the factory-issued capture whose sources these are: the
 * capture itself, or the context capture that owns this static view.
 */
function resolved(captured: CapturedPromptSources, name: string, modelId: string | undefined, resolver: CapturedPromptSources | CapturedPromptContexts = captured) {
  const request = captured.requests.find((entry) => entry.name === name && entry.modelId === resolvePromptModelId(modelId, captured.basePromptModelId))
  if (!request?.resolved) return null
  const resolution = resolvePromptDependencies(resolver, name, { modelId }).resolution
  if (!resolution) throw new PromptInputUnavailableError(name, "unreadable")
  const content = captured.files.get(resolution.filePath)
  if (content === undefined) throw new PromptInputUnavailableError(name, "unreadable")
  const versioned = resolution.filePath.split(path.sep).includes(".versions")
  return { sourceId: request.resolved, resolution, content, version: versioned ? path.basename(resolution.filePath) : null }
}
type Resolved = NonNullable<ReturnType<typeof resolved>>

const present = (entry: Resolved): PromptLegacyObservation =>
  ({ status: "present", sourceId: entry.sourceId, contentSha256: sha256(entry.content) })

/**
 * Book evidence read back from the execution capture alone. The legacy lookup
 * tries the model variant across every root, then the base across every root,
 * so whichever tier won tells what the book did or did not hold for the lookups
 * that actually ran; a lookup that never ran is `not-observed`.
 */
function evidenceFromExecution(own: Resolved, name: string, promptModelId: string | null) {
  const variant = own.resolution.resolvedName !== name
  const fromBook = own.sourceId.startsWith(BOOK_ROOT)
  const modelEdit: PromptInputLegacyObservation = promptModelId === null
    ? NOT_OBSERVED
    : variant && fromBook ? present(own) : { status: "absent" }
  const baseEdit: PromptInputLegacyObservation = variant
    ? NOT_OBSERVED
    : fromBook ? present(own) : { status: "absent" }
  return { modelEdit, baseEdit }
}

/**
 * Book-only legacy observation for the projection, isolated from execution: the
 * book root alone may supply the family; includes may resolve anywhere. Any
 * failure is `unavailable`, never absence, and never blocks the read.
 */
function observeBook(book: string, prompts: string, name: string, modelId: string | undefined, basePromptModelId: string): PromptLegacyObservation {
  try {
    const observed = capturePromptSources([book, prompts], { requests: [{ name, modelId }], basePromptModelId, familyRoots: [book] })
    const entry = resolved(observed, name, modelId)
    if (!entry) return { status: "absent" }
    const variant = entry.resolution.resolvedName !== name
    return modelId !== undefined && !variant ? { status: "absent" } : present(entry)
  } catch {
    return { status: "unavailable" }
  }
}

function readNamespace(name: string, book: string, rootId: string, digest: string): PromptNamespaceState {
  try { return readPromptNamespace({ rootDir: book, rootId }, { scope: "book", family: name }, digest) }
  catch (cause) { throw new PromptInputUnavailableError(name, "namespace-unavailable", { cause }) }
}

const selectionIdOf = (state: PromptNamespaceState) => (state.state === "legacy" ? null : state.selection.selectionId)
const generationOf = (state: PromptNamespaceState) => (state.state === "legacy" ? null : state.generation)

type LegacyBookObservations = { modelEdit: PromptInputLegacyObservation; baseEdit: PromptInputLegacyObservation }
type SelectedSource = PromptInputSelection & { content: string }

/** A legacy-file selection: tier `book` only when there is a book root and it supplied the file. */
const legacySelection = (hasBook: boolean, entry: Resolved, kind: PromptInputSelection["kind"], sourceId: string): SelectedSource => ({
  kind, tier: hasBook && entry.sourceId.startsWith(BOOK_ROOT) ? "book" as const : "prompts-dir" as const, sourceId,
  resolvedName: entry.resolution.resolvedName, version: entry.version, content: entry.content,
})

/** The record over `chosen`: content binds the selected bytes and the whole capture's digest. */
function finalizeRecord(fields: {
  precedence: CaptureTaskPromptInputRequest["precedence"]["mode"]
  namespace: PromptInputNamespace
  task: string
  name: string
  model: { effective: string; source: TaskModelSource }
  promptModelId: string | null
  selected: SelectedSource
  legacyBookObservations: LegacyBookObservations
  projection: CapturedPromptInput["projection"]
  chosen: CapturedPromptSources
  /** The admission's root identities when `chosen` is a context capture's static view. */
  rootIdentities?: ReadonlyArray<string | null>
}): CapturedPromptInput {
  const { precedence, namespace, task, name, model, promptModelId, chosen } = fields
  const { content, ...selection } = fields.selected
  const revision = `pi1-${sha256(JSON.stringify([
    precedence, namespace, task, model.effective, promptModelId, name, selection,
    fields.rootIdentities ?? capturedRootIdentities(chosen), chosen.digest,
  ]))}`
  return deepFreeze(CapturedPromptInput.parse({
    format: 1, name, task,
    model: { effective: model.effective, source: model.source, promptModelId },
    precedence, namespace, selection, revision,
    content: { sha256: sha256(content), closureDigest: chosen.digest },
    legacyBookObservations: fields.legacyBookObservations,
    provenance: { shippedBase: { status: "unknown" } },
    projection: fields.projection,
  }))
}

const requestError = (issues: readonly { path: PropertyKey[]; message: string }[]) =>
  new PromptInputRequestError(issues.map((issue) => `${issue.path.join(".") || "request"}: ${issue.message}`))

export function captureTaskPromptInput(options: CaptureTaskPromptInputOptions): FrozenPromptInput {
  // Validate and normalize before any filesystem access.
  const parsed = CaptureTaskPromptInputRequest.safeParse(options)
  if (!parsed.success) throw requestError(parsed.error.issues)
  const { name, task, model, basePromptModelId, precedence } = parsed.data
  const book = parsed.data.roots.book === null ? null : path.resolve(parsed.data.roots.book)
  const prompts = path.resolve(parsed.data.roots.prompts)
  const promptModelId = resolvePromptModelId(model.effective, basePromptModelId)
  const execution = [{ name, modelId: model.effective }]
  // Namespace reads run only with a book root; the request schema guarantees it.
  const ownedBook = (): string => {
    if (book === null) throw new PromptInputRequestError(["roots.book: namespace precedence requires a book root"])
    return book
  }

  // 1. Namespace identity first, from committed state only.
  let namespace: PromptInputNamespace = book === null ? { status: "no-book-root" } : { status: "not-observed" }
  let state: PromptNamespaceState | null = null
  // The request schema admits namespace precedence only with a book root.
  if (precedence.mode === "namespace" && book !== null) {
    if (!fs.existsSync(book)) namespace = { status: "no-book-root" }
    else state = readNamespace(name, book, precedence.bookRootId, NO_BOUND_INPUTS)
  }

  // 2. Choose and capture the bytes.
  let chosen!: CapturedPromptSources
  let selected!: SelectedSource
  let legacyBookObservations: LegacyBookObservations
  let projection: CapturedPromptInput["projection"] = null

  const legacyFile = (entry: Resolved, kind: PromptInputSelection["kind"], sourceId: string) => legacySelection(book !== null, entry, kind, sourceId)
  const inherit = () => {
    // The book root stays a render root (its partials remain reachable); only
    // the requested family is suppressed there.
    chosen = capture(name, [ownedBook(), prompts], { requests: execution, basePromptModelId, familyRoots: [prompts] })
    const entry = resolved(chosen, name, model.effective)
    if (!entry) throw new PromptInputUnavailableError(name, "missing")
    selected = { ...legacyFile(entry, "namespace-inherit", `inherit:${entry.sourceId}`), tier: "prompts-dir" }
  }
  const bookVersion = (kind: "namespace-version" | "namespace-unresolved-entry", versionId: string, content: string) => {
    // Served at the book root's own lookup path for this model, so the family
    // edit wins for every model while includes still resolve through the roots.
    const resolvedName = promptNameForModel(name, model.effective, basePromptModelId)
    const draft = path.join(ownedBook(), ".versions", resolvedName, "__draft__.liquid")
    chosen = capture(name, [ownedBook(), prompts], { requests: execution, basePromptModelId, sourceOverrides: { [draft]: content } })
    const entry = resolved(chosen, name, model.effective)
    if (entry?.resolution.filePath !== draft) throw new PromptInputUnavailableError(name, "namespace-unavailable")
    selected = { kind, tier: "book", sourceId: `book-namespace:${name}@${versionId}`, resolvedName, version: versionId, content }
  }

  if (book === null) {
    // No book: the shared prompts root alone, and no book evidence to claim.
    chosen = capture(name, [prompts], { requests: execution, basePromptModelId })
    const own = resolved(chosen, name, model.effective)
    if (!own) throw new PromptInputUnavailableError(name, "missing")
    selected = legacyFile(own, "legacy-file", own.sourceId)
    legacyBookObservations = { modelEdit: NOT_OBSERVED, baseEdit: NOT_OBSERVED }
  } else if (state === null || state.state === "legacy") {
    chosen = capture(name, [book, prompts], { requests: execution, basePromptModelId })
    const own = resolved(chosen, name, model.effective)
    if (!own) throw new PromptInputUnavailableError(name, "missing")
    selected = legacyFile(own, "legacy-file", own.sourceId)
    if (state === null) {
      legacyBookObservations = evidenceFromExecution(own, name, promptModelId)
    } else {
      const modelEdit: PromptLegacyObservation = promptModelId === null
        ? { status: "absent" } // the legacy reader never looks up a variant for the base prompt model
        : observeBook(book, prompts, name, model.effective, basePromptModelId)
      const baseEdit = observeBook(book, prompts, name, undefined, basePromptModelId)
      legacyBookObservations = { modelEdit, baseEdit }
      projection = projectLegacyFamilySelection({
        family: name, namespace: state, consumers: [{ task, modelId: model.effective }],
        modelEdits: [{ modelId: model.effective, observation: modelEdit }], baseEdit,
      })
    }
  } else {
    legacyBookObservations = { modelEdit: NOT_OBSERVED, baseEdit: NOT_OBSERVED }
    projection = { outcome: "initialized", state: state.state }
    if (state.state === "materialized") {
      if (state.selection.kind === "version" && state.selected) bookVersion("namespace-version", state.selected.metadata.versionId, state.selected.content)
      else if (state.selection.kind === "inherit") inherit()
      else throw new PromptInputUnavailableError(name, "namespace-unavailable")
    } else {
      // Exact, case-preserving candidate identity against the normalized effective model.
      const entry = state.snapshot.find((item) => item.candidate.kind === "model" && item.candidate.modelId === model.effective)
        ?? state.snapshot.find((item) => item.candidate.kind === "generic")
      if (entry) bookVersion("namespace-unresolved-entry", entry.metadata.versionId, entry.content)
      else inherit()
    }
  }

  // 3. Bind the namespace to what was captured and require it unchanged.
  if (state !== null) {
    if (state.state !== "legacy" && chosen.scope !== "closure") {
      // A render-time include target would need a whole-root re-read: refused.
      throw new PromptInputUnavailableError(name, "namespace-unavailable")
    }
    const bound = readNamespace(name, ownedBook(), precedence.mode === "namespace" ? precedence.bookRootId : "", chosen.digest)
    if (bound.state !== state.state || generationOf(bound) !== generationOf(state) || selectionIdOf(bound) !== selectionIdOf(state)) {
      throw new PromptInputUnavailableError(name, "namespace-unavailable")
    }
    namespace = { status: "observed", state: bound.state, revision: bound.revision, generation: generationOf(bound), selectionId: selectionIdOf(bound) }
  }

  const input = finalizeRecord({ precedence: precedence.mode, namespace, task, name, model, promptModelId, selected, legacyBookObservations, projection, chosen })
  return Object.freeze({ input, capture: chosen, content: selected.content, engine: createPromptEngine(chosen) })
}

export interface DeriveAdmittedPromptInputOptions {
  /** Prompt (family) name the operation actually executed. */
  name: string
  /** The consuming task (e.g. a render strategy); same request schema as `captureTaskPromptInput`. */
  task: string
  /** The model the operation actually executed, and its source. */
  model: { effective: string; source: TaskModelSource }
  /** Explicit root roles of the admission: `[book, prompts]`, or `[prompts]` when `book` is null. */
  roots: { book: string | null; prompts: string }
}

const sameRoots = (actual: readonly string[], expected: readonly string[]) =>
  actual.length === expected.length && actual.every((root, index) => root === expected[index])

/**
 * The legacy record for one executed request of a capture the operation already
 * admitted, derived from that capture alone: no filesystem access, no second
 * resolver, no re-read. Edits or deletions after admission cannot change it, so
 * it describes exactly the bytes the admitted engine renders.
 *
 * Supported contract: one admitted, non-dynamic (name, model) request of a
 * factory-issued versioned static capture whose roots and family roots are
 * exactly the stated roles, selected from a saved source, rendered through
 * `createPromptEngine(captured)` on that same capture. A factory-issued context
 * capture (`capturePromptContexts`) is the same admission for each of its
 * non-dynamic requests, whether or not it also evaluated contexts for other,
 * dynamic requests: such a request renders only its held static closure, for
 * any context (`createContextBoundPromptEngine`). Its record is derived from
 * the capture's own held view, and binds the capture's `digest` and root
 * identities.
 *
 * Hash semantics: `content.closureDigest` and the revision bind the WHOLE
 * admitted capture (`captured.digest`, every request it admitted), a stronger
 * operation closure than the per-request closure `captureTaskPromptInput`
 * records; two records derived from one admission share it, and a record's
 * revision changes when any other prompt of the admission changes. It is an
 * operation identity, not a per-prompt consent or replacement identity. For a
 * capture that admitted only this request the record equals `captureTaskPromptInput`'s.
 * Nothing here reads or reinterprets any protection digest.
 *
 * Refused rather than fabricated: a capture that is not a factory-issued static
 * prompt capture (template captures, look-alikes), roots that
 * do not match the stated roles (including a book-only admission), a request the
 * capture did not admit, a request with a render-time (dynamic) include, and a
 * selection served by a prospective source override (not a saved source).
 * Precedence is always legacy: namespace evidence cannot be observed without a read.
 */
export function deriveAdmittedPromptInput(admission: CapturedPromptSources | CapturedPromptContexts, options: DeriveAdmittedPromptInputOptions): CapturedPromptInput {
  let captured: CapturedPromptSources
  let rootIdentities: ReadonlyArray<string | null> | undefined
  if (isCapturedPromptContexts(admission)) {
    // Only this request's own static closure is described; a dynamic request is refused below.
    const evidence = evaluatedContextCaptureEvidence(admission)
    if (!evidence) throw new PromptInputRequestError(["capture: expected a factory-issued static prompt capture"])
    captured = evidence.sources
    rootIdentities = evidence.rootIdentities
  } else if (isCapturedLiquidSources(admission) && admission.versioned) {
    captured = admission
  } else {
    throw new PromptInputRequestError(["capture: expected a factory-issued static prompt capture"])
  }
  const parsed = CaptureTaskPromptInputRequest.safeParse({ ...options, basePromptModelId: captured.basePromptModelId, precedence: { mode: "legacy" } })
  if (!parsed.success) throw requestError(parsed.error.issues)
  const { name, task, model, basePromptModelId } = parsed.data
  const book = parsed.data.roots.book === null ? null : path.resolve(parsed.data.roots.book)
  const roots = book === null ? [path.resolve(parsed.data.roots.prompts)] : [book, path.resolve(parsed.data.roots.prompts)]
  if (!sameRoots(captured.roots, roots) || !sameRoots(captured.familyRoots, roots)) {
    throw new PromptInputRequestError(["roots: do not match the admitted capture's roots"])
  }
  const promptModelId = resolvePromptModelId(model.effective, basePromptModelId)
  const admitted = captured.requests.find((entry) => entry.name === name && entry.modelId === promptModelId)
  if (!admitted) throw new PromptInputRequestError([`name: ${name} was not admitted for model ${model.effective}`])
  // A render-time include is not described by the static capture; its operation renders from a context capture instead.
  if (admitted.dynamic) throw new PromptInputRequestError([`name: ${name} has a render-time include and is not derivable from a static capture`])
  const own = resolved(captured, name, model.effective, admission)
  if (!own) throw new PromptInputUnavailableError(name, "missing")
  if (captured.overrides.includes(own.resolution.filePath)) {
    throw new PromptInputRequestError([`name: ${name} is served by a prospective source override, not a saved source`])
  }
  return finalizeRecord({
    precedence: "legacy", namespace: book === null ? { status: "no-book-root" } : NOT_OBSERVED, task, name, model, promptModelId,
    selected: legacySelection(book !== null, own, "legacy-file", own.sourceId),
    legacyBookObservations: book === null ? { modelEdit: NOT_OBSERVED, baseEdit: NOT_OBSERVED } : evidenceFromExecution(own, name, promptModelId),
    projection: null, chosen: captured, rootIdentities,
  })
}

export interface DerivePromptPhaseInputOptions {
  /** The phase the caller published for; must equal the evidence's scope exactly. */
  scope: { pageId: string; sectionId: string; role: "answer" | "review" }
  /** answer: the activity strategy's `render_strategies.<name>`; review: `visual_review`. */
  task: string
  /** The model the phase ran with, and its source, from the caller's existing identity. */
  model: { effective: string; source: TaskModelSource }
  /** The admission's root roles `[book, prompts]`; must equal the issuing capture's roots. */
  roots: { book: string; prompts: string }
}

const TARGET = /^\d+:/
const OVERRIDE_ORIGINS = new Set(["override", "uninstalled-override"])

/**
 * The record of one consumed late prompt phase (activity answer or visual
 * review), derived from the late evaluator's own evidence alone: no filesystem
 * access, no second resolver, no re-read. Edits after the phase cannot change it.
 *
 * Accepted only for evidence this package's evaluator issued and whose
 * `consume` returned messages for that exact prepared identity; a structural
 * copy, a prepared but unconsumed phase, or any other value is refused. The
 * caller's scope, roots and model must match what the evaluator recorded:
 * roots against the issuing capture, the effective model against the variant
 * the phase looked up. The task and model source come from the caller's
 * existing identity (strategy task for answer, the `visual_review` step for
 * review) and are validated with the same request schema as every other record.
 *
 * Refused rather than invented: an outcome other than `rendered`, a selected
 * entry without its raw read facts, any source served by a prospective
 * override (present or not), and any target outside the capture's roots.
 * Refusing a record never refuses execution: the phase already rendered.
 */
export function derivePromptPhaseInput(evidence: unknown, options: DerivePromptPhaseInputOptions): CapturedPromptPhaseInput {
  const consumed = consumedPromptPhaseEvidence(evidence)
  if (!consumed) throw new PromptInputRequestError(["evidence: expected prompt phase evidence the evaluator issued and consumed"])
  const { evidence: phase, issuer } = consumed
  const role = PromptPhaseRole.safeParse(options.scope?.role)
  if (!role.success) throw new PromptInputRequestError(["scope.role: only answer and review phases have a phase record"])
  const scope = phase.scope
  if (scope.pageId !== options.scope.pageId || scope.sectionId !== options.scope.sectionId || scope.role !== options.scope.role) {
    throw new PromptInputRequestError(["scope: does not match the consumed phase"])
  }
  if (role.data === "review" ? options.task !== "visual_review" : !RenderStrategyPromptInputTask.safeParse(options.task).success) {
    throw new PromptInputRequestError(["task: an answer phase runs under its render strategy; a review phase under visual_review"])
  }
  const parsed = CaptureTaskPromptInputRequest.safeParse({
    name: phase.name, task: options.task, model: options.model, basePromptModelId: issuer.basePromptModelId,
    roots: options.roots, precedence: { mode: "legacy" },
  })
  if (!parsed.success) throw requestError(parsed.error.issues)
  const { name, task, model } = parsed.data
  if (parsed.data.roots.book === null) throw new PromptInputRequestError(["roots.book: a phase record requires the book root"])
  const roots = [path.resolve(parsed.data.roots.book), path.resolve(parsed.data.roots.prompts)]
  if (!sameRoots(issuer.roots, roots) || !sameRoots(issuer.familyRoots, roots)) {
    throw new PromptInputRequestError(["roots: do not match the issuing capture's roots"])
  }
  const promptModelId = resolvePromptModelId(model.effective, issuer.basePromptModelId)
  if (promptModelId !== phase.modelId) throw new PromptInputRequestError([`model: ${model.effective} is not the model the phase looked up`])
  if (phase.outcome !== "rendered" || phase.resolved === null) throw new PromptInputRequestError([`evidence: phase outcome ${phase.outcome} has no record`])
  const lookups = [...phase.entryLookups, ...phase.dependencyLookups]
  if (lookups.some((lookup) => lookup.origin !== null && OVERRIDE_ORIGINS.has(lookup.origin))) {
    throw new PromptInputRequestError([`name: ${name} read a prospective source override, not a saved source`])
  }
  if (!TARGET.test(phase.resolved) || lookups.some((lookup) => !TARGET.test(lookup.target))) {
    throw new PromptInputRequestError(["evidence: a lookup target is outside the capture's roots"])
  }
  const entry = phase.entryLookups.find((lookup) => lookup.kind === "file" && lookup.target === phase.resolved)
  if (!entry || !entry.present || entry.origin !== "disk" || entry.sha256 === null) {
    throw new PromptInputRequestError(["evidence: the selected entry has no raw read facts"])
  }
  const dependencies = phase.dependencyLookups.filter((lookup) => lookup.kind === "file" && lookup.present).map((lookup) => {
    if (lookup.origin !== "disk" || lookup.sha256 === null || lookup.bytes === null) {
      throw new PromptInputRequestError([`evidence: dependency ${lookup.target} has no raw read facts`])
    }
    return { sourceId: lookup.target, sha256: lookup.sha256, bytes: lookup.bytes }
  })
  const segments = phase.resolved.slice(phase.resolved.indexOf(":") + 1).split("/")
  const selection = {
    kind: "legacy-file" as const, tier: phase.resolved.startsWith(BOOK_ROOT) ? "book" as const : "prompts-dir" as const,
    sourceId: phase.resolved, resolvedName: issuer.resolvedName,
    version: segments.includes(".versions") ? segments[segments.length - 1] : null,
  }
  const capture = { digest: phase.sourceDigest, kind: phase.sourceKind, complete: phase.sourceComplete }
  const revision = `pp1-${sha256(JSON.stringify([
    role.data, task, model.effective, promptModelId, name, selection, dependencies, phase.contextDigest,
    issuer.rootIdentities, capture, phase.digest,
  ]))}`
  return deepFreeze(CapturedPromptPhaseInput.parse({
    format: 1, kind: "prompt-phase", phase: role.data, name, task,
    model: { effective: model.effective, source: model.source, promptModelId },
    precedence: "legacy", namespace: NOT_OBSERVED, selection, revision,
    content: { sha256: entry.sha256, dependencies, contextDigest: phase.contextDigest, phaseDigest: phase.digest, capture },
    legacyBookObservations: { modelEdit: NOT_OBSERVED, baseEdit: NOT_OBSERVED },
    provenance: { shippedBase: { status: "unknown" } },
    projection: null,
  }))
}

export interface DeriveEvaluatedPromptInputOptions {
  /** Prompt (family) name the strategy's initial render executed. */
  name: string
  /** The render's existing identity: a named strategy `render_strategies.<name>`, or the hard-default `web-rendering`. */
  task: string
  /** The model the initial render ran with, and its source, from the caller's existing identity. */
  model: { effective: string; source: TaskModelSource }
  /** The admission's root roles `[book, prompts]`; must equal the capture's roots, in order. */
  roots: { book: string; prompts: string }
  /**
   * Which of the capture's evaluations this render used: the `contextDigest`
   * the capture recorded for the section when the operation prepared it. It
   * selects evidence only; it is never a freshness or consent key.
   */
  contextDigest: string
}

const EVALUATED_TARGET = /^\d+:/
const OVERRIDE_ORIGIN = new Set(["override", "uninstalled-override"])

/**
 * The record of one evaluated initial render: a named LLM render strategy, or
 * the hard-default web render, whose prompt reaches a render-time include, rendered by the operation from
 * its context capture (`capturePromptContexts`, rendered through
 * `createContextBoundPromptEngine`) with a context the capture evaluated at
 * admission. Derived from that factory-issued capture's own evaluation
 * evidence alone: no filesystem access, no second resolver, no re-read, so
 * edits after admission cannot change it. It describes the admitted bytes that
 * evaluation read; it is not a consumption and attests no provider call.
 *
 * Accepted only for a dynamic request the capture admitted, and only for an
 * evaluation of that (name, model) with exactly the stated `contextDigest` and
 * outcome `rendered`. The caller's roots must equal the capture's roots and
 * family roots; the task must be a named render strategy or the existing
 * hard-default identity (`web-rendering`, default model source only, as the
 * request schema requires); the effective model must select the variant the
 * evaluation looked up.
 *
 * Refused rather than invented: a value that is not a factory-issued context
 * capture (structural copies included), a context the capture did not evaluate
 * or whose evaluation did not render, a static request (its record is
 * `deriveAdmittedPromptInput`'s), a selection or dependency served by a
 * prospective source override, a lookup outside the roots, and a selected
 * entry or dependency without raw read facts. Refusing a record never refuses
 * execution: the render is unaffected.
 */
export function deriveEvaluatedPromptInput(admission: CapturedPromptContexts, options: DeriveEvaluatedPromptInputOptions): CapturedEvaluatedPromptInput {
  const held = isCapturedPromptContexts(admission) ? evaluatedContextCaptureEvidence(admission) : null
  if (!held) throw new PromptInputRequestError(["capture: expected a factory-issued prompt context capture"])
  if (!RenderStrategyPromptInputTask.safeParse(options.task).success && !HardDefaultRenderPromptInputTask.safeParse(options.task).success) {
    throw new PromptInputRequestError(["task: an evaluated initial render runs under a named render strategy or the hard-default web render"])
  }
  const captured = held.sources
  const parsed = CaptureTaskPromptInputRequest.safeParse({
    name: options.name, task: options.task, model: options.model, basePromptModelId: captured.basePromptModelId,
    roots: options.roots, precedence: { mode: "legacy" },
  })
  if (!parsed.success) throw requestError(parsed.error.issues)
  const { name, task, model } = parsed.data
  if (parsed.data.roots.book === null) throw new PromptInputRequestError(["roots.book: an evaluated record requires the book root"])
  const roots = [path.resolve(parsed.data.roots.book), path.resolve(parsed.data.roots.prompts)]
  if (!sameRoots(captured.roots, roots) || !sameRoots(captured.familyRoots, roots)) {
    throw new PromptInputRequestError(["roots: do not match the admitted capture's roots"])
  }
  const promptModelId = resolvePromptModelId(model.effective, captured.basePromptModelId)
  const admitted = admission.requests.find((entry) => entry.name === name && entry.modelId === promptModelId)
  if (!admitted) throw new PromptInputRequestError([`name: ${name} was not admitted for model ${model.effective}`])
  if (!admitted.dynamic) throw new PromptInputRequestError([`name: ${name} has no render-time include; its record is the static admission's`])
  const matches = admission.evaluations.filter((evaluation) => evaluation.name === name && evaluation.modelId === promptModelId &&
    evaluation.contextDigest === options.contextDigest && evaluation.outcome === "rendered")
  if (matches.length === 0) throw new PromptInputRequestError([`contextDigest: the capture did not render ${name} with this context`])
  const evaluation = matches[0]
  if (matches.some((other) => other.digest !== evaluation.digest)) {
    throw new PromptInputRequestError([`contextDigest: the capture's evaluations of ${name} with this context disagree`])
  }
  const lookups = [...evaluation.entryLookups, ...evaluation.dependencyLookups]
  if (lookups.some((lookup) => lookup.origin !== null && OVERRIDE_ORIGIN.has(lookup.origin))) {
    throw new PromptInputRequestError([`name: ${name} read a prospective source override, not a saved source`])
  }
  if (evaluation.resolved === null || !EVALUATED_TARGET.test(evaluation.resolved) || lookups.some((lookup) => !EVALUATED_TARGET.test(lookup.target))) {
    throw new PromptInputRequestError(["evidence: a lookup target is outside the capture's roots"])
  }
  const entry = evaluation.entryLookups.find((lookup) => lookup.kind === "file" && lookup.target === evaluation.resolved)
  if (!entry || !entry.present || entry.origin !== "disk" || entry.sha256 === null) {
    throw new PromptInputRequestError(["evidence: the selected entry has no raw read facts"])
  }
  // The selection read back from the same held view (no disk): it must be the evaluated one.
  const own = resolved(captured, name, model.effective, admission)
  if (!own || own.sourceId !== evaluation.resolved || sha256(own.content) !== entry.sha256) {
    throw new PromptInputRequestError([`evidence: the held selection of ${name} is not the evaluated one`])
  }
  const dependencies = evaluation.dependencyLookups.filter((lookup) => lookup.kind === "file" && lookup.present).map((lookup) => {
    if (lookup.origin !== "disk" || lookup.sha256 === null || lookup.bytes === null) {
      throw new PromptInputRequestError([`evidence: dependency ${lookup.target} has no raw read facts`])
    }
    return { sourceId: lookup.target, sha256: lookup.sha256, bytes: lookup.bytes }
  })
  const { content: _content, ...selection } = legacySelection(true, own, "legacy-file", own.sourceId)
  const capture = { digest: admission.digest, complete: admission.complete }
  const revision = `pe1-${sha256(JSON.stringify([
    "render", task, model.effective, promptModelId, name, selection, dependencies, evaluation.contextDigest,
    held.rootIdentities, capture, evaluation.digest,
  ]))}`
  return deepFreeze(CapturedEvaluatedPromptInput.parse({
    format: 1, kind: "prompt-evaluated", phase: "render", name, task,
    model: { effective: model.effective, source: model.source, promptModelId },
    precedence: "legacy", namespace: NOT_OBSERVED, selection, revision,
    content: { sha256: entry.sha256, dependencies, contextDigest: evaluation.contextDigest, evaluationDigest: evaluation.digest, capture },
    legacyBookObservations: { modelEdit: NOT_OBSERVED, baseEdit: NOT_OBSERVED },
    provenance: { shippedBase: { status: "unknown" } },
    projection: null,
  }))
}

/**
 * SPEC-0011 slice D (#1368): one multi-request capture in which the activated
 * book families are served from their committed namespace, and every other
 * request resolves exactly as `capturePromptSources` resolves it.
 *
 * Only the families in `SUPPORTED_BOOK_FAMILY_ACTIVATIONS` can be activated.
 * Unactivated requests get no namespace read, no observer call and no extra
 * file read; a call without activated families is a plain capture.
 */
export const SUPPORTED_BOOK_FAMILY_ACTIVATIONS: readonly string[] = Object.freeze(["page_sectioning"])

/** What the adapter's observer saw of one family's legacy locations, now (`PromptLegacyEvidence` without format and family). */
export interface ObservedLegacyEvidence {
  digest: string
  entries: PromptLegacyEvidenceEntry[]
}

export interface BookFamilyCaptureRequest {
  name: string
  /** The effective model the operation renders this prompt with. */
  modelId: string
  /** The consuming task (`configKey`); required for an activated family, used by its legacy projection. */
  task?: string
}

export interface CaptureBookFamilyRequestsOptions {
  /** `book` is the book's `prompts` directory. */
  roots: { book: string; prompts: string }
  basePromptModelId: string
  requests: readonly BookFamilyCaptureRequest[]
  /** Families served from their namespace; each at most once in `requests`. */
  activated: readonly string[]
  /** Adapter-supplied identity of the book root (mixed into revisions). */
  bookRootId: string
  /**
   * Server-side, synchronous re-observation of one family's legacy locations.
   * Called twice per activated family (before and after the capture), never
   * for another family. Its digest is never a client value.
   */
  observeLegacyEvidence: (family: string) => ObservedLegacyEvidence
}

/** How one activated family's request was served. */
export type BookFamilyServed =
  | { kind: "legacy"; sourceId: string; contentSha256: string }
  | { kind: "version"; versionId: string; legacySource: PromptLegacyCopySource | null; contentSha256: string }
  | { kind: "inherit"; sourceId: string; contentSha256: string }

export interface BookFamilySelectionFact {
  readonly family: string
  readonly modelId: string
  readonly task: string
  readonly state: PromptNamespaceState["state"]
  /** The namespace revision read after the capture, bound to the fresh evidence and inherited content. */
  readonly revision: string
  readonly generation: number | null
  readonly selectionId: string | null
  readonly cause: string | null
  readonly served: BookFamilyServed
  /** `matched`: equal to the marker's recorded evidence; `unrecorded`: the marker has none; `legacy`: no namespace. */
  readonly evidence: { readonly digest: string; readonly marker: "matched" | "unrecorded" | "legacy" }
  /** The legacy projection for this consumer, while the family is legacy; null otherwise. */
  readonly projection: LegacyFamilyProjection | null
  /**
   * Consent binding element. A first publication by migration (generation 1,
   * cause `migration` or `migration-unresolved`) of the same legacy choice and
   * bytes gives the element the legacy state gave; any managed selection gives
   * `book-namespace:<family>@<selectionId>`, so a managed A→B→A changes it.
   */
  readonly consent: readonly [origin: "legacy" | "book-namespace", identity: string, contentSha256: string]
}

export interface BookFamilyCapture {
  readonly capture: CapturedPromptSources
  /** Renders and fingerprints only the captured bytes. */
  readonly engine: PromptEngine
  /** One per activated request, in request order. */
  readonly facts: readonly BookFamilySelectionFact[]
}

/** The `boundInputsDigest` a book family's namespace reads bind: the fresh legacy evidence and the inherited effective content. */
export function bookFamilyBoundInputsDigest(evidenceDigest: string, inheritedContentSha256: string | null): string {
  return sha256(JSON.stringify(["book-family-bound-v1", evidenceDigest, inheritedContentSha256]))
}

/** The legacy source id (`0:<path>`, a selected version by its directory) the legacy reader gives the file a copy was taken from. */
function legacySourceIdOf(family: string, source: PromptLegacyCopySource): string {
  if (source.location === "model-folder") return `${BOOK_ROOT}${source.folder}/${family}.liquid`
  const name = source.variant === null ? family : `${family}__${source.variant}`
  return source.location === "flat" ? `${BOOK_ROOT}${name}.liquid` : `${BOOK_ROOT}.versions/${name}`
}

function observed(family: string, observe: CaptureBookFamilyRequestsOptions["observeLegacyEvidence"]): PromptLegacyEvidence {
  let result: unknown
  try { result = observe(family) }
  catch (cause) { throw new PromptInputUnavailableError(family, "namespace-unavailable", { cause }) }
  const value = result as Partial<ObservedLegacyEvidence> | null
  const parsed = PromptLegacyEvidence.safeParse({ format: PROMPT_LEGACY_EVIDENCE_FORMAT, family, entries: value?.entries, digest: value?.digest })
  // The observer's digest must be the digest of what it reports; nothing else is trusted.
  if (!parsed.success || sha256(promptLegacyEvidenceCanonical(family, parsed.data.entries)) !== parsed.data.digest) {
    throw new PromptInputUnavailableError(family, "namespace-unavailable")
  }
  return parsed.data
}

/** SHA-256 of what Use default would serve for this request: the family from the prompts root alone. */
function inheritedContent(book: string, prompts: string, name: string, modelId: string, basePromptModelId: string): string | null {
  const probe = capture(name, [book, prompts], { requests: [{ name, modelId, familyRoots: [prompts] }], basePromptModelId })
  const entry = resolved(probe, name, modelId)
  return entry ? sha256(entry.content) : null
}

export interface BookFamilyRevisionInputsOptions {
  /** `book` is the book's `prompts` directory. */
  roots: { book: string; prompts: string }
  family: string
  /**
   * The effective model the family is read, edited or rendered with. The
   * revision is per (family, effective model): the inherited content is that
   * model's Use default, so models with different shipped variants get
   * different revisions of the same namespace. A read and the write that
   * presents its revision must pass the same model.
   */
  modelId: string
  basePromptModelId: string
  observeLegacyEvidence: (family: string) => ObservedLegacyEvidence
}

export interface BookFamilyRevisionInputs {
  /** The observer's result, validated and with its digest recomputed. */
  readonly evidence: PromptLegacyEvidence
  /** SHA-256 of the family's Use default for this model, or null if the prompts root has none. */
  readonly inheritedContentSha256: string | null
  /** The `boundInputsDigest` a namespace read or write of this family and model binds. */
  readonly boundInputsDigest: string
}

/**
 * The inputs a book family's namespace revision is bound to: one fresh
 * observation of its legacy locations and one probe of its inherited content.
 * `captureBookFamilyRequests` computes its revisions with this function, so a
 * writer or read endpoint that calls it with the same family and effective
 * model gets the same `boundInputsDigest`. Observer failures and forged
 * digests refuse (`namespace-unavailable`).
 */
export function bookFamilyRevisionInputs(options: BookFamilyRevisionInputsOptions): BookFamilyRevisionInputs {
  const { family, modelId, basePromptModelId } = options
  if (!SUPPORTED_BOOK_FAMILY_ACTIVATIONS.includes(family)) throw new PromptInputRequestError([`family: ${family} cannot be activated`])
  const book = path.resolve(options.roots.book)
  const prompts = path.resolve(options.roots.prompts)
  const evidence = observed(family, options.observeLegacyEvidence)
  const inheritedContentSha256 = inheritedContent(book, prompts, family, modelId, basePromptModelId)
  return Object.freeze({ evidence, inheritedContentSha256, boundInputsDigest: bookFamilyBoundInputsDigest(evidence.digest, inheritedContentSha256) })
}

export function captureBookFamilyRequests(options: CaptureBookFamilyRequestsOptions): BookFamilyCapture {
  const book = path.resolve(options.roots.book)
  const prompts = path.resolve(options.roots.prompts)
  const { basePromptModelId, requests } = options
  const activated = [...new Set(options.activated)]
  const issues: string[] = []
  for (const family of activated) {
    if (!SUPPORTED_BOOK_FAMILY_ACTIVATIONS.includes(family)) issues.push(`activated: ${family} cannot be activated`)
    const own = requests.filter((request) => request.name === family)
    if (own.length > 1) issues.push(`requests: ${family} is activated and requested more than once`)
    if (own.some((request) => !request.task)) issues.push(`requests: ${family} is activated and needs its consuming task`)
  }
  if (issues.length > 0) throw new PromptInputRequestError(issues)

  const revisionInputs = (family: string, modelId: string) => bookFamilyRevisionInputs({
    roots: { book, prompts }, family, modelId, basePromptModelId, observeLegacyEvidence: options.observeLegacyEvidence,
  })

  // 1. Before the capture: fresh evidence, inherited content and committed state of each activated family.
  const before = new Map(activated.flatMap((family) => {
    const request = requests.find((entry) => entry.name === family)
    if (!request) return []
    const inputs = revisionInputs(family, request.modelId)
    const { evidence, inheritedContentSha256: inherited } = inputs
    const state = readNamespace(family, book, options.bookRootId, inputs.boundInputsDigest)
    if (state.state !== "legacy" && state.legacyEvidence && state.legacyEvidence.digest !== evidence.digest) {
      throw new PromptInputUnavailableError(family, "legacy-diverged")
    }
    return [[family, { request, evidence, inherited, state }] as const]
  }))

  // 2. One capture: each activated family per its state, every other request as it is.
  const overrides: Record<string, string> = {}
  const planned = new Map<string, { kind: "legacy" } | { kind: "inherit" } | { kind: "version"; draft: string; versionId: string; content: string; legacySource: PromptLegacyCopySource | null }>()
  for (const [family, { request, state }] of before) {
    const version = (metadata: { versionId: string; legacySource?: PromptLegacyCopySource }, content: string) => {
      // Served at the book root's own lookup path for this model, as `captureTaskPromptInput` does.
      const draft = path.join(book, ".versions", promptNameForModel(family, request.modelId, basePromptModelId), "__draft__.liquid")
      overrides[draft] = content
      planned.set(family, { kind: "version", draft, versionId: metadata.versionId, content, legacySource: metadata.legacySource ?? null })
    }
    if (state.state === "legacy") planned.set(family, { kind: "legacy" })
    else if (state.state === "materialized") {
      if (state.selection.kind === "version" && state.selected) version(state.selected.metadata, state.selected.content)
      else if (state.selection.kind === "inherit") planned.set(family, { kind: "inherit" })
      else throw new PromptInputUnavailableError(family, "namespace-unavailable")
    } else {
      const entry = state.snapshot.find((item) => item.candidate.kind === "model" && item.candidate.modelId === request.modelId)
        ?? state.snapshot.find((item) => item.candidate.kind === "generic")
      if (entry) version(entry.metadata, entry.content)
      else planned.set(family, { kind: "inherit" })
    }
  }
  const captureRequests = requests.map(({ name, modelId }) =>
    planned.get(name)?.kind === "inherit" ? { name, modelId, familyRoots: [prompts] } : { name, modelId })
  const chosen = capture(requests[0]?.name ?? "", [book, prompts], {
    requests: captureRequests, basePromptModelId, ...(Object.keys(overrides).length > 0 ? { sourceOverrides: overrides } : {}),
  })

  // 3. After the capture: the same evidence, inherited content and selection, or nothing is served.
  const facts = [...before].map(([family, { request, evidence, inherited, state }]): BookFamilySelectionFact => {
    const plan = planned.get(family)!
    if (plan.kind !== "legacy" && chosen.scope !== "closure") throw new PromptInputUnavailableError(family, "namespace-unavailable")
    const entry = resolved(chosen, family, request.modelId)
    if (!entry) throw new PromptInputUnavailableError(family, "missing")
    const contentSha256 = sha256(entry.content)
    let served: BookFamilyServed
    if (plan.kind === "version") {
      if (entry.resolution.filePath !== plan.draft || entry.content !== plan.content) throw new PromptInputUnavailableError(family, "namespace-unavailable")
      served = { kind: "version", versionId: plan.versionId, legacySource: plan.legacySource, contentSha256 }
    } else if (plan.kind === "inherit") {
      if (entry.sourceId.startsWith(BOOK_ROOT) || contentSha256 !== inherited) throw new PromptInputUnavailableError(family, "namespace-unavailable")
      served = { kind: "inherit", sourceId: entry.sourceId, contentSha256 }
    } else {
      served = { kind: "legacy", sourceId: entry.sourceId, contentSha256 }
    }
    const after = revisionInputs(family, request.modelId)
    const evidenceAfter = after.evidence
    if (evidenceAfter.digest !== evidence.digest || after.inheritedContentSha256 !== inherited) throw new PromptInputUnavailableError(family, "namespace-unavailable")
    const bound = readNamespace(family, book, options.bookRootId, after.boundInputsDigest)
    if (bound.state !== state.state || generationOf(bound) !== generationOf(state) || selectionIdOf(bound) !== selectionIdOf(state)) {
      throw new PromptInputUnavailableError(family, "namespace-unavailable")
    }
    if (bound.state !== "legacy" && bound.legacyEvidence && bound.legacyEvidence.digest !== evidenceAfter.digest) {
      throw new PromptInputUnavailableError(family, "legacy-diverged")
    }
    const selection = bound.state === "legacy" ? null : bound.selection
    let projection: LegacyFamilyProjection | null = null
    if (bound.state === "legacy") {
      const modelEdit: PromptLegacyObservation = resolvePromptModelId(request.modelId, basePromptModelId) === null
        ? { status: "absent" }
        : observeBook(book, prompts, family, request.modelId, basePromptModelId)
      const baseEdit = observeBook(book, prompts, family, undefined, basePromptModelId)
      projection = projectLegacyFamilySelection({
        family, namespace: bound, consumers: [{ task: request.task!, modelId: request.modelId }],
        modelEdits: [{ modelId: request.modelId, observation: modelEdit }], baseEdit,
      })
    }
    const migrated = selection !== null && selection.generation === 1 && (selection.cause === "migration" || selection.cause === "migration-unresolved")
    const consent: BookFamilySelectionFact["consent"] =
      served.kind === "legacy" ? ["legacy", served.sourceId, contentSha256]
        : migrated && served.kind === "inherit" ? ["legacy", served.sourceId, contentSha256]
          : migrated && served.kind === "version" && served.legacySource ? ["legacy", legacySourceIdOf(family, served.legacySource), contentSha256]
            : ["book-namespace", `${family}@${selection!.selectionId}`, contentSha256]
    return deepFreeze({
      family, modelId: request.modelId, task: request.task!,
      state: bound.state, revision: bound.revision, generation: generationOf(bound), selectionId: selectionIdOf(bound),
      cause: selection?.cause ?? null, served,
      evidence: { digest: evidenceAfter.digest, marker: bound.state === "legacy" ? "legacy" as const : bound.legacyEvidence ? "matched" as const : "unrecorded" as const },
      projection, consent,
    })
  })
  return Object.freeze({ capture: chosen, engine: createPromptEngine(chosen), facts: Object.freeze(facts) })
}
