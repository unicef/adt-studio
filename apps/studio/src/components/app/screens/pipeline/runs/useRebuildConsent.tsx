import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { useQueryClient } from "@tanstack/react-query"
import type { StoryboardConsent, StoryboardPageProtection, StoryboardProtectionSnapshot, StoryboardRenderOrigin, StoryboardRenderRequest } from "@adt/types"
import { api } from "@/api/client"
import { pageQueryOptions } from "@/hooks/use-pages"
import { useStoryboardProtection } from "@/hooks/use-storyboard-protection"
import { CascadeResetDialog } from "@/components/pipeline/components/CascadeResetDialog"
import { StoryboardRunChoices } from "@/components/pipeline/components/StoryboardRunChoices"
import { storyboardChoiceWorkCount } from "@/components/pipeline/components/storyboard-run-choices"

/** What to rebuild, as the server takes it, or null when the person kept everything as it is. */
export type PrepareRebuild = (pageIds: string[], options?: { instruction?: string; sectionIndex?: number }) => Promise<StoryboardRenderRequest[] | null>

const isProtected = (page: StoryboardPageProtection) => page.exists && (page.classification === "manual" || page.classification === "unknown")

/** Only the pages asked for: the choices speak of these, not of the whole book. */
function onlyPages(snapshot: StoryboardProtectionSnapshot, pages: StoryboardPageProtection[]): StoryboardProtectionSnapshot {
  const { workProjection: _whole, contextClosures: _closures, ...rest } = snapshot
  return { ...rest, pages, workCount: pages.filter((page) => !isProtected(page)).length }
}

/**
 * Develop's protection of pages edited by hand, for the rebuilds of the new screens (one page, one section, or the
 * pages that are behind). The server replaces such a page only when the person agreed to it, looking at the version
 * that is there. One page asks a plain question; several have develop's choices, where the edited ones are kept unless
 * ticked. Rebuilding one section was asked for by itself, as in develop's section panel.
 */
export function useRebuildConsent(label: string): { prepare: PrepareRebuild; dialog: ReactNode } {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const read = useStoryboardProtection(label)
  const [asking, setAsking] = useState<StoryboardProtectionSnapshot | null>(null)
  const [manual, setManual] = useState(false)
  const [legacy, setLegacy] = useState(false)
  const answer = useRef<((pages: StoryboardPageProtection[] | null) => void) | null>(null)
  const latest = useRef({ read, t })
  latest.current = { read, t }

  const settle = useCallback((pages: StoryboardPageProtection[] | null) => {
    const waiting = answer.current
    answer.current = null
    setAsking(null)
    waiting?.(pages)
  }, [])
  useEffect(() => () => answer.current?.(null), [])

  const ask = useCallback(
    (snapshot: StoryboardProtectionSnapshot) =>
      new Promise<StoryboardPageProtection[] | null>((resolve) => {
        answer.current?.(null)
        answer.current = resolve
        setManual(false)
        setLegacy(false)
        setAsking(snapshot)
      }),
    [],
  )

  const prepare = useCallback<PrepareRebuild>(
    async (pageIds, { instruction, sectionIndex } = {}) => {
      const { read, t } = latest.current
      const typed = instruction?.trim() || undefined
      const state = await read()
      if (state.layoutSwitch) throw new Error(t`The book's layout changed. Run Storyboard again to rebuild its pages.`)
      const found = pageIds.flatMap((id) => state.pages.find((page) => page.pageId === id) ?? [])
      // A page with nothing to build would have the whole group refused.
      const pages = found.length > 1 ? found.filter((page) => page.legacyBlank !== "no-content") : found
      if (pages.length === 0) throw new Error(t`Saved content could not be verified. Try again.`)

      /** Develop's dependency evidence for the one thing rebuilt; the server checks it again before it writes. */
      const withContext = async (request: StoryboardRenderRequest & { consent: StoryboardConsent }): Promise<StoryboardRenderRequest> => {
        const { pageId, origin, sectionIds, consent } = request
        const ready = await latest.current.read({ kind: "targeted", request: { pageId, origin, sectionIds }, priorConsent: consent })
        return { ...request, consent: { ...consent, contextClosures: ready.contextClosures?.filter((closure) => closure.pageId === pageId) } }
      }

      const [page] = pages
      // After a merge that was never built the page is empty: it is built whole.
      if (pages.length === 1 && sectionIndex !== undefined && page.classification !== "merge-invalidated") {
        const shown = queryClient.getQueryData(pageQueryOptions(label, page.pageId).queryKey)
        const owner = shown?.sectioningTree?.sections[sectionIndex]?.sectionId
        const moved = !shown || page.sourceVersion !== (shown.versions.sectioning ?? 0) || page.renderingVersion !== (shown.versions.rendering ?? 0)
        if (!owner || moved || !page.sectionIds.includes(owner)) {
          void queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
          throw new Error(t`Saved content could not be verified. Try again.`)
        }
        const origin: StoryboardRenderOrigin = { kind: "section-rerender", scope: "section", ...(typed ? { userInstruction: typed } : {}) }
        return [await withContext({ pageId: page.pageId, origin, sectionIds: [owner], consent: { action: "section", inputReceipt: state.inputReceipt, pages: [page], sectionIds: [owner] } })]
      }

      const replaced = pages.some(isProtected) ? await ask(onlyPages(state, pages)) : []
      if (!replaced) return null
      const chosen = new Set(replaced.map((each) => each.pageId))
      const consent: StoryboardConsent = { action: "stage", inputReceipt: state.inputReceipt, configurationReceipt: state.configurationReceipt, pages: replaced, sectionIds: [] }
      const requests = pages
        .filter((each) => !isProtected(each) || chosen.has(each.pageId))
        .map(({ pageId }): StoryboardRenderRequest => {
          const agreed = chosen.has(pageId)
          const origin: StoryboardRenderOrigin = { kind: typed || agreed ? "page-rerender" : "stage", scope: "page", ...(typed ? { userInstruction: typed } : {}) }
          return { pageId, origin, sectionIds: [], ...(agreed ? { consent } : {}) }
        })
      const [only] = requests
      if (requests.length === 1 && only.consent) return [await withContext({ ...only, consent: only.consent })]
      return requests.length > 0 ? requests : null
    },
    [ask, label, queryClient],
  )

  const choices = asking && asking.pages.length > 1 ? asking : null
  // Kept through the closing animation.
  const last = useRef<StoryboardPageProtection | null>(null)
  if (asking?.pages.length === 1) last.current = asking.pages[0]
  const pageNumber = last.current?.pageNumber ?? 0

  const dialog = (
    <>
      <CascadeResetDialog
        open={asking !== null && !choices}
        onOpenChange={(open) => !open && settle(null)}
        affectedStages={[]}
        headerStageSlug="storyboard"
        title={<Trans>Rebuild page {pageNumber}?</Trans>}
        description={[
          last.current?.classification === "manual" ? t`Page ${pageNumber} has manual edits. They will be lost.` : t`Page ${pageNumber} may have manual edits. They will be lost.`,
          t`Previous versions stay in history.`,
        ].join(" ")}
        confirmLabel={<Trans>Rebuild page</Trans>}
        confirmColorClass="bg-violet-600 hover:bg-violet-700"
        onConfirm={() => asking && settle(structuredClone(asking.pages))}
      />
      <CascadeResetDialog
        open={choices !== null}
        onOpenChange={(open) => !open && settle(null)}
        affectedStages={[]}
        headerStageSlug="storyboard"
        title={<Trans>Rebuild pages?</Trans>}
        description={<Trans>Pages edited manually and pages made before edits were tracked are kept unless you choose to regenerate them.</Trans>}
        confirmLabel={<Trans>Rebuild pages</Trans>}
        confirmColorClass="bg-violet-600 hover:bg-violet-700"
        confirmDisabledReason={choices && storyboardChoiceWorkCount(choices, manual, legacy) === 0 ? t`No pages will be regenerated with these choices.` : undefined}
        onConfirm={() => choices && settle(structuredClone(choices.pages.filter((page) => isProtected(page) && (page.classification === "manual" ? manual : legacy))))}
      >
        {choices && <StoryboardRunChoices snapshot={choices} manual={manual} legacy={legacy} onManual={setManual} onLegacy={setLegacy} />}
      </CascadeResetDialog>
    </>
  )
  return { prepare, dialog }
}

/** Sends prepared rebuilds: one page (or one section of it) on its own, several as one task. */
export function submitRebuild(label: string, apiKey: string, requests: StoryboardRenderRequest[], sectionIndex?: number) {
  const [only] = requests
  if (requests.length > 1) return api.reRenderPages(label, requests.map((request) => request.pageId), apiKey, { requests })
  const inSection = only.origin.scope === "section"
  return api.reRenderPage(label, only.pageId, apiKey, inSection ? sectionIndex : undefined, undefined, {
    origin: only.origin,
    ...(only.consent ? { consent: only.consent } : {}),
    ...(inSection ? { targetSectionId: only.sectionIds[0] } : {}),
  })
}
