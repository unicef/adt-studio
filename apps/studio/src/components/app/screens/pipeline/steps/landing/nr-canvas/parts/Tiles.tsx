import type { ReactNode } from "react"
import { Trans } from "@lingui/react/macro"
import { PageThumb } from "@/components/app/screens/pipeline/canvas/PageThumb"
import { cn } from "@/lib/utils"
import type { KeptSection } from "../../book-canvas/useKeptSections"
import { Mat } from "./Mat"
import { PageChip } from "./Tags"

/** Every tile fills its cell; the cell size comes from the layout, never from the tile's content. */
export const TILE = "relative flex size-full min-h-0 min-w-0 flex-col overflow-hidden rounded-[0.6em] bg-card shadow-[0_8px_24px_-14px_rgba(15,23,42,0.4)] ring-1 ring-black/5 dark:ring-white/10"

/** A picture (or a page image) on a mat, with a page chip, an optional corner mark and an optional band below. */
export function ThumbTile({
  src,
  chip,
  mark,
  band,
  dim = false,
  className,
}: {
  src: string | undefined
  chip?: ReactNode
  mark?: ReactNode
  band?: ReactNode
  dim?: boolean
  className?: string
}) {
  return (
    <div className={cn(TILE, className)}>
      <div className="relative min-h-0 flex-1">
        <Mat src={src} dim={dim} pad="6%" />
        {chip != null && <PageChip className="absolute bottom-[0.4em] left-[0.4em]">{chip}</PageChip>}
        {mark && <div className="absolute top-[0.4em] right-[0.4em]">{mark}</div>}
      </div>
      {band}
    </div>
  )
}

/** A built reader page (a kept section's rendering). */
export function BuiltTile({
  bookLabel,
  section,
  thumb,
  mark,
  band,
  dim = false,
  className,
}: {
  bookLabel: string
  section: KeptSection
  thumb: number
  mark?: ReactNode
  band?: ReactNode
  dim?: boolean
  className?: string
}) {
  return (
    <div className={cn(TILE, className)}>
      <div className="relative min-h-0 flex-1 bg-white">
        <PageThumb
          label={bookLabel}
          pageId={section.pageId}
          sectionIndex={section.sectionIndex}
          cacheKey={section.renderingVersion}
          shotWidth={Math.min(1600, thumb)}
          viewport="desktop"
          fit="contain"
          className={cn("absolute inset-0 size-full rounded-none border-0", dim && "opacity-60")}
        />
        <PageChip className="absolute bottom-[0.4em] left-[0.4em]">{section.pageNumber}</PageChip>
        {mark && <div className="absolute top-[0.4em] right-[0.4em]">{mark}</div>}
      </div>
      {band}
    </div>
  )
}

/** A piece of the book's real text. */
export function TextTile({ text, chip, mark, band, lines = 3, className }: { text: ReactNode; chip?: ReactNode; mark?: ReactNode; band?: ReactNode; lines?: number; className?: string }) {
  return (
    <div className={cn(TILE, className)}>
      <div className="relative flex min-h-0 flex-1 flex-col gap-[0.4em] p-[0.75em]">
        <p dir="auto" className="min-h-0 overflow-hidden text-[1em] leading-snug text-foreground/85" style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: lines }}>
          {text}
        </p>
        <span className="mt-auto flex items-center justify-between gap-1">
          {chip != null && <span className="rounded-[5px] bg-foreground/10 px-[0.45em] py-[0.1em] font-mono text-[max(10px,0.72em)] text-foreground/75 tabular-nums">{chip}</span>}
          {mark}
        </span>
      </div>
      {band}
    </div>
  )
}

/** A dashed stage-coloured slot: something the stage will add (a quiz, a part). */
export function SlotTile({ icon, label, sub, className }: { icon?: ReactNode; label: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={cn("nr-dashed grid size-full min-h-0 place-items-center overflow-hidden rounded-[0.6em] p-[0.4em] text-center", className)}>
      <span className="flex flex-col items-center gap-[0.25em]">
        <span className="text-[color:var(--nr-ink)]">{icon}</span>
        <span className="text-[0.95em] font-semibold text-[color:var(--nr-ink)]">{label}</span>
        {sub && <span className="text-[0.8em] text-muted-foreground">{sub}</span>}
      </span>
    </div>
  )
}

/** "+12 more" at the end of a strip that does not fit every item. */
export function MoreTile({ count }: { count: number }) {
  return (
    <div className="grid size-full place-items-center rounded-[0.6em] bg-card/70 text-[0.95em] font-semibold text-muted-foreground ring-1 ring-black/5 dark:ring-white/10">
      <Trans>+{count} more</Trans>
    </div>
  )
}

/** A loading tile with the exact shape of a real one. */
export function PlaceholderTile() {
  return <div className="size-full rounded-[0.6em] bg-muted ring-1 ring-black/5 motion-safe:animate-pulse dark:ring-white/10" />
}

/** The stage's dashed band under a tile (Book map marks): an icon and a ghost line. */
export function Band({ children }: { children: ReactNode }) {
  return <div className="nr-band flex h-[1.9em] shrink-0 items-center gap-[0.4em] px-[0.6em] text-[color:var(--nr-ink)]">{children}</div>
}

/** A small dashed ring in the stage colour ("this one gets it"). */
export function RingMark() {
  return <span className="block size-[1.1em] min-h-3 min-w-3 rounded-full border-[1.5px] border-dashed border-[color:var(--nr-ink)] bg-card/80" />
}
