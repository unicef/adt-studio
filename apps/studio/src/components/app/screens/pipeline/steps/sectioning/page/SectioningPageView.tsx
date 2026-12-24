import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { TriangleAlert } from "lucide-react"
import type { SaveConsequences } from "./saveModel"
import type { PageDetail } from "@/api/client"
import { usePage } from "@/hooks/use-pages"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { CascadeResetDialog } from "@/components/pipeline/components/CascadeResetDialog"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { lowResThumbnail, pageViewThumbnailUrl } from "@/components/app/screens/pipeline/shared/page-thumbnail/pageThumbnail"
import { useViewportWidth } from "@/components/app/screens/pipeline/rail/useRailWidth"
import type { DescribedProblem } from "@/components/app/screens/pipeline/steps/shared/problems/useDescribeProblem"
import { usePageProblem } from "@/components/app/screens/pipeline/steps/shared/page-inspector/problem/usePageProblem"
import { PageProblemChip } from "@/components/app/screens/pipeline/steps/shared/page-inspector/problem/PageProblemChip"
import { LoadSwap } from "@/components/app/screens/pipeline/steps/shared/page-inspector/loading/LoadSwap"
import { InspectorInfoLine } from "@/components/app/screens/pipeline/steps/shared/page-inspector/layout"
import { StepBody } from "../../shared/ui"
import { PAGE_CONTENT_CLASS } from "../../shared/pageMotion"
import { PageLoadError, PageNoticeGroup } from "../../shared/page-detail/PageNotices"
import { usePrefetchAdjacentPages } from "../../shared/usePrefetchAdjacentPages"
import type { CheckNav } from "../../shared/page-view/checkNav"
import { PageScopeNav } from "../../shared/page-view/PageScopeNav"
import { widthOf, type Width } from "../../shared/page-view/width"
import type { PageSize } from "../../shared/page-inspector/types"
import { usePartsPage } from "./usePartsPage"
import type { PartChecksApi } from "./usePartChecks"
import { usePartWords } from "./partWords"
import { pageSizeOf } from "./parts/areas"
import { PartEditorSheet } from "./parts/PartEditorSheet"
import type { DecisionHandlers } from "./parts/PartDecision"
import { useSectionKeys } from "./useSectionKeys"
import { focusWhenReady, OVERLAY } from "./focusWhenReady"
import { PartsSkeleton } from "./Skeletons"
import type { PartsViewProps } from "./types"
import { PartsList } from "./a/PartsList"
import { OnThePage } from "./b/OnThePage"
import { BookPreview } from "./c/BookPreview"

type Variant = "a" | "b" | "c"


/**
 * The question before a save that costs later stages' output (SF01): what will happen, plainly, and what Undo can
 * bring back. Asked on every such save while that output exists.
 */
function SaveCost({ description, cost, noUndo }: { description?: string; cost: SaveConsequences | null; noUndo?: boolean }) {
  const words = usePartWords()
  return (
    <span className="flex flex-col gap-2">
      {description && <span>{description}</span>}
      {cost && (
        <>
          <span className="flex flex-col gap-1 rounded-lg border border-amber-500/35 bg-amber-500/8 px-3 py-2 text-[13px] font-medium text-foreground" data-save-cost="">
            {words.consequences(cost).map((line) => (
              <span key={line} className="flex items-start gap-2">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
                {line}
              </span>
            ))}
          </span>
          {!noUndo && (
            <span>
              <Trans>Undo restores the parts. It does not bring back image descriptions or the built Storyboard.</Trans>
            </span>
          )}
        </>
      )}
    </span>
  )
}

/** "1 part · left out, so this page is not in the book" / "2 parts · both in the book" (design §3). */
function useInfoWords() {
  const { t } = useLingui()
  return (parts: readonly { isPruned: boolean }[]) => {
    const count = parts.length
    const out = parts.filter((part) => part.isPruned).length
    if (count === 0) return t`No parts`
    if (out === count) return count === 1 ? t`1 part · left out, so this page is not in the book` : t`${count} parts · all left out, so this page is not in the book`
    if (out === 0) return count === 1 ? t`1 part · in the book` : count === 2 ? t`2 parts · both in the book` : t`${count} parts · all in the book`
    return t`${count} parts · ${count - out} in the book, ${out} left out`
  }
}

/**
 * The Sectioning page view (design §3): the Extract shell (header, scope, rail, decision cards, check bar), one of
 * three bodies — A "Parts list", B "On the page", C "Book preview". Every change saves at once with Undo.
 */
export function SectioningPageView({
  variant,
  label,
  page: summary,
  pages,
  hex,
  nav,
  checks,
  expectCheck,
  problem = null,
  retry,
}: {
  variant: Variant | "today"
  label: string
  page: PipelinePage
  pages: readonly PipelinePage[]
  hex: string
  nav: CheckNav
  checks: PartChecksApi
  busy?: boolean
  expectCheck: boolean | null
  problem?: DescribedProblem | null
  retry: { run: () => void; canRun: boolean; reason?: string | null }
}) {
  const words = usePartWords()
  const info = useInfoWords()
  const pageId = summary.pageId
  const query = usePage(label, pageId)
  usePrefetchAdjacentPages(label, nav.prevId, nav.nextId)
  const width = widthOf(useViewportWidth())
  const pageProblem = usePageProblem({ label, problem, pageId, pageNumber: summary.pageNumber, retry })
  const pageSrc = pageViewThumbnailUrl(label, pageId)
  const lowSrc = lowResThumbnail(label, pageId)
  const detail = query.data
  const size = pageSizeOf(detail, summary)
  const shown: Variant = variant === "today" ? "a" : variant
  const summaryInfo = info(summary.sections)

  return (
    <StepBody
      title={words.page(summary)}
      width="edge"
      fill
      // The page's content moves on its own while the card stays (see pageMotion.ts).
      className={PAGE_CONTENT_CLASS}
      titleExtra={pageProblem ? <PageProblemChip problem={pageProblem} hex={hex} stageName={getStageLabelI18n("sectioning")} onAllPages={nav.onClose} /> : undefined}
      actions={<PageScopeNav nav={nav} compact={width === "compact"} />}
    >
      {/* No "Storyboard already built" strip (design §1.4, SF21): the info line and each save's question say it. */}
      <div className="flex shrink-0 flex-col gap-4 empty:hidden">
        <PageNoticeGroup hex={hex} storyboardBuilt={false} scanned={!!summary.extractionWarning} />
      </div>
      {query.isError && !detail ? (
        <>
          <InspectorInfoLine className="flex h-[1lh] items-center font-sans">{summaryInfo}</InspectorInfoLine>
          <PageLoadError pageNumber={summary.pageNumber} onRetry={() => void query.refetch()} />
        </>
      ) : (
        <LoadSwap
          loading={!detail}
          placeholder={
            <>
              <InspectorInfoLine className="flex h-[1lh] items-center font-sans">{summaryInfo}</InspectorInfoLine>
              <PartsSkeleton variant={shown} width={width} summary={summary} pages={pages} pageSrc={pageSrc} lowSrc={lowSrc} size={size} expectCheck={expectCheck} />
            </>
          }
        >
          {detail && (
            <Workspace
              variant={shown}
              label={label}
              detail={detail}
              summary={summary}
              pages={pages}
              nav={nav}
              checks={checks}
              width={width}
              hex={hex}
              pageSrc={pageSrc}
              lowSrc={lowSrc}
              size={size}
              retry={retry}
            />
          )}
        </LoadSwap>
      )}
    </StepBody>
  )
}

function Workspace({
  variant,
  label,
  detail,
  summary,
  pages,
  nav,
  checks,
  width,
  hex,
  pageSrc,
  lowSrc,
  size,
  retry,
}: {
  variant: Variant
  label: string
  detail: PageDetail
  summary: PipelinePage
  pages: readonly PipelinePage[]
  nav: CheckNav
  checks: PartChecksApi
  width: Width
  hex: string
  pageSrc: string
  lowSrc: string
  size: PageSize | null
  retry: { run: () => void; canRun: boolean }
}) {
  const { t } = useLingui()
  const words = usePartWords()
  const info = useInfoWords()
  const data = usePartsPage({ label, pageId: summary.pageId, page: detail, summary, pages, nav, checks })
  const count = data.parts.length
  const [focusState, setFocus] = useState<number | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [kindMenu, setKindMenu] = useState<number | null>(null)
  const [seamState, setSeam] = useState<{ part: number; before: number } | null>(null)
  const [editing, setEditing] = useState<number | null>(null)
  // Parts come and go with a split or join: keys never point past the last one.
  const focus = focusState != null && focusState < count ? focusState : null
  const seam = seamState && seamState.part < count ? seamState : null

  const { split: splitPart, splitIntoBook } = data.actions
  const fix = data.fix
  const split = useCallback(
    (index: number, before: number) => {
      setSeam(null)
      setFocus(index + 1)
      // The suggested seam does the whole fix its words promise (SF05).
      if (fix && fix.partIndex === index && fix.before === before) splitIntoBook()
      else splitPart(index, before)
    },
    [splitPart, splitIntoBook, fix],
  )
  const { moveBlock: moveToPart } = data.actions
  const moveBlock = useCallback(
    (from: number, nodeId: string, to: number) => {
      setSeam(null)
      setFocus(to)
      moveToPart(from, nodeId, to)
      // Its row went with it, and the menu with its row.
      focusWhenReady(() => document.querySelector<HTMLElement>(`[data-section-page] [data-kind-button="${to}"]`))
    },
    [moveToPart],
  )
  const editPart = useCallback((index: number) => setEditing(index), [])
  // Closing "Edit text and roles" gives the focus back to the part's kind button (SF15).
  const closeEditor = useCallback(() => {
    const index = editing
    setEditing(null)
    if (index != null) window.setTimeout(() => document.querySelector<HTMLElement>(`[data-kind-button="${index}"]`)?.focus(), 0)
  }, [editing])
  const handlers = useMemo<DecisionHandlers>(
    () => ({
      onSplitFirst: data.parts.some((part) => part.seam != null)
        ? () => {
            const target = data.parts.find((part) => part.seam != null)
            if (!target || target.seam == null) return
            setFocus(target.index)
            setSeam({ part: target.index, before: target.seam })
          }
        : undefined,
      onPickKind: (index: number) => {
        setFocus(index)
        setKindMenu(index)
      },
      onEdit: editPart,
      retry,
    }),
    [data.parts, editPart, retry],
  )

  // NF02: a save question gives the focus back to the control that started it (the button, the kind button, the
  // split control), or the part's kind button when that control is gone, never to the page body.
  const origin = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null
      if (!target || target.closest(OVERLAY)) return
      // The page's own frame takes the focus from a click or a drag: it is not a control to go back to.
      origin.current = target.localName === "main" ? null : target
    }
    document.addEventListener("focusin", onFocusIn)
    return () => document.removeEventListener("focusin", onFocusIn)
  }, [])
  const focusPart = useRef(focus)
  useEffect(() => {
    focusPart.current = focus
  }, [focus])
  const returnFocus = useCallback((event: Event) => {
    event.preventDefault()
    // A confirmed save keeps the button disabled for a moment: wait for it (or for the card's Undo, which the card
    // focuses itself once the answer is in), rather than falling to the page body.
    focusWhenReady(() => {
      const from = origin.current
      // A split line that has folded away is not a place to land (NF03).
      const usable = !!from && from.isConnected && from.getClientRects().length > 0 && !(from.matches("[data-split-seam]") && from.getBoundingClientRect().height < 16)
      if (usable) return from
      // An answer button that went with the open card: the card's Undo once it is there (as the card itself does), or
      // the same answer again if the save failed and the card came back open. Until then, wait.
      const answer = from?.getAttribute("data-decide")
      if (answer) return document.querySelector<HTMLElement>(`[data-section-page] [data-decide='undo'], [data-section-page] [data-decide='${answer}']`)
      return document.querySelector<HTMLElement>(`[data-section-page] [data-kind-button="${focusPart.current ?? 0}"]`)
    })
  }, [])

  // A split or a join takes its own button away, and a refused one leaves it off for a moment: the focus then goes back
  // to that button or to the part's kind button. Only when something had it: a click on empty space stays as it is.
  const structuralBusy = data.edits.structuralBusy
  const hadFocus = useRef(false)
  useLayoutEffect(() => {
    if (structuralBusy) {
      // A button that just went off has already lost it.
      hadFocus.current = document.activeElement !== document.body || !!(origin.current as HTMLButtonElement | null)?.disabled
      return
    }
    if (!hadFocus.current) return
    hadFocus.current = false
    return focusWhenReady(() => {
      // Refused: everything is off until the card above the parts is answered.
      const answer = document.querySelector<HTMLElement>("[data-section-page] [data-save-conflict] button:not(:disabled)")
      if (answer) return answer
      const from = origin.current
      if (from?.isConnected && from.getClientRects().length > 0 && !from.matches("[data-split-seam]")) return from
      return document.querySelector<HTMLElement>(`[data-section-page] [data-kind-button="${focusPart.current ?? 0}"]`) ?? document.querySelector<HTMLElement>("[data-section-page] [data-kind-button]")
    })
  }, [structuralBusy])

  useSectionKeys(editing === null && !data.edits.pendingOp, { data, nav, focus, setFocus, setKindMenu, seam, setSeam, editPart, split })

  const props: PartsViewProps = {
    label,
    page: detail,
    summary,
    pages,
    nav,
    width,
    data,
    pageSrc,
    lowSrc,
    size,
    pageName: words.page(summary),
    focus,
    setFocus,
    hover,
    setHover,
    kindMenu,
    setKindMenu,
    seam,
    setSeam,
    editPart,
    editing,
    closeEditor,
    retry,
    split,
    moveBlock,
    handlers,
  }
  const downstream = data.changed && data.edits.downstreamAffected.length > 0
  return (
    <>
      <InspectorInfoLine className="flex h-[1lh] items-center gap-1 font-sans">
        <span className="truncate">{info(data.parts.map((part) => part.section))}</span>
        {downstream && <span className="truncate">{t`· the Storyboard will need to run again after changes`}</span>}
      </InspectorInfoLine>
      <div className="flex min-h-0 flex-1 flex-col" style={{ "--chrome-hex": hex } as CSSProperties}>
        {variant === "a" ? <PartsList {...props} /> : variant === "b" ? <OnThePage {...props} /> : <BookPreview {...props} />}
      </div>
      <PartEditorSheet label={label} data={data} index={editing} pageSrc={pageSrc} pageNumber={detail.pageNumber} onClose={closeEditor} />
      {data.edits.pendingOp && (
        <CascadeResetDialog
          open
          onOpenChange={(next) => {
            if (!next) data.edits.cancelPendingOp()
          }}
          affectedStages={[]}
          headerStageSlug="sectioning"
          title={data.edits.pendingOp.title}
          description={<SaveCost description={data.edits.pendingOp.description} cost={data.edits.pendingOp.costly ? data.consequences : null} noUndo={data.edits.pendingOp.noUndo} />}
          confirmLabel={data.edits.pendingOp.confirmLabel}
          confirmColorClass={data.edits.pendingOp.colorClass}
          confirmIcon={data.edits.pendingOp.icon}
          onConfirm={data.edits.confirmPendingOp}
          onCloseAutoFocus={returnFocus}
        />
      )}
    </>
  )
}
