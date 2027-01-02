import { useCallback, useEffect, useId, useMemo, useRef } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Puzzle } from "lucide-react"
import type { QuizItem } from "@/api/client"
import { useBookRun } from "@/hooks/use-book-run"
import { LAB_ENABLED, useVariant } from "@/components/app/lab/variants"
import { useCanvasEditing } from "@/components/app/screens/pipeline/canvas/editing/CanvasEditing"
import { usePageComments } from "@/components/app/screens/pipeline/canvas/comments/PageComments"
import { useStageOutcome } from "@/components/app/screens/pipeline/outcome/useStageOutcome"
import type { PageRebuild } from "@/components/app/screens/pipeline/runs/usePageRebuild"
import { SegmentedTabs, tabPanelProps } from "@/components/app/screens/pipeline/shared/SegmentedTabs"
import { STORYBOARD_HEX } from "@/components/app/screens/pipeline/shared/plugins"
import { usePageAspect } from "@/components/app/screens/pipeline/shared/usePageAspect"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import type { RailTab } from "./PagesRail"
import { PdfPageCard } from "./PdfPageCard"
import { Rail, type RailOwnCard } from "./Rail"
import { buildingState, type RailEntry, type RailState } from "./railModel"
import { groupQuizzesByPage } from "./railOrder"
import { storyboardThumb } from "./storyboardThumb"
import { useRailState } from "./useRailState"
import type { RailPreviewTiming } from "./useRailPreview"
import { usePageWords } from "@/components/app/screens/pipeline/steps/shared/list/pageWords"

const QUIZ_KEY = "quiz:"
const PDF_CARD_TIMING: RailPreviewTiming = { openMs: 400, closeMs: 100, swap: true, onFocus: true }

export interface StoryboardRailProps {
  label: string
  pages: readonly PipelinePage[]
  quizzes: readonly QuizItem[]
  activePageId: string | null
  activeQuizIndex: number | null
  onSelect: (pageId: string) => void
  onSelectQuiz: (quizIndex: number) => void
  storyboardRunning: boolean
  outdatedPageIds: ReadonlySet<string>
  rebuild: PageRebuild
  tab: RailTab
  onTabChange: (tab: RailTab) => void
  layers: React.ReactNode
  layersDisabled: boolean
  /** The canvas shows the PDF beside the page already: no PDF card on the rows. */
  comparing: boolean
  /** An imported ADT has no PDF: its rows keep the rail's own card. */
  hasPdf: boolean
}

/** Lab `sbsim`: building pretends the last 75 % of pages are still to build; failed marks every fourth page. */
function useSimStates(label: string, pages: readonly PipelinePage[]): Map<string, RailState> | null {
  const sbsim = useVariant("sbsim")
  return useMemo(() => {
    if (!LAB_ENABLED || !label.startsWith("lab-") || (sbsim !== "building" && sbsim !== "failed")) return null
    const states = new Map<string, RailState>()
    const from = Math.ceil(pages.length * 0.25)
    pages.forEach((page, index) => {
      if (page.isDiscarded) return
      if (sbsim === "building" && index >= from) states.set(page.pageId, "running")
      if (sbsim === "failed" && index % 4 === 2) states.set(page.pageId, "failed")
    })
    return states
  }, [sbsim, label, pages])
}

/**
 * The list's Comments switch and the Comments tab go together, as in develop: the tab lists only the pages with comments, and
 * the switch opens the tab, so the list never points at comments the page is hiding. "All" shows every page and keeps the tab.
 */
function useCommentsFilter(label: string) {
  const comments = usePageComments()
  const { filter, setFilter } = useRailState(label, "storyboard")
  const filtering = filter === "comments"
  const on = !!comments?.on
  const any = !!comments && comments.total > 0
  const open = comments?.open
  const before = useRef({ on: false, filtering: false })
  useEffect(() => {
    const was = before.current
    before.current = { on, filtering }
    if (filtering && !any) setFilter("all")
    else if (on && !was.on && any) setFilter("comments")
    else if (filtering && !was.filtering && !on) open?.()
    else if (filtering && was.on && !on) setFilter("all")
  }, [on, any, filtering, open, setFilter])
}

/**
 * Storyboard's rail (left-rail design §2.6): pages from the pipeline state and quizzes after
 * their page, with the run, rebuild, failed and out-of-date states as row marks; `Pages | Layers` tabs; a row
 * shows the PDF page it was built from on hover and on keyboard focus. Arrow keys open a page after a 250 ms rest,
 * but only Enter does while the canvas has unsaved edits (risk 4).
 */
export function StoryboardRail({
  label,
  pages,
  quizzes,
  activePageId,
  activeQuizIndex,
  onSelect,
  onSelectQuiz,
  storyboardRunning,
  outdatedPageIds,
  rebuild,
  tab,
  onTabChange,
  layers,
  layersDisabled,
  comparing,
  hasPdf,
}: StoryboardRailProps) {
  const { t } = useLingui()
  const pageWords = usePageWords()
  const idBase = useId()
  const aspect = usePageAspect(label, pages)
  const { dirty } = useCanvasEditing()
  const { skippedPageIds } = useBookRun()
  const sim = useSimStates(label, pages)
  const { outcome } = useStageOutcome({ label, slug: "storyboard", pages, hasOutput: true, always: true, silent: true })
  const failedIds = useMemo(() => new Set(outcome?.pages.map((page) => page.pageId) ?? []), [outcome])

  const comments = usePageComments()
  const commented = comments?.commented
  const waitingOn = useMemo(() => new Map(commented?.map((page) => [page.pageId, page.waiting])), [commented])
  useCommentsFilter(label)

  const entries = useMemo<RailEntry[]>(() => {
    const byPage = groupQuizzesByPage([...quizzes])
    const out: RailEntry[] = []
    for (const page of pages) {
      let state: RailState | undefined
      if (rebuild.rebuilding.has(page.pageId)) state = "running"
      else if (buildingState(page, storyboardRunning && !skippedPageIds.has(page.pageId))) state = "running"
      // What the page itself says (`UnbuiltPage`, or the notice over the version it kept).
      else if (!page.isDiscarded && skippedPageIds.has(page.pageId)) state = "skipped"
      else if (failedIds.has(page.pageId) || (!page.hasRendering && !page.isDiscarded && page.sections.length > 0)) state = "failed"
      else if (outdatedPageIds.has(page.pageId)) state = "stale"
      state = sim?.get(page.pageId) ?? state
      const activity = page.sections.some((section) => section.isActivity && !section.isPruned)
      out.push({
        key: page.pageId,
        kind: "page",
        title: pageWords.page(page),
        pageNumber: page.pageNumber,
        thumb: storyboardThumb(page),
        text: page.textPreview.replace(/\n/g, " ") || undefined,
        state,
        leftOut: page.isDiscarded,
        edited: page.storyboardClassification === "manual",
        comments: waitingOn.get(page.pageId),
        flags: activity ? [{ icon: Puzzle, label: t`Interactive activity` }] : undefined,
      })
      for (const quiz of byPage.get(page.pageId) ?? []) {
        out.push({
          key: `${QUIZ_KEY}${quiz.quizIndex}`,
          kind: "item",
          title: t`Quiz`,
          text: quiz.question,
          sub: t`after ${pageWords.pageInText(page)}`,
          quiz: { options: quiz.options.length, answerIndex: quiz.answerIndex },
        })
      }
    }
    return out
  }, [pages, quizzes, storyboardRunning, skippedPageIds, rebuild.rebuilding, failedIds, outdatedPageIds, sim, waitingOn, t, pageWords])

  const select = useCallback(
    (key: string) => {
      if (key.startsWith(QUIZ_KEY)) onSelectQuiz(Number(key.slice(QUIZ_KEY.length)))
      else onSelect(key)
    },
    [onSelect, onSelectQuiz],
  )
  const enter = useCallback(
    (key: string) => {
      select(key)
      requestAnimationFrame(() => document.getElementById("pipeline-canvas")?.focus())
    },
    [select],
  )

  // The PDF page a row was built from (board card 2). A quiz has none, nor does any row of a book without a PDF: they keep the rail's own card.
  const card = useMemo<RailOwnCard | undefined>(
    () => !hasPdf ? undefined : ({
      timing: PDF_CARD_TIMING,
      off: comparing,
      render: (entry, { row, railRight, leaving, onPointerEnter, onPointerLeave, cardRef }) => {
        const page = entry.kind === "page" ? pages.find((candidate) => candidate.pageId === entry.key) : undefined
        if (!page) return null
        return <PdfPageCard label={label} page={page} row={row} railRight={railRight} leaving={leaving} onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave} cardRef={cardRef} />
      },
    }),
    [label, pages, comparing, hasPdf],
  )

  const pageCount = pages.length
  const tabs = (
    <SegmentedTabs
      idBase={idBase}
      label={t`Left panel`}
      value={tab}
      onChange={onTabChange}
      tabs={[
        {
          value: "pages",
          noPanel: true,
          ariaLabel: t`Pages, ${pageCount}`,
          label: (
            <>
              <Trans>Pages</Trans>
              <span aria-hidden className="font-mono text-[10.5px] text-foreground/60">{pageCount}</span>
            </>
          ),
        },
        { value: "layers", label: <Trans>Layers</Trans>, disabled: layersDisabled, hint: layersDisabled ? t`Quizzes have no layers to edit` : undefined },
      ]}
    />
  )

  return (
    <Rail
      form="shell"
      label={label}
      slug="storyboard"
      title={t`Pages`}
      hex={STORYBOARD_HEX}
      entries={entries}
      expectedCount={pageCount}
      selectedKey={activeQuizIndex != null ? `${QUIZ_KEY}${activeQuizIndex}` : activePageId}
      onSelect={select}
      onEnter={enter}
      commitDelayMs={dirty ? null : 250}
      filters={["failed", "stale", "running", "edited"]}
      ratio={aspect.ratio}
      storyboard
      tabs={tabs}
      panel={
        tab === "layers" ? (
          <div {...tabPanelProps(idBase, "layers")} className="flex min-h-0 flex-1 flex-col focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
            {layers}
          </div>
        ) : undefined
      }
      onOpenPanel={layersDisabled ? undefined : () => onTabChange("layers")}
      card={card}
    />
  )
}
