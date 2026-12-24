import { useState } from "react"
import { Maximize2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { cn } from "@/lib/utils"
import { BuiltPage, type FrameTone } from "../../shared/bookpage/BuiltPage"
import { PageHead, StepButton } from "../../shared/bookpage/PageHead"
import { PageThumb } from "../../shared/pagebypage/PageThumb"
import type { QuizRowContext } from "../QuizRowItem"
import type { QuizRow } from "../quizRows"
import { usePageWords } from "../../shared/list/pageWords"

const NO_IDS: readonly string[] = []
const NO_TONES: ReadonlyMap<string, FrameTone> = new Map()
const NOTHING = () => {}

/** The page the quiz is shown after, and the pages it was written from: a click on one shows it instead. */
export function QuizPage({ quiz, position, pages, ctx, neighbours }: { quiz: QuizRow; position: number; pages: readonly PipelinePage[]; ctx: QuizRowContext; neighbours: readonly string[] }) {
  const { t } = useLingui()
  const pageWords = usePageWords()
  const [picked, setPicked] = useState({ quiz: quiz.quizId, page: quiz.afterPageId })
  // Another quiz starts at the page it is shown after, also when the person comes back to it.
  if (picked.quiz !== quiz.quizId) setPicked({ quiz: quiz.quizId, page: quiz.afterPageId })
  const pageId = picked.quiz === quiz.quizId ? picked.page : quiz.afterPageId
  const page = pages.find((candidate) => candidate.pageId === pageId)
  const sources = pages.filter((candidate) => quiz.pageIds.includes(candidate.pageId))
  const range = ctx.rangeOf(quiz)
  return (
    <>
      {page ? (
        <>
          <PageHead
            title={pageWords.page(page)}
            sub={pageId === quiz.afterPageId ? t`Q${position} is shown after this page` : t`Q${position} was written from this page`}
            actions={
              <StepButton label={t`See page ${page.pageNumber} larger`} disabled={false} onClick={() => ctx.onOpenThumb(page.pageId)}>
                <Maximize2 className="size-4" />
              </StepButton>
            }
          />
          <BuiltPage label={ctx.label} page={page} ids={NO_IDS} tones={NO_TONES} selectedId={null} onPick={NOTHING} neighbours={neighbours} />
        </>
      ) : (
        <div className="mx-2 mt-10 mb-3 flex min-h-40 shrink items-center justify-center rounded-lg border border-dashed px-8 text-center text-[13.5px] text-balance text-muted-foreground">
          <Trans>The page this quiz is shown after isn't in the book any more.</Trans>
        </div>
      )}
      {sources.length > 0 && (
        <div className="flex shrink-0 items-start gap-3 px-2 pt-1.5 pb-3">
          <p id="quiz-sources" className="flex min-h-12 shrink-0 items-center text-[13.5px] text-muted-foreground tabular-nums">
            {sources.length === 1 ? <Trans>Written from page {range}</Trans> : <Trans>Written from pages {range}</Trans>}
          </p>
          {sources.length > 1 && (
            <ul aria-labelledby="quiz-sources" className="-m-1 flex min-w-0 gap-1.5 overflow-x-auto p-1 [scrollbar-width:thin]">
              {sources.map((source) => {
                const on = source.pageId === pageId
                return (
                  <li key={source.pageId} className="shrink-0">
                    <button
                      type="button"
                      aria-current={on ? "true" : undefined}
                      aria-label={t`Show page ${source.pageNumber}`}
                      onClick={() => setPicked({ quiz: quiz.quizId, page: source.pageId })}
                      className="group flex flex-col items-center gap-0.5 rounded-[5px] [--pt-h:44px] focus-visible:outline-none"
                    >
                      <span className={cn("flex rounded-[5px] group-focus-visible:ring-2 group-focus-visible:ring-ring", on && "outline-2 outline-[color:var(--step-ink)]")}>
                        <PageThumb label={ctx.label} pageId={source.pageId} hasPicture />
                      </span>
                      <span className={cn("text-[13px] leading-[18px] tabular-nums", on ? "font-bold text-foreground" : "text-muted-foreground")}>{source.pageNumber}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </>
  )
}
