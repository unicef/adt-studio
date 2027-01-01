import fs from "node:fs"
import path from "node:path"
import { createPromptEngine, PromptInputUnavailableError } from "@adt/llm"
import { configHash, resolveBookPaths, type Storage } from "@adt/storage"
import type { AppConfig } from "@adt/types"
import { sectioningConfigInputs } from "./generation-config.js"
import { loadBookConfig } from "./config.js"
import { BOOK_OUTLINE_NODE, BOOK_OUTLINE_ITEM, buildBookOutlineConfig, readBookOutline } from "./book-outline.js"
import { TYPE_SCALE_NODE, TYPE_SCALE_ITEM } from "./type-scale.js"
import { buildPageSectioningConfig } from "./page-sectioning.js"
import { buildTranslationConfig } from "./translation.js"
import { activeSectioningPages, requiredPartRange } from "./sectioning-window.js"
import { AuthoredReplacementError } from "./authored-output.js"
import { captureSectioningPrompts, type BookPromptCapture } from "./page-sectioning-prompts.js"

/** Dynamic Liquid includes cannot use the prompt engine's static fingerprint.
 * For that uncommon case bind the complete prompt roots conservatively, so a
 * changed include cannot spend old consent. This is admission, not cache state. */
function promptRootBasis(roots: readonly string[]): unknown[] {
  const visited = new Set<string>()
  const visit = (file: string): unknown[] => {
    try {
      const actual = fs.realpathSync(file)
      if (visited.has(actual)) return [file, actual]
      visited.add(actual)
      if (fs.statSync(actual).isDirectory()) return [file, ...fs.readdirSync(actual).sort().map(name => visit(path.join(actual, name)))]
      return [file, configHash(fs.readFileSync(actual, "utf8"))]
    } catch (error) { return [file, (error as NodeJS.ErrnoException).code ?? "unreadable"] }
  }
  return roots.map(visit)
}

/** The prompts a Sectioning operation renders, each with its task model. The
 * same list binds replacement consent and the run's admission capture, so the
 * receipt and the provider see one prompt/model selection. */
export function sectioningPromptRequests(config: AppConfig, sourceLanguage: string | null, outlineReady: boolean): Array<{ name: string; modelId: string }> {
  const sectioning = buildPageSectioningConfig(config)
  const translation = buildTranslationConfig(config, sourceLanguage)
  const selected = [{ name: sectioning.promptName, modelId: sectioning.modelId }]
  if (sectioning.maxRefinements > 0) selected.push({ name: sectioning.refinementPromptName, modelId: sectioning.modelId })
  if (translation) selected.push({ name: translation.promptName, modelId: translation.modelId })
  if (!outlineReady) {
    const outline = buildBookOutlineConfig(config)
    selected.push(...[outline.promptName, ...(outline.promptName === "book_outline" ? ["book_outline_chunk"] : []), "book_outline_synthesis"].map(name => ({ name, modelId: outline.modelId })))
  }
  return selected
}

/** A replacement receipt is scoped to this book, effective configuration and
 * persisted page window. It is admission evidence, not output freshness. */
function replacementSignature(storage: Storage, label: string, booksRoot: string, configPath?: string, promptsDir?: string): string {
  const { bookDir } = resolveBookPaths(label, booksRoot)
  const config = loadBookConfig(label, booksRoot, configPath)
  const range = requiredPartRange(bookDir)
  const outlineStatus = storage.getStepRuns().find(step => step.step === BOOK_OUTLINE_NODE)?.status
  const outlineReady = (outlineStatus === "done" || outlineStatus === "skipped") && !!readBookOutline(storage)
  const metadata = storage.getLatestNodeData("metadata", "book")?.data as { language_code?: string | null } | undefined
  const selected = sectioningPromptRequests(config, metadata?.language_code ?? null, outlineReady)
  const promptRoots = [path.join(bookDir, "prompts"), ...(promptsDir ? [promptsDir] : [])]
  const engine = createPromptEngine(promptRoots, { basePromptModelId: config.base_prompt_model })
  const family = activatedFamilyElement(bookDir, label, promptsDir, selected, config.base_prompt_model)
  const prompts = selected.map(({ name, modelId: model }) => {
    if (family && name === family.name) return family.element
    try {
      const resolved = engine.resolvePrompt(name, { modelId: model })
      // Unlike cache identity, consent binds the selected version file as well as
      // resolved content/includes: a byte-identical copy selected instead is a new
      // selection. Re-selecting the originally consented file is not distinguished.
      return [name, resolved.filePath, engine.fingerprint(name, { modelId: model })]
    } catch (error) {
      // Older usable books may have no installed template. This read must not
      // block opening them; adding/restoring the template changes the receipt.
      return [name, error instanceof Error ? error.message : "unreadable prompt",
        error instanceof Error && error.message.startsWith("Dynamic prompt includes") ? promptRootBasis(promptRoots) : null]
    }
  })
  return configHash(JSON.stringify({
    bookDir, config: sectioningConfigInputs(config), range, prompts,
    historyRecovery: storage.getSelectedNodeVersion("history-recovery-state", "book"),
    outline: storage.getSelectedNodeVersion(BOOK_OUTLINE_NODE, BOOK_OUTLINE_ITEM),
    outlineReady,
    typeScale: storage.getSelectedNodeVersion(TYPE_SCALE_NODE, TYPE_SCALE_ITEM),
    metadata: storage.getSelectedNodeVersion("metadata", "book"),
    // Selected versions distinguish a restore or invalidation from the previous
    // input. Extraction records bind image identities without opening asset files.
    pages: activeSectioningPages(storage, config, bookDir).map(page => ({
      page,
      imageFiltering: storage.getSelectedNodeVersion("image-filtering", page.pageId),
      positioned: storage.getSelectedNodeVersion("positioned-text", page.pageId),
      images: storage.getPageImages(page.pageId, true),
    })),
  }))
}

/**
 * SPEC-0011 slice D: the activated family's consent element is the book-family
 * capture's consent tuple
 * (the same legacy choice and bytes before and after its migration; a managed
 * selection's own id after any managed change) plus the captured content
 * fingerprint, so a migration keeps consent and a managed A→B→A does not. An
 * unreadable, unavailable or diverged family issues no receipt at all.
 */
function activatedFamilyElement(bookDir: string, label: string, promptsDir: string | undefined, selected: Array<{ name: string; modelId: string }>, basePromptModelId: string | undefined) {
  const request = selected.find((entry) => entry.name === "page_sectioning")
  if (!request || !promptsDir) return null
  try {
    const captured = captureSectioningPrompts(bookDir, label, promptsDir, selected, basePromptModelId)
    const fact = captured.fact!
    return { name: request.name, element: [request.name, "book-family", ...fact.consent, selectedVersionFile(captured, fact, request), captured.engine.fingerprint(request.name, { modelId: request.modelId })] }
  } catch (error) {
    // As the legacy element: a template that is not installed gives its own element (adding it changes the
    // receipt); anything unreadable, unavailable or diverged propagates, so no consent is issued for it
    // (`sectioningReplacementSignature` refuses with AuthoredReplacementError).
    if (error instanceof PromptInputUnavailableError && error.reason === "missing") return { name: request.name, element: [request.name, error.message, null] }
    if (error instanceof PromptInputUnavailableError && error.reason === "legacy-diverged") {
      throw new AuthoredReplacementError(409, "The Sectioning prompt was changed outside this version of ADT Studio. Resolve it in the Sectioning prompt settings before replacing pages.")
    }
    throw new AuthoredReplacementError(409, "Saved replacement inputs are unreadable. Restore valid inputs before replacing pages.")
  }
}

/**
 * The selected legacy version file, as the legacy element bound it: a
 * byte-identical copy selected instead (`.current` moved) is a new selection.
 * The capture's consent identity names only the versions directory, so it is added
 * here: the served file's name when it lies in a `.versions` directory, the
 * migrated copy's source name when the same legacy choice was migrated, and
 * null for a managed selection (its selection id already binds it).
 */
function selectedVersionFile(captured: BookPromptCapture, fact: NonNullable<BookPromptCapture["fact"]>, request: { name: string; modelId: string }): string | null {
  if (fact.consent[0] !== "legacy") return null
  if (fact.served.kind === "version") return fact.served.legacySource?.location === "versions" ? fact.served.legacySource.name : null
  const filePath = captured.engine.resolvePrompt(request.name, { modelId: request.modelId }).filePath
  return path.dirname(filePath).split(path.sep).includes(".versions") ? path.basename(filePath) : null
}

/** Unreadable saved inputs cannot issue replacement consent. Ordinary no-op
 * execution need not call this; status callers may omit the unusable receipt. */
export function sectioningReplacementSignature(...args: Parameters<typeof replacementSignature>): string {
  try { return replacementSignature(...args) }
  catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    throw new AuthoredReplacementError(409, "Saved replacement inputs are unreadable. Restore valid inputs before replacing pages.")
  }
}
