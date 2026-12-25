import path from "node:path"
import { createHash } from "node:crypto"
import { configHash } from "@adt/storage"
import { canonicalJson } from "@adt/types/fingerprint"
import { assertPromptContextCaptureCurrent, isCapturedPromptContexts, type PromptContextEvidence } from "@adt/llm"

/** Settings-only selected-entry equivalence. The map is built from validated
 * declared prompt drafts, never inferred from equal output or arbitrary paths.
 * Dependency-role lookups remain exact, even when they name the entry itself. */
export function settingsContextEvaluationBasis(
  evaluation: PromptContextEvidence,
  declaredEntries: ReadonlyMap<string, string>,
): PromptContextEvidence {
  const resolved = evaluation.resolved
  if (!resolved) return evaluation
  const directory = path.posix.dirname(resolved)
  const content = declaredEntries.get(directory)
  if (content === undefined) return evaluation
  const hash = createHash("sha256").update(content, "utf8").digest("hex")
  const observedEntries = evaluation.entryLookups.filter(lookup => lookup.kind === "file" && lookup.target === resolved && lookup.present)
  const entry = observedEntries[0]
  if (!entry || observedEntries.some(lookup => lookup.sha256 !== hash || lookup.bytes !== Buffer.byteLength(content, "utf8"))) return evaluation
  // Only the selected directory, its selector, and this verified entry are
  // transformed. Earlier candidates/absences and all body lookups survive.
  const mapped = new Set([directory, `${directory}/.current`, resolved])
  const canonicalEntry = { ...entry, target: `${directory}/@selected-entry`, origin: "disk" as const }
  let inserted = false
  const entryLookups = evaluation.entryLookups.flatMap(lookup => {
    if (!mapped.has(lookup.target)) return [lookup]
    if (lookup.kind === "listing" || !lookup.present) return [lookup]
    if (inserted) return []
    inserted = true
    return [canonicalEntry]
  })
  const { digest: _digest, ...prior } = evaluation
  const fields = { ...prior, resolved: canonicalEntry.target, entryLookups,
    lookups: [...entryLookups, ...evaluation.dependencyLookups] }
  return { ...fields, digest: configHash(canonicalJson(fields)) }
}

import type { Storage } from "@adt/storage"
import { resolveBookPaths } from "@adt/storage"
import type { AppConfig, StoryboardConsent, StoryboardSettingsConfirmation, StoryboardSettingsDraft, StoryboardProtectionSnapshot } from "@adt/types"
import { readStoryboardSettingsInputs, readStoryboardSettingsPreview, assertStoryboardSettingsConfirmation } from "./storyboard-settings.js"
import { prepareStoryboardContextEvidence, preparedStoryboardContextSections, isStoryboardMissingPromptPreparation } from "./storyboard-context-preparation.js"
import { storyboardContextClosureReceipt, assertStoryboardContextClosures } from "./storyboard-context-receipts.js"
import { storyboardInputSources, type StoryboardInputSources } from "./storyboard-captured-inputs.js"
import { SectioningSafetyError } from "./sectioning-errors.js"
import { loadBookConfig } from "./config.js"
import { observeStoryboardProtection, storyboardStableInputBasis, type StoryboardAdmission } from "./storyboard-admission.js"

const settingsConflict = () => new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Settings or pages changed. Review the current settings before saving.")
function declaredPromptEntries(admission: StoryboardAdmission, overrides: Readonly<Record<string, string>>) {
  const entries = new Map<string, string>()
  for (const [file, content] of Object.entries(overrides)) {
    const index = admission.captured.prompts.roots.findIndex(root => file.startsWith(root + path.sep))
    if (index < 0) throw settingsConflict()
    entries.set(`${index}:${path.relative(admission.captured.prompts.roots[index], path.dirname(file)).split(path.sep).join("/")}`, content)
  }
  return entries
}
function settingsClosures(admission: StoryboardAdmission, snapshot: StoryboardProtectionSnapshot, effectiveDigest: string, entries: ReadonlyMap<string, string>) {
  return preparedStoryboardContextSections(admission).map(({ request, evaluations }) => storyboardContextClosureReceipt(
    snapshot, request, effectiveDigest, evaluations.map(evaluation => {
      const projected = settingsContextEvaluationBasis(evaluation, entries)
      return { sectionId: evaluation.sectionId, name: projected.name, modelId: projected.modelId,
        contextDigest: projected.contextDigest, digest: projected.digest, outcome: projected.outcome }
    }), evaluations.map(evaluation => evaluation.sectionId),
  ))
}
function comparableContexts(admission: StoryboardAdmission, entries: ReadonlyMap<string, string>, selected: ReadonlySet<string>) {
  return preparedStoryboardContextSections(admission).filter(scope => selected.has(scope.request.pageId)).map(scope => ({
    request: scope.request, evaluations: scope.evaluations.map(evaluation => ({ sectionId: evaluation.sectionId,
      digest: settingsContextEvaluationBasis(evaluation, entries).digest })),
  }))
}
async function prepareSettingsEvidence(storage: Storage, label: string, booksRoot: string, configPath: string | undefined,
  inputSources: StoryboardInputSources, targetConfig: AppConfig, draft: StoryboardSettingsDraft, signal?: AbortSignal, requestPageIds?: readonly string[]) {
  signal?.throwIfAborted()
  const bookDir = resolveBookPaths(label, booksRoot).bookDir
  const inputs = readStoryboardSettingsInputs(storage, bookDir, inputSources, targetConfig, draft, configPath)
  const preview = readStoryboardSettingsPreview(storage, label, booksRoot, configPath, inputSources, targetConfig, draft)
  const sources = { ...storyboardInputSources(inputSources), promptSourceOverrides: inputs.promptSourceOverrides, templateSourceOverrides: inputs.templateSourceOverrides }
  const admission = requestPageIds === undefined
    ? observeStoryboardProtection(storage, label, booksRoot, configPath, sources, targetConfig)
    : await prepareStoryboardContextEvidence(storage, label, booksRoot, configPath, sources,
      { intent: { kind: "stage" }, targetConfig, signal, requestPageIds })
  const current = readStoryboardSettingsPreview(storage, label, booksRoot, configPath, inputSources, targetConfig, draft)
  if (canonicalJson(preview) !== canonicalJson(current)) throw settingsConflict()
  return { admission, preview, inputs, entries: declaredPromptEntries(admission, inputs.declaredPromptSourceOverrides) }
}

/** Draft-aware choice observation, or explicit selected replacement preparation.
 * Neither path is used by polling or plain Save. The callback consumes only
 * this call's owned pair; the wire response never contains a capture. */
export async function prepareStoryboardSettingsContextPreview(storage: Storage, label: string, booksRoot: string,
  configPath: string | undefined, inputSources: StoryboardInputSources, targetConfig: AppConfig,
  draft: StoryboardSettingsDraft, signal?: AbortSignal,
  confirmation?: StoryboardSettingsConfirmation,
  projectWork?: (admission: StoryboardAdmission) => ReturnType<typeof readStoryboardSettingsPreview>["plan"]) {
  targetConfig = structuredClone(targetConfig)
  draft = structuredClone(draft)
  confirmation = confirmation && structuredClone(confirmation)
  if (typeof inputSources !== "string") inputSources = { ...inputSources,
    promptSourceOverrides: inputSources.promptSourceOverrides && { ...inputSources.promptSourceOverrides },
    templateSourceOverrides: inputSources.templateSourceOverrides && { ...inputSources.templateSourceOverrides },
  }
  const assertChoice = (current = readStoryboardSettingsPreview(storage, label, booksRoot, configPath, inputSources, targetConfig, draft)) => {
    signal?.throwIfAborted()
    if (confirmation) {
      if (confirmation.beforeInputReceipt !== current.beforeInputReceipt ||
          canonicalJson(confirmation.pages) !== canonicalJson(current.protection.pages)) throw settingsConflict()
      assertStoryboardSettingsConfirmation(current.protection, confirmation, current.draftReceipt, current.prospectiveEffectiveInputsDigest)
    }
    return current
  }
  const selected = confirmation?.replacement?.pages.map(page => page.pageId)
  const project = (prepared: Awaited<ReturnType<typeof prepareSettingsEvidence>>) => {
    const contextClosures = settingsClosures(prepared.admission, prepared.preview.protection, prepared.inputs.effectiveInputsDigest, prepared.entries)
    if (confirmation?.replacement?.contextClosures !== undefined) {
      const ids = selected ?? []
      assertStoryboardContextClosures(contextClosures, confirmation.replacement.contextClosures, ids, ids,
        ids.filter(id => !contextClosures.some(closure => closure.pageId === id)))
    }
    const plan = projectWork?.(prepared.admission) ?? prepared.preview.plan
    return { ...prepared.preview, plan, protection: { ...prepared.preview.protection,
      workCount: plan.workCount, workProjection: plan, ...(contextClosures.length ? { contextClosures } : {}) } }
  }
  if (selected === undefined) {
    // No async preparation/authority is requested. Observe and project in one
    // synchronous pass, without repeated freshness reads around an empty await.
    signal?.throwIfAborted()
    const bookDir = resolveBookPaths(label, booksRoot).bookDir
    const inputs = readStoryboardSettingsInputs(storage, bookDir, inputSources, targetConfig, draft, configPath)
    const preview = assertChoice()
    const sources = { ...storyboardInputSources(inputSources), promptSourceOverrides: inputs.promptSourceOverrides, templateSourceOverrides: inputs.templateSourceOverrides }
    const admission = observeStoryboardProtection(storage, label, booksRoot, configPath, sources, targetConfig)
    // These reads are synchronous, but another process may save between them.
    // Compare their held evidence without another filesystem capture/readback.
    const expectedInputReceipt = configHash(canonicalJson({ configurationReceipt: preview.protection.configurationReceipt,
      inputs: inputs.capturedInputsDigest, ...inputs.stableInputBasis }))
    if (inputs.effectiveInputsDigest !== preview.prospectiveEffectiveInputsDigest ||
        admission.captured.digest !== inputs.capturedInputsDigest || admission.snapshot.inputReceipt !== expectedInputReceipt ||
        canonicalJson(admission.snapshot.pages.map(page => [page.pageId, page.contentReceipt])) !==
          canonicalJson(preview.protection.pages.map(page => [page.pageId, page.contentReceipt]))) throw settingsConflict()
    return project({ admission, preview, inputs, entries: declaredPromptEntries(admission, inputs.declaredPromptSourceOverrides) })
  }
  const original = assertChoice()
  const prepared = await prepareSettingsEvidence(storage, label, booksRoot, configPath, inputSources, targetConfig, draft, signal, selected)
  const current = assertChoice()
  if (canonicalJson(current) !== canonicalJson(original)) throw settingsConflict()
  if (isCapturedPromptContexts(prepared.admission.captured.prompts)) {
    try { assertPromptContextCaptureCurrent(prepared.admission.captured.prompts) } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "CONTEXT_INPUT_CHANGED") {
        const changed = settingsConflict()
        Object.defineProperty(changed, "cause", { value: error })
        throw changed
      }
      throw error
    }
  }
  return project(prepared)
}

type SettingsTransitionState = {
  storage: Storage; label: string; booksRoot: string; configPath: string | undefined; inputSources: StoryboardInputSources;
  validated: boolean; admission: StoryboardAdmission; targetConfig: AppConfig; draft: StoryboardSettingsDraft; confirmation: StoryboardSettingsConfirmation;
  draftReceipt: string; effectiveDigest: string; originalTarget: StoryboardProtectionSnapshot; stableInputs: string; contexts: unknown; entries: ReadonlyMap<string, string>; signal?: AbortSignal;
}
const transitions = new WeakMap<object, SettingsTransitionState>()

/** Before any aggregate draft write, under the existing writer lease. This opaque
 * one-use handle is not a capture and can never admit a rendering operation. */
export async function prepareStoryboardSettingsContextTransition(storage: Storage, label: string, booksRoot: string,
  configPath: string | undefined, inputSources: StoryboardInputSources,
  options: { targetConfig: AppConfig; draft: StoryboardSettingsDraft; confirmation: StoryboardSettingsConfirmation; signal?: AbortSignal }) {
  const { targetConfig, draft, confirmation } = structuredClone({ targetConfig: options.targetConfig, draft: options.draft, confirmation: options.confirmation })
  if (!confirmation.replacement) return undefined
  if (typeof inputSources !== "string") inputSources = { ...inputSources,
    promptSourceOverrides: inputSources.promptSourceOverrides && { ...inputSources.promptSourceOverrides },
    templateSourceOverrides: inputSources.templateSourceOverrides && { ...inputSources.templateSourceOverrides },
  }
  const before = readStoryboardSettingsPreview(storage, label, booksRoot, configPath, inputSources, targetConfig, draft)
  if (before.beforeInputReceipt !== confirmation.beforeInputReceipt) throw settingsConflict()
  assertStoryboardSettingsConfirmation(before.protection, confirmation, before.draftReceipt, before.prospectiveEffectiveInputsDigest)
  const prepared = await prepareSettingsEvidence(storage, label, booksRoot, configPath, inputSources, targetConfig, draft, options.signal, confirmation.replacement.pages.map(page => page.pageId))
  assertStoryboardSettingsConfirmation(prepared.preview.protection, confirmation, prepared.inputs.draftReceipt, prepared.inputs.effectiveInputsDigest)
  if (prepared.preview.beforeInputReceipt !== confirmation.beforeInputReceipt) throw settingsConflict()
  const original = prepared.preview.protection
  const closures = settingsClosures(prepared.admission, original, prepared.inputs.effectiveInputsDigest, prepared.entries)
  const selected = new Set(confirmation.replacement.pages.filter(page => page.legacyBlank !== "no-content").map(page => page.pageId))
  const intended = [...selected]
  assertStoryboardContextClosures(closures, confirmation.replacement.contextClosures?.filter(value => intended.includes(value.pageId)), intended,
    [...selected], intended.filter(pageId => !closures.some(value => value.pageId === pageId)))
  // A receipt outside the selected replacement scope is never ignored.
  if (confirmation.replacement.contextClosures?.some(value => !intended.includes(value.pageId))) throw settingsConflict()
  const handle = Object.freeze({ kind: "storyboard-settings-context-transition" as const })
  transitions.set(handle, { storage, label, booksRoot, configPath, inputSources, validated: false, admission: prepared.admission, targetConfig, draft, confirmation,
    draftReceipt: prepared.inputs.draftReceipt, effectiveDigest: prepared.inputs.effectiveInputsDigest,
    originalTarget: structuredClone(original), stableInputs: canonicalJson(storyboardStableInputBasis(storage, resolveBookPaths(label, booksRoot).bookDir)),
    contexts: comparableContexts(prepared.admission, prepared.entries, selected), entries: prepared.entries, signal: options.signal })
  return handle
}

/** Call synchronously immediately before the first aggregate write, after awaiting
 * preparation and before the write. No promise or new transaction is created. */
export function validateStoryboardSettingsContextTransition(handle: object): void {
  const state = transitions.get(handle)
  if (!state) throw settingsConflict()
  state.validated = false
  state.signal?.throwIfAborted()
  if (isCapturedPromptContexts(state.admission.captured.prompts)) {
    try { assertPromptContextCaptureCurrent(state.admission.captured.prompts) } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "CONTEXT_INPUT_CHANGED") {
        const changed = settingsConflict()
        Object.defineProperty(changed, "cause", { value: error })
        throw changed
      }
      throw error
    }
  }
  const current = readStoryboardSettingsPreview(state.storage, state.label, state.booksRoot, state.configPath,
    state.inputSources, state.targetConfig, state.draft)
  assertStoryboardSettingsConfirmation(current.protection, state.confirmation, current.draftReceipt, current.prospectiveEffectiveInputsDigest)
  if (current.beforeInputReceipt !== state.confirmation.beforeInputReceipt || current.prospectiveEffectiveInputsDigest !== state.effectiveDigest) throw settingsConflict()
  state.validated = true
}

/** After config write, outside the short transaction. Errors here mean the
 * config is already saved: the route must return its truthful acknowledgement. */
export async function finishStoryboardSettingsContextTransition(handle: object) {
  const state = transitions.get(handle)
  transitions.delete(handle)
  if (!state) throw settingsConflict()
  if (!state.validated) throw new TypeError("Settings transition was not validated before aggregate writes")
  const { storage, label, booksRoot, configPath, inputSources, confirmation, signal } = state
  signal?.throwIfAborted()
  const savedConfig = loadBookConfig(label, booksRoot, configPath)
  if (canonicalJson(savedConfig) !== canonicalJson(state.targetConfig)) throw settingsConflict()
  const assertSavedProtection = () => {
    signal?.throwIfAborted()
    const current = readStoryboardSettingsPreview(storage, label, booksRoot, configPath, inputSources, savedConfig,
      { config: {}, prompts: [], templates: [] })
    if (canonicalJson(loadBookConfig(label, booksRoot, configPath)) !== canonicalJson(state.targetConfig) ||
        canonicalJson(storyboardStableInputBasis(storage, resolveBookPaths(label, booksRoot).bookDir)) !== state.stableInputs) throw settingsConflict()
    assertSavedTarget(current.protection)
  }
  const assertSavedTarget = (snapshot: StoryboardProtectionSnapshot) => {
    if (snapshot.configurationReceipt !== state.originalTarget.configurationReceipt || snapshot.layoutSwitch !== state.originalTarget.layoutSwitch ||
      canonicalJson(snapshot.pages.map(page => [page.pageId, page.contentReceipt])) !== canonicalJson(state.originalTarget.pages.map(page => [page.pageId, page.contentReceipt]))) throw settingsConflict()
  }
  assertSavedProtection()
  let prepared: Awaited<ReturnType<typeof prepareSettingsEvidence>>
  try {
    prepared = await prepareSettingsEvidence(storage, label, booksRoot, configPath, inputSources, savedConfig,
      { config: {}, prompts: [], templates: [] }, signal, confirmation.replacement!.pages.map(page => page.pageId))
  } catch (error) {
    assertSavedProtection()
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined
    const cause = error instanceof Error ? error.cause : undefined
    const changedContext = cause && typeof cause === "object" && "code" in cause && cause.code === "CONTEXT_INPUT_CHANGED"
    if (isStoryboardMissingPromptPreparation(error) || code === "CONTEXT_INPUT_CHANGED" || changedContext) return { status: "review-required" as const }
    if (code === "STORYBOARD_INPUT_CHANGED") {
      const currentInputs = readStoryboardSettingsInputs(storage, resolveBookPaths(label, booksRoot).bookDir,
        inputSources, savedConfig, { config: {}, prompts: [], templates: [] }, configPath)
      if (currentInputs.effectiveInputsDigest !== state.effectiveDigest) return { status: "review-required" as const }
      throw new Error("Settings preparation could not be completed after Save", { cause: error })
    }
    throw error
  }
  if (canonicalJson(loadBookConfig(label, booksRoot, configPath)) !== canonicalJson(state.targetConfig) ||
      canonicalJson(storyboardStableInputBasis(storage, resolveBookPaths(label, booksRoot).bookDir)) !== state.stableInputs) throw settingsConflict()
  // Check protected source/output/scope separately from generation-input
  // equivalence: changed prompt dependencies require review, not a fabricated
  // original-protection conflict after an acknowledged Save.
  assertSavedTarget(prepared.preview.protection)
  if (prepared.inputs.effectiveInputsDigest !== state.effectiveDigest) return { status: "review-required" as const }
  const previous = confirmation.replacement!
  const selected = new Set(previous.pages.filter(page => page.legacyBlank !== "no-content").map(page => page.pageId))
  if (canonicalJson(comparableContexts(prepared.admission, state.entries, selected)) !== canonicalJson(state.contexts)) {
    return { status: "review-required" as const }
  }
  const snapshot = prepared.admission.snapshot
  const consent: StoryboardConsent = { ...previous, inputReceipt: snapshot.inputReceipt,
    ...(previous.configurationReceipt ? { configurationReceipt: snapshot.configurationReceipt } : {}),
    pages: previous.pages.map(page => snapshot.pages.find(current => current.pageId === page.pageId)!),
    contextClosures: snapshot.contextClosures?.filter(value => selected.has(value.pageId)),
  }
  return { status: "ready" as const, consent }
}
