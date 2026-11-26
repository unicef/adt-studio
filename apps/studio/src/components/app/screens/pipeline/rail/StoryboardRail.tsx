import { useCallback, useId, useMemo, useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowLeftRight, Puzzle, RotateCcw } from "lucide-react"
import type { QuizItem } from "@/api/client"
import { LAB_ENABLED, useVariant } from "@/components/app/lab/variants"
import { PageThumb } from "@/components/app/screens/pipeline/canvas/PageThumb"
import { useCanvasEditing } from "@/components/app/screens/pipeline/canvas/editing/CanvasEditing"
import { useStageOutcome } from "@/components/app/screens/pipeline/outcome/useStageOutcome"
import type { PageRebuild } from "@/components/app/screens/pipeline/runs/usePageRebuild"
import { SegmentedTabs, tabPanelProps } from "@/components/app/screens/pipeline/shared/SegmentedTabs"
import { STORYBOARD_HEX } from "@/components/app/screens/pipeline/shared/plugins"
import { usePageAspect } from "@/components/app/screens/pipeline/shared/usePageAspect"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import type { RailTab } from "./PagesRail"
import { Rail } from "./Rail"
import type { RailPreview } from "./RailPreviewCard"
import type { RailEntry, RailState } from "./railModel"
import { groupQuizzesByPage } from "./railOrder"
import { shotWidthFor } from "./railSizes"

const QUIZ_KEY = "quiz:"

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
      if (sbsim === "building" && index >= from) states.set(page.pageId, index === from ? "running" : "waiting")
      if (sbsim === "failed" && index % 4 === 2) states.set(page.pageId, "failed")
    })
    return states
  }, [sbsim, label, pages])
}

/**
 * Storyboard's rail in lab `railview` a/b (left-rail design §2.6): pages from the pipeline state and quizzes after
 * their page, with the run, rebuild, failed and out-of-date states as row marks; `Pages | Layers` tabs; the preview
 * card has the built page, **Compare with the PDF** and **Rebuild page**. Arrow keys open a page after a 250 ms rest,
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
}: StoryboardRailProps) {
  const { t } = useLingui()
  const idBase = useId()
  const aspect = usePageAspect(label, pages)
  const { dirty } = useCanvasEditing()
  const sim = useSimStates(label, pages)
  const { outcome } = useStageOutcome({ label, slug: "storyboard", pages, hasOutput: true, always: true, silent: true })
  const failedIds = useMemo(() => new Set(outcome?.pages.map((page) => page.pageId) ?? []), [outcome])
  const [compare, setCompare] = useState<string | null>(null)

  const entries = useMemo<RailEntry[]>(() => {
    const byPage = groupQuizzesByPage([...quizzes])
    const firstUnbuilt = storyboardRunning ? pages.find((page) => !page.hasRendering && !page.isDiscarded)?.pageId : undefined
    const out: RailEntry[] = []
    for (const page of pages) {
      let state: RailState | undefined
      if (rebuild.rebuilding.has(page.pageId)) state = "running"
      else if (storyboardRunning && !page.hasRendering && !page.isDiscarded) state = page.pageId === firstUnbuilt ? "running" : "waiting"
      else if (failedIds.has(page.pageId)) state = "failed"
      else if (outdatedPageIds.has(page.pageId)) state = "stale"
      state = sim?.get(page.pageId) ?? state
      const activity = page.sections.some((section) => section.isActivity && !section.isPruned)
      out.push({
        key: page.pageId,
        kind: "page",
        title: t`Page ${page.pageNumber}`,
        pageNumber: page.pageNumber,
        thumb: { pageId: page.pageId, sectionIndex: page.sections[0]?.sectionIndex ?? null, cacheKey: page.renderingVersion, layered: true },
        text: page.textPreview.replace(/\n/g, " ") || undefined,
        state,
        leftOut: page.isDiscarded,
        flags: activity ? [{ icon: Puzzle, label: t`Interactive activity` }] : undefined,
      })
      for (const quiz of byPage.get(page.pageId) ?? []) {
        out.push({
          key: `${QUIZ_KEY}${quiz.quizIndex}`,
          kind: "item",
          title: t`Quiz`,
          text: quiz.question,
          sub: t`after page ${page.pageNumber}`,
          quiz: { options: quiz.options.length, answerIndex: quiz.answerIndex },
        })
      }
    }
    return out
  }, [pages, quizzes, storyboardRunning, rebuild.rebuilding, failedIds, outdatedPageIds, sim, t])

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

  const renderPreview = useCallback(
    (entry: RailEntry): RailPreview | null => {
      if (entry.kind !== "page" || !entry.thumb || !("pageId" in entry.thumb)) return null
      const pageId = entry.thumb.pageId
      const comparing = compare === pageId
      const width = typeof window === "undefined" ? 300 : window.innerWidth <= 1280 ? 276 : Math.min(456, Math.max(276, window.innerWidth * 0.16 - 24))
      const height = Math.round((comparing ? width / 2 : width) / 1.6)
      const built = (
        <PageThumb
          label={label}
          pageId={pageId}
          sectionIndex={entry.thumb.sectionIndex}
          cacheKey={typeof entry.thumb.cacheKey === "number" ? entry.thumb.cacheKey : null}
          layered
          viewport="desktop"
          fit="contain"
          shotWidth={shotWidthFor(comparing ? width / 2 : width)}
          className="w-full rounded-lg bg-white"
          style={{ height }}
        />
      )
      const picture = comparing ? (
        <div className="grid grid-cols-2 gap-2">
          <figure className="flex flex-col gap-1">
            <figcaption className="text-[10.5px] font-medium text-muted-foreground">
              <Trans>Source PDF</Trans>
            </figcaption>
            <PageThumb label={label} pageId={pageId} sectionIndex={null} fit="contain" shotWidth={shotWidthFor(width / 2)} className="w-full rounded-lg bg-white" style={{ height }} />
          </figure>
          <figure className="flex flex-col gap-1">
            <figcaption className="text-[10.5px] font-medium text-muted-foreground">
              <Trans>Storyboard</Trans>
            </figcaption>
            {built}
          </figure>
        </div>
      ) : (
        built
      )
      const actions: RailPreview["actions"] = [
        { key: "compare", label: comparing ? t`Show the built page` : t`Compare with the PDF`, icon: ArrowLeftRight, onClick: () => setCompare(comparing ? null : pageId) },
      ]
      if (entry.state === "stale" || entry.state === "failed")
        actions.push({ key: "rebuild", label: t`Rebuild page`, icon: RotateCcw, onClick: () => rebuild.rebuild([pageId]), disabled: !rebuild.canRebuild })
      return { picture, actions }
    },
    [compare, label, rebuild, t],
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
      filters={["failed", "stale", "running"]}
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
      renderPreview={renderPreview}
    />
  )
}
