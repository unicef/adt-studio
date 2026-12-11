import { quizMatches } from "../quizRows"
import type { ListedQuiz } from "../useQuizList"

/** Which quizzes a filter and a search show: removed ones stay (with Undo) unless a filter hides them. */
export function visibleQuizzes(rows: readonly ListedQuiz[], { edited, search, isEdited }: { edited: boolean; search: string; isEdited: (row: ListedQuiz) => boolean }): ListedQuiz[] {
  const filtering = edited || !!search.trim()
  return rows.filter((row) => (row.removed ? !filtering : (!edited || isEdited(row)) && quizMatches(row.quiz, search)))
}
