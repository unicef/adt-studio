import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { toast } from "sonner"
import { useBookRun } from "./use-book-run"
import { useStoryboardProtection } from "./use-storyboard-protection"
import { useStageRunConfirmation } from "@/components/pipeline/components/use-stage-run-confirmation"

/** Retry uses the existing rerun choices. A live resume retains the original
 * run's admission; the server rechecks it before waking the page. */
export function useStoryboardPageRetry(bookLabel: string, pageId: string, running: boolean, available: boolean) {
  const { t } = useLingui()
  const { resumePages } = useBookRun()
  const scopeKey = JSON.stringify([bookLabel, pageId, running])
  const scope = useMemo(() => ({ active: true, preparing: false }), [scopeKey])
  const currentScope = useRef(scope)
  currentScope.current = scope
  const [preparing, setPreparing] = useState(false)
  useLayoutEffect(() => {
    scope.active = true
    setPreparing(false)
    return () => { scope.active = false }
  }, [scope])
  const readProtection = useStoryboardProtection(bookLabel, scopeKey)
  const confirmation = useStageRunConfirmation({ bookLabel, stage: "storyboard", scopeKey, available, observeStatus: false, colorClass: "bg-violet-600 hover:bg-violet-700" })
  const retry = async () => {
    if (!available || confirmation.busy || scope.preparing) return
    if (running) { resumePages([pageId]); return }
    scope.preparing = true
    setPreparing(true)
    try {
      const snapshot = await readProtection()
      if (!scope.active || currentScope.current !== scope) return
      const page = snapshot.pages.find(page => page.pageId === pageId)
      if (!page) throw new Error(t`Saved content could not be verified. Try again.`)
      const protectedPage = page.exists && (page.classification === "manual" || page.classification === "unknown")
      if (snapshot.layoutSwitch && snapshot.targetLayout !== "fixed") {
        const pages = snapshot.pages.filter(page => page.sourceVersion === 0).map(page => page.pageNumber).join(", ")
        if (pages) throw new Error(t`Sectioning source is missing for pages ${pages}. Run Sectioning first, then re-run Storyboard. Saved Storyboard stays unchanged.`)
      }
      if (protectedPage && page.sourceVersion === 0 && snapshot.targetLayout !== "fixed") throw new Error(t`This page has no Sectioning source. Run Sectioning first, then retry the page. Its saved Storyboard stays unchanged.`)
      // A real layout switch must keep its complete window and disclosure.
      // Otherwise the existing groups name only this retry's page.
      if (!snapshot.layoutSwitch && !snapshot.workPageIds) throw new Error(t`Saved content could not be verified. Try again.`)
      const preview = snapshot.layoutSwitch ? snapshot : { ...snapshot, pages: [page], workCount: Number(snapshot.workPageIds!.includes(pageId)) }
      await confirmation.requestRun(options => {
        if (protectedPage && !options.storyboardConsent) return false
        resumePages([pageId], options.storyboardConsent)
      }, undefined, preview)
    } catch (error) {
      if (!scope.active || currentScope.current !== scope) return
      if (error instanceof DOMException && error.name === "AbortError") return
      toast.error(error instanceof Error ? error.message : t`Saved content could not be verified. Try again.`)
    } finally {
      scope.preparing = false
      if (scope.active && currentScope.current === scope) setPreparing(false)
    }
  }
  return { retry, busy: preparing || confirmation.busy, notice: confirmation.notice, dialog: confirmation.dialog }
}
