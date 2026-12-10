import { useQuery } from "@tanstack/react-query"
import { api } from "@/api/client"

/**
 * The book's source assessment with its freshness (SPEC-0021): the latest version,
 * and whether it still describes the stored pages. The key sits under the book's
 * own, so the refresh at the end of every run reads it again.
 */
export function useSourceAssessment(label: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ["books", label, "source-assessment"],
    queryFn: ({ signal }) => api.getSourceAssessment(label, signal),
    enabled: !!label && (options?.enabled ?? true),
  })
}
