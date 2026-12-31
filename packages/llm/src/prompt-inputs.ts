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
  CapturedPromptInput,
  CaptureTaskPromptInputRequest,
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
  createPromptEngine,
  isCapturedLiquidSources,
  isCapturedPromptContexts,
  promptNameForModel,
  resolvePromptDependencies,
  resolvePromptModelId,
  staticContextCaptureEvidence,
  type CapturedPromptContexts,
  type CapturedPromptSources,
  type PromptEngine,
} from "./prompt.js"
import { readPromptNamespace } from "./prompt-store-read.js"
import { projectLegacyFamilySelection } from "./legacy-family-projection.js"

export type PromptInputUnavailableReason = "missing" | "unreadable" | "namespace-unavailable"

/** A required prompt input could not be read coherently. Raised before any provider call. */
export class PromptInputUnavailableError extends Error {
  readonly code = "PROMPT_INPUT_UNAVAILABLE"
  constructor(readonly prompt: string, readonly reason: PromptInputUnavailableReason, options?: { cause?: unknown }) {
    super(reason === "missing"
      ? `Prompt not found: ${prompt}`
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
 * capture (`capturePromptContexts`) is the same admission when it evaluated no
 * context and is complete (no render-time target): its record is derived from
 * the capture's own static evidence, and binds its `digest` and root identities.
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
 * prompt capture (template captures, look-alikes), a context capture that
 * evaluated contexts or is incomplete, roots that
 * do not match the stated roles (including a book-only admission), a request the
 * capture did not admit, a request with a render-time (dynamic) include, and a
 * selection served by a prospective source override (not a saved source).
 * Precedence is always legacy: namespace evidence cannot be observed without a read.
 */
export function deriveAdmittedPromptInput(admission: CapturedPromptSources | CapturedPromptContexts, options: DeriveAdmittedPromptInputOptions): CapturedPromptInput {
  let captured: CapturedPromptSources
  let rootIdentities: ReadonlyArray<string | null> | undefined
  if (isCapturedPromptContexts(admission)) {
    // Evaluated contexts and render-time targets are not a static admission: their records need D's dynamic provenance.
    if (admission.evaluations.length > 0) throw new PromptInputRequestError(["capture: a context capture that evaluated contexts is not a static admission"])
    if (!admission.complete) throw new PromptInputRequestError(["capture: a context capture with a render-time include is not a static admission"])
    const evidence = staticContextCaptureEvidence(admission)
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
