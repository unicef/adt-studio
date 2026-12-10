import { cn } from "@/lib/utils"
import { rectOf } from "@/components/app/screens/pipeline/steps/shared/page-inspector/pageRect"
import type { PageSize } from "@/components/app/screens/pipeline/steps/shared/page-inspector/types"
import type { PageCheck } from "../usePageCheck"

export type BoxTone = "kept" | "look" | "back" | "out" | "right"

export interface PageBoxMark {
  id: string
  number: number
  tone: BoxTone
  rect: { left: number; top: number; width: number; height: number }
}

const BORDER: Record<BoxTone, string> = {
  kept: "border-2 border-solid border-[var(--chrome-hex)]",
  look: "border-2 border-dashed border-[#f59e0b] shadow-[0_0_0_4px_rgba(245,158,11,0.22)] dark:border-[#fbbf24]",
  back: "border-2 border-solid border-emerald-500",
  out: "border-[1.5px] border-dashed border-zinc-500/80",
  right: "border-2 border-dashed border-zinc-500 bg-zinc-500/10",
}
const TAG: Record<BoxTone, string> = {
  kept: "bg-[var(--chrome-hex)] text-white",
  look: "bg-[#f59e0b] text-white dark:bg-[#fbbf24] dark:text-black",
  back: "bg-emerald-600 text-white",
  out: "bg-zinc-500 text-white",
  right: "bg-zinc-600 text-white",
}

/** The boxes of a page check, as marks (kept, to check, decided; looks-right ones only when `showIds` has them). */
export function boxesOf(check: PageCheck, size: PageSize | null, showIds: ReadonlySet<string>): PageBoxMark[] {
  if (!size) return []
  const out: PageBoxMark[] = []
  const push = (id: string, number: number, bounds: Parameters<typeof rectOf>[0]["bounds"], tone: BoxTone) => {
    const rect = rectOf({ imageId: id, number, bounds }, size)
    if (rect) out.push({ id, number, tone, rect })
  }
  for (const entry of check.kept) push(entry.imageId, entry.number, entry.bounds, "kept")
  for (const entry of check.toCheck) push(entry.item.imageId, entry.item.number, entry.item.bounds, entry.decision === "back" ? "back" : entry.decision === "kept" ? "out" : "look")
  for (const other of check.others) if (showIds.has(other.entry.imageId)) push(other.entry.imageId, other.entry.number, other.entry.bounds, "right")
  // Small boxes last so they sit on top of page-sized fills.
  return out.sort((a, b) => b.rect.width * b.rect.height - a.rect.width * a.rect.height)
}

/** Drawn inside `PagePreview`'s overlay (the page frame): percentages of the page. */
export function PageBoxes({ boxes, activeId, onPick, onHover }: { boxes: readonly PageBoxMark[]; activeId: string | null; onPick?: (id: string) => void; onHover?: (id: string | null) => void }) {
  return (
    <span className="pointer-events-none absolute inset-0" data-page-boxes>
      {boxes.map((box) => {
        const active = box.id === activeId
        const small = box.rect.width < 8 || box.rect.height < 6
        return (
          <span
            key={box.id}
            data-page-box={box.tone}
            onClick={onPick ? () => onPick(box.id) : undefined}
            onMouseEnter={onHover ? () => onHover(box.id) : undefined}
            onMouseLeave={onHover ? () => onHover(null) : undefined}
            className={cn(
              "absolute rounded-[3px] transition-[box-shadow,opacity] duration-150 motion-reduce:transition-none",
              BORDER[box.tone],
              onPick && "pointer-events-auto cursor-pointer",
              active && "ring-2 ring-offset-1 ring-offset-transparent ring-foreground/60",
            )}
            style={{ left: `${box.rect.left}%`, top: `${box.rect.top}%`, width: `${box.rect.width}%`, height: `${box.rect.height}%` }}
          >
            <span
              className={cn(
                "absolute flex h-4 items-center rounded-[3px] px-1 font-mono text-[10px] leading-none font-bold whitespace-nowrap tabular-nums shadow-sm",
                small ? "-top-5 left-0" : "top-0 left-0 rounded-tl-none rounded-br-[4px]",
                TAG[box.tone],
              )}
            >
              {box.number}
            </span>
          </span>
        )
      })}
    </span>
  )
}
