import { useParams } from "@tanstack/react-router"
import { AlertTriangle, Check, Eye, HelpCircle, Loader2, MessageCircle, RefreshCw, SkipForward } from "lucide-react"
import { PageThumb } from "@/components/app/screens/pipeline/canvas/PageThumb"
import { cn } from "@/lib/utils"
import { isAmber, type RailEntry } from "./railModel"
import { STRIP_THUMB_FIT } from "./railSizes"

/** Amber of the neighbour designs: `#f59e0b` disc in light, `#fbbf24` in dark. */
const AMBER_DISC = "bg-[#f59e0b] dark:bg-[#fbbf24] text-white dark:text-black"
const AMBER_RING = "outline outline-[1.5px] outline-offset-0 outline-[#f59e0b] dark:outline-[#fbbf24]"

/** The 16 px disc on the thumbnail's top-right corner: the one place a row's state is marked (§2.2). */
export function RailMark({ entry }: { entry: RailEntry }) {
  const state = entry.state
  if (!state && entry.check)
    return (
      <span
        aria-hidden
        data-rail-check={entry.check}
        className={cn(
          "absolute -top-1.5 -right-1.5 z-10 grid size-4 place-items-center rounded-full ring-2 ring-card",
          entry.check === "look" ? AMBER_DISC : "bg-emerald-600 text-white dark:bg-emerald-400 dark:text-black",
        )}
      >
        {entry.check === "look" ? <Eye className="size-2.5" strokeWidth={2.75} /> : <Check className="size-2.5" strokeWidth={3} />}
      </span>
    )
  if (!state || state === "waiting") return null
  const running = state === "running"
  return (
    <span
      aria-hidden
      className={cn(
        "absolute -top-1.5 -right-1.5 z-10 grid size-4 place-items-center rounded-full ring-2 ring-card",
        "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-50 motion-safe:duration-200",
        running ? "bg-[var(--rail-hex)] text-white" : AMBER_DISC,
      )}
    >
      {running ? (
        <>
          <Loader2 className="size-2.5 motion-safe:animate-spin motion-safe:[animation-duration:.9s] motion-reduce:hidden" />
          <span className="hidden text-[9px] leading-none font-bold motion-reduce:block">…</span>
        </>
      ) : state === "failed" ? (
        <AlertTriangle className="size-2.5" strokeWidth={2.75} />
      ) : state === "skipped" ? (
        <SkipForward className="size-2.5" strokeWidth={2.75} />
      ) : (
        <RefreshCw className="size-2.5" strokeWidth={2.75} />
      )}
    </span>
  )
}

/** The quiz tile in the thumbnail box (Storyboard): its answers, the correct one green. */
function QuizTile({ options, answerIndex }: { options: number; answerIndex: number }) {
  return (
    <span className="relative grid size-full content-center gap-[8%] overflow-hidden rounded-[5px] bg-white px-[10%] ring-1 ring-orange-200 dark:ring-orange-900">
      {Array.from({ length: options }, (_, index) => {
        const correct = index === answerIndex
        return (
          <span key={index} className={cn("flex h-[14%] min-h-1.5 items-center gap-1 rounded-sm px-1", correct ? "bg-emerald-100" : "bg-neutral-100")}>
            <span className={cn("size-1 shrink-0 rounded-full", correct ? "bg-emerald-500" : "bg-neutral-300")} />
            <span className={cn("h-0.5 flex-1 rounded-full", correct ? "bg-emerald-400/70" : "bg-neutral-200")} />
          </span>
        )
      })}
      <span className="absolute top-0.5 left-0.5 grid size-3.5 place-items-center rounded-full bg-orange-500 text-white">
        <HelpCircle className="size-2.5" />
      </span>
    </span>
  )
}

/**
 * Thumbnail box + mark + left-out look. The box size comes from the rail's CSS variables (`--rt-w`, `--rt-h`), so
 * every row of a book has the same box and the text column starts at the same x.
 */
export function RailThumb({ entry, shotWidth, strip, className }: { entry: RailEntry; shotWidth: number; strip?: boolean; className?: string }) {
  const { label = "" } = useParams({ strict: false }) as { label?: string }
  const thumb = entry.thumb
  const waiting = entry.state === "waiting"
  const running = entry.state === "running"
  const amber = isAmber(entry.state)
  return (
    <span
      className={cn(
        "relative block shrink-0 rounded-[6px]",
        strip ? STRIP_THUMB_FIT : "h-[var(--rt-h)] w-[var(--rt-w)]",
        amber && AMBER_RING,
        className,
      )}
    >
      {waiting ? (
        <span className="block size-full rounded-[6px] border border-dashed border-muted-foreground/40 bg-muted/40" />
      ) : entry.quiz ? (
        <QuizTile options={entry.quiz.options} answerIndex={entry.quiz.answerIndex} />
      ) : thumb && "pageId" in thumb ? (
        <PageThumb
          label={label}
          pageId={thumb.pageId}
          sectionIndex={thumb.sectionIndex}
          cacheKey={typeof thumb.cacheKey === "number" ? thumb.cacheKey : null}
          layered={thumb.layered}
          fit="contain"
          viewport="desktop"
          shotWidth={shotWidth}
          className={cn(
            "size-full rounded-[6px] bg-white transition-opacity duration-150 motion-reduce:transition-none",
            entry.leftOut && "border-dashed opacity-55",
            running && "opacity-35",
          )}
        />
      ) : thumb && "icon" in thumb ? (
        <span className="grid size-full place-items-center rounded-[6px] bg-[color-mix(in_oklab,var(--rail-hex)_12%,transparent)]" style={{ color: thumb.hex }}>
          <thumb.icon aria-hidden className="size-[40%]" />
        </span>
      ) : (
        <span className="block size-full rounded-[6px] bg-muted" />
      )}
      <RailMark entry={entry} />
      {!!entry.comments && (
        <span
          aria-hidden
          data-rail-comments=""
          className={cn(
            "absolute -top-1.5 z-10 flex h-4 items-center gap-0.5 rounded-full border border-amber-600 bg-amber-50 px-1 text-[10px] leading-none font-semibold text-amber-800 tabular-nums dark:border-amber-400 dark:bg-amber-950 dark:text-amber-200",
            // Beside the page's state, when it has one.
            entry.state && entry.state !== "waiting" ? "right-3.5" : "-right-1.5",
          )}
        >
          <MessageCircle className="size-2.5" strokeWidth={2.5} />
          {entry.comments}
        </span>
      )}
    </span>
  )
}
