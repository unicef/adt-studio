import { useCallback, useMemo, useState } from "react"
import { Hash, VolumeX } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"
import { useAnnounce } from "../../shared/bookpage/announce"
import { pageNumberIds, type SpeechRow } from "../speechRows"

// Tailwind classes shared by the buttons.
const BUTTON = "h-[34px] rounded-lg px-3 text-[13.5px] font-semibold"

export interface PageNumbers {
  /** The clips that look like page numbers, while the question about them is open. */
  asked: ReadonlySet<string>
  preview: string
  /** How many this screen's button stopped from being read, for Undo. */
  muted: number
  mute: () => void
  undo: () => void
  keep: () => void
  /** The person's own choice on a clip's row: if it was skipped, it is read again and not asked about here any more. */
  readAgain: (id: string) => void
}

/** Develop's "Page numbers will be read aloud": which clips look like one, muting them all, and Undo. */
export function usePageNumbers(rows: readonly SpeechRow[], exclusions: { excludedIdSet: ReadonlySet<string>; muteMany: (ids: readonly string[]) => void; unmuteMany: (ids: readonly string[]) => void }): PageNumbers {
  const { excludedIdSet, muteMany, unmuteMany } = exclusions
  const [kept, setKept] = useState(false)
  const [mutedIds, setMutedIds] = useState<readonly string[]>([])
  const [wanted, setWanted] = useState<ReadonlySet<string>>(new Set())
  const { ids, preview } = useMemo(() => pageNumberIds(rows.filter((row) => !wanted.has(row.id))), [rows, wanted])
  const asked = useMemo(() => new Set(kept ? [] : ids), [kept, ids])
  // One read again on its own row is no longer Undo's to bring back.
  const still = mutedIds.filter((id) => excludedIdSet.has(id))
  return {
    asked,
    preview,
    muted: still.length,
    mute: useCallback(() => {
      setMutedIds(ids)
      muteMany(ids)
    }, [ids, muteMany]),
    undo: () => {
      setMutedIds([])
      unmuteMany(still)
    },
    keep: useCallback(() => setKept(true), []),
    readAgain: (id) => {
      if (excludedIdSet.has(id)) setWanted((now) => new Set(now).add(id))
    },
  }
}

export function PageNumbersQuestion({ numbers, seeing, onSee, onMute, disabled, disabledReason }: { numbers: PageNumbers; seeing: boolean; onSee: () => void; onMute: () => void; disabled: boolean; disabledReason: string }) {
  const { t } = useLingui()
  const count = numbers.asked.size
  const done = count === 0 && numbers.muted > 0 ? t`${plural(numbers.muted, { one: "# number won't be read aloud", other: "# numbers won't be read aloud" })}` : null
  useAnnounce(done)
  const reason = disabled ? disabledReason : undefined
  if (done)
    return (
      <div data-page-numbers="muted" className="flex h-[52px] shrink-0 items-center gap-2 border-t px-2 text-[15px] font-semibold text-foreground">
        <VolumeX aria-hidden className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span className="min-w-0 flex-1">{done}</span>
        <Button size="sm" variant="ghost" className={BUTTON} disabled={disabled} title={reason} onClick={numbers.undo}>
          <Trans>Undo</Trans>
        </Button>
      </div>
    )
  if (count === 0) return null
  return (
    <section data-page-numbers="asked" aria-label={t`Page numbers will be read aloud`} className="flex shrink-0 gap-3 border-t px-2 pt-3 pb-2">
      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-[color-mix(in_oklab,var(--chrome-hex)_12%,var(--card))] text-[color:var(--step-ink)]">
        <Hash className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="text-[15px] leading-5 font-semibold text-foreground">
          <Trans>Page numbers will be read aloud</Trans>
        </h3>
        <p className="pt-0.5 text-[13.5px] leading-5 text-muted-foreground">{t`These look like page numbers: ${numbers.preview.replace(/…$/, "..")}. Most readers skip them, so you can mute them all at once.`}</p>
        <div className="flex flex-wrap items-center gap-1.5 pt-2">
          <Button size="sm" variant="outline" className={BUTTON} disabled={disabled} title={reason} onClick={onMute}>
            {t`${plural(count, { one: "Don't read it aloud", other: "Don't read # aloud" })}`}
          </Button>
          <Button size="sm" variant="ghost" className={BUTTON} onClick={numbers.keep}>
            <Trans>Keep them</Trans>
          </Button>
          {!seeing && (
            <Button size="sm" variant="ghost" className={BUTTON} onClick={onSee}>
              {t`${plural(count, { one: "See it", other: "See all #" })}`}
            </Button>
          )}
        </div>
      </div>
    </section>
  )
}
