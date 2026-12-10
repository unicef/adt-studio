import { useQuery } from "@tanstack/react-query"
import { api } from "@/api/client"

export function useSourcePdfInfo(label: string) {
  return useQuery({
    queryKey: ["books", label, "source-pdf-info"],
    queryFn: () => api.getSourcePdfInfo(label),
    enabled: !!label,
    staleTime: Infinity,
  })
}

/** Layout queries for several source PDF pages (Extract's not-run mark-up picks one of them). */
export function sourcePdfLayoutQuery(label: string, page: number) {
  return {
    queryKey: ["books", label, "source-pdf-layout", page] as const,
    queryFn: () => api.getSourcePdfLayout(label, page),
    enabled: !!label && page > 0,
    staleTime: Infinity,
  }
}
