import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import { api } from "@/api/client"
import { usePages } from "@/hooks/use-pages"
import type { BookText } from "./wordSentences"

/**
 * The book's text pieces with their pages, in book order: the same text catalog the glossary counts read
 * (`useGlossaryOccurrences`, same query key, so one fetch). Glossary and quiz entries have no page and are left out.
 */
export function useBookTexts(label: string): { texts: BookText[]; isLoading: boolean } {
  const catalog = useQuery({ queryKey: ["books", label, "text-catalog"], queryFn: () => api.getTextCatalog(label) })
  const pages = usePages(label)
  const texts = useMemo(() => {
    const numberOf = new Map((pages.data ?? []).map((page) => [page.pageId, page.pageNumber]))
    const out: BookText[] = []
    for (const entry of catalog.data?.entries ?? []) {
      if (!entry.text) continue
      const pageId = entry.id.split("_", 1)[0]
      const pageNumber = numberOf.get(pageId)
      if (pageNumber != null) out.push({ pageId, pageNumber, text: entry.text })
    }
    return out.sort((a, b) => a.pageNumber - b.pageNumber)
  }, [catalog.data, pages.data])
  return { texts, isLoading: catalog.isLoading || pages.isLoading }
}
