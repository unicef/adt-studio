import fs from "node:fs"
import path from "node:path"
import { configHash, resolveBookPaths, type Storage } from "@adt/storage"
import { promptNameForModel, resolvePromptModelId, capturedSourceEntries, isCapturedLiquidSources, type CapturedLiquidSources } from "@adt/llm"
import { DEFAULT_BASE_PROMPT_MODEL_ID, StoryboardSettingsDraft, type AppConfig, type StoryboardSettingsConfirmation, type StoryboardSettingsPreview, type StoryboardProtectionSnapshot } from "@adt/types"
import { canonicalJson } from "@adt/types/fingerprint"
import { loadConfig } from "./config.js"
import { storyboardConfigInputs } from "./generation-config.js"
import { readStoryboardProtection, storyboardStableInputBasis } from "./storyboard-admission.js"
import { projectStoryboardWork, assertStoryboardSnapshotConsent } from "./storyboard-preservation.js"
import { SectioningSafetyError } from "./sectioning-errors.js"
import { captureStoryboardInputs, storyboardInputSources, type StoryboardInputSources } from "./storyboard-captured-inputs.js"

const fail = () => new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Settings or pages changed. Review the current settings before saving.")

/** Effective Settings bytes/resolution, not the generic capture's resolver
 * provenance identity. A prospective flat template and the identical saved
 * template differ in override metadata but produce the same selected sources.
 * Keep that metadata on the original branded handle for execution. Incomplete
 * namespaces remain incomplete: this is neither reuse certification nor proof
 * of a dynamic context's draft-to-saved equivalence. Dynamic namespace
 * captures remain conservative; this Save digest is not a minimal dependency
 * projection and must not drive work or cache policy. */
function settingsSourceBasis(captured: CapturedLiquidSources) {
  return {
    versioned: captured.versioned, basePromptModelId: captured.versioned ? captured.basePromptModelId : null,
    scope: captured.scope, complete: captured.complete,
    requests: captured.requests, sources: capturedSourceEntries(captured),
  }
}

/** Read-only inputs for prospective recipe evaluation. Consumers pass
 * promptSourceOverrides to createPromptEngine's sourceOverrides option and
 * templateSourceOverrides to their template reader. No temporary files. */
export function readStoryboardSettingsInputs(storage: Storage, bookDir: string, inputSources: StoryboardInputSources, config: AppConfig, input: StoryboardSettingsDraft, configPath?: string) {
  const sources = storyboardInputSources(inputSources)
  if (!sources.promptsDir) throw fail()
  const draft = StoryboardSettingsDraft.parse(input)
  const saveBaseModel = configPath && fs.existsSync(configPath) ? loadConfig(configPath, path.dirname(bookDir)).base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID : DEFAULT_BASE_PROMPT_MODEL_ID
  const bookPrompts = path.join(bookDir, "prompts")
  const bookTemplates = path.join(bookDir, "templates")
  const promptSourceOverrides: Record<string, string> = {}
  const templateSourceOverrides: Record<string, string> = {}
  const uniquePrompts = new Map<string, StoryboardSettingsDraft["prompts"][number]>()
  const uniqueTemplates = new Map<string, StoryboardSettingsDraft["templates"][number]>()
  for (const raw of draft.prompts) {
    const entry = { ...raw, modelId: resolvePromptModelId(raw.modelId ?? undefined, saveBaseModel) }
    const name = promptNameForModel(entry.name, entry.modelId, saveBaseModel)
    const previous = uniquePrompts.get(name)
    if (previous && previous.content !== entry.content) throw fail()
    uniquePrompts.set(name, entry)
    promptSourceOverrides[path.join(bookPrompts, ".versions", name, "__draft__.liquid")] = entry.content
  }
  for (const entry of draft.templates) {
    const previous = uniqueTemplates.get(entry.name)
    if (previous && previous.content !== entry.content) throw fail()
    uniqueTemplates.set(entry.name, entry)
    templateSourceOverrides[path.join(bookTemplates, `${entry.name}.liquid`)] = entry.content
  }
  const canonicalDraft = { ...draft, prompts: [...uniquePrompts].sort(([a], [b]) => a.localeCompare(b)).map(([, entry]) => entry), templates: [...uniqueTemplates].sort(([a], [b]) => a.localeCompare(b)).map(([, entry]) => entry) }
  // The same capture admission uses, with the drafts applied: the prompts and
  // templates this configuration resolves to, and the selected style guide.
  // A draft and the file its Save writes have one identity (a prompt version
  // is named by its directory, a book template by its path), so the
  // prospective digest equals the saved one. A draft of a prompt or template
  // this configuration does not render is outside the digest.
  // This Save digest is not a recipe/currentness policy.
  const effectivePromptSourceOverrides = { ...sources.promptSourceOverrides, ...promptSourceOverrides }
  const effectiveTemplateSourceOverrides = { ...sources.templateSourceOverrides, ...templateSourceOverrides }
  const captured = captureStoryboardInputs(bookDir, config, { ...sources,
    promptSourceOverrides: effectivePromptSourceOverrides, templateSourceOverrides: effectiveTemplateSourceOverrides })
  if (!isCapturedLiquidSources(captured.prompts)) throw fail()
  const stableInputBasis = storyboardStableInputBasis(storage, bookDir)
  const effectiveInputsDigest = configHash(canonicalJson({
    definition: "storyboard-settings-effective-inputs-v2",
    config: storyboardConfigInputs(config), stable: stableInputBasis,
    inputs: { prompts: settingsSourceBasis(captured.prompts), templates: settingsSourceBasis(captured.templates),
      styleguide: [captured.styleguide.name, captured.styleguide.content === undefined ? null : configHash(captured.styleguide.content)] },
  }))
  return { draft: canonicalDraft, draftReceipt: configHash(canonicalJson(canonicalDraft)), effectiveInputsDigest,
    capturedInputsDigest: captured.digest, stableInputBasis,
    promptSourceOverrides: effectivePromptSourceOverrides, templateSourceOverrides: effectiveTemplateSourceOverrides,
    declaredPromptSourceOverrides: promptSourceOverrides }
}

export function readStoryboardSettingsPreview(storage: Storage, label: string, booksRoot: string, configPath: string | undefined, promptsDir: StoryboardInputSources, target: AppConfig, draft: StoryboardSettingsDraft): StoryboardSettingsPreview {
  const protection = readStoryboardProtection(storage, label, booksRoot, configPath, promptsDir, target)
  const inputs = readStoryboardSettingsInputs(storage, resolveBookPaths(label, booksRoot).bookDir, promptsDir, target, draft, configPath)
  const savedSources = { ...storyboardInputSources(promptsDir), promptSourceOverrides: undefined, templateSourceOverrides: undefined }
  return { protection, beforeInputReceipt: readStoryboardProtection(storage, label, booksRoot, configPath, savedSources).inputReceipt, draftReceipt: inputs.draftReceipt, prospectiveEffectiveInputsDigest: inputs.effectiveInputsDigest, plan: protection.workProjection ?? projectStoryboardWork(protection) }
}

/** Called under config writer admission after existing prompt/template saves.
 * The pre-save snapshot's path-based input receipt is intentionally not reused
 * as the post-save execution receipt. No replacement is inferred from pages. */
export function assertStoryboardSettingsConfirmation(snapshot: StoryboardProtectionSnapshot, confirmation: StoryboardSettingsConfirmation, draftReceipt: string, savedEffectiveInputsDigest: string): void {
  if (confirmation.configurationReceipt !== snapshot.configurationReceipt || confirmation.draftReceipt !== draftReceipt
    || confirmation.prospectiveEffectiveInputsDigest !== savedEffectiveInputsDigest
    || confirmation.kind !== (snapshot.layoutSwitch ? "layout-switch" : "stage")
    || confirmation.pages.length !== snapshot.pages.length || new Set(confirmation.pages.map(page => page.pageId)).size !== snapshot.pages.length
    || confirmation.pages.some(page => snapshot.pages.find(current => current.pageId === page.pageId)?.contentReceipt !== page.contentReceipt)) throw fail()
  if (snapshot.layoutSwitch && !confirmation.replacement) throw fail()
  if (confirmation.replacement) {
    // Verify exactly the old dialog choice, including its complete switch or
    // selected protection subset, while allowing the acknowledged input Save.
    assertStoryboardSnapshotConsent(snapshot, confirmation.replacement, confirmation.kind)
  }
}
