import { useId, useRef, useState, type ReactNode } from "react"
import { ChevronDown, ChevronRight, LoaderCircle } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { StageName } from "@adt/types"
import { useSourceGeneration } from "@/components/pipeline/components/use-source-generation"
import { Button } from "@/components/ui/button"
import { useBookRun } from "@/hooks/use-book-run"
import { cn } from "@/lib/utils"
import { useAnnounce } from "./announce"
import { ACTION, FILLED } from "./marks"
import { NeedShell, SettledTitle } from "./NeedYou"

export interface StepLineCopy {
  /** "The book changed after these words were found". */
  title: string
  /** What the two buttons do. */
  note: string
  /** "Find words again". */
  again: string
  /** "Finding words again…" and what stays on the screen meanwhile. */
  running: string
  runningNote: string
}

/** Asked under the line before the run, for a step whose run needs an answer first. */
export interface StepLineQuestion {
  title: string
  body: string
  confirm: string
  /** The run itself knows whether to ask (Contents: only when it would replace the person's list); asked here instead of in its dialog. */
  fromRun?: boolean
}

interface StepLineProps {
  label: string
  stage: StageName
  running: boolean
  /** The last run failed or stopped: no "Nothing left to check". */
  unfinished: boolean
  copy: StepLineCopy
  question?: StepLineQuestion | null
}

/**
 * Under the page, for the steps made in one go (Glossary, Quizzes, Contents). The server only knows that the whole
 * step is older than the book, so there is one line, not a list: make it again, or keep it as it is (develop's
 * "Generated before your latest edits").
 */
export function StepLine({ label, stage, running, unfinished, copy, question }: StepLineProps) {
  const { t } = useLingui()
  const { sourceUpdateStages = [], isStatusLoading } = useBookRun()
  const stale = sourceUpdateStages.includes(stage)
  const title = isStatusLoading ? null : running ? copy.running : stale ? copy.title : unfinished ? null : t`Nothing left to check`
  // What the line says when the screen opens is read with the page; after that, its changes are said.
  const first = useRef(title)
  useAnnounce(title === first.current ? null : title)
  if (title !== first.current) first.current = null
  if (title === null) return null
  if (running) return <Line title={title} body={<Note>{copy.runningNote}</Note>} busy />
  if (stale) return <StaleLine key={`${label}:${stage}`} label={label} stage={stage} copy={copy} question={question ?? null} />
  return (
    <NeedShell>
      <SettledTitle>{title}</SettledTitle>
    </NeedShell>
  )
}

const LINE_BUTTON = "h-[34px] shrink-0 rounded-lg px-3 text-[13.5px] font-semibold"

function StaleLine({ label, stage, copy, question }: { label: string; stage: StageName; copy: StepLineCopy; question: StepLineQuestion | null }) {
  const { t } = useLingui()
  const { isRunning } = useBookRun()
  const { runKeep, keepDisabled, isPending, error, rerun, rerunDisabled, confirmation, hasProvider, hasUnsavedChanges } = useSourceGeneration(label, stage, false)
  const [confirming, setConfirming] = useState(false)
  const againButton = useRef<HTMLButtonElement>(null)
  const consent = question?.fromRun ? confirmation.consent : null
  const asking = question !== null && (question.fromRun ? consent !== null : confirming)
  const cancel = () => {
    if (consent) consent.cancel()
    setConfirming(false)
    // The button is off while the question is open.
    requestAnimationFrame(() => againButton.current?.focus())
  }
  useAnnounce(error ? error.message : null, "assertive")
  const note = isPending
    ? t`Applying changes…`
    : isRunning
      ? t`A run is going. You can answer this when it finishes.`
      : hasUnsavedChanges
        ? t`Save or discard your changes before re-running.`
        : !hasProvider
          ? t`Configure an AI provider in Settings to re-run this stage.`
          : copy.note
  return (
    <>
      <Line
        title={copy.title}
        open={asking || undefined}
        actions={
          <>
            <Button ref={againButton} size="sm" variant="outline" className={LINE_BUTTON} disabled={rerunDisabled || asking} onClick={() => (question && !question.fromRun ? setConfirming(true) : rerun())}>
              {copy.again}
            </Button>
            <Button size="sm" variant="ghost" className={LINE_BUTTON} disabled={keepDisabled || asking} onClick={runKeep}>
              <Trans>Keep as is</Trans>
            </Button>
          </>
        }
        body={
          <>
            {asking ? (
              <div
                role="group"
                aria-label={question.title}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") return
                  event.stopPropagation()
                  cancel()
                }}
                className="flex flex-col gap-1 rounded-xl bg-muted p-3.5 text-[13.5px]"
              >
                <p className="font-semibold text-foreground">{question.title}</p>
                <p className="text-foreground">{question.body}</p>
                <div className="flex items-center gap-2 pt-1.5">
                  <button
                    type="button"
                    autoFocus
                    className={FILLED}
                    disabled={consent === null && rerunDisabled}
                    onClick={() => {
                      if (consent) return consent.accept()
                      setConfirming(false)
                      rerun()
                    }}
                  >
                    {question.confirm}
                  </button>
                  <button type="button" className={cn(ACTION, "px-2 font-medium text-foreground")} onClick={cancel}>
                    <Trans>Cancel</Trans>
                  </button>
                </div>
              </div>
            ) : (
              <Note>{note}</Note>
            )}
            {confirmation.notice && <div className="pl-[22px]">{confirmation.notice}</div>}
            {error && <p className="pt-1 pl-[22px] text-[13px] text-destructive">{error.message}</p>}
          </>
        }
      />
      {!question?.fromRun && confirmation.dialog}
    </>
  )
}

function Note({ children }: { children: ReactNode }) {
  return <p className="pb-1.5 pl-[22px] text-[13px] leading-[19px] text-muted-foreground">{children}</p>
}

/** The title that folds its note, with the actions beside it. */
function Line({ title, actions, body, busy = false, open: forced }: { title: string; actions?: ReactNode; body: ReactNode; busy?: boolean; open?: boolean }) {
  const bodyId = useId()
  const [folded, setFolded] = useState(false)
  const open = forced ?? !folded
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <NeedShell>
      <div className="flex min-h-[52px] shrink-0 items-center gap-1.5">
        <button
          type="button"
          data-need-title=""
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setFolded(open)}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Chevron aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="line-clamp-3 text-[15px] leading-5 font-semibold text-foreground">{title}</span>
          {busy && !open && <LoaderCircle aria-hidden className="size-3.5 shrink-0 text-muted-foreground motion-safe:animate-spin" />}
        </button>
        {actions}
      </div>
      <div id={bodyId} hidden={!open}>
        {body}
      </div>
    </NeedShell>
  )
}
