import { useEffect, useRef, type KeyboardEvent } from "react"
import { PenLine } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { PageThumb } from "../../shared/pagebypage/PageThumb"
import { SELECTED } from "../../shared/bookpage/marks"
import type { QuizRowContext } from "../QuizRowItem"
import type { ListedQuiz } from "../useQuizList"
import { showNearest } from "@/components/app/screens/pipeline/shared/showNearest"

const ROW =
  "flex h-[59px] w-full min-w-0 items-center gap-2.5 rounded-[10px] px-2 text-left transition-colors duration-150 motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"

/** The quizzes in the page list's place, by the page each one is shown after; the marked one is the quiz being read. */
export function QuizNav({
  rows,
  activeKey,
  onGo,
  every,
  ctx,
}: {
  rows: readonly ListedQuiz[]
  activeKey: string | null
  onGo: (key: string) => void
  every: number
  ctx: QuizRowContext
}) {
  const { t } = useLingui()
  const listRef = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (activeKey) showNearest(listRef.current?.querySelector<HTMLElement>(`[data-quiz-row="${CSS.escape(activeKey)}"]`))
  }, [activeKey])
  const move = (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    const to = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: rows.length - 1 }[event.key]
    if (to === undefined) return
    event.preventDefault()
    const next = rows[Math.min(rows.length - 1, Math.max(0, to))]
    if (!next) return
    onGo(next.quiz.quizId)
    listRef.current?.querySelector<HTMLElement>(`[data-quiz-row="${CSS.escape(next.quiz.quizId)}"]`)?.focus()
  }
  return (
    <nav aria-label={t`Quizzes by page`} className="-ml-2 flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center px-2">
        {/* The second part drops whole when it doesn't fit. */}
        <p className="flex h-[18px] flex-wrap overflow-hidden text-[13px] leading-[18px] text-muted-foreground tabular-nums">
          <span>{t`${plural(rows.length, { one: "# quiz", other: "# quizzes" })}`}</span>
          <span className="whitespace-pre"> · {t`${plural(every, { one: "one after every page", other: "one every # pages" })}`}</span>
        </p>
      </div>
      {rows.length > 0 && (
        <ul ref={listRef} className="min-h-0 flex-1 scroll-pb-[calc(var(--dock-room)+8px)] overflow-y-auto overscroll-contain pb-[var(--dock-room)] [scrollbar-width:thin]">
          {rows.map(({ quiz, position }, index) => {
            const on = quiz.quizId === activeKey
            const after = ctx.pageNumbers.get(quiz.afterPageId) ?? "?"
            return (
              <li key={quiz.quizId}>
                <button
                  type="button"
                  data-quiz-row={quiz.quizId}
                  aria-current={on ? "true" : undefined}
                  tabIndex={on || (activeKey === null && index === 0) ? 0 : -1}
                  onClick={() => onGo(quiz.quizId)}
                  onKeyDown={(event) => move(index, event)}
                  className={cn(ROW, on ? SELECTED : "hover:bg-muted")}
                >
                  <span className="flex max-w-[68px] shrink-0 justify-center overflow-hidden rounded-[4px] [--pt-h:48px]">
                    <PageThumb label={ctx.label} pageId={quiz.afterPageId} hasPicture />
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-[14px] leading-5 font-semibold text-foreground">
                      <Trans>After page {after}</Trans>
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5 text-[13px] leading-[18px] text-muted-foreground tabular-nums">
                      {t`Q${position}`}
                      {ctx.isEdited(quiz) && (
                        <span className="flex min-w-0 items-center gap-1">
                          <PenLine aria-hidden className="size-3.5 shrink-0" />
                          <span className="truncate">
                            <Trans>Edited</Trans>
                          </span>
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </nav>
  )
}
