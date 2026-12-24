import fs from "node:fs"
import path from "node:path"
import { configHash, resolveBookPaths, HistoryIntegrityError, type Storage } from "@adt/storage"
import { BookFontRegistry, WebRenderingOutput, PageSectioningOutput, ProjectIdentity, PROJECT_IDENTITY_FILE, type AppConfig, type StoryboardConsent, type StoryboardProtectionSnapshot, type StoryboardRenderRequest } from "@adt/types"
import { canonicalJson } from "@adt/types/fingerprint"
import { loadBookConfig } from "./config.js"
import { activeSectioningPages } from "./sectioning-window.js"
import { isFixedLayoutBook } from "./fixed-layout-rendering.js"
import { publishedPageLayouts, renderedSectionId, FIXED_LAYOUT_SECTIONING_NODE } from "./render-sectioning.js"
import { storyboardConfigInputs } from "./generation-config.js"
import { classifyStoryboardLegacyBlank } from "./storyboard-legacy-blank.js"
import { SectioningSafetyError } from "./sectioning-errors.js"
import { AuthoredReplacementError } from "./authored-output.js"
import { assertStoryboardSnapshotConsent, classifyStoryboardRendering, storyboardRenderingExists, planStoryboardWork, projectStoryboardWork } from "./storyboard-preservation.js"
import { captureStoryboardInputs, type StoryboardCapturedInputs, type StoryboardInputSources } from "./storyboard-captured-inputs.js"

/** Live identity of book-owned font files. Prompt, template and style guide
 * bytes are not read here: they come from one StoryboardCapturedInputs. */
function fileBasis(file: string, visited = new Set<string>()): unknown {
  try {
    const real = fs.realpathSync(file)
    if (visited.has(real)) return [file, real]
    visited.add(real)
    const stat = fs.statSync(real)
    return stat.isDirectory()
      ? [real, fs.readdirSync(real).sort().map(name => fileBasis(path.join(real, name), visited))]
      : [real, configHash(fs.readFileSync(real).toString("base64"))]
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [file, "missing"]
    throw error
  }
}

/** Live inputs Settings cannot change through its prompt/template draft saves.
 * These stay re-read at every boundary; the selected style guide's bytes are
 * part of the captured inputs instead. */
export function storyboardStableInputBasis(storage: Storage, bookDir: string) {
  const version = (node: string, id: string) => storage.getSelectedNodeVersion(node, id) ?? 0
  return {
      // Google face listings are a download cache, not a chosen font input.
      // Bind user-selected metadata/upload faces and physical uploaded assets.
      fonts: BookFontRegistry.parse(storage.getLatestNodeData("font-registry", "book")?.data ?? { fonts: [] }).fonts.map(font => font.source === "google" ? { ...font, faces: [] } : font),
      fontFiles: fileBasis(path.join(bookDir, "fonts")),
      shared: ["typography", "font-assignment", "type-scale", "metadata", "history-recovery-state"].map(node => [node, version(node, "book")]),
  }
}

/** Read-only: opening a book does not create identity or provenance. The
 * path/project/database incarnation prevents consent travelling between books
 * whose book-local selected version counters happen to match.
 *
 * Every call reads the current prompt, template and style guide files. There
 * is deliberately no way to pass a capture in: a receipt issued here always
 * describes the files as they are now. */
export function readStoryboardProtection(
  storage: Storage, label: string, booksRoot: string, configPath: string | undefined, inputSources: StoryboardInputSources,
  targetConfig?: AppConfig, inspectPageIds?: readonly string[],
): StoryboardProtectionSnapshot {
  return protect(storage, label, booksRoot, configPath, inputSources, targetConfig, inspectPageIds).snapshot
}

/** Fresh evidence for synchronous planning. This observation cannot be supplied
 * to the publication factory as authority for a later operation. */
export function observeStoryboardProtection(
  storage: Storage, label: string, booksRoot: string, configPath: string | undefined, inputSources: StoryboardInputSources,
  targetConfig?: AppConfig, inspectPageIds?: readonly string[],
) {
  return Object.freeze(protect(storage, label, booksRoot, configPath, inputSources, targetConfig, inspectPageIds))
}

export type StoryboardAdmission = ReturnType<typeof observeStoryboardProtection>

/**
 * Publication only; not exported from the package. The one fresh capture of a
 * new operation, with the snapshot whose receipts are made from it. `config`
 * is the configuration the caller has just loaded, so the capture and the
 * snapshot describe the same configuration.
 */
export function admitStoryboardInputs(
  storage: Storage, label: string, booksRoot: string, configPath: string | undefined,
  inputSources: StoryboardInputSources, config: AppConfig,
): { snapshot: StoryboardProtectionSnapshot; captured: StoryboardCapturedInputs } {
  return observeStoryboardProtection(storage, label, booksRoot, configPath, inputSources, config)
}

/**
 * Publication only; not exported from the package. Re-reads every live guard
 * of an operation that is already admitted: configuration, window, fonts,
 * shared nodes, page source, owners, layout and output versions. `admitted`
 * must be the capture `admitStoryboardInputs` returned to that same
 * operation. Its bytes stay frozen and are not compared with the disk.
 */
export function recheckAdmittedStoryboardProtection(
  storage: Storage, label: string, booksRoot: string, configPath: string | undefined,
  pageIds: readonly string[], admitted: StoryboardCapturedInputs,
): StoryboardProtectionSnapshot {
  return protect(storage, label, booksRoot, configPath, undefined, undefined, pageIds, admitted).snapshot
}

function protect(
  storage: Storage, label: string, booksRoot: string, configPath: string | undefined, inputSources: StoryboardInputSources | undefined,
  targetConfig?: AppConfig, inspectPageIds?: readonly string[], admitted?: StoryboardCapturedInputs,
): { snapshot: StoryboardProtectionSnapshot; captured: StoryboardCapturedInputs } {
  try {
    const { bookDir, dbPath } = resolveBookPaths(label, booksRoot)
    const config = targetConfig ?? loadBookConfig(label, booksRoot, configPath)
    if (!admitted && !inputSources) throw new TypeError("Explicit Storyboard input sources are required")
    const captured = admitted ?? captureStoryboardInputs(bookDir, config, inputSources!)
    const active = activeSectioningPages(storage, config, bookDir)
    const identityFile = path.join(bookDir, PROJECT_IDENTITY_FILE)
    const identity = fs.existsSync(identityFile) ? ProjectIdentity.parse(JSON.parse(fs.readFileSync(identityFile, "utf8"))) : null
    const db = fs.statSync(dbPath)
    const version = (node: string, id: string) => storage.getSelectedNodeVersion(node, id) ?? 0
    const configurationReceipt = configHash(canonicalJson({
      book: [fs.realpathSync(bookDir), identity, db.dev, db.ino, db.birthtimeMs],
      config: storyboardConfigInputs(config),
      pages: active.map(({ pageId, pageNumber }) => ({ pageId, pageNumber })),
    }))
    const inputReceipt = configHash(canonicalJson({
      configurationReceipt,
      inputs: captured.protectionDigest ?? captured.digest,
      ...storyboardStableInputBasis(storage, bookDir),
    }))
    const targetLayout = isFixedLayoutBook(config) ? "fixed" : "reflowable"
    let layoutSwitch = false
    const pages = active.filter(page => !inspectPageIds || inspectPageIds.includes(page.pageId)).map(page => {
      let data: unknown
      let unreadable = false
        try { const row = storage.getLatestNodeData("web-rendering", page.pageId); data = row ? row.data : null }
      catch (error) { if (!(error instanceof SyntaxError)) throw error; unreadable = true }
      const renderingVersion = version("web-rendering", page.pageId)
      const hasOutput = unreadable || storyboardRenderingExists(data, renderingVersion)
      const classification = classifyStoryboardRendering(data, page.pageId)
      // Invalid output remains protected; it cannot prove the old layout.
      try { if ([...publishedPageLayouts(storage, page.pageId)].some(layout => layout !== targetLayout)) layoutSwitch = true }
      catch (error) { if (!(error instanceof SyntaxError)) throw error }
      let source: unknown
      try { source = storage.getLatestNodeData("page-sectioning", page.pageId)?.data }
      catch (error) { if (!(error instanceof SyntaxError)) throw error }
      const parsed = PageSectioningOutput.safeParse(source)
      const legacyBlank = unreadable ? "none" : classifyStoryboardLegacyBlank(data, source)
      const state = {
        pageId: page.pageId, pageNumber: page.pageNumber, exists: hasOutput && legacyBlank !== "fillable", classification, legacyBlank,
        renderingVersion, sourceVersion: version("page-sectioning", page.pageId),
        treeVersion: version(FIXED_LAYOUT_SECTIONING_NODE, page.pageId),
        activityVersion: version("editable-activity", page.pageId),
        sectionIds: parsed.success ? parsed.data.sections.map(s => s.sectionId) : [],
      }
      const contentReceipt = configHash(canonicalJson({ state,
        imageFiltering: version("image-filtering", page.pageId), positioned: version("positioned-text", page.pageId), images: storage.getPageImages(page.pageId, true),
      }))
      return { ...state, contentReceipt, receipt: configHash(canonicalJson({ inputReceipt, contentReceipt })) }
    })
    const snapshot = { targetLayout, layoutSwitch, inputReceipt, configurationReceipt, pages, workCount: 0 } satisfies StoryboardProtectionSnapshot
    const workProjection = projectStoryboardWork(snapshot)
    return { snapshot: { ...snapshot, workCount: workProjection.workCount, workProjection }, captured }
  } catch (error) {
    if (error instanceof AuthoredReplacementError || error instanceof HistoryIntegrityError || error instanceof SectioningSafetyError) throw error
    throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Saved content could not be verified. Try again.")
  }
}

/** Re-capture under the caller's existing book writer admission. A snapshot is
 * an observation, never standing permission for a later queued operation. */
export function assertStoryboardConsent(
  storage: Storage, label: string, booksRoot: string, consent: StoryboardConsent,
  action: StoryboardConsent["action"], configPath: string | undefined, promptsDir: StoryboardInputSources,
): StoryboardProtectionSnapshot {
  // A restore is one existing page, not a whole-window regeneration. Keep the
  // active-window/config receipt, but do not hydrate unrelated rendering bodies.
  const current = readStoryboardProtection(storage, label, booksRoot, configPath, promptsDir, undefined, action === "restore" ? consent.pages.map(page => page.pageId) : undefined)
  assertStoryboardSnapshotConsent(current, consent, action)
  return current
}

export function selectStoryboardPages(snapshot: StoryboardProtectionSnapshot, consent?: StoryboardConsent) {
  if (snapshot.layoutSwitch && !consent) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Review the complete layout switch before rebuilding pages.")
  return planStoryboardWork(snapshot, consent).work.map(p => p.pageId)
}

/** Targeted replacement uses the same frozen receipt, plus stable owners. A
 * browser's index or nonempty combined LLM prompt never grants permission. */
export function assertStoryboardRenderRequest(storage: Storage, snapshot: StoryboardProtectionSnapshot, request: StoryboardRenderRequest): void {
  const refuse = () => new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Review the current section before replacing it.")
  const page = snapshot.pages.find(p => p.pageId === request.pageId)
  if (!page || page.legacyBlank === "no-content") throw refuse()
  const { origin, consent, sectionIds } = request
  if (origin.scope === "page" && sectionIds.length) throw refuse()
  const typed = !!origin.userInstruction?.trim()
  const automatic = !!origin.automaticInstruction?.trim()
  // Public operation intent is closed over scope and allowed instruction fields.
  // Internal save/stamp kinds never grant render-route replacement authority.
  switch (origin.kind) {
    case "stage":
      if (origin.scope !== "page" || typed || automatic) throw refuse()
      break
    case "page-rerender":
      if (origin.scope !== "page") throw refuse()
      break
    case "section-rerender":
    case "activity-regenerate":
      if (origin.scope !== "section") throw refuse()
      break
    case "automatic":
      if (origin.scope !== "section" || typed) throw refuse()
      break
    case "unprune":
      if (origin.scope !== "section" || typed || automatic) throw refuse()
      break
    case "merge-render":
      if (typed || automatic) throw refuse()
      break
    case "editor":
    case "assistant":
      throw refuse()
  }
  if (snapshot.layoutSwitch) {
    if (!consent || origin.kind !== "stage" || origin.scope !== "page") throw refuse()
    assertStoryboardSnapshotConsent(snapshot, consent, "layout-switch")
    return
  }
  if (origin.kind === "stage" || origin.kind === "page-rerender") {
    if (!selectStoryboardPages(snapshot, consent).includes(page.pageId) || origin.scope !== "page") throw refuse()
    return
  }
  if (origin.scope === "section" && snapshot.targetLayout === "fixed") throw refuse()
  if (origin.scope === "section" && (!sectionIds.length || new Set(sectionIds).size !== sectionIds.length || sectionIds.some(id => !page.sectionIds.includes(id)))) throw refuse()
  if (origin.scope === "section") {
    const source = PageSectioningOutput.safeParse(storage.getLatestNodeData("page-sectioning", page.pageId)?.data)
    if (!source.success || source.data.sections.some(section => sectionIds.includes(section.sectionId) && section.sectionType.startsWith("activity_custom"))) throw refuse()
  }
  const expectedAction = origin.kind === "merge-render" ? "merge-render" : origin.kind === "unprune" ? "unprune" : "section"
  if (!consent) throw refuse()
  assertStoryboardSnapshotConsent(snapshot, consent, expectedAction)
  if (consent.pages.length !== 1 || consent.pages[0].pageId !== page.pageId || canonicalJson([...consent.sectionIds].sort()) !== canonicalJson([...sectionIds].sort())) throw refuse()
  let priorData: unknown
  try { priorData = storage.getLatestNodeData("web-rendering", page.pageId)?.data }
  catch (error) { if (!(error instanceof SyntaxError)) throw error }
  const prior = WebRenderingOutput.safeParse(priorData)
  if (origin.kind === "section-rerender" || origin.kind === "activity-regenerate" || (origin.kind === "automatic" && origin.scope === "section")) {
    if (page.exists && !prior.success) throw refuse()
    if (origin.scope !== "section" || page.classification === "merge-invalidated") throw refuse()
    return
  }
  if (origin.kind === "merge-render") {
    const merge = prior.success ? prior.data.mergeState : undefined
    if (!merge || merge.operationId !== consent.operationId || merge.scope !== origin.scope || !merge.pageIds.includes(page.pageId)) throw refuse()
    if (origin.scope === "page" ? page.classification !== "merge-invalidated" : canonicalJson([...merge.sectionIds].sort()) !== canonicalJson([...sectionIds].sort())) throw refuse()
    return
  }
  if (origin.kind === "unprune" && origin.scope === "section") {
    if (page.exists && (!prior.success || (!prior.data.sections.length && page.classification !== "ai"))) throw refuse()
    // Only selected output is replacement authority. An older version may
    // contain HTML intentionally omitted by a later run while this owner was
    // pruned. Keep that history, but do not mistake it for selected content.
    // A selected blank entry or ambiguous owner still cannot prove absence.
    const owners = prior.success ? prior.data.sections.map(renderedSectionId) : []
    if (owners.some(id => !id || sectionIds.includes(id)) || new Set(owners).size !== owners.length) throw refuse()
    return
  }
  throw refuse()
}

/** Narrow Settings transition: confirm the prospective configuration and every
 * page before Save. Prompt/template saves may advance input bytes, so the final
 * acknowledged config Save issues a new execution receipt under writer admission.
 * Page content/owners/window cannot be silently refreshed during that hand-off. */
export function assertStoryboardSettingsConsent(snapshot: StoryboardProtectionSnapshot, consent: StoryboardConsent): void {
  if (consent.action !== "layout-switch" || !snapshot.layoutSwitch || !consent.configurationReceipt || snapshot.configurationReceipt !== consent.configurationReceipt
    || consent.pages.length !== snapshot.pages.length || new Set(consent.pages.map(p => p.pageId)).size !== snapshot.pages.length
    || consent.pages.some(page => snapshot.pages.find(p => p.pageId === page.pageId)?.contentReceipt !== page.contentReceipt)) {
    throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Settings or pages changed. Review the layout switch again.")
  }
}
