import type { Storage } from "@adt/storage"
import { PageSectioningOutput, WebRenderingOutput, type StoryboardProtectionSnapshot } from "@adt/types"
import { getRenderSectioning, renderedSectionId, FIXED_LAYOUT_SECTIONING_NODE } from "./render-sectioning.js"
import { invalidPublicOutputIdentity } from "./public-output-identity.js"
import { classifyStoryboardRendering } from "./storyboard-preservation.js"
import { SectioningSafetyError } from "./sectioning-errors.js"

const unsafe = () => new SectioningSafetyError("STORYBOARD_RESTORE_UNSAFE", "This saved Storyboard version cannot be safely restored with this page’s current sections and layout.")

/** Safe staleness is allowed. Stable owner conflicts and mismatched layout/tree
 * pairs are not. Retired owners remain in history and the existing read model
 * omits them; this never rewrites HTML owners or reassigns section indices. */
export function assertStoryboardRestorable(storage: Storage, pageId: string, version: number, targetLayout: StoryboardProtectionSnapshot["targetLayout"]): { treeVersion?: number } {
  const row = storage.getAllNodeVersions("web-rendering", pageId).find(r => r.version === version)
  const candidate = WebRenderingOutput.safeParse(row?.data)
  const currentSource = getRenderSectioning(storage, pageId)
  if (!candidate.success || !currentSource || candidate.data.mergeState) throw unsafe()
  const ids = candidate.data.sections.map(renderedSectionId)
  if (ids.some(id => !id) || invalidPublicOutputIdentity(storage, pageId, ids as string[]) !== undefined) throw unsafe()
  const currentOwners = new Set(currentSource.sections.map(s => s.sectionId))
  const activeOwners = new Set(currentSource.sections.filter(s => !s.isPruned).map(s => s.sectionId))
  const projected = candidate.data.sections.filter(s => currentOwners.has(renderedSectionId(s)!))
  if (activeOwners.size && !projected.some(s => activeOwners.has(renderedSectionId(s)!))) throw unsafe()
  const fixed = currentSource.sections.some(s => s.sectionType === "fixed-layout-page" && s.viewport && s.placement)
  if ((fixed ? "fixed" : "reflowable") !== targetLayout || projected.some(s => (s.sectionType === "fixed-layout-page") !== fixed)) throw unsafe()
  if (!fixed) {
    if (candidate.data.renderTreeVersion) throw unsafe()
    return {}
  }
  const treeVersion = candidate.data.renderTreeVersion
  if (!treeVersion) throw unsafe()
  const tree = PageSectioningOutput.safeParse(storage.getAllNodeVersions(FIXED_LAYOUT_SECTIONING_NODE, pageId).find(r => r.version === treeVersion)?.data)
  if (!tree.success || tree.data.sections.some(s => !currentOwners.has(s.sectionId) || !s.viewport || !s.placement)
    || projected.some(s => !tree.data.sections.some(owner => owner.sectionId === renderedSectionId(s)))
    || [...activeOwners].some(id => !tree.data.sections.some(owner => owner.sectionId === id))) throw unsafe()
  return { treeVersion }
}

export function storyboardGeneratedRevert(storage: Storage, pageId: string, targetLayout: StoryboardProtectionSnapshot["targetLayout"]) {
  const current = storage.getSelectedNodeVersion("web-rendering", pageId) ?? 0
  const generated = storage.getAllNodeVersions("web-rendering", pageId)
    .filter(row => row.version < current && classifyStoryboardRendering(row.data, pageId) === "ai" && !WebRenderingOutput.parse(row.data).mergeState)
    .sort((a, b) => b.version - a.version)
  for (const candidate of generated) {
    try { assertStoryboardRestorable(storage, pageId, candidate.version, targetLayout); return { generatedVersion: candidate.version, unavailable: null } }
    catch (error) { if (!(error instanceof SectioningSafetyError) || error.code !== "STORYBOARD_RESTORE_UNSAFE") throw error }
  }
  return { generatedVersion: null, unavailable: generated.length ? "unsafe" as const : "none" as const }
}
