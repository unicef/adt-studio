import { memo, type ReactNode, useRef } from "react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { PageGroup } from "../../shared/pagebypage/PageGroup"
import { useNearViewport } from "../../shared/pagebypage/useNearViewport"
import type { TranslationSave } from "../useTranslationSave"
import { isUntranslated, type TranslateRow } from "../translateState"
import type { ReviewMarks } from "../../shared/review/useStageReview"
import { TranslationCard, TranslationCardSkeleton } from "./TranslationCard"

export const TEXT_LIST = "flex flex-col gap-2.5"

export interface LanguagesGroup {
  key: string
  title: ReactNode
  thumb: ReactNode
  rows: TranslateRow[]
  /** Every text on the page ("Text 3 of 41" counts them all). */
  total: number
  numberOf: ReadonlyMap<string, number>
}

const ROW_ESTIMATE = 110

/** One page's texts in the picked language, one row each; the rows render when the group comes near the view. */
export const LanguagesPageGroup = memo(function LanguagesPageGroup({
  label,
  group,
  review,
  language,
  editedIds,
  save,
  locked,
  lockedReason,
  onSave,
  translateMissing,
}: {
  label: string
  group: LanguagesGroup
  review: ReviewMarks
  language: string
  editedIds: ReadonlySet<string>
  save: TranslationSave
  locked: boolean
  lockedReason: string
  onSave: (row: TranslateRow, text: string) => void
  translateMissing: { run: () => void; disabled: boolean; reason?: string }
}) {
  const { t } = useLingui()
  const ref = useRef<HTMLDivElement>(null)
  const near = useNearViewport(ref, 900)
  const missing = group.rows.filter(isUntranslated).length
  const count = group.rows.length
  const sub = missing > 0 ? t`${plural(group.rows.length, { one: "# text", other: "# texts" })} · ${missing} not translated` : t`${plural(group.rows.length, { one: "# text", other: "# texts" })}`
  return (
    <div ref={ref}>
      <PageGroup anchor={group.key} thumb={group.thumb} title={group.title} sub={sub}>
        {near ? (
          <div className={TEXT_LIST}>
            {group.rows.map((row) => {
              const state = save.rows.get(row.id)?.state
              return (
                <TranslationCard
                  key={row.id}
                  label={label}
                  row={row}
                  outputs={review.byId.get(row.id)}
                  attention={review.attention.has(row.id)}
                  writing={review.writing.has(row.id)}
                  index={group.numberOf.get(row.id) ?? 0}
                  count={group.total}
                  language={language}
                  edited={editedIds.has(row.id)}
                  locked={locked}
                  lockedReason={lockedReason}
                  saved={state === "saved" || state === "saving"}
                  saving={state === "saving"}
                  onSave={onSave}
                  onUndo={save.undo}
                  translateMissing={translateMissing}
                />
              )
            })}
          </div>
        ) : (
          <div aria-hidden className={TEXT_LIST} style={{ minHeight: Math.max(1, count) * ROW_ESTIMATE }}>
            {Array.from({ length: Math.min(count, 4) }, (_, index) => (
              <TranslationCardSkeleton key={index} />
            ))}
          </div>
        )}
      </PageGroup>
    </div>
  )
})
