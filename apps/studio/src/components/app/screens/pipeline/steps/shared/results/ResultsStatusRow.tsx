import type { CSSProperties, ReactNode } from "react"
import { ArrowRight, Check, History, NotebookText, RotateCcw } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { useBookRun } from "@/hooks/use-book-run"
import type { StageName } from "@adt/types"
import { useNextStep } from "@/components/app/screens/pipeline/shared/useNextStep"
import { useOptionalStageActivity, type RunStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { RunMeter } from "@/components/app/screens/pipeline/runs/view/RunMeter"
import { useRunProgress } from "@/components/app/screens/pipeline/runs/view/useRunProgress"
import { OutcomeNotice } from "@/components/app/screens/pipeline/outcome/OutcomeNotice"
import { useStageOutcome, type StageOutcomeOptions } from "@/components/app/screens/pipeline/outcome/useStageOutcome"
import { NoteRow, type StepNote } from "../notes/NoteRow"

const ROW = "@container/status flex h-[52px] min-w-0 items-center gap-3 rounded-xl border bg-card px-3.5"
const QUIET =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
const PRIMARY =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-[12.5px] font-semibold text-white transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none"

/** Notes (scanned pages, spreads, …) open in a popover from the status row; nothing is inserted above the list. */
function NotesButton({ notes, hex }: { notes: StepNote[]; hex: string }) {
  if (notes.length === 0) return null
  const attention = notes.some((note) => note.attention)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={cn(QUIET, "relative data-[state=open]:bg-muted data-[state=open]:text-foreground")}>
          <NotebookText aria-hidden className="size-3.5" />
          <Trans>Notes {notes.length}</Trans>
          {attention && <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-[#d97706] dark:bg-[#fbbf24]" />}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="max-h-[50vh] w-[min(520px,calc(100vw-32px))] divide-y overflow-y-auto p-0">
        {notes.map((note) => (
          <NoteRow key={note.id} note={note} hex={hex} />
        ))}
      </PopoverContent>
    </Popover>
  )
}

export interface FinishedLineProps {
  /** The result fact, bold, never truncates ("11 pictures described"). */
  fact: ReactNode
  /** What to check; truncates, hidden under 620 px of row width. */
  hint?: ReactNode
  /** The stage's run-again verb. */
  again?: { label: ReactNode; run: () => void; disabled?: boolean }
}

function FinishedLine({ label, slug, hex, fact, hint, again, notes }: FinishedLineProps & { label: string; slug: string; hex: string; notes: StepNote[] }) {
  const next = useNextStep(label, slug)
  return (
    <div role="status" className={ROW}>
      <Check aria-hidden className="size-4 shrink-0 text-[color:var(--chrome-hex)]" strokeWidth={2.8} />
      <span className="shrink-0 text-[13px] font-semibold whitespace-nowrap text-foreground">{fact}</span>
      {hint && <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground @max-[620px]/status:hidden">{hint}</span>}
      <span className={cn("flex-1", hint && "hidden @max-[620px]/status:block")} />
      <NotesButton notes={notes} hex={hex} />
      {again && (
        <button type="button" onClick={again.run} disabled={again.disabled} className={cn(QUIET, "disabled:pointer-events-none disabled:opacity-50")}>
          <RotateCcw aria-hidden className="size-3.5" />
          {again.label}
        </button>
      )}
      {next ? (
        <button type="button" onClick={next.open} className={PRIMARY} style={{ background: next.hex }}>
          <Trans>Next: {next.name}</Trans>
          <ArrowRight aria-hidden className="size-3.5" />
        </button>
      ) : null}
    </div>
  )
}

/** Looking at an old version: nothing can be edited until it is restored or the latest is back. */
export interface OldVersion {
  version: number
  onLatest: () => void
  onRestore: () => void
}

function OldVersionRow({ version, onLatest, onRestore, hex }: OldVersion & { hex: string }) {
  return (
    <div role="status" className={ROW}>
      <History aria-hidden className="size-4 shrink-0 text-[#b45309] dark:text-[#fbbf24]" />
      <span className="shrink-0 text-[13px] font-semibold text-foreground">
        <Trans>You are looking at version {version}</Trans>
      </span>
      <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground @max-[620px]/status:hidden">
        <Trans>Nothing here can be edited.</Trans>
      </span>
      <button type="button" onClick={onLatest} className={QUIET}>
        <Trans>Back to the latest</Trans>
      </button>
      <button type="button" onClick={onRestore} className={PRIMARY} style={{ background: hex }}>
        <Trans>Restore this version</Trans>
      </button>
    </div>
  )
}

/**
 * The status row (52 px, results design §2.1): the first that applies of the running meter, the run's
 * outcome (failed / empty area), an old version, then the finished line. Always present, never dismissible.
 */
export function ResultsStatusRow({
  label,
  slug,
  hex,
  activity,
  finished,
  notes = [],
  oldVersion,
  outcome,
  line,
  streams = false,
}: {
  label: string
  slug: string
  hex: string
  /** The run's activity when the stage runs as a task (Accessibility check). */
  activity?: RunStageActivity | null
  finished: FinishedLineProps
  notes?: StepNote[]
  oldVersion?: OldVersion | null
  outcome: Omit<StageOutcomeOptions, "label" | "slug" | "hasOutput" | "always">
  /** Replaces the finished line (setup checks). */
  line?: ReactNode
  /** Results arrive while the run goes (see the results def's `status.streams`). */
  streams?: boolean
}) {
  const { t } = useLingui()
  const { cancelRun } = useBookRun()
  const own = useOptionalStageActivity(slug as StageName)
  const progress = useRunProgress(slug, activity ?? own)
  const active = !!progress && progress.phase !== "idle"
  const stageOutcome = useStageOutcome({ label, slug, hasOutput: true, always: true, ...outcome, activity: activity === undefined ? undefined : activity })
  const style = { "--run-hex": hex } as CSSProperties
  if (active && progress)
    return <RunMeter label={label} progress={progress} shape="row" onCancel={cancelRun} hint={streams ? t`New results appear below as they finish.` : t`The results below update when it finishes.`} />
  if (stageOutcome.outcome) return <OutcomeNotice outcome={stageOutcome.outcome} shape="row" hex={hex} others={stageOutcome.others} />
  if (oldVersion) return <OldVersionRow {...oldVersion} hex={hex} />
  if (line) return <div style={style}>{line}</div>
  return (
    <div style={style}>
      <FinishedLine label={label} slug={slug} hex={hex} notes={notes} {...finished} />
    </div>
  )
}
