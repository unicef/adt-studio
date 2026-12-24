import { Trans } from "@lingui/react/macro"
import { Check, CircleAlert, ImageOff, Wrench } from "lucide-react"
import type { ReviewMode, Stat } from "@/components/import/ImportReview/use-review-model"
import { Button } from "@/components/ui/button"
import { cn, formatBytes } from "@/lib/utils"
import { CARD, Pill, STATE_HEADING, STATE_NOTE_ID } from "../importLook"

export type ArchiveKind = "adt" | "backup" | "part"

function StatePill({ mode }: { mode: ReviewMode }) {
  if (mode === "repair") return <Pill tone="red" icon={Wrench}><Trans>Needs repair</Trans></Pill>
  if (mode === "blocked") return <Pill tone="red" icon={CircleAlert}><Trans>Can’t be imported</Trans></Pill>
  if (mode === "activity") return <Pill tone="amber" icon={CircleAlert}><Trans>Needs attention</Trans></Pill>
  return <Pill tone="green" icon={Check}><Trans>Ready to import</Trans></Pill>
}

/** The book in the archive: its cover, name and numbers, and the file it came from. */
export function BookCard({ kind, mode, cover, title, subtitle, file, stats, dimmed = false, onReplace }: {
  kind: ArchiveKind
  mode: ReviewMode
  cover: string | null
  /** Null when it couldn't be read. */
  title: string | null
  subtitle: string | null
  file: File
  stats: Stat[]
  /** While it is being imported. */
  dimmed?: boolean
  onReplace: () => void
}) {
  return (
    <section className={cn(CARD, "flex shrink-0 items-center gap-5 p-3.5 pr-5 transition-opacity duration-200 motion-reduce:transition-none", dimmed && "opacity-55")}>
      {cover ? (
        <img
          src={cover.startsWith("data:") ? cover : `data:image/png;base64,${cover}`}
          alt=""
          className="h-28 w-[84px] shrink-0 rounded-lg border bg-muted object-contain"
        />
      ) : (
        <span className="flex h-28 w-[84px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-lg bg-muted px-2 text-center text-[11.5px] leading-[14px] text-muted-foreground">
          <ImageOff aria-hidden className="size-5" />
          <Trans>No cover available</Trans>
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2.5 text-[12.5px] text-muted-foreground">
          {kind === "part" ? <Trans>Completed book part</Trans> : kind === "adt" ? <Trans>Exported ADT</Trans> : <Trans>Project backup</Trans>}
          <StatePill mode={mode} />
        </div>
        <h2
          {...STATE_HEADING}
          aria-describedby={STATE_NOTE_ID}
          title={title ?? undefined}
          className={cn("line-clamp-2 text-xl leading-[26px] font-semibold tracking-[-0.01em] break-words text-pretty outline-none", !title && "text-muted-foreground")}
        >
          {title ?? <Trans>Title couldn’t be read</Trans>}
        </h2>
        {subtitle && <p className="truncate text-[12.5px] text-muted-foreground">{subtitle}</p>}
        <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-muted-foreground">
          <span className="truncate" title={file.name}>{file.name}</span>
          <span aria-hidden>·</span>
          <span className="shrink-0 tabular-nums">{formatBytes(file.size)}</span>
          <span aria-hidden>·</span>
          <Button type="button" variant="link" onClick={onReplace} disabled={dimmed} className="h-auto shrink-0 rounded-sm p-0 text-[12.5px] font-semibold text-brand-700">
            <Trans>Replace archive</Trans>
          </Button>
        </div>
      </div>
      <dl className="flex shrink-0 divide-x">
        {stats.map((stat) => (
          <div key={stat.label} className="flex max-w-[150px] flex-col-reverse justify-end px-5 first:pl-0 last:pr-0">
            <dt className="text-[12.5px] leading-4 text-balance text-muted-foreground">{stat.label}</dt>
            <dd className="text-xl leading-6 font-semibold tabular-nums">
              {stat.value ?? (
                <>
                  <span aria-hidden>—</span>
                  <span className="sr-only"><Trans>Couldn’t be read</Trans></span>
                </>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
