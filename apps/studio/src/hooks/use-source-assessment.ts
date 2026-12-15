import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "@/api/client"
import { invalidateBookQueries } from "./run-query-invalidation"

const sourceAssessmentKey = (label: string) => ["books", label, "source-assessment"]

/**
 * The book's source assessment with its freshness (SPEC-0021): the latest version,
 * and whether it still describes the stored pages. The key sits under the book's
 * own, so the refresh at the end of every run reads it again.
 */
export function useSourceAssessment(label: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: sourceAssessmentKey(label),
    queryFn: ({ signal }) => api.getSourceAssessment(label, signal),
    enabled: !!label && (options?.enabled ?? true),
  })
}

/**
 * Reassess (SPEC-0021): the server appends a version built from what the book
 * stores and answers with it. Everything that counts from the assessment is read
 * again: the page badges, the step's warning, and the grade in the books list.
 */
export function useReassessSource(label: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.reassessSource(label),
    onSuccess: (read) => {
      queryClient.setQueryData(sourceAssessmentKey(label), read)
      void queryClient.invalidateQueries({ queryKey: ["books", label] })
      void queryClient.invalidateQueries({ queryKey: ["books"], exact: true })
    },
  })
}

/** A failed splice can still have published some pages. Refresh after the
 * splice settles even if the separate config save already refreshed the book. */
export function useApplySpreads(label: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (pairs: number[]) => api.applySpreads(label, pairs),
    onSettled: () => invalidateBookQueries(client, label),
  })
}
