import { WebRenderingOutput, type StoryboardConsent, type StoryboardRenderRequest, type StoryboardPublicationAcceptance, type StoryboardPageProtection } from "@adt/types"
import { canonicalJson } from "@adt/types/fingerprint"
import { readStoryboardProtection, selectStoryboardPages, assertStoryboardRenderRequest } from "./storyboard-admission.js"
import { stampStoryboardRendering, storyboardContentEqual, planStoryboardWork } from "./storyboard-preservation.js"
import { renderedSectionId, withLegacyRenderingOwnership } from "./render-sectioning.js"
import {
  recoverSectioningTransition, assertExtractionReadable, resolveBookPaths,
  configHash, type Storage,
} from "@adt/storage"
import { captureStoryboardSource, publishStoryboardSource } from "./storyboard-source-state.js"
import { withSourceGenerationTracking } from "./source-generation-state.js"
import { storyboardConfigInputs } from "./generation-config.js"
import { loadBookConfig } from "./config.js"
import { isFixedLayoutBook } from "./fixed-layout-rendering.js"
import { FIXED_LAYOUT_SECTIONING_NODE, hasFixedLayoutSectioning, publishedPageLayouts } from "./render-sectioning.js"
import { activeSectioningPages } from "./sectioning-window.js"
import { SectioningSafetyError } from "./sectioning-errors.js"

const pageDiagnostic = (pageIds: readonly string[]) => `${pageIds.slice(0, 20).join(", ")}; total=${pageIds.length}`
const incompletePublication = (pageIds: readonly string[]) => new SectioningSafetyError(
  "STORYBOARD_PUBLICATION_INCOMPLETE", `${pageDiagnostic(pageIds)}; A layout switch requires every active page to finish. Previous output is retained.`,
)

/** Buffer one page until its HTML/tree pair is ready. Only a real layout switch
 * buffers the full active window; ordinary publication is incremental. */
export function createStoryboardPublication(storage: Storage, label: string, booksRoot: string, configPath?: string, options: {
  promptsDir?: string
  consent?: StoryboardConsent
  requests?: readonly StoryboardRenderRequest[]
  eligibleAi?: (page: StoryboardPageProtection) => boolean | readonly string[]
  /** Runs inside the guarded publication transaction, after the selected output
   * version is known. Persist typed evidence here; post-commit cache delivery
   * needs the consumer's own durable acceptance/recovery journal. */
  accept?: (storage: Storage, accepted: StoryboardPublicationAcceptance) => void
  requiresOutputVersion?: (pageId: string) => boolean
} = {}) {
  const { bookDir } = resolveBookPaths(label, booksRoot)
  recoverSectioningTransition(bookDir)
  assertExtractionReadable(bookDir)
  const config = loadBookConfig(label, booksRoot, configPath)
  const snapshot = readStoryboardProtection(storage, label, booksRoot, configPath, options.promptsDir)
  const requests = options.requests ? structuredClone(options.requests) : undefined
  if (requests && new Set(requests.map(r => r.pageId)).size !== requests.length) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Duplicate rendering scope.")
  for (const request of requests ?? []) assertStoryboardRenderRequest(storage, snapshot, request)
  const requestedWork = requests?.map(r => ({ pageId: r.pageId, ...(r.origin.scope === "section" ? { sectionIds: r.sectionIds } : {}) }))
  const ordinaryRequests = new Set(requests?.filter(request => request.origin.kind === "stage" && request.origin.scope === "page" && !snapshot.layoutSwitch &&
    !request.consent?.pages.some(page => page.pageId === request.pageId) &&
    !options.consent?.pages.some(page => page.pageId === request.pageId)).map(request => request.pageId))
  const ordinaryPlan = planStoryboardWork(snapshot, options.consent, page =>
    requests && !ordinaryRequests.has(page.pageId) ? false : options.eligibleAi?.(page) ?? true)
  const plan = requests ? { work: requests.flatMap((request, index) => {
    // A restored page is ordinary stage work. Keep current-output reuse and
    // mixed-page section retention after the producer has admitted its scope.
    return ordinaryRequests.has(request.pageId) ? ordinaryPlan.work.filter(page => page.pageId === request.pageId) : [requestedWork![index]]
  }) } : ordinaryPlan
  if (!requests) selectStoryboardPages(snapshot, options.consent)
  const admitted = new Set((requestedWork ?? planStoryboardWork(snapshot, options.consent).work).map(p => p.pageId))
  const workIds = new Set(plan.work.map(p => p.pageId))
  const admittedPages = activeSectioningPages(storage, config, bookDir).filter(p => admitted.has(p.pageId))
  const pages = admittedPages.filter(p => workIds.has(p.pageId))
  // Also covers targeted rendering and the fresh CLI DAG. Publication retains
  // its transactional witness validation if damage occurs after admission.
  if (pages.length) storage.assertHistoryEvidence?.()
  const fixed = isFixedLayoutBook(config)
  const layoutSwitch = snapshot.layoutSwitch || pages.some(({ pageId }) => {
    try {
      return [...publishedPageLayouts(storage, pageId)].some(layout => (layout === "fixed") !== fixed)
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      // Unreadable output is not usable evidence of a prior layout. Publication
      // still compares exact selected versions before replacing this page.
      return false
    }
  })
  const sharedInputs = () => {
    const currentConfig = loadBookConfig(label, booksRoot, configPath)
    return configHash(JSON.stringify({ config: storyboardConfigInputs(currentConfig), pages: activeSectioningPages(storage, currentConfig, bookDir) }))
  }
  const pageInputs = (pageId: string) => configHash(JSON.stringify([
    storage.getSelectedNodeVersion("page-sectioning", pageId),
    storage.getSelectedNodeVersion("positioned-text", pageId),
    storage.getSelectedNodeVersion("image-filtering", pageId), storage.getPageImages(pageId),
  ]))
  const capturedShared = sharedInputs()
  const capturedPages = new Map(admittedPages.map(page => [page.pageId, pageInputs(page.pageId)]))
  const outputVersion = (pageId: string) => configHash(JSON.stringify([
    storage.getSelectedNodeVersion("web-rendering", pageId),
    storage.getSelectedNodeVersion(FIXED_LAYOUT_SECTIONING_NODE, pageId),
  ]))
  const outputs = new Map(admittedPages.map(({ pageId }) => [pageId, outputVersion(pageId)]))
  const pending = new Map<string, Map<string, unknown>>()
  const published = new Set<string>()
  const refreshedOwners = new Map<string, readonly string[]>()
  const staged: Storage = {
    ...storage,
    getPages: () => pages,
    putNodeData(node, itemId, data) {
      if (!workIds.has(itemId) || !["web-rendering", FIXED_LAYOUT_SECTIONING_NODE].includes(node)) {
        throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Invalid Storyboard publication scope.")
      }
      const writes = pending.get(itemId) ?? new Map<string, unknown>()
      writes.set(node, structuredClone(data))
      pending.set(itemId, writes)
      return (storage.getSelectedNodeVersion(node, itemId) ?? 0) + 1
    },
    getLatestNodeData(node, itemId) {
      const writes = pending.get(itemId)
      return writes?.has(node) ? { version: 0, data: writes.get(node) } : storage.getLatestNodeData(node, itemId)
    },
  }
  // A same-run resume is still the original admission, never a fresh grant.
  // Recheck it before retrying provider work as well as inside publication.
  function assertPageAdmission(pageIds: readonly string[]) {
    if (pageIds.some(id => !admitted.has(id))) throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Invalid Storyboard publication scope.")
    const changed = sharedInputs() !== capturedShared ? pageIds : pageIds.filter((id) =>
      pageInputs(id) !== capturedPages.get(id) || outputVersion(id) !== outputs.get(id))
    if (changed.length) {
      throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", `${pageDiagnostic(changed)}; Storyboard inputs changed during rendering. Retry using the current saved content.`)
    }
    const current = readStoryboardProtection(storage, label, booksRoot, configPath, options.promptsDir, undefined, pageIds)
    if (current.inputReceipt !== snapshot.inputReceipt || current.pages.some(page => page.receipt !== snapshot.pages.find(p => p.pageId === page.pageId)?.receipt)) {
      throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "Saved content or replacement permission changed during rendering.")
    }
  }
  function commit(pageIds: readonly string[]) {
    withSourceGenerationTracking(storage, () => {
      // Every publication checks shared configuration/window plus its own page
      // inputs and output version. A layout switch still checks all pages in
      // one transaction; an incremental run does not rescan unrelated images.
      assertPageAdmission(pageIds)
      const missing = pageIds.filter(pageId => !pending.get(pageId)?.has("web-rendering"))
      if (missing.length) throw incompletePublication(missing)
      for (const pageId of pageIds) {
        const priorSource = captureStoryboardSource(storage, pageId)
        const writes = pending.get(pageId)
        if (!writes) throw incompletePublication([pageId])
        if (!writes.has(FIXED_LAYOUT_SECTIONING_NODE) && hasFixedLayoutSectioning(storage, pageId)) {
          storage.putNodeData(FIXED_LAYOUT_SECTIONING_NODE, pageId, null)
        }
        const request = requests?.find(r => r.pageId === pageId)
        const previousRow = storage.getLatestNodeData("web-rendering", pageId)
        const previous = WebRenderingOutput.safeParse(previousRow?.data)
        const normalized = previous.success ? withLegacyRenderingOwnership(storage, pageId, previous.data) : previousRow?.data
        const generated = WebRenderingOutput.parse(writes.get("web-rendering"))
        const scopedOwners = request?.origin.scope === "section" ? request.sectionIds : plan.work.find(p => p.pageId === pageId)?.sectionIds
        const origin = request?.origin ?? (scopedOwners ? { kind: "automatic" as const, scope: "section" as const } : { kind: "stage" as const, scope: "page" as const })
        let next = stampStoryboardRendering(normalized, generated, origin)
        if (origin.scope === "section") {
          const targets = new Set(scopedOwners)
          const siblings = (data: WebRenderingOutput) => data.sections.filter(s => !targets.has(renderedSectionId(s) ?? "")).map(({ sectionIndex: _index, ...section }) => section).sort((a, b) => (renderedSectionId(a as WebRenderingOutput["sections"][number]) ?? "").localeCompare(renderedSectionId(b as WebRenderingOutput["sections"][number]) ?? ""))
          if (canonicalJson(siblings(previous.success ? normalized as WebRenderingOutput : { sections: [] })) !== canonicalJson(siblings(next))) {
            throw new SectioningSafetyError("STORYBOARD_INPUT_CHANGED", "A section render cannot replace sibling content.")
          }
        }
        // A supported manual retry through the existing section box completes
        // that same pending merge too; never let a sibling render consume it.
        if (next.mergeState?.scope === "section" && scopedOwners
          && canonicalJson([...next.mergeState.sectionIds].sort()) === canonicalJson([...scopedOwners].sort())) {
          const { mergeState: _completed, ...completed } = next
          next = completed
        }
        // Persist the tree first, then bind HTML to that exact selected partner.
        // Revert can restore this pair without inferring a historical owner.
        if (writes.has(FIXED_LAYOUT_SECTIONING_NODE)) {
          const tree = writes.get(FIXED_LAYOUT_SECTIONING_NODE)
          if (canonicalJson(storage.getLatestNodeData(FIXED_LAYOUT_SECTIONING_NODE, pageId)?.data) !== canonicalJson(tree)) storage.putNodeData(FIXED_LAYOUT_SECTIONING_NODE, pageId, tree)
          const treeVersion = storage.getSelectedNodeVersion(FIXED_LAYOUT_SECTIONING_NODE, pageId)
          if (treeVersion) next = { ...next, renderTreeVersion: treeVersion }
        }
        const contentChanged = !storyboardContentEqual(normalized, next)
        const metadata = (data: unknown) => {
          const parsed = WebRenderingOutput.safeParse(data)
          return parsed.success ? [parsed.data.source, parsed.data.imported, parsed.data.mergeState, parsed.data.renderTreeVersion] : null
        }
        let renderingVersion = previousRow?.version ?? 0
        for (const [node, data] of writes) {
          if (node === "web-rendering") {
            if (contentChanged || canonicalJson(metadata(normalized)) !== canonicalJson(metadata(next)) || options.requiresOutputVersion?.(pageId)) {
              renderingVersion = storage.putNodeData(node, pageId, next)
            }
          } else if (canonicalJson(storage.getLatestNodeData(node, pageId)?.data) !== canonicalJson(data)) storage.putNodeData(node, pageId, data)
        }
        publishStoryboardSource(storage, pageId, priorSource, refreshedOwners.get(pageId))
        options.accept?.(storage, { pageId, renderingVersion, sectionIds: next.sections.flatMap(s => renderedSectionId(s) ?? []), contentChanged })
      }
      storage.clearNodesByType(["accessibility-assessment"])
      // The shared source-input comparison invalidates only affected source
      // generators. Catalog outputs/attempts keep their own freshness evidence;
      // a Storyboard rerun does not erase unrelated completion telemetry.
    }, [])
    for (const id of pageIds) {
      pending.delete(id)
      published.add(id)
      outputs.set(id, outputVersion(id))
    }
  }
  return {
    storage: staged,
    assertPageAdmission,
    layoutSwitch,
    work: plan.work,
    admittedPageIds: [...admitted],
    activePages: activeSectioningPages(storage, config, bookDir),
    assertScope(pageIds: readonly string[]) {
      if (layoutSwitch && (pageIds.length !== snapshot.pages.length || snapshot.pages.some((page) => !pageIds.includes(page.pageId)))) {
        throw incompletePublication(snapshot.pages.filter(page => !pageIds.includes(page.pageId)).map(page => page.pageId))
      }
    },
    discardPage(pageId: string) { pending.delete(pageId) },
    publishPage(pageId: string, sectionIds?: readonly string[]) {
      if (sectionIds) refreshedOwners.set(pageId, sectionIds)
      if (!layoutSwitch) commit([pageId])
    },
    publish(expectedPageIds: readonly string[] = [...pending.keys()]) {
      if (layoutSwitch) {
        const missing = snapshot.pages.filter(page => !pending.get(page.pageId)?.has("web-rendering")).map(page => page.pageId)
        if (missing.length) throw incompletePublication(missing)
        commit(pages.map((page) => page.pageId))
      } else {
        const remaining = expectedPageIds.filter((id) => !published.has(id))
        if (remaining.length) commit(remaining)
      }
    },
  }
}
