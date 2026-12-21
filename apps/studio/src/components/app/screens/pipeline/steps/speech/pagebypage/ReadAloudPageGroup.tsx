import { memo, useMemo, useRef, type ReactNode } from "react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import type { CoreTtsCatalogEntry, WordTimestampEntry } from "@/api/client"
import { usePage } from "@/hooks/use-pages"
import { PageGroup } from "../../shared/pagebypage/PageGroup"
import { PageGroupHeaderSkeleton } from "../../shared/pagebypage/PageByPageSkeleton"
import { useNearViewport } from "../../shared/pagebypage/useNearViewport"
import { roleTag, rolesOf } from "../../easy-read/pagebypage/textRoles"
import { placeTag } from "../../translate/pagebypage/placeTag"
import type { SpeechRow } from "../speechRows"
import type { ClipAbility } from "../SpeechClipRow"
import type { ClipError } from "../useSpeechAudio"
import type { ReviewMarks } from "../../shared/review/useStageReview"
import { ClipCard, ClipCardSkeleton, IDLE_PLAY, type ClipCardActions, type ClipPlay } from "./ClipCard"
import type { SpeechSaveRow } from "./useSpeechTextSave"

export const CLIP_LIST = "flex flex-col gap-2.5"

export interface ReadAloudGroup {
  key: string
  pageNumber: number | null
  hasPicture: boolean
  title: ReactNode
  thumb: ReactNode
  rows: SpeechRow[]
  /** Every clip of the page ("Clip 3 of 5" counts them all). */
  total: number
  numberOf: ReadonlyMap<string, number>
}

/** What every card of the screen shares; it changes rarely (not on every frame of a playing clip). */
export interface ClipContext {
  speechById: ReadonlyMap<string, CoreTtsCatalogEntry>
  timestampsById: Readonly<Record<string, WordTimestampEntry>>
  skipLockedReason: (id: string) => string | undefined
  ability: ClipAbility
  busy: { generating?: string; uploading?: string; transcribing?: string }
  errorFor: (id: string) => ClipError | undefined
  actions: ClipCardActions
}

const ROW_ESTIMATE = 120

/**
 * One page's clips; the cards render when the group comes near the view. Only the group holding the clip in
 * the player gets its time (`play`), and only the group holding the last save gets `save`, so a playing clip
 * redraws one card, not the book.
 */
export const ReadAloudPageGroup = memo(function ReadAloudPageGroup({
  label,
  group,
  context,
  review,
  play,
  save,
}: {
  label: string
  group: ReadAloudGroup
  context: ClipContext
  review: ReviewMarks
  play: { id: string; state: ClipPlay } | null
  save: { id: string; row: SpeechSaveRow } | null
}) {
  const { t, i18n } = useLingui()
  const ref = useRef<HTMLDivElement>(null)
  const near = useNearViewport(ref, 900)
  // The page detail only names the texts' roles (Heading, Caption); the cards don't wait for it.
  const detail = usePage(label, group.key, { enabled: near && group.pageNumber !== null })
  const roles = useMemo(() => rolesOf(detail.data), [detail.data])
  const count = group.rows.length
  const skipped = group.rows.filter((row) => row.state === "muted").length
  const clips = t`${plural(count, { one: "# clip", other: "# clips" })}`
  return (
    <div ref={ref}>
      <PageGroup anchor={group.key} thumb={group.thumb} title={group.title} sub={skipped > 0 ? t`${clips} · ${skipped} skipped` : clips}>
        {near ? (
          <div className={CLIP_LIST}>
            {group.rows.map((row) => {
              const tag = roleTag(roles.get(row.id)) ?? placeTag(row.id)
              return (
                <ClipCard
                  key={row.id}
                  label={label}
                  row={row}
                  outputs={review.byId.get(row.id)}
                  attention={review.attention.has(row.id)}
                  writing={review.writing.has(row.id)}
                  index={group.numberOf.get(row.id) ?? 0}
                  count={group.total}
                  tag={tag ? i18n._(tag) : null}
                  speechEntry={context.speechById.get(row.id)}
                  timestamps={context.timestampsById[row.id]}
                  play={play?.id === row.id ? play.state : IDLE_PLAY}
                  skipLockedReason={context.skipLockedReason(row.id)}
                  ability={context.ability}
                  error={context.errorFor(row.id)}
                  generating={context.busy.generating === row.id}
                  uploading={context.busy.uploading === row.id}
                  transcribing={context.busy.transcribing === row.id}
                  saveState={save?.id === row.id ? save.row.state : undefined}
                  actions={context.actions}
                />
              )
            })}
          </div>
        ) : (
          <div aria-hidden className={CLIP_LIST} style={{ minHeight: Math.max(1, count) * ROW_ESTIMATE }}>
            {Array.from({ length: Math.min(count, 4) }, (_, index) => (
              <ClipCardSkeleton key={index} />
            ))}
          </div>
        )}
      </PageGroup>
    </div>
  )
})

/** The loading screen's groups: two page headers over rows of clip card placeholders. */
export function ReadAloudGroupsSkeleton() {
  return Array.from({ length: 2 }, (_, index) => (
    <div key={index} data-skeleton="groups" aria-hidden className="pb-6">
      <PageGroupHeaderSkeleton />
      <div className={CLIP_LIST}>
        {Array.from({ length: 4 }, (_, card) => (
          <ClipCardSkeleton key={card} />
        ))}
      </div>
    </div>
  ))
}
