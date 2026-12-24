import { memo, useLayoutEffect, useRef, useState } from "react"
import { Check, ChevronRight, History, PenLine, X } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { SELECTED } from "../../shared/bookpage/marks"
import { DraftField } from "../../shared/list/DraftField"
import type { QuizRowContext } from "../QuizRowItem"
import type { QuizRow } from "../quizRows"

export const ANSWERS = "grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2"
const CARD_BUTTON =
  "h-[30px] rounded-lg px-2.5 text-[13.5px] font-medium text-foreground transition-colors hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-45"

/** Written feedback often starts with its own ✅ / ❌: the card already shows a tick or a cross beside it. */
export function withoutMarkEmoji(text: string): string {
  return text.replace(/^\s*(?:\u2705|\u274C|\u2714|\u2716|\u2713|\u2717)[\uFE0E\uFE0F]?\s*/u, "")
}

const MARKER = "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-[1.5px]"
const MARKER_ON = "border-[5px] border-[color:var(--step-ink)] bg-white"
const MARKER_OFF = "border-muted-foreground/50 bg-card"

/** The fields Cancel puts back. */
type Snapshot = Pick<QuizRow, "question" | "options" | "answerIndex">

/** One answer (Kit "Quiz / Answer"): the circle, the answer and what the reader reads when they pick it. */
function Answer({
  quiz,
  index,
  ctx,
  editing,
}: {
  quiz: QuizRow
  index: number
  ctx: QuizRowContext
  editing: boolean
}) {
  const { t } = useLingui()
  const option = quiz.options[index]
  const correct = index === quiz.answerIndex
  const FeedbackIcon = correct ? Check : X
  return (
    <li
      className={cn(
        "flex min-w-0 flex-col gap-1.5 rounded-xl border bg-card p-2.5 text-[14px] leading-[19px]",
        correct && "border-[color:var(--step-ink)] ring-[0.5px] ring-[color:var(--step-ink)]",
      )}
    >
      <div className="flex items-start gap-2">
        {editing ? (
          <button
            type="button"
            role="radio"
            aria-checked={correct}
            aria-label={t`Correct answer: ${option.text}`}
            disabled={ctx.locked}
            onClick={() => ctx.onQuiz(quiz.quizId, { answerIndex: index })}
            className={cn(MARKER, correct ? MARKER_ON : MARKER_OFF, "hover:border-[color:var(--chrome-hex)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default")}
          />
        ) : (
          <span className={cn(MARKER, correct ? MARKER_ON : MARKER_OFF)}>
            {correct && (
              <span className="sr-only">
                <Trans>Correct answer</Trans>
              </span>
            )}
          </span>
        )}
        {editing ? (
          <DraftField value={option.text} disabled={ctx.locked} ariaLabel={t`Answer ${index + 1}`} onCommit={(text) => ctx.onOption(quiz.quizId, index, { text })} />
        ) : (
          <span className="min-w-0 font-semibold break-words text-foreground">{option.text}</span>
        )}
      </div>
      {editing ? (
        <DraftField
          multiline
          value={option.explanation}
          disabled={ctx.locked}
          ariaLabel={t`What the reader reads after picking answer ${index + 1}`}
          onCommit={(explanation) => ctx.onOption(quiz.quizId, index, { explanation })}
        />
      ) : (
        option.explanation && (
          <p className="flex gap-2 text-[13.5px] leading-[18.5px] text-muted-foreground">
            <FeedbackIcon aria-hidden className={cn("mx-px mt-0.5 size-3.5 shrink-0", correct ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400")} />
            <span className="sr-only">{correct ? t`Right:` : t`Wrong:`}</span>
            <span>{withoutMarkEmoji(option.explanation)}</span>
          </p>
        )
      )}
      {editing && (
        <span className={cn("text-[13px]", correct ? "font-semibold text-[color:var(--step-ink)]" : "text-muted-foreground")}>
          {correct ? <Trans>Correct answer</Trans> : <Trans>Click the circle to make this the correct one</Trans>}
        </span>
      )}
    </li>
  )
}

/** Edited (in this session or in the saved quiz), or from before quizzes said who wrote them: both are kept when quizzes are written again. */
function QuizMark({ quiz, edited }: { quiz: QuizRow; edited: boolean }) {
  if (!edited && quiz.source === "ai") return null
  const Icon = edited ? PenLine : History
  return (
    <span className="ml-1 inline-flex min-w-0 items-center gap-1.5 text-[13.5px] text-muted-foreground">
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">{edited ? <Trans>Edited by you</Trans> : <Trans>From an older version, kept</Trans>}</span>
    </span>
  )
}

/**
 * One quiz: its question and answers side by side, the correct one marked. The one being read has the step's pale
 * background, and its page shows beside the list. Edit turns the same card into fields (Cancel puts the card back as
 * it was when Edit was pressed); Remove leaves a row with Undo.
 */
export const QuizCard = memo(function QuizCard({
  quiz,
  position,
  ctx,
  active,
  justRestored = false,
  onPick,
}: {
  quiz: QuizRow
  position: number
  ctx: QuizRowContext
  active: boolean
  /** Undo put it back: the keyboard goes to it. */
  justRestored?: boolean
  /** The person clicked in it or moved the keyboard to it. */
  onPick: (key: string) => void
}) {
  const { t } = useLingui()
  const [editing, setEditing] = useState(false)
  const [why, setWhy] = useState(false)
  const snapshot = useRef<Snapshot | null>(null)
  const root = useRef<HTMLElement>(null)
  // Edit and Done take their own button away: the keyboard goes to the question, and back to Edit.
  const wasEditing = useRef(editing)
  useLayoutEffect(() => {
    if (wasEditing.current === editing) return
    wasEditing.current = editing
    root.current?.querySelector<HTMLElement>(editing ? "textarea" : "[data-quiz-edit]")?.focus({ preventScroll: true })
  }, [editing])
  useLayoutEffect(() => {
    if (justRestored) root.current?.querySelector<HTMLElement>("[data-quiz-edit]")?.focus({ preventScroll: true })
    // Only when the quiz takes its place again.
  }, [])
  const after = ctx.pageNumbers.get(quiz.afterPageId) ?? "?"
  const startEdit = () => {
    snapshot.current = { question: quiz.question, options: quiz.options, answerIndex: quiz.answerIndex }
    setEditing(true)
  }
  const cancel = () => {
    if (snapshot.current) ctx.onQuiz(quiz.quizId, snapshot.current)
    snapshot.current = null
    setEditing(false)
  }
  const done = () => {
    snapshot.current = null
    setEditing(false)
  }
  const pick = () => onPick(quiz.quizId)
  return (
    <article
      ref={root}
      data-page-anchor={quiz.quizId}
      aria-label={t`Question ${position}`}
      aria-current={active ? "true" : undefined}
      onClick={pick}
      // After the column has moved to what got the focus.
      onFocus={() => window.setTimeout(pick, 80)}
      onKeyDown={(event) => {
        if (editing && event.key === "Escape") {
          event.stopPropagation()
          cancel()
        }
      }}
      className={cn("flex min-w-0 flex-col gap-2.5 rounded-[10px] px-4 pt-2.5 pb-3.5 transition-colors duration-150 motion-reduce:transition-none", active && SELECTED)}
    >
      <header className="flex min-h-[30px] items-center gap-2">
        <span className="shrink-0 text-[14px] font-bold text-foreground tabular-nums">{t`Q${position}`}</span>
        <span className="shrink-0 text-[13.5px] text-muted-foreground tabular-nums">
          <Trans>After page {after}</Trans>
        </span>
        <QuizMark quiz={quiz} edited={ctx.isEdited(quiz)} />
        <span className="flex-1" />
        {editing ? (
          <>
            <button type="button" onClick={cancel} className={CARD_BUTTON}>
              <Trans>Cancel</Trans>
            </button>
            <button type="button" onClick={done} className={cn(CARD_BUTTON, "bg-foreground px-3.5 font-semibold text-background hover:bg-foreground/90")}>
              <Trans>Done</Trans>
            </button>
          </>
        ) : (
          <>
            <button type="button" data-quiz-edit="" onClick={startEdit} disabled={ctx.locked} aria-label={t`Edit question ${position}`} className={CARD_BUTTON}>
              <Trans>Edit</Trans>
            </button>
            <button type="button" onClick={() => ctx.onRemove(quiz.quizId)} disabled={ctx.locked} aria-label={t`Remove question ${position}`} className={CARD_BUTTON}>
              <Trans>Remove</Trans>
            </button>
          </>
        )}
      </header>
      {editing ? (
        <DraftField multiline value={quiz.question} disabled={ctx.locked} ariaLabel={t`Question ${position}`} onCommit={(question) => ctx.onQuiz(quiz.quizId, { question })} className="text-[16px] font-semibold" />
      ) : (
        <h3 className="text-[17px] leading-[23px] font-semibold break-words text-foreground">{quiz.question}</h3>
      )}
      <ul role={editing ? "radiogroup" : "list"} aria-label={t`Answers`} className={ANSWERS}>
        {quiz.options.map((_, index) => (
          <Answer key={index} quiz={quiz} index={index} ctx={ctx} editing={editing} />
        ))}
      </ul>
      {quiz.reasoning && (
        <div className="text-[13.5px] text-muted-foreground">
          <button type="button" aria-expanded={why} onClick={() => setWhy((open) => !open)} className="inline-flex items-center gap-1.5 rounded hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <ChevronRight aria-hidden className={cn("size-3.5 transition-transform duration-150 motion-reduce:transition-none", why && "rotate-90")} />
            <Trans>Why this question</Trans>
          </button>
          {why && <p className="mt-1 pl-5 leading-[19px]">{quiz.reasoning}</p>}
        </div>
      )}
    </article>
  )
})

/** A removed quiz until the edits are saved: its question struck through and Undo, which the keyboard goes to. */
export function RemovedQuizRow({ quiz, position, onUndo, locked, justRemoved }: { quiz: QuizRow; position: number; onUndo: () => void; locked: boolean; justRemoved: boolean }) {
  const { t } = useLingui()
  const undo = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (justRemoved) undo.current?.focus({ preventScroll: true })
    // Only when the row takes the quiz's place.
  }, [])
  return (
    <div className="flex min-h-[52px] items-center gap-2.5 rounded-xl border border-dashed border-foreground/25 pr-1.5 pl-4 text-[14px]">
      <span className="shrink-0 font-semibold text-foreground">{t`Q${position} removed`}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground line-through">{quiz.question}</span>
      <span className="shrink-0 text-[13.5px] text-muted-foreground" title={t`Back from the version history after that`}>
        <Trans>Gone when you save</Trans>
      </span>
      <button ref={undo} type="button" disabled={locked} onClick={onUndo} aria-label={t`Undo: put question ${position} back`} className={CARD_BUTTON}>
        <Trans>Undo</Trans>
      </button>
    </div>
  )
}
