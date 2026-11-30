/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import { useState, type ReactNode } from "react"
import { Check, Images } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import type { PagesProps } from "../LabContext"
import { useReturnFocus } from "../../shared/useReturnFocus"
import { LookHint, lookKeys, Stage, Strip } from "./Looker"
import { FromTo, presetOf, rangeWords, SplitRow, Summary, tryRange, useClearOfBar, useRange, type Range } from "./model"

/**
 * B · From–To line, pages in a viewer: the choice is two typed fields with two quick picks beside
 * them (All pages, A few to try first). "Look at the pages" opens the PDF viewer (it takes over
 * See pages): the page on view large with Start here / End here, every page down the side with the
 * range shaded and its two ends to drag. Done or Esc closes it and focus goes back to the button.
 */
export function SheetPicker({ rec, pageCount }: PagesProps) {
  const r = useRange(pageCount)
  useClearOfBar()
  const preset = presetOf(r, rec)
  const [a, b] = tryRange(rec, r.total)
  const [open, setOpen] = useState(false)
  return (
    <div className="lc-surface flex flex-col gap-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <Summary r={r} />
        {!r.split && (
          <button type="button" onClick={() => setOpen(true)} className="inline-flex h-10 shrink-0 items-center gap-2 rounded-full bg-[var(--lc-bubble)] px-4 text-[13.5px] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.08)] ring-1 ring-foreground/15 transition-[background-color,color,transform] duration-150 hover:bg-brand-50 hover:text-brand-800 hover:ring-brand-400 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none">
            <Images aria-hidden className="size-4 text-brand-700" />
            Look at the pages
          </button>
        )}
      </div>
      {!r.split && (
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3 rounded-2xl bg-muted/40 p-3">
          <FromTo r={r} />
          <div role="group" aria-label="Quick picks" className="flex flex-wrap gap-2 pb-0.5">
            <Quick on={preset === "all"} onClick={() => r.setScope("whole")}>
              All {r.total} pages
            </Quick>
            <Quick on={preset === "try"} onClick={() => r.set(a, b)} sub="a quick, cheap first look">
              {a === b ? `Try page ${a}` : `Try pages ${a}–${b}`}
            </Quick>
          </div>
        </div>
      )}
      <SplitRow r={r} />
      {!r.split && <Viewer r={r} open={open} onClose={() => setOpen(false)} />}
    </div>
  )
}

function Quick({ on, onClick, children, sub }: { on: boolean; onClick: () => void; children: ReactNode; sub?: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      title={sub}
      className={cn(
        "inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold tabular-nums ring-1 transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none",
        on ? "bg-[var(--lc-accent-soft)] text-[var(--lc-accent-text)] ring-brand-300" : "bg-[var(--lc-bubble)] text-foreground ring-foreground/15 hover:bg-brand-50 hover:ring-brand-400",
      )}
    >
      {on && <Check aria-hidden className="size-3.5 stroke-[3]" />}
      {children}
    </button>
  )
}

/** The pages, like a PDF viewer, with the range on them. */
function Viewer({ r, open, onClose }: { r: Range; open: boolean; onClose: () => void }) {
  const [page, setPage] = useState(r.start)
  const [was, setWas] = useState(open)
  // Each opening starts on the first page of the range.
  if (open !== was) {
    setWas(open)
    if (open) setPage(r.start)
  }
  const go = (n: number) => setPage(Math.max(1, Math.min(r.total, n)))
  const returnFocus = useReturnFocus(open)
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        onCloseAutoFocus={returnFocus}
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          ;(e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>("[aria-current=true]")?.focus({ preventScroll: true })
        }}
        onKeyDown={(e) => lookKeys(e, r, page, go)}
        overlayClassName="bg-black/45 backdrop-blur-[6px] data-[state=open]:duration-200 data-[state=closed]:duration-150"
        className="lc-root gd-sheet flex h-[min(90vh,860px)] max-w-[min(94vw,1120px)] flex-col gap-0 overflow-hidden rounded-[22px] p-0"
      >
        <div className="flex shrink-0 items-center gap-4 border-b border-border px-5 py-3 pr-16">
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-[15px] font-semibold">Choose the pages to convert</DialogTitle>
            <DialogDescription aria-live="polite" className="text-[12.5px] tabular-nums text-muted-foreground">
              {rangeWords(r)}
              {!r.whole && ` · ${r.count} of ${r.total} pages`}
            </DialogDescription>
          </div>
          <button type="button" onClick={onClose} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-brand-600 px-4 text-[13px] font-semibold text-white transition-[background-color,transform] hover:bg-brand-700 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
            Done
          </button>
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
            <Stage r={r} page={page} go={go} res={900} className="min-h-0 flex-1" />
            <LookHint className="px-1" />
          </div>
          <Strip r={r} page={page} go={go} vertical className="w-[132px] shrink-0 rounded-none border-l border-border bg-card" />
        </div>
      </DialogContent>
    </Dialog>
  )
}
