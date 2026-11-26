import type { ReactNode } from "react"
import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { SELECTED_ITEM } from "./ResultsFrame"

/** The state dot (8 px), only when there is something to say (results design §2.3). */
export type ItemDot = "edited" | "attention" | "missing" | null

export function StateDot({ dot }: { dot: ItemDot }) {
  if (!dot) return null
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-2 shrink-0 rounded-full",
        dot === "edited" && "bg-[color:var(--chrome-hex)]",
        dot === "attention" && "bg-[#d97706] dark:bg-[#fbbf24]",
        dot === "missing" && "border-[1.5px] border-muted-foreground/70",
      )}
    />
  )
}

const SURFACE = "border bg-card transition-[border-color] duration-100 hover:border-foreground/20 motion-reduce:transition-none"
const LEFT_OUT = "border-dashed bg-transparent"
const BAR = "rounded bg-muted-foreground/20 dark:bg-muted-foreground/25 motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]"

/** Page-card geometry: the picture is 62 % of the width tall, the footer 6.3 em. */
export const PAGE_CARD = {
  picture: 0.62,
  footerEm: 6.3,
  heightOf: (width: number, fontSize: number) => Math.round(width * 0.62 + 6.3 * fontSize + 2),
}

export function LeftOutTag() {
  return (
    <span className="rounded-full border border-dashed px-1.5 py-px text-[0.75em] font-medium text-muted-foreground">
      <Trans>Left out of the book</Trans>
    </span>
  )
}

/**
 * A page card: the page thumb `object-contain` on its blurred mat, then a footer with `Page n` + one stat +
 * the dot, and two lines of the stage's text. Fixed size for a given column count, so nothing moves.
 */
export function PageCard({
  src,
  pageNumber,
  stat,
  dot = null,
  text,
  selected = false,
  leftOut = false,
  failed = false,
  skeleton = false,
}: {
  src?: string | null
  pageNumber?: number
  stat?: ReactNode
  dot?: ItemDot
  text?: ReactNode
  selected?: boolean
  leftOut?: boolean
  failed?: boolean
  skeleton?: boolean
}) {
  return (
    <div className={cn("flex size-full flex-col overflow-hidden rounded-xl", SURFACE, leftOut && LEFT_OUT, selected && SELECTED_ITEM, failed && "border-[#d97706] dark:border-[#fbbf24]")}>
      <div className="relative min-h-0 flex-[0_0_auto] overflow-hidden bg-muted" style={{ height: `calc(100% - ${PAGE_CARD.footerEm}em)` }}>
        {!skeleton && src && (
          <>
            <img aria-hidden src={src} alt="" loading="lazy" className="absolute inset-0 size-full scale-110 object-cover opacity-40 blur-md" />
            <img src={src} alt="" loading="lazy" className={cn("absolute inset-0 size-full object-contain p-[6%]", leftOut && "opacity-60")} />
          </>
        )}
        {failed && (
          <span aria-hidden className="absolute top-1.5 right-1.5 grid size-4 place-items-center rounded-full bg-[#b45309] text-[10px] font-bold text-white dark:bg-[#fbbf24] dark:text-[#1b1b20]">
            !
          </span>
        )}
      </div>
      <div className="flex flex-col gap-[0.25em] border-t px-[0.75em] py-[0.55em]" style={{ height: `${PAGE_CARD.footerEm}em` }}>
        {skeleton ? (
          <>
            <span className={cn(BAR, "h-[0.85em] w-[45%]")} />
            <span className={cn(BAR, "h-[0.7em] w-full opacity-70")} />
            <span className={cn(BAR, "h-[0.7em] w-[70%] opacity-70")} />
          </>
        ) : (
          <>
            <span className="flex items-center gap-[0.5em] text-[0.92em] leading-tight">
              <span className="font-semibold text-foreground">{pageNumber != null && <Trans>Page {pageNumber}</Trans>}</span>
              <span className="min-w-0 flex-1 truncate text-[0.88em] text-muted-foreground">{stat}</span>
              <StateDot dot={dot} />
            </span>
            {leftOut ? (
              <LeftOutTag />
            ) : (
              <span className={cn("line-clamp-2 text-[0.85em] leading-snug text-foreground/80")}>{text}</span>
            )}
          </>
        )}
      </div>
    </div>
  )
}

/** Row geometry: 3.7 em; a two-text row 5.1 em. */
export const ROW_EM = 3.7
export const PAIR_EM = 5.1

/** A one-line row: name · one line of text · count · page chip · one icon action. */
export function RowItem({
  lead,
  text,
  meta,
  action,
  dot = null,
  selected = false,
  leftOut = false,
  skeleton = false,
}: {
  lead?: ReactNode
  text?: ReactNode
  meta?: ReactNode
  action?: ReactNode
  dot?: ItemDot
  selected?: boolean
  leftOut?: boolean
  skeleton?: boolean
}) {
  return (
    <div className={cn("flex size-full items-center gap-[0.75em] rounded-[10px] px-[0.85em]", SURFACE, leftOut && LEFT_OUT, selected && SELECTED_ITEM)}>
      {skeleton ? (
        <>
          <span className={cn(BAR, "h-[0.85em] w-[8.5em] shrink-0")} />
          <span className={cn(BAR, "h-[0.75em] w-[60%] opacity-70")} />
          <span className="flex-1" />
          <span className={cn(BAR, "h-[1.3em] w-[3em] rounded-full")} />
        </>
      ) : (
        <>
          <StateDot dot={dot} />
          <span className={cn("max-w-[40%] shrink-0 truncate font-semibold text-foreground", leftOut && "line-through decoration-foreground/60")}>{lead}</span>
          <span className={cn("min-w-0 flex-1 truncate text-muted-foreground", leftOut && "opacity-60")}>{text}</span>
          {meta && <span className="flex shrink-0 items-center gap-[0.5em] text-[0.85em] text-muted-foreground">{meta}</span>}
          {action}
        </>
      )}
    </div>
  )
}

/** A two-text row: where · book text · translation / spoken text (3-line clamp each). */
export function PairRow({
  where,
  left,
  right,
  dot = null,
  meta,
  selected = false,
  leftOut = false,
  skeleton = false,
}: {
  where?: ReactNode
  left?: ReactNode
  right?: ReactNode
  dot?: ItemDot
  meta?: ReactNode
  selected?: boolean
  leftOut?: boolean
  skeleton?: boolean
}) {
  return (
    <div className={cn("grid size-full grid-cols-[4.5em_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-[0.9em] rounded-[10px] px-[0.85em] py-[0.4em]", SURFACE, leftOut && LEFT_OUT, selected && SELECTED_ITEM)}>
      {skeleton ? (
        <>
          <span className={cn(BAR, "h-[0.7em] w-[3.5em]")} />
          <span className={cn(BAR, "h-[0.75em] w-[85%] opacity-70")} />
          <span className={cn(BAR, "h-[0.75em] w-[75%] opacity-70")} />
          <span />
        </>
      ) : (
        <>
          <span className="flex items-center gap-[0.4em] font-mono text-[0.78em] text-muted-foreground">
            <StateDot dot={dot} />
            {where}
          </span>
          <span dir="auto" className="line-clamp-3 text-[0.92em] leading-snug text-muted-foreground">{left}</span>
          <span dir="auto" className={cn("line-clamp-3 text-[0.92em] leading-snug text-foreground", leftOut && "line-through decoration-foreground/60 opacity-60")}>{right}</span>
          <span className="flex shrink-0 items-center gap-[0.4em]">{meta}</span>
        </>
      )}
    </div>
  )
}

/** A media tile (16:9 poster + one line). */
export function MediaTile({ poster, title, meta, selected = false, skeleton = false }: { poster?: ReactNode; title?: ReactNode; meta?: ReactNode; selected?: boolean; skeleton?: boolean }) {
  return (
    <div className={cn("flex size-full flex-col overflow-hidden rounded-xl", SURFACE, selected && SELECTED_ITEM)}>
      <div className="relative aspect-video w-full shrink-0 bg-muted">{!skeleton && poster}</div>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-[0.2em] px-[0.75em]">
        {skeleton ? (
          <span className={cn(BAR, "h-[0.8em] w-[60%]")} />
        ) : (
          <>
            <span className="truncate text-[0.92em] font-semibold text-foreground">{title}</span>
            <span className="truncate text-[0.8em] text-muted-foreground">{meta}</span>
          </>
        )}
      </div>
    </div>
  )
}
