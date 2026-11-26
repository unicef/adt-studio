import { useQueries } from "@tanstack/react-query"
import type { ReviewerPageValidationRecord } from "@adt/types"
import { api } from "@/api/client"
import { useReviewerValidationSessions } from "@/hooks/use-reviewer-validation"

/** Notes a reviewer left on one page in Preview: flagged or commented checks, plus an overall comment. */
export function countRecordNotes(record: ReviewerPageValidationRecord): number {
  const results = record.results.filter(
    (result) => result.status === "needs-changes" || !!result.comment?.trim() || !!result.suggested_modification?.trim(),
  ).length
  return results + (record.overall_comment?.trim() ? 1 : 0)
}

/**
 * Reviewer notes per reviewed page id, across every reviewer session (read-only). Uses the same query
 * keys as the reviewer summary so the data is shared.
 */
export function useReviewerNotesByPage(label: string): { byPage: ReadonlyMap<string, number>; total: number } {
  const sessions = useReviewerValidationSessions(label)
  return useQueries({
    queries: (sessions.data?.sessions ?? []).map((entry) => ({
      queryKey: ["validation", "page-results", label, entry.session.session_id, entry.session.language],
      queryFn: () =>
        api.getReviewerPageValidationRecords(label, {
          sessionId: entry.session.session_id,
          language: entry.session.language,
        }),
      enabled: !!label,
    })),
    combine: (results) => {
      const byPage = new Map<string, number>()
      let total = 0
      for (const result of results) {
        for (const entry of result.data?.records ?? []) {
          const count = countRecordNotes(entry.record)
          if (count === 0) continue
          byPage.set(entry.record.page_id, (byPage.get(entry.record.page_id) ?? 0) + count)
          total += count
        }
      }
      return { byPage, total }
    },
  })
}
