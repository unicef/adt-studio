import type { StoryboardConsent } from "@adt/types"
import { useLingui } from "@lingui/react/macro"
import { useStoryboardProtection } from "./use-storyboard-protection"

/** Both existing merge confirmations use one fresh, frozen owner/version view. */
export function useStoryboardMergeConsent(bookLabel: string, scopeKey = bookLabel) {
  const read = useStoryboardProtection(bookLabel, scopeKey)
  const { t } = useLingui()
  return async (pageId: string, sectionIndex: number, direction: "prev" | "next", crossPage: boolean, sourceVersion: number) => {
    const state = await read()
    const index = state.pages.findIndex(p => p.pageId === pageId)
    const source = state.pages[index]
    const target = crossPage ? state.pages[index + (direction === "next" ? 1 : -1)] : source
    const targetIndex = crossPage ? direction === "next" ? 0 : (target?.sectionIds.length ?? 0) - 1 : sectionIndex + (direction === "next" ? 1 : -1)
    if (!source || !target || state.layoutSwitch || source.sourceVersion !== sourceVersion || !source.sectionIds[sectionIndex] || !target.sectionIds[targetIndex]) throw new Error(t`Saved content could not be verified. Try again.`)
    const pages = crossPage ? [source, target] : [source]
    const consent: StoryboardConsent = { action: "merge", inputReceipt: state.inputReceipt, pages, sectionIds: [source.sectionIds[sectionIndex], target.sectionIds[targetIndex]] }
    const lines = pages.flatMap(page => {
      const pageNumber = page.pageNumber
      if (!page.exists || (page.classification !== "manual" && page.classification !== "unknown")) return []
      if (crossPage) return [page.classification === "manual" ? t`Page ${pageNumber} has manual edits. They will be lost.` : t`Page ${pageNumber} may have manual edits. They will be lost.`]
      return [page.classification === "manual" ? t`Page ${pageNumber} has manual edits. Edits in the sections being merged will be lost.` : t`Page ${pageNumber} may have manual edits. Edits in the sections being merged will be lost.`]
    })
    lines.push(crossPage ? t`Previous versions stay in history.` : t`Other sections keep their edits. Previous versions stay in history.`)
    return { consent, targetPageId: target.pageId, targetBaseVersion: target.sourceVersion, disclosure: lines.join(" ") }
  }
}
