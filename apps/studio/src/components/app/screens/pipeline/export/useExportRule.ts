import { useAllPagesPruned } from "@/hooks/use-all-pages-pruned"
import { usePages } from "@/hooks/use-pages"

/** Why only the project archive can be exported. */
export type ExportBlock = "storyboard-missing" | "all-pruned"

export interface ExportRule {
  /** Null too while the pages load: see `isPending`. */
  block: ExportBlock | null
  isPending: boolean
  isError: boolean
  refetch: () => void
}

/** The classic Export page's rule: a book can be exported from one built page on, unless every page is pruned. */
export function useExportRule(label: string): ExportRule {
  const { data: pages, isPending, isError, refetch } = usePages(label)
  const { allPruned } = useAllPagesPruned(label)
  const built = pages?.some((page) => page.hasRendering) ?? false
  return {
    block: !pages ? null : !built ? "storyboard-missing" : allPruned ? "all-pruned" : null,
    isPending,
    isError,
    refetch: () => void refetch(),
  }
}
