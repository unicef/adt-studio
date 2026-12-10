import { useState, type CSSProperties, type ReactNode } from "react"
import { Trans } from "@lingui/react/macro"
import { ArrowRight, Check, CircleHelp, Eye, StickyNote } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import type { NextStep } from "@/components/app/screens/pipeline/shared/useNextStep"
import type { NextStepConfirm } from "@/components/app/screens/pipeline/chrome/NextStepCard"
import { NoteRow, type StepNote } from "../notes/NoteRow"
import { ToCheckChip, type ToCheck } from "./ToCheckChip"

export type { ToCheck }

/** The run row (`RunMeter` / `RunFinishedRow`) takes this slot while a run goes on: both are 52 px, so nothing moves when it ends. */
export const STATUS_LINE_HEIGHT = "h-[52px]"

/** The next stage's colour on its button (the `stage` variant reads `--chrome-hex`). */
function nextTone(next: NextStep): CSSProperties {
  return { "--chrome-hex": next.hex } as CSSProperties
}

function NotesButton({ notes, hex }: { notes: StepNote[]; hex: string }) {
  if (notes.length === 0) return null
  const attention = notes.some((note) => note.attention)
  const ordered = [...notes.filter((note) => note.attention), ...notes.filter((note) => !note.attention)]
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="compact"
          className="text-muted-foreground hover:bg-muted hover:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground"
          data-notes-button=""
        >
          <span className="relative">
            <StickyNote aria-hidden />
            {attention && <span aria-hidden className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full" style={{ background: hex }} />}
          </span>
          <span>
            <Trans>Notes ({notes.length})</Trans>
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="max-h-[min(70vh,560px)] w-[420px] overflow-y-auto p-0">
        <div className="divide-y">
          {ordered.map((note) => (
            <NoteRow key={note.id} note={note} hex={hex} />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function NextButton({ next, confirm }: { next: NextStep; confirm: NextStepConfirm | null }) {
  const [asking, setAsking] = useState(false)
  const button = (
    <Button variant="stage" size="compact" onClick={confirm ? undefined : next.open} style={nextTone(next)} data-next-stage="">
      <Trans>Next: {next.name}</Trans>
      <ArrowRight aria-hidden />
    </Button>
  )
  if (!confirm) return button
  return (
    <Popover open={asking} onOpenChange={setAsking}>
      <PopoverTrigger asChild>{button}</PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-[340px] p-4">
        <p className="text-[13px] font-semibold">{confirm.title}</p>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">{confirm.body}</p>
        <div className="mt-3 flex items-center justify-end gap-2">
          <Button
            variant="ghost"
            size="compact"
            className="text-muted-foreground"
            onClick={() => {
              setAsking(false)
              next.open()
            }}
          >
            <Trans>Continue anyway</Trans>
          </Button>
          <Button
            variant="stage"
            size="compact"
            style={nextTone(next)}
            onClick={() => {
              setAsking(false)
              confirm.onReview()
            }}
          >
            {confirm.reviewLabel}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** The `?` after the result (Sectioning): one sentence on what the stage does, in a popover. */
export function HelpButton({ help }: { help: StatusHelp }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-xs" className="shrink-0 text-muted-foreground hover:bg-muted hover:text-foreground data-[state=open]:bg-muted" aria-label={help.label} title={help.label} data-status-help="">
          <CircleHelp aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={6} className="w-[340px] p-4 text-[12.5px] leading-relaxed text-muted-foreground">
        {help.body}
      </PopoverContent>
    </Popover>
  )
}

export interface StatusHelp {
  /** The button's name ("What does Sectioning do?"). */
  label: string
  body: ReactNode
}

/**
 * Old grid+ status line (52 px, one line, under the header): the result in words, a "n to check" chip that
 * filters the grid, the notes in a popover, and the next stage at the right end. Replaces the Next card, the
 * left-out pictures banner and the notes strip.
 */
export function OldGridStatusLine({
  result,
  toCheck,
  notes,
  hex,
  next,
  confirm = null,
  extra,
  help,
}: {
  result: ReactNode
  toCheck: ToCheck | null
  notes: StepNote[]
  hex: string
  next: NextStep | null
  confirm?: NextStepConfirm | null
  /** Shown after the chip (Extract: "Ask AI for a second look" while the to-check pages are shown). */
  extra?: ReactNode
  /** A `?` right after the result that explains it (Sectioning); none by default (Extract). */
  help?: StatusHelp
}) {
  const fine = !toCheck || toCheck.count === 0
  return (
    <div data-oldgrid-status className={cn("flex shrink-0 items-center gap-2 rounded-xl border bg-card pr-1.5 pl-3.5", STATUS_LINE_HEIGHT)}>
      <span key={fine ? "fine" : "look"} className="grid shrink-0 place-items-center motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-75 motion-safe:duration-200 motion-safe:ease-out">
        {fine ? (
          <Check aria-hidden className="size-4" style={{ color: hex }} strokeWidth={2.6} />
        ) : (
          <Eye aria-hidden className="size-4 text-[#b45309] dark:text-[#fbbf24]" strokeWidth={2.4} />
        )}
      </span>
      <p className="min-w-0 truncate text-[13px] font-semibold text-foreground">{result}</p>
      {help && <HelpButton help={help} />}
      {toCheck && toCheck.count > 0 && <ToCheckChip toCheck={toCheck} />}
      {extra}
      <span className="flex-1" />
      <NotesButton notes={notes} hex={hex} />
      {next && <NextButton next={next} confirm={confirm} />}
    </div>
  )
}
