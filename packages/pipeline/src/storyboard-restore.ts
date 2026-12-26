import type { Storage } from "@adt/storage"
import { PageSectioningOutput, WebRenderingOutput, type StoryboardProtectionSnapshot } from "@adt/types"
import { getRenderSectioning, renderedSectionId, FIXED_LAYOUT_SECTIONING_NODE } from "./render-sectioning.js"
import { invalidPublicOutputIdentity, publicOutputMemberKey } from "./public-output-identity.js"
import { classifyStoryboardRendering } from "./storyboard-preservation.js"
import { SectioningSafetyError } from "./sectioning-errors.js"

const unsafe = () => new SectioningSafetyError("STORYBOARD_RESTORE_UNSAFE", "This saved Storyboard version cannot be safely restored with this page’s current sections and layout.")
function decode(raw: string | null): unknown {
  // SQL NULL is the storage layer's existing invalidation value; JSON null is
  // a valid explicitly stored reset. Neither is malformed JSON or generated.
  return raw === null ? null : JSON.parse(raw)
}
function historical(storage: Storage, node: string, pageId: string, version: number): unknown {
  const row = storage.getAllNodeVersionsRaw(node, pageId).find(row => row.version === version)
  if (!row) throw unsafe()
  try { return decode(row.data) }
  catch (error) { if (!(error instanceof SyntaxError)) throw error; throw unsafe() }
}

/** Validate the exact immutable requested row on the caller's transaction.
 * Historical input staleness is allowed; owners and the retained layout pair
 * are never inferred by section index or repaired by restoring semantic input. */
export function assertStoryboardRestorable(storage: Storage, pageId: string, version: number, targetLayout: StoryboardProtectionSnapshot["targetLayout"]): { treeVersion?: number } {
  const data = historical(storage, "web-rendering", pageId, version)
  if (data === null) return {} // Explicit reset history remains supported.
  const candidate = WebRenderingOutput.safeParse(data)
  const current = getRenderSectioning(storage, pageId)
  if (!candidate.success || !current || candidate.data.mergeState) throw unsafe()
  const ids = candidate.data.sections.map(renderedSectionId)
  if (ids.some(id => !id) || invalidPublicOutputIdentity(storage, pageId, ids as string[]) !== undefined) throw unsafe()
  // Write validation permits repairing duplicate owners. A restore does not
  // repair source, so every historical owner it uses must resolve uniquely.
  const candidateKeys = new Set(ids.map(id => publicOutputMemberKey(id!)))
  const currentIds = current.sections.map(section => section.sectionId).filter(id => candidateKeys.has(publicOutputMemberKey(id)))
  if (new Set(currentIds.map(publicOutputMemberKey)).size !== currentIds.length) throw unsafe()
  const owners = new Set(current.sections.map(section => section.sectionId))
  const active = new Set(current.sections.filter(section => !section.isPruned).map(section => section.sectionId))
  const projected = candidate.data.sections.filter(section => owners.has(renderedSectionId(section)!))
  if (active.size && !projected.some(section => active.has(renderedSectionId(section)!))) throw unsafe()
  const fixed = current.sections.some(section => section.sectionType === "fixed-layout-page" && section.viewport && section.placement)
  if ((fixed ? "fixed" : "reflowable") !== targetLayout || projected.some(section => (section.sectionType === "fixed-layout-page") !== fixed)) throw unsafe()
  if (!fixed) {
    if (candidate.data.renderTreeVersion) throw unsafe()
    return {}
  }
  const treeVersion = candidate.data.renderTreeVersion
  if (!treeVersion) throw unsafe()
  const tree = PageSectioningOutput.safeParse(historical(storage, FIXED_LAYOUT_SECTIONING_NODE, pageId, treeVersion))
  if (!tree.success || invalidPublicOutputIdentity(storage, pageId, tree.data.sections.map(section => section.sectionId)) !== undefined
    || tree.data.sections.some(section => !owners.has(section.sectionId) || section.sectionType !== "fixed-layout-page" || !section.viewport || !section.placement)
    || projected.some(section => !tree.data.sections.some(owner => owner.sectionId === renderedSectionId(section)))
    || [...active].some(id => !tree.data.sections.some(section => section.sectionId === id))) throw unsafe()
  return { treeVersion }
}

export function storyboardGeneratedRevert(storage: Storage, pageId: string, targetLayout: StoryboardProtectionSnapshot["targetLayout"]) {
  const current = storage.getSelectedNodeVersion("web-rendering", pageId) ?? 0
  let generated = false
  for (const row of storage.getAllNodeVersionsRaw("web-rendering", pageId).filter(row => row.version < current).sort((a, b) => b.version - a.version)) {
    let data: unknown
    try { data = decode(row.data) } catch (error) { if (!(error instanceof SyntaxError)) throw error; continue }
    if (classifyStoryboardRendering(data, pageId) !== "ai" || !WebRenderingOutput.safeParse(data).success || WebRenderingOutput.parse(data).mergeState) continue
    generated = true
    try { assertStoryboardRestorable(storage, pageId, row.version, targetLayout); return { generatedVersion: row.version, unavailable: null } }
    catch (error) { if (!(error instanceof SectioningSafetyError) || error.code !== "STORYBOARD_RESTORE_UNSAFE") throw error }
  }
  return { generatedVersion: null, unavailable: generated ? "unsafe" as const : "none" as const }
}
