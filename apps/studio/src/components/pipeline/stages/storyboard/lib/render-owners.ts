import type { PageDetail, PageSummaryItem, PageSummarySection } from "@/api/client"

/**
 * The rows Storyboard shows for a page: the server's positioned render owners
 * on a fixed-layout page, otherwise the page's (semantic) sections. An
 * unreadable positioned tree has no provable owner, so it lists nothing; the
 * semantic tree is never put in its place, and no ID or index is compared
 * across the two trees (SPEC-0003; #1206 AC-4).
 */
export function storyboardSections(page: PageSummaryItem): readonly PageSummarySection[] {
  const owners = page.renderOwners
  if (owners?.status === "positioned") return owners.sections
  if (owners?.status === "unreadable") return []
  return page.sections
}

/** The page's Storyboard rows come from a positioned tree, not from Sectioning. */
export function hasPositionedOwners(page: Pick<PageSummaryItem, "renderOwners">): boolean {
  return page.renderOwners != null
}

/** The navigation list of a loaded page in the Storyboard editor: the same
 *  source as {@link storyboardSections}, read from the page detail. */
export function storyboardDetailSections(page: PageDetail): ReadonlyArray<{ sectionId: string; isPruned: boolean }> {
  const tree = page.renderTree
  if (tree?.status === "positioned") return tree.sections
  if (tree?.status === "unreadable") return []
  return page.sectioningTree?.sections ?? []
}

/** A semantic section that exists only in Sectioning because its page renders
 *  from a positioned tree. Used to explain a link instead of saying "missing". */
export function semanticOnlyLocation(pages: readonly PageSummaryItem[], sectionId: string | undefined) {
  if (!sectionId) return undefined
  const page = pages.find(entry => entry.renderOwners != null && entry.sections.some(section => section.sectionId === sectionId))
  return page ? { pageId: page.pageId, pageNumber: page.pageNumber } : undefined
}
