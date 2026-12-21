import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { PAGE_PICKER, PageGroup } from "../../shared/pagebypage/PageGroup"
import { PageGroupHeaderSkeleton } from "../../shared/pagebypage/PageByPageSkeleton"
import { PageThumb } from "../../shared/pagebypage/PageThumb"
import { useNearViewport } from "../../shared/pagebypage/useNearViewport"
import { useReportSave } from "../../shared/results/SaveTick"
import { CaptionsVersionPicker } from "../CaptionsVersionPicker"
import { useCaptionsPageData } from "../page/useCaptionsPageData"
import type { CaptionFilter } from "../useCaptionStats"
import { CaptionCard, CaptionCardSkeleton } from "./CaptionCard"
import type { ReviewMarks } from "../../shared/review/useStageReview"
import { visibleCaptions } from "./captionMatch"

// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
export const CARD_GRID = "grid grid-cols-1 gap-5 @[620px]/pbp:grid-cols-2 @[940px]/pbp:grid-cols-3"

interface GroupProps {
  label: string
  hex: string
  page: PipelinePage
  /** How many pictures the tab shows on this page (from the summary, before the detail loads). */
  count: number
  filter: CaptionFilter
  query: string
  locked: boolean
  review: ReviewMarks
  /** Show only the pictures that may need attention. */
  onlyReview: boolean
  onZoom: (pageId: string, imageId: string) => void
}

/** The loading screen's groups: three page headers over a row of card placeholders. */
export function CaptionsGroupsSkeleton() {
  return Array.from({ length: 3 }, (_, index) => (
    <div key={index} aria-hidden data-skeleton="groups" className="pb-6">
      <PageGroupHeaderSkeleton />
      <div className={CARD_GRID}>
        {Array.from({ length: 3 }, (_, card) => (
          <CaptionCardSkeleton key={card} />
        ))}
      </div>
    </div>
  ))
}

/** One page's pictures; the page detail loads when the group comes near the view. */
export const CaptionsPageGroup = memo(function CaptionsPageGroup(props: GroupProps) {
  const { t } = useLingui()
  const { label, page, count } = props
  const ref = useRef<HTMLDivElement>(null)
  const near = useNearViewport(ref)
  const sub = t`${plural(count, { one: "# picture", other: "# pictures" })}`
  return (
    <div ref={ref}>
      {near ? (
        <LoadedGroup {...props} sub={sub} />
      ) : (
        <PageGroup anchor={page.pageId} thumb={<PageThumb label={label} pageId={page.pageId} hasPicture size="header" />} title={<Trans>Page {page.pageNumber}</Trans>} sub={sub}>
          <div className={CARD_GRID}>
            {Array.from({ length: Math.max(1, count) }, (_, index) => (
              <CaptionCardSkeleton key={index} />
            ))}
          </div>
        </PageGroup>
      )}
    </div>
  )
})

function LoadedGroup({ label, hex, page: summary, count, filter, query, locked, review, onlyReview, onZoom, sub }: GroupProps & { sub: string }) {
  const { t } = useLingui()
  const data = useCaptionsPageData(label, summary.pageId, null, null, locked, hex)
  const { page, edits } = data
  useReportSave({ saving: edits.saving, saveError: edits.saveError, lastChange: edits.lastChange, retry: () => void edits.save() })

  // The picture saved last on this page carries "Saved · Undo".
  const [lastKey, setLastKey] = useState<string | null>(null)
  const { setCaption, setDecorative, lastChange } = edits
  const onCaption = useCallback(
    (imageId: string, caption: string) => {
      setLastKey(imageId)
      setCaption(imageId, caption)
    },
    [setCaption],
  )
  const onDecorative = useCallback(
    (imageId: string, decorative: boolean) => {
      setLastKey(imageId)
      setDecorative(imageId, decorative)
    },
    [setDecorative],
  )
  const onUndo = useCallback(() => {
    lastChange?.undo()
    setLastKey(null)
  }, [lastChange])
  const save = edits.save
  const onRetry = useCallback(() => void save(), [save])
  const onZoomHere = useCallback((imageId: string) => onZoom(summary.pageId, imageId), [onZoom, summary.pageId])

  // A picture shown in a tab stays until the tab changes, so describing it in "To describe" doesn't make
  // the card vanish under the cursor.
  const shownIn = useRef<{ filter: CaptionFilter; query: string; onlyReview: boolean; ids: Set<string> }>({ filter, query, onlyReview, ids: new Set() })
  if (shownIn.current.filter !== filter || shownIn.current.query !== query || shownIn.current.onlyReview !== onlyReview)
    shownIn.current = { filter, query, onlyReview, ids: new Set() }
  const visible = useMemo(() => {
    const matching = new Set(visibleCaptions(edits.items, filter, query).map((entry) => entry.imageId))
    const kept = shownIn.current.ids
    return edits.items.filter((entry) => (matching.has(entry.imageId) && (!onlyReview || review.attention.has(entry.imageId))) || kept.has(entry.imageId))
  }, [edits.items, filter, query, onlyReview, review])
  useEffect(() => {
    for (const entry of visible) shownIn.current.ids.add(entry.imageId)
  }, [visible])

  const numberOf = data.numberOf
  const total = edits.items.length
  // A failed save keeps its edits pending: the card says Not saved, not Saving….
  const failedNow = !edits.saving && edits.saveError !== null
  const savingNow = edits.saving || (edits.editedKeys.size > 0 && !failedNow)
  const version = page?.versions.imageCaptioning ?? null
  return (
    <PageGroup
      anchor={summary.pageId}
      thumb={<PageThumb label={label} pageId={summary.pageId} hasPicture size="header" />}
      title={<Trans>Page {summary.pageNumber}</Trans>}
      sub={page ? t`${plural(visible.length, { one: "# picture", other: "# pictures" })}` : sub}
      right={
        page?.imageCaptioning ? (
          <CaptionsVersionPicker label={label} pageId={summary.pageId} currentVersion={version} saving={edits.saving} dirty={edits.dirty} onRestored={edits.discard} triggerClassName={PAGE_PICKER} />
        ) : null
      }
    >
      {!page ? (
        data.query.isError ? (
          <p className="flex h-24 items-center text-[13px] text-muted-foreground">
            <Trans>This page didn't load.</Trans>{" "}
            <button type="button" onClick={() => void data.query.refetch()} className="ml-1 font-medium text-[color:var(--chrome-hex)] hover:underline">
              <Trans>Try again</Trans>
            </button>
          </p>
        ) : (
          <div className={CARD_GRID}>
            {Array.from({ length: Math.max(1, count) }, (_, index) => (
              <CaptionCardSkeleton key={index} />
            ))}
          </div>
        )
      ) : visible.length === 0 ? (
        <p className="flex h-12 items-center text-[13px] text-muted-foreground">
          <Trans>No pictures on this page match.</Trans>
        </p>
      ) : (
        <div className={CARD_GRID}>
          {visible.map((entry) => (
            <CaptionCard
              key={entry.imageId}
              label={label}
              entry={entry}
              pageNumber={summary.pageNumber}
              index={numberOf.get(entry.imageId) ?? 0}
              count={total}
              locked={locked}
              outputs={review.byId.get(entry.imageId)}
              attention={review.attention.has(entry.imageId)}
              writing={review.writing.has(entry.imageId)}
              lockedReason={t`Wait for ${getStageLabelI18n("captions")} to finish.`}
              saved={lastKey === entry.imageId && (!!lastChange || savingNow)}
              saving={lastKey === entry.imageId && savingNow}
              failed={lastKey === entry.imageId && failedNow}
              onRetry={onRetry}
              onCaption={onCaption}
              onDecorative={onDecorative}
              onUndo={onUndo}
              onZoom={onZoomHere}
            />
          ))}
        </div>
      )}
    </PageGroup>
  )
}
