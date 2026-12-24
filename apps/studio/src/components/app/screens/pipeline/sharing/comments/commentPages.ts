import { useMemo } from "react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { pageNumbersOf } from "@/components/app/screens/pipeline/steps/shared/list/pageJump"
import type { WordListPage } from "@/components/app/screens/pipeline/steps/shared/bookpage/PageWordList"
import type { DashThread } from "@/components/pipeline/stages/publish/dashboard/dashboard-data"

/** The comments whose page Studio can't find any more. */
export const NO_PAGE = "no-page"

/** The entry of the page list a comment is under: its page, its quiz, or none. */
export function pageKeyOf(thread: DashThread): string {
  if (thread.quiz) return `quiz:${thread.quiz.id}`
  return thread.pageId ?? NO_PAGE
}

/**
 * The book's pages, each with the comments waiting on it. A quiz a comment is on follows its page; comments with no
 * page come last. A page left out of the book is listed only when somebody commented on it.
 */
export function useCommentPages(pages: readonly PipelinePage[], threads: readonly DashThread[], isWaiting: (thread: DashThread) => boolean): WordListPage[] {
  const { t } = useLingui()
  return useMemo(() => {
    const byPage = new Map<string, DashThread[]>()
    for (const thread of threads) {
      const key = pageKeyOf(thread)
      byPage.set(key, [...(byPage.get(key) ?? []), thread])
    }
    const entry = (key: string, page: PipelinePage | null, title: string, short: string): WordListPage => {
      const here = byPage.get(key) ?? []
      const waiting = here.filter(isWaiting).length
      return {
        key,
        page,
        title,
        short,
        sub: here.length === 0 ? t`No comments` : t`${plural(here.length, { one: "# comment", other: "# comments" })}`,
        marks: waiting === 0 ? [] : [{ kind: "check", count: waiting, words: t`${plural(waiting, { one: "# waiting", other: "# waiting" })}` }],
      }
    }
    const quizzes = new Map<string, DashThread>()
    for (const thread of threads) if (thread.quiz) quizzes.set(pageKeyOf(thread), thread)
    const quizEntry = ([key, thread]: [string, DashThread]) => entry(key, null, thread.pageLabel, thread.quiz?.number == null ? "?" : t({ message: `Q${thread.quiz.number}`, comment: "Very short: quiz number 3, under a small picture" }))
    const placed = new Set<string>()
    const list = pages.flatMap((page) => {
      if (page.isDiscarded && !byPage.has(page.pageId)) return []
      const numbers = pageNumbersOf(page)
      const first = numbers[0]
      const last = numbers[numbers.length - 1]
      const title = numbers.length > 1 ? t`Pages ${first}–${last}` : t`Page ${page.pageNumber}`
      const own = entry(page.pageId, page, title, numbers.length > 1 ? `${first}–${last}` : String(page.pageNumber))
      const after = [...quizzes].filter(([, thread]) => thread.quiz?.pageId === page.pageId)
      for (const [key] of after) placed.add(key)
      return [own, ...after.map(quizEntry)]
    })
    const rest = [...quizzes].filter(([key]) => !placed.has(key)).map(quizEntry)
    return [...list, ...rest, ...(byPage.has(NO_PAGE) ? [entry(NO_PAGE, null, t`Somewhere in the book`, "?")] : [])]
  }, [isWaiting, pages, t, threads])
}
