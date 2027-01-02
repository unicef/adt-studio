import { useLayoutEffect, useMemo, useRef } from "react"
import { api, type PageDetail } from "@/api/client"
import type { StoryboardConsent } from "@adt/types"
import { useLingui } from "@lingui/react/macro"
import { useStoryboardProtection } from "./use-storyboard-protection"

/** Both existing merge confirmations use one fresh, frozen owner/version view. */
export function useStoryboardMergeConsent(bookLabel: string, scopeKey = bookLabel) {
  const read = useStoryboardProtection(bookLabel, scopeKey)
  const { t } = useLingui()
  const scope = useMemo(() => ({ active: true }), [bookLabel, scopeKey])
  const latestScope = useRef(scope)
  latestScope.current = scope
  const serial = useRef(0)
  useLayoutEffect(() => { scope.active = true; return () => { scope.active = false } }, [scope])
  return async (pageId: string, sectionIndex: number, direction: "prev" | "next", crossPage: boolean, sourcePage: PageDetail) => {
    const request = ++serial.current
    const state = await read()
    const index = state.pages.findIndex(p => p.pageId === pageId)
    const source = state.pages[index]
    const target = crossPage ? state.pages[index + (direction === "next" ? 1 : -1)] : source
    const targetIndex = crossPage ? direction === "next" ? 0 : (target?.sectionIds.length ?? 0) - 1 : sectionIndex + (direction === "next" ? 1 : -1)
    if (!source || !target || state.layoutSwitch || source.sourceVersion !== (sourcePage.versions.sectioning ?? 0) || !source.sectionIds[sectionIndex] || !target.sectionIds[targetIndex]) throw new Error(t`Saved content could not be verified. Try again.`)
    const pages = crossPage ? [source, target] : [source]
    // A cross-page merge clears BOTH complete pages, including activity siblings
    // outside the two merged owners. Read only that neighbor, and bind the copy
    // shown in this confirmation to the already captured source/render versions.
    const assertCurrent = () => {
      if (!scope.active || latestScope.current !== scope || request !== serial.current) {
        // eslint-disable-next-line lingui/no-unlocalized-strings -- internal cancellation protocol
        throw new DOMException("Cancelled", "AbortError")
      }
    }
    let details: PageDetail[]
    try {
      details = crossPage ? [sourcePage, await api.getPage(bookLabel, target.pageId)] : [sourcePage]
    } catch {
      assertCurrent()
      throw new Error(t`Saved content could not be verified. Try again.`)
    }
    assertCurrent()
    if (details.some((detail, i) => detail.pageId !== pages[i].pageId
      || (detail.versions.sectioning ?? 0) !== pages[i].sourceVersion
      || (detail.versions.rendering ?? 0) !== pages[i].renderingVersion
      || JSON.stringify(detail.sectioningTree?.sections.map(section => section.sectionId)) !== JSON.stringify(pages[i].sectionIds))) {
      throw new Error(t`Saved content could not be verified. Try again.`)
    }
    const consent: StoryboardConsent = { action: "merge", inputReceipt: state.inputReceipt, pages, sectionIds: [source.sectionIds[sectionIndex], target.sectionIds[targetIndex]] }
    const lines = pages.flatMap(page => {
      const pageNumber = page.pageNumber
      if (!page.exists || (page.classification !== "manual" && page.classification !== "unknown")) return []
      if (crossPage) return [page.classification === "manual" ? t`Page ${pageNumber} has manual edits. They will be lost.` : t`Page ${pageNumber} may have manual edits. They will be lost.`]
      return [page.classification === "manual" ? t`Page ${pageNumber} has manual edits. Edits in the sections being merged will be lost.` : t`Page ${pageNumber} may have manual edits. Edits in the sections being merged will be lost.`]
    })
    const mergedOwners = new Set(consent.sectionIds)
    const sourceTypes = details.flatMap(detail => detail.sectioningTree?.sections
      .filter(section => crossPage || mergedOwners.has(section.sectionId)).map(section => section.sectionType) ?? [])
    const renderingTypes = details.flatMap(detail => detail.rendering?.sections
      .filter(section => crossPage || mergedOwners.has(section.sectionId ?? detail.sectioningTree?.sections[section.sectionIndex]?.sectionId ?? "")).map(section => section.sectionType) ?? [])
    const types = [...sourceTypes, ...renderingTypes]
    const supportsSectionRender = state.targetLayout !== "fixed" && !sourceTypes.some(type => type.startsWith("activity_custom")) && !types.includes("fixed-layout-page")
    const custom = types.some(type => type.startsWith("activity_custom"))
    const ordinaryActivity = types.some(type => type.startsWith("activity_") && !type.startsWith("activity_custom"))
    if (crossPage && custom) lines.push(t`Re-rendering both pages will discard custom activities' interactive grading scripts. To keep them, edit via "View HTML source" instead of merging.`)
    if (crossPage && ordinaryActivity) lines.push(t`Re-rendering both pages may change the activities' layouts and answer keys.`)
    if (!crossPage && supportsSectionRender && custom) lines.push(t`Re-rendering the combined section will discard the custom activity's interactive grading script. To keep it, edit via "View HTML source" instead of merging.`)
    if (!crossPage && supportsSectionRender && ordinaryActivity) lines.push(t`Re-rendering the combined section may change the activity's layout and answer key.`)
    const warnings = [...lines]
    lines.push(crossPage ? t`Previous versions stay in history.` : t`Other sections keep their edits. Previous versions stay in history.`)
    return { consent, targetLayout: state.targetLayout, targetPageId: target.pageId, targetBaseVersion: target.sourceVersion, disclosure: lines.join(" "), warnings }
  }
}
