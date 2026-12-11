import { useEffect, type CSSProperties, type ReactNode } from "react"
import { Check, History, NotebookText, RotateCcw } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { useBookRun } from "@/hooks/use-book-run"
import { rememberStageNotice, rememberedStageNotice } from "@/components/app/screens/pipeline/shared/stageMemory"
import type { StageName } from "@adt/types"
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

function FinishedLine({ hex, fact, hint, again, notes }: FinishedLineProps & { hex: string; notes: StepNote[] }) {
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
  look = "card",
  loading = false,
}: {
  label: string
  slug: string
  hex: string
  /** The run's activity when the stage runs as a task (Accessibility check). */
  activity?: RunStageActivity | null
  /** The finished line; without it (the "notice" look) the row renders nothing once the run is done. */
  finished?: FinishedLineProps
  notes?: StepNote[]
  oldVersion?: OldVersion | null
  outcome: Omit<StageOutcomeOptions, "label" | "slug" | "hasOutput" | "always">
  /** Replaces the finished line (setup checks). */
  line?: ReactNode
  /** Results arrive while the run goes (see the results def's `status.streams`). */
  streams?: boolean
  /** "notice": the page-by-page screens' notice row, shown only after a failed run, without AI access, or on an old version (the header shows a run). */
  look?: "card" | "notice"
  /** The step's data is still loading: outcomes read from the output ("stopped", "nothing") wait for it. */
  loading?: boolean
}) {
  const { t } = useLingui()
  const { cancelRun } = useBookRun()
  const own = useOptionalStageActivity(slug as StageName)
  const progress = useRunProgress(slug, activity ?? own)
  const active = !!progress && progress.phase !== "idle"
  const stageOutcome = useStageOutcome({ label, slug, hasOutput: true, always: true, ...outcome, activity: activity === undefined ? undefined : activity })
  const style = { "--run-hex": hex } as CSSProperties
  // Whether the notice row shows (settled, not during a run), for the placeholder the next time this step loads.
  const noticeShown =
    !!stageOutcome.outcome && !(loading && (stageOutcome.outcome.kind === "stopped" || stageOutcome.outcome.kind === "nothing")) ? true : !!oldVersion
  const settledNotice = look === "notice" && !loading && !active ? noticeShown : null
  useEffect(() => {
    if (settledNotice !== null) rememberStageNotice(label, slug, settledNotice)
  }, [settledNotice, label, slug])
  // The page-by-page header shows the run itself (its meter and progress line), so the notice row stays empty.
  if (active && progress && look === "notice") return null
  if (active && progress)
    return <RunMeter label={label} progress={progress} shape="row" onCancel={cancelRun} hint={streams ? t`New results appear below as they finish.` : t`The results below update when it finishes.`} />
  if (stageOutcome.outcome && !(loading && (stageOutcome.outcome.kind === "stopped" || stageOutcome.outcome.kind === "nothing")))
    return (
      <OutcomeNotice
        // The notice row has no Details (results figma round 10): the title and body say what happened.
        outcome={look === "notice" ? { ...stageOutcome.outcome, details: null } : stageOutcome.outcome}
        shape="row"
        hex={hex}
        others={stageOutcome.others}
        // Page-by-page notice row (results figma round 10, RS4 / Notice row): a neutral 48 px card.
        className={look === "notice" ? "h-12 rounded-[10px] border-border bg-background" : undefined}
      />
    )
  if (oldVersion) return <OldVersionRow {...oldVersion} hex={hex} />
  // Still loading, nothing to say yet, but the row was there last time: keep its place (no push when it arrives).
  if (look === "notice" && loading && rememberedStageNotice(label, slug)) return <div aria-hidden className="h-12 rounded-[10px] border bg-background" />
  if (line) return <div style={style}>{line}</div>
  if (look === "notice" || !finished) return null
  return (
    <div style={style}>
      <FinishedLine hex={hex} notes={notes} {...finished} />
    </div>
  )
}
