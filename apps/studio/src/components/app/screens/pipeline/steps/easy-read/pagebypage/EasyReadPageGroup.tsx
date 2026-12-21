import { memo, useCallback, useMemo, useRef } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { EasyReadEntry } from "@/api/client"
import { usePage } from "@/hooks/use-pages"
import { PageGroup } from "../../shared/pagebypage/PageGroup"
import { PageThumb } from "../../shared/pagebypage/PageThumb"
import { useNearViewport } from "../../shared/pagebypage/useNearViewport"
import type { ReviewMarks } from "../../shared/review/useStageReview"
import { EasyReadTextCard, TextCardSkeleton } from "./EasyReadTextCard"
import { roleTag, rolesOf } from "./textRoles"

export interface EasyReadGroupPage {
  pageId: string
  pageNumber: number
  hasPicture: boolean
  /** The texts the tab and the search show, in page order. */
  entries: EasyReadEntry[]
  /** Every text on the page ("Text 3 of 14" counts them all). */
  total: number
  /** Position of each text among all the page's texts (1-based). */
  numberOf: ReadonlyMap<string, number>
}

/** About one card's height, for the placeholder before a group renders. */
const CARD_ESTIMATE = 112

/** One page's texts; the cards render when the group comes near the view (a book can have 1,000+ texts). */
export const EasyReadPageGroup = memo(function EasyReadPageGroup({
  label,
  page,
  review,
  locked,
  lockedReason,
  lastKey,
  savingNow,
  failedNow,
  onRetry,
  canUndo,
  onText,
  onUndo,
}: {
  label: string
  page: EasyReadGroupPage
  review: ReviewMarks
  locked: boolean
  lockedReason: string
  lastKey: string | null
  savingNow: boolean
  failedNow: boolean
  onRetry: () => void
  canUndo: boolean
  onText: (entry: EasyReadEntry, text: string) => void
  onUndo: () => void
}) {
  const { t } = useLingui()
  const ref = useRef<HTMLDivElement>(null)
  const near = useNearViewport(ref, 900)
  // The page detail only names the texts' roles (Heading, Caption); the cards don't wait for it.
  const detail = usePage(label, page.pageId, { enabled: near })
  const roles = useMemo(() => rolesOf(detail.data), [detail.data])
  const count = page.entries.length
  const undo = useCallback(() => onUndo(), [onUndo])
  return (
    <div ref={ref}>
      <PageGroup
        anchor={page.pageId}
        thumb={<PageThumb label={label} pageId={page.pageId} hasPicture={page.hasPicture} size="header" />}
        title={<Trans>Page {page.pageNumber}</Trans>}
        sub={t`${plural(page.entries.length, { one: "# text", other: "# texts" })}`}
      >
        {near ? (
          <div className="flex flex-col gap-2.5">
            {page.entries.map((entry) => (
              <EasyReadTextCard
                key={entry.easyReadId}
                label={label}
                entry={entry}
                outputs={review.byId.get(entry.easyReadId)}
                attention={review.attention.has(entry.easyReadId)}
                writing={review.writing.has(entry.easyReadId)}
                index={page.numberOf.get(entry.easyReadId) ?? 0}
                count={page.total}
                tag={roleTag(roles.get(entry.sourceId))}
                locked={locked}
                lockedReason={lockedReason}
                saved={lastKey === entry.easyReadId && (canUndo || savingNow)}
                saving={lastKey === entry.easyReadId && savingNow}
                failed={lastKey === entry.easyReadId && failedNow}
                onRetry={onRetry}
                onText={onText}
                onUndo={undo}
              />
            ))}
          </div>
        ) : (
          <div aria-hidden className="flex flex-col gap-2.5" style={{ height: Math.max(1, count) * CARD_ESTIMATE + (Math.max(1, count) - 1) * 10 }}>
            {Array.from({ length: Math.min(count, 3) }, (_, index) => (
              <TextCardSkeleton key={index} />
            ))}
          </div>
        )}
      </PageGroup>
    </div>
  )
})
