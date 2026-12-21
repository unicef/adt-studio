import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { useQueryClient } from "@tanstack/react-query"
import { pageQueryOptions } from "@/hooks/use-pages"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { cn } from "@/lib/utils"
import { AutoSaveText } from "../../shared/pagebypage/AutoSaveText"
import { ReviewPill } from "../../shared/review/ReviewPill"
import type { ReviewMarks } from "../../shared/review/useStageReview"
import { useReportSave } from "../../shared/results/SaveTick"
import { useCaptionsPageData } from "../page/useCaptionsPageData"
import { captionCountFor, type CaptionFilter } from "../useCaptionStats"
import { DecorativeToggle, PictureStage, pictureUrl } from "./CaptionCard"
import { visibleCaptions } from "./captionMatch"

export interface ZoomTarget {
  pageId: string
  imageId: string
}

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  return !!element && (element.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName))
}

// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const ARROW = "absolute top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-white text-zinc-900 shadow-md ring-1 ring-black/10 transition-opacity hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-0"

/**
 * One picture in place of the grid (results figma, Image descriptions 10–12): the picture large with ‹ ›,
 * and beside it the description and Mark decorative, saving like the cards. ← → (when not typing) walk the
 * pictures of the active tab across the book; Esc or "Back to grid" closes.
 */
export function CaptionZoom({
  label,
  hex,
  target,
  pages,
  filter,
  query,
  locked,
  review,
  onMove,
  onClose,
}: {
  label: string
  hex: string
  target: ZoomTarget
  /** The pages the tab shows, in book order. */
  pages: readonly PipelinePage[]
  filter: CaptionFilter
  query: string
  locked: boolean
  review: ReviewMarks
  onMove: (target: ZoomTarget) => void
  onClose: () => void
}) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const pageIndex = pages.findIndex((page) => page.pageId === target.pageId)
  const summary = pages[pageIndex]
  const prevPage = pageIndex > 0 ? pages[pageIndex - 1].pageId : null
  const nextPage = pageIndex >= 0 && pageIndex < pages.length - 1 ? pages[pageIndex + 1].pageId : null
  const data = useCaptionsPageData(label, target.pageId, prevPage, nextPage, locked, hex)
  const { edits } = data
  useReportSave({ saving: edits.saving, saveError: edits.saveError, lastChange: edits.lastChange, retry: () => void edits.save() })

  // The tab's pictures on this page; the open one stays even if an edit takes it out of the tab.
  const visible = useMemo(() => {
    const list = visibleCaptions(edits.items, filter, query)
    if (list.some((entry) => entry.imageId === target.imageId)) return list
    const open = edits.items.find((entry) => entry.imageId === target.imageId)
    return open ? [...list, open].sort((a, b) => edits.items.indexOf(a) - edits.items.indexOf(b)) : list
  }, [edits.items, filter, query, target.imageId])
  const index = visible.findIndex((entry) => entry.imageId === target.imageId)
  const entry = index >= 0 ? visible[index] : null
  const before = pages.slice(0, Math.max(0, pageIndex)).reduce((sum, page) => sum + captionCountFor(page, filter), 0)
  const total = pages.reduce((sum, page) => sum + captionCountFor(page, filter), 0)
  const position = before + Math.max(0, index) + 1
  const hasPrev = index > 0 || pageIndex > 0
  const hasNext = (index >= 0 && index < visible.length - 1) || (pageIndex >= 0 && pageIndex < pages.length - 1)

  const [lastSaved, setLastSaved] = useState(false)
  useEffect(() => setLastSaved(false), [target.imageId])
  const { setCaption, setDecorative, lastChange } = edits
  const failedNow = !edits.saving && edits.saveError !== null
  const savingNow = edits.saving || (edits.editedKeys.size > 0 && !failedNow)

  const moving = useRef(false)
  const step = useCallback(
    async (dir: 1 | -1) => {
      if (moving.current) return
      const next = visible[index + dir]
      if (index >= 0 && next) {
        onMove({ pageId: target.pageId, imageId: next.imageId })
        return
      }
      moving.current = true
      try {
        for (let at = pageIndex + dir; at >= 0 && at < pages.length; at += dir) {
          const page = pages[at]
          const detail = await queryClient.fetchQuery(pageQueryOptions(label, page.pageId))
          const list = visibleCaptions(detail.imageCaptioning?.captions ?? [], filter, query)
          const pick = dir === 1 ? list[0] : list[list.length - 1]
          if (pick) {
            onMove({ pageId: page.pageId, imageId: pick.imageId })
            return
          }
        }
      } catch {
        // The neighbour page didn't load; stay on this picture.
      } finally {
        moving.current = false
      }
    },
    [visible, index, pageIndex, pages, target.pageId, queryClient, label, filter, query, onMove],
  )

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return
      if (event.key === "Escape") {
        event.preventDefault()
        onClose()
      } else if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && !isTyping(event.target)) {
        event.preventDefault()
        void step(event.key === "ArrowRight" ? 1 : -1)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose, step])

  const backRef = useRef<HTMLButtonElement>(null)
  useEffect(() => backRef.current?.focus({ preventScroll: true }), [])

  const pageNumber = summary?.pageNumber ?? data.page?.pageNumber ?? 0
  const pictureIndex = entry ? (data.numberOf.get(entry.imageId) ?? 0) : 0
  const pictureCount = edits.items.length
  const name = t`Picture ${pictureIndex} of ${pictureCount}`
  const decorative = entry?.decorative === true
  return (
    <section aria-label={t`Zoomed picture`} className="flex h-full min-h-0 flex-col gap-3 pb-24">
      <div className="flex h-9 shrink-0 items-center justify-between">
        <button
          ref={backRef}
          type="button"
          onClick={onClose}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border bg-card px-3 text-[13px] font-medium text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ChevronLeft aria-hidden className="size-4" />
          <Trans>Back to grid</Trans>
          {/* eslint-disable-next-line lingui/no-unlocalized-strings -- key cap */}
          <kbd className="ml-1 rounded border bg-muted px-1 font-mono text-[10.5px] text-muted-foreground">Esc</kbd>
        </button>
        <span className="font-mono text-[12px] text-muted-foreground tabular-nums" aria-live="polite">
          {t`${position} of ${total}`}
        </span>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_clamp(300px,28cqw,380px)] gap-6">
        <div className="relative min-h-0 overflow-hidden rounded-xl border">
          {entry ? (
            <PictureStage key={entry.imageId} src={pictureUrl(label, entry.imageId)} className="size-full" pictureClassName="p-[4%]" />
          ) : (
            <div aria-hidden className="size-full bg-muted motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />
          )}
          <button type="button" onClick={() => void step(-1)} disabled={!hasPrev} aria-label={t`Previous picture`} className={cn(ARROW, "left-3")}>
            <ChevronLeft aria-hidden className="size-5" />
          </button>
          <button type="button" onClick={() => void step(1)} disabled={!hasNext} aria-label={t`Next picture`} className={cn(ARROW, "right-3")}>
            <ChevronRight aria-hidden className="size-5" />
          </button>
        </div>
        <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto rounded-xl border bg-card p-4 [scrollbar-width:thin]">
          <div className="flex h-6 min-w-0 items-center gap-2">
            <span className="min-w-0 truncate text-[14px] text-muted-foreground" title={entry?.imageId}>
              <span className="font-semibold text-foreground">
                <Trans>Page {pageNumber}</Trans>
              </span>{" "}
              · {name}
            </span>
            <span className="flex-1" />
            {entry && <ReviewPill label={label} outputs={review.byId.get(entry.imageId)} edited={entry.source === "manual"} />}
          </div>
          <span className="text-[12.5px] font-medium text-muted-foreground">
            <Trans>Description</Trans>
          </span>
          {entry && !decorative ? (
            <AutoSaveText
              key={entry.imageId}
              value={entry.caption}
              onCommit={(next) => {
                setLastSaved(true)
                setCaption(entry.imageId, next)
              }}
              ariaLabel={t`Description of ${name} on page ${pageNumber}`}
              placeholder={t`Describe what the picture shows…`}
              disabled={locked}
              disabledReason={t`Wait for ${getStageLabelI18n("captions")} to finish.`}
              saved={lastSaved && (!!lastChange || savingNow)}
              saving={lastSaved && savingNow}
              failed={lastSaved && failedNow}
              onRetry={() => void edits.save()}
              onUndo={() => {
                lastChange?.undo()
                setLastSaved(false)
              }}
              heightClass="h-[148px]"
              hint={t`Saves when you leave the box · Esc undoes typing`}
              tone={entry.caption.trim() === "" ? "missing" : "default"}
            />
          ) : (
            <div className="flex flex-col gap-1">
              <p className="h-[148px] rounded-lg bg-muted/70 px-3 py-2 text-[13.5px] leading-[1.55] text-muted-foreground">
                {entry ? <Trans>Hidden from screen readers. No description needed.</Trans> : null}
              </p>
              <div className="h-[18px]" />
            </div>
          )}
          <div className="border-t pt-3">
            <DecorativeToggle
              look="button"
              on={decorative}
              disabled={locked || !entry}
              onToggle={() => {
                if (!entry) return
                setLastSaved(true)
                setDecorative(entry.imageId, !decorative)
              }}
            />
            <p className="mt-2 text-[12.5px] leading-[1.5] text-muted-foreground">
              <Trans>Turn on if the picture only decorates the page. Screen readers skip it and it needs no description.</Trans>
            </p>
          </div>
          <span className="flex-1" />
          <p className="flex flex-col gap-0.5 text-[11.5px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <ArrowLeft aria-hidden className="size-3" />
              <ArrowRight aria-hidden className="size-3" />
              <Trans>next picture (when not typing)</Trans>
            </span>
            <span>
              <Trans>Esc back to grid</Trans>
            </span>
          </p>
        </aside>
      </div>
    </section>
  )
}
