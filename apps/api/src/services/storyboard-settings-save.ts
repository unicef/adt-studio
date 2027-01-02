import path from "node:path"
import { createBookStorage, resolveBookPaths, withBookWriter } from "@adt/storage"
import { DEFAULT_BASE_PROMPT_MODEL_ID, BookConfigSaveReceipt, type AppConfig, type StoryboardSettingsDraft, type StoryboardSettingsConfirmation, type StoryboardSettingsContextTransition } from "@adt/types"
import { canonicalJson } from "@adt/types/fingerprint"
import { isFixedLayoutBook, loadBookConfig, loadConfig, readStoryboardSettingsInputs, readStoryboardSettingsPreview,
  prepareStoryboardSettingsContextPreview, prepareStoryboardSettingsContextTransition, validateStoryboardSettingsContextTransition,
  finishStoryboardSettingsContextTransition, SectioningSafetyError } from "@adt/pipeline"
import { getBookConfig, updateBookConfig } from "./book-service.js"
import { storyboardInputSources } from "./storyboard-input-sources.js"
import { validateBookPromptOverride, validateBookTemplateOverride, writeBookPromptOverride, writeBookTemplateOverride } from "../routes/prompts.js"

type ProjectWork = NonNullable<Parameters<typeof prepareStoryboardSettingsContextPreview>[9]>
const conflict = () => new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Settings or pages changed. Review the current settings before saving.")
function validateWrites(draft: StoryboardSettingsDraft, booksDir: string, promptsDir: string, configPath?: string) {
  // `base_prompt_model` is never a Settings model choice, so no books root is needed.
  const baseModel = loadConfig(configPath, null).base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID
  for (const entry of draft.prompts) validateBookPromptOverride(promptsDir, booksDir, entry.name, entry.modelId, baseModel)
  for (const entry of draft.templates) validateBookTemplateOverride(path.join(path.dirname(promptsDir), "templates"), entry.name)
}
export async function previewStoryboardSettings(label: string, booksDir: string, promptsDir: string, configPath: string | undefined,
  target: AppConfig, draft: StoryboardSettingsDraft, confirmation?: StoryboardSettingsConfirmation, signal?: AbortSignal, projectWork?: (storage: ReturnType<typeof createBookStorage>) => ProjectWork) {
  validateWrites(draft, booksDir, promptsDir, configPath)
  const storage = createBookStorage(label, booksDir)
  try { return await prepareStoryboardSettingsContextPreview(storage, label, booksDir, configPath,
    storyboardInputSources(promptsDir, configPath, booksDir, label), target, draft, signal, confirmation, projectWork?.(storage)) }
  finally { storage.close() }
}

/** One existing canonical writer scope across prepare, independent synchronous
 * validation, separate content/config writes, and the acknowledged handoff.
 * File writes are not a cross-file transaction; a pre-config error may leave
 * some submitted content saved and never returns a completed-config receipt. */
export function saveStoryboardSettings(label: string, booksDir: string, promptsDir: string, configPath: string | undefined,
  target: AppConfig, draft: StoryboardSettingsDraft, confirmation?: StoryboardSettingsConfirmation, signal?: AbortSignal, projectWork?: (storage: ReturnType<typeof createBookStorage>) => ProjectWork) {
  return withBookWriter(resolveBookPaths(label, booksDir).bookDir, async () => {
    signal?.throwIfAborted()
    validateWrites(draft, booksDir, promptsDir, configPath)
    const storage = createBookStorage(label, booksDir)
    const source = storyboardInputSources(promptsDir, configPath, booksDir, label)
    try {
      const inputs = readStoryboardSettingsInputs(storage, resolveBookPaths(label, booksDir).bookDir, source, target, draft, configPath)
      const capturedDraft = inputs.draft
      const before = readStoryboardSettingsPreview(storage, label, booksDir, configPath, source, target, capturedDraft)
      if (!confirmation && isFixedLayoutBook(loadBookConfig(label, booksDir, configPath)) !== isFixedLayoutBook(target) && before.protection.layoutSwitch) {
        throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "To change this book’s layout, use Save & Re-run.")
      }
      let transition: Awaited<ReturnType<typeof prepareStoryboardSettingsContextTransition>>
      if (confirmation) {
        // Includes the no-replacement choice without manufacturing a grant.
        await prepareStoryboardSettingsContextPreview(storage, label, booksDir, configPath, source, target, capturedDraft, signal, confirmation, projectWork?.(storage))
        transition = await prepareStoryboardSettingsContextTransition(storage, label, booksDir, configPath, source,
          { targetConfig: target, draft: capturedDraft, confirmation, signal })
      }
      signal?.throwIfAborted()
      const current = readStoryboardSettingsPreview(storage, label, booksDir, configPath, source, target, capturedDraft)
      if (canonicalJson(current) !== canonicalJson(before)) throw conflict()
      validateWrites(capturedDraft, booksDir, promptsDir, configPath)
      if (transition) validateStoryboardSettingsContextTransition(transition)
      signal?.throwIfAborted()
      for (const entry of capturedDraft.prompts) { signal?.throwIfAborted(); writeBookPromptOverride(booksDir, label, entry.name, entry.modelId, entry.content) }
      for (const entry of capturedDraft.templates) { signal?.throwIfAborted(); writeBookTemplateOverride(booksDir, label, entry.name, entry.content) }
      signal?.throwIfAborted()
      updateBookConfig(label, booksDir, capturedDraft.config, configPath)
      // From here on config was saved. Never report an unsaved failure or use
      // request values as an authoritative persisted baseline.
      let saved: { config: Record<string, unknown>; activeConfig: { merged: AppConfig; hasBookOverride: boolean } }
      try {
        const actual = getBookConfig(label, booksDir)
        const merged = loadBookConfig(label, booksDir, configPath)
        if (canonicalJson(getBookConfig(label, booksDir)) !== canonicalJson(actual) ||
            canonicalJson(loadBookConfig(label, booksDir, configPath)) !== canonicalJson(merged)) throw conflict()
        saved = { config: actual ?? {}, activeConfig: { merged, hasBookOverride: actual !== null } }
      } catch { return BookConfigSaveReceipt.parse({ savedState: "unavailable" }) }
      let acknowledged: ReturnType<typeof readStoryboardSettingsPreview>
      try { acknowledged = await prepareStoryboardSettingsContextPreview(storage, label, booksDir, configPath, source, saved.activeConfig.merged, { config: {}, prompts: [], templates: [] }, signal, undefined, projectWork?.(storage)) }
      catch { return BookConfigSaveReceipt.parse({ ...saved, storyboardProtectionUnavailable: true }) }
      const evidence = { ...saved, storyboardSettingsDigest: acknowledged.prospectiveEffectiveInputsDigest, storyboardProtection: acknowledged.protection }
      let result: StoryboardSettingsContextTransition | undefined
      if (confirmation) {
        try {
          if (canonicalJson(saved.activeConfig.merged) !== canonicalJson(target) ||
            acknowledged.protection.configurationReceipt !== before.protection.configurationReceipt ||
            canonicalJson(acknowledged.protection.pages.map(p => [p.pageId, p.contentReceipt])) !== canonicalJson(before.protection.pages.map(p => [p.pageId, p.contentReceipt]))) {
            result = { status: "conflict" }
          } else if (acknowledged.prospectiveEffectiveInputsDigest !== inputs.effectiveInputsDigest) result = { status: "review-required" }
          else if (transition) result = await finishStoryboardSettingsContextTransition(transition)
          // An ordinary no-replacement choice requires no ready/empty consent.
        } catch (error) { result = { status: error instanceof SectioningSafetyError ? "conflict" : "preparation-failed" } }
      }
      return BookConfigSaveReceipt.parse({ ...evidence, ...(result ? { storyboardContextTransition: result } : {}) })
    } finally { storage.close() }
  })
}
