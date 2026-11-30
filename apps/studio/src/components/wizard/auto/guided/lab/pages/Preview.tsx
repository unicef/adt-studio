/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import type { ReactNode } from "react"
import { ArrowLeftToLine, ArrowRightToLine, EyeOff, Undo2 } from "lucide-react"
import { cn } from "@/lib/utils"
import type { Range, Skips, usePick } from "./model"
import { Thumb } from "./model"

/** Where a page stands: converted, left out, or outside the range. */
export function Status({ page, r, skips }: { page: number; r: Range; skips: Skips }) {
  const inside = page >= r.start && page <= r.end
  const left = skips.has(page)
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-semibold", left ? "bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300" : inside ? "bg-[var(--lc-accent-soft)] text-[var(--lc-accent-text)]" : "bg-[var(--lc-stage)] text-muted-foreground")}>
      <span className="size-1.5 rounded-full bg-current" />
      {left ? "Left out" : inside ? "Converted" : "Not converted"}
    </span>
  )
}

export function ActionButton({ onClick, disabled, children, title }: { onClick: () => void; disabled?: boolean; children: ReactNode; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--lc-bubble)] px-3 text-[12.5px] font-semibold text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.08)] ring-1 ring-foreground/15 transition-[background-color,color,transform] duration-150 hover:bg-brand-50 hover:text-brand-800 hover:ring-brand-400 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:pointer-events-none disabled:opacity-45"
    >
      {children}
    </button>
  )
}

/** The three things to do with the page on view. */
export function PageActions({ page, r, skips, pick, className, compact = false }: { page: number; r: Range; skips: Skips; pick: ReturnType<typeof usePick>; className?: string; /** Words only, one row (a narrow column). */ compact?: boolean }) {
  const inside = page >= r.start && page <= r.end
  const left = skips.has(page)
  return (
    <div className={cn("flex gap-1.5", compact ? "flex-nowrap [&>button]:flex-1 [&>button]:px-2" : "flex-wrap", className)}>
      <ActionButton
        onClick={() => {
          pick.cancel()
          r.set(page, Math.max(page, r.end))
        }}
        disabled={page === r.start}
        title="[ key"
      >
        {!compact && <ArrowRightToLine className="size-3.5" />}
        Start here
      </ActionButton>
      <ActionButton
        onClick={() => {
          pick.cancel()
          r.set(Math.min(page, r.start), page)
        }}
        disabled={page === r.end}
        title="] key"
      >
        {!compact && <ArrowLeftToLine className="size-3.5" />}
        End here
      </ActionButton>
      <ActionButton onClick={() => skips.toggle(page)} disabled={!inside || r.start === r.end} title="X key">
        {!compact && (left ? <Undo2 className="size-3.5" /> : <EyeOff className="size-3.5" />)}
        {left ? "Put back" : "Leave out"}
      </ActionButton>
    </div>
  )
}

/** The page under the pointer or in focus, large: See pages, inside the picker. */
export function Preview({ file, page, r, skips, pick, className }: { file: File | null; page: number; r: Range; skips: Skips; pick: ReturnType<typeof usePick>; className?: string }) {
  return (
    <div className={cn("flex shrink-0 flex-col gap-2", className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-semibold tabular-nums">Page {page}</span>
        <Status page={page} r={r} skips={skips} />
      </div>
      <div className="grid min-h-0 flex-1 place-items-center overflow-hidden rounded-[14px] bg-[var(--lc-stage)] p-3">
        <span className={cn("grid max-h-full place-items-center overflow-hidden rounded-[3px] bg-white shadow-[0_18px_40px_-20px_rgba(15,23,42,0.55)] ring-1 ring-black/5", skips.has(page) && "opacity-50")}>
          <Thumb key={page} file={file} page={page} width={300} className="max-h-[clamp(110px,calc(100vh-700px),460px)] animate-in fade-in duration-150 motion-reduce:animate-none" />
        </span>
      </div>
      <PageActions page={page} r={r} skips={skips} pick={pick} compact />
    </div>
  )
}
