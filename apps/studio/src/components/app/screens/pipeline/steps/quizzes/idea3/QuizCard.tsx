import { memo, useRef, useState } from "react"
import { Check, ChevronRight, PenLine, X } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { getPageThumbnailUrl } from "@/api/client"
import { expectedRunRatio, isSpreadPageId } from "@/components/app/screens/pipeline/shared/usePageAspect"
import { cn } from "@/lib/utils"
import { DraftField } from "../../shared/list/DraftField"
import type { QuizRowContext } from "../QuizRowItem"
import type { QuizRow } from "../quizRows"

const CARD_BUTTON =
  "h-8 rounded-lg border bg-card px-3 text-[12.5px] font-medium text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"

/** Written feedback often starts with its own ✅ / ❌: the card already shows a tick or a cross beside it. */
export function withoutMarkEmoji(text: string): string {
  return text.replace(/^\s*(?:\u2705|\u274C|\u2714|\u2716|\u2713|\u2717)[\uFE0E\uFE0F]?\s*/u, "")
}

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
        "flex min-w-0 flex-col gap-1 rounded-xl border p-3 text-[13px]",
        correct ? "border-[color:var(--chrome-hex)] bg-[color-mix(in_oklab,var(--chrome-hex)_7%,var(--card))]" : "bg-card",
      )}
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          role="radio"
          aria-checked={correct}
          aria-label={t`Correct answer: ${option.text}`}
          disabled={!editing || ctx.locked}
          onClick={() => ctx.onQuiz(quiz.quizId, { answerIndex: index })}
          className={cn(
            "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-[1.5px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default",
            correct ? "border-[color:var(--chrome-hex)] bg-[color:var(--chrome-hex)]" : "border-muted-foreground/50 bg-card",
            editing && !correct && "hover:border-[color:var(--chrome-hex)]",
          )}
        />
        {editing ? (
          <DraftField value={option.text} disabled={ctx.locked} ariaLabel={t`Answer ${index + 1}`} onCommit={(text) => ctx.onOption(quiz.quizId, index, { text })} />
        ) : (
          <span className="min-w-0 font-medium text-foreground">{option.text}</span>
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
          <p className="flex gap-1 text-[12.5px] leading-snug text-muted-foreground">
            <FeedbackIcon aria-hidden className={cn("mt-px size-3.5 shrink-0", correct ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400")} />
            <span className="sr-only">{correct ? t`Right:` : t`Wrong:`}</span>
            <span>{withoutMarkEmoji(option.explanation)}</span>
          </p>
        )
      )}
      {editing && (
        <span className={cn("text-[11.5px]", correct ? "font-medium text-[color:var(--chrome-hex)]" : "text-muted-foreground")}>
          {correct ? <Trans>Correct answer</Trans> : <Trans>Click the circle to make this the correct one</Trans>}
        </span>
      )}
    </li>
  )
}

/** A page thumbnail in the page's shape (a spread is wider, capped at the column) that opens the page in the lightbox. */
function Thumb({ label, pageId, name, onOpen, small = false }: { label: string; pageId: string; name: string; onOpen: (pageId: string) => void; small?: boolean }) {
  const ratio = expectedRunRatio(label, isSpreadPageId(pageId))
  const height = small ? 36 : 118
  const width = Math.min(small ? 56 : 120, Math.round(height * ratio))
  return (
    <button
      type="button"
      onClick={() => onOpen(pageId)}
      aria-label={name}
      title={name}
      style={{ width, aspectRatio: ratio }}
      className="shrink-0 overflow-hidden rounded-[3px] border bg-white focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <img alt="" src={getPageThumbnailUrl(label, pageId, small ? 96 : 240)} loading="lazy" draggable={false} className="size-full object-cover object-top" />
    </button>
  )
}

/**
 * One quiz (Quizzes · Idea 3, Kit "Quiz / Card"): the page it is shown after and the pages it was written from on
 * the left; the question and its answers side by side, the correct one marked, on the right. Edit turns the same
 * card into fields (Cancel puts the card back as it was when Edit was pressed); Remove leaves a row with Undo.
 */
export const QuizCard = memo(function QuizCard({ quiz, position, ctx }: { quiz: QuizRow; position: number; ctx: QuizRowContext }) {
  const { t } = useLingui()
  const [editing, setEditing] = useState(false)
  const [why, setWhy] = useState(false)
  const snapshot = useRef<Snapshot | null>(null)
  const after = ctx.pageNumbers.get(quiz.afterPageId)
  const sources = quiz.pageIds.filter((pageId) => pageId !== quiz.afterPageId || quiz.pageIds.length > 1)
  const range = ctx.rangeOf(quiz)
  const edited = ctx.isEdited(quiz)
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
  return (
    <article
      data-page-anchor={quiz.quizId}
      aria-label={t`Question ${position}`}
      onKeyDown={(event) => {
        if (editing && event.key === "Escape") {
          event.stopPropagation()
          cancel()
        }
      }}
      className={cn(
        "mb-4 grid grid-cols-[120px_minmax(0,1fr)] gap-5 rounded-2xl border bg-card p-5 @max-[760px]/pbp:grid-cols-1",
        editing && "border-foreground/80 ring-1 ring-foreground/80",
      )}
    >
      <div className="flex flex-col gap-2 @max-[760px]/pbp:flex-row @max-[760px]/pbp:items-center">
        <span className="text-[11.5px] font-semibold text-foreground">
          <Trans>Shown after page {after ?? "?"}</Trans>
        </span>
        <Thumb label={ctx.label} pageId={quiz.afterPageId} name={t`Open page ${after ?? "?"}`} onOpen={ctx.onOpenThumb} />
        {range && (
          <span className="text-[11.5px] text-muted-foreground">
            <Trans>Written from pages {range}</Trans>
          </span>
        )}
        {sources.length > 1 && (
          <div className="flex flex-wrap gap-1">
            {sources.map((pageId) => (
              <Thumb key={pageId} small label={ctx.label} pageId={pageId} name={t`Open page ${ctx.pageNumbers.get(pageId) ?? "?"}`} onOpen={ctx.onOpenThumb} />
            ))}
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <header className="flex min-h-8 items-center gap-2">
          <span className="font-mono text-[12px] font-semibold text-muted-foreground tabular-nums">{t`Q${position}`}</span>
          {edited && (
            <span className="inline-flex h-5 items-center gap-1 rounded-full bg-muted px-2 text-[11px] text-muted-foreground">
              <PenLine aria-hidden className="size-3" />
              <Trans>Edited by you</Trans>
            </span>
          )}
          <span className="flex-1" />
          {editing ? (
            <>
              <button type="button" onClick={cancel} className={CARD_BUTTON}>
                <Trans>Cancel</Trans>
              </button>
              <button type="button" onClick={done} className={cn(CARD_BUTTON, "border-foreground bg-foreground text-background hover:bg-foreground/90")}>
                <Trans>Done</Trans>
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={startEdit} disabled={ctx.locked} aria-label={t`Edit question ${position}`} className={CARD_BUTTON}>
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
          <h3 className="text-[17px] leading-snug font-semibold text-foreground">{quiz.question}</h3>
        )}
        <ul role={editing ? "radiogroup" : "list"} aria-label={t`Answers`} className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-2.5">
          {quiz.options.map((_, index) => (
            <Answer key={index} quiz={quiz} index={index} ctx={ctx} editing={editing} />
          ))}
        </ul>
        {quiz.reasoning && (
          <div className="text-[12.5px] text-muted-foreground">
            <button type="button" aria-expanded={why} onClick={() => setWhy((open) => !open)} className="inline-flex items-center gap-1 rounded hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <ChevronRight aria-hidden className={cn("size-3.5 transition-transform duration-150 motion-reduce:transition-none", why && "rotate-90")} />
              <Trans>Why this question</Trans>
            </button>
            {why && <p className="mt-1 pl-[18px] leading-snug">{quiz.reasoning}</p>}
          </div>
        )}
      </div>
    </article>
  )
})

/** A removed quiz until the edits are saved: its question struck through and Undo. */
export function RemovedQuizRow({ quiz, position, onUndo, locked }: { quiz: QuizRow; position: number; onUndo: () => void; locked: boolean }) {
  const { t } = useLingui()
  return (
    <div data-page-anchor={quiz.quizId} className="mb-4 flex min-h-14 items-center gap-3 rounded-2xl border border-dashed bg-muted/40 px-5 text-[12.5px]">
      <span className="shrink-0 font-semibold text-muted-foreground">{t`Q${position} removed`}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground line-through">{quiz.question}</span>
      <span className="shrink-0 text-muted-foreground @max-[760px]/pbp:hidden">
        <Trans>Gone when you save · back from version history after that</Trans>
      </span>
      <button type="button" disabled={locked} onClick={onUndo} className={CARD_BUTTON}>
        <Trans>Undo</Trans>
      </button>
    </div>
  )
}

/** Quiz cards before the quizzes load (same boxes as `QuizCard`). */
export function QuizCardsSkeleton() {
  return (
    <div aria-hidden>
      {Array.from({ length: 3 }, (_, card) => (
        <div key={card} className="mb-4 grid grid-cols-[120px_minmax(0,1fr)] gap-5 rounded-2xl border bg-card p-5 @max-[760px]/pbp:grid-cols-1">
          <div className="flex flex-col gap-2">
            <span className="h-2.5 w-20 rounded bg-muted" />
            <span className="h-[118px] w-[88px] rounded-[3px] bg-muted motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />
          </div>
          <div className="flex flex-col gap-3">
            <span className="h-8 w-10 rounded bg-muted" />
            <span className="h-4 w-3/4 rounded bg-muted-foreground/15" />
            <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-2.5">
              {Array.from({ length: 3 }, (_, answer) => (
                <span key={answer} className="h-20 rounded-xl border bg-card" />
              ))}
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}
