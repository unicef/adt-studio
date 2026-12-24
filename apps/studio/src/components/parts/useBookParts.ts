import type { PartInfo, SplitStatus } from "../../api/client"
import { useActiveConfig } from "../../hooks/use-debug"
import { usePartInfo, useSplitStatus } from "../../hooks/use-parts"
import { useSourcePdfInfo } from "../../hooks/use-source-pdf-info"
import { shownSplitStatus } from "./parts-utils"

export interface BookParts {
  loading: boolean
  /** The book is in the split & merge world; every other book shows nothing about it. */
  relevant: boolean
  /** Set when this book is itself an imported part. */
  partInfo: PartInfo | null
  status: SplitStatus | undefined
  /** Parts were handed out or merged back, so there is coverage to show. */
  started: boolean
  /** Pages of the source PDF; 0 while unknown. */
  pageCount: number
  spreadMode: boolean
}

/** What a book's split & merge screens start from, on the classic book page and in the new book screens. */
export function useBookParts(bookLabel: string): BookParts {
  const { data: partInfo, isLoading: partInfoLoading } = usePartInfo(bookLabel)
  const { data: pdfInfo, isLoading: pdfInfoLoading } = useSourcePdfInfo(bookLabel)
  const { data: stored, isLoading: splitStatusLoading } = useSplitStatus(bookLabel)
  const { data: activeConfig, isLoading: configLoading } = useActiveConfig(bookLabel)

  // Only books in the split/merge world: those the user chose to split (`split_mode`), those with real split
  // activity (exported parts or merged-in parts, tracked in the ledger — not inferred from pages present, which
  // every extracted book has), and imported parts.
  const splitMode = activeConfig?.merged?.split_mode === true
  const started = !!stored && (stored.exported.length > 0 || stored.hasMergeActivity)

  return {
    loading: partInfoLoading || pdfInfoLoading || splitStatusLoading || configLoading,
    relevant: !!partInfo || splitMode || started,
    partInfo: partInfo ?? null,
    status: stored && shownSplitStatus(stored),
    started,
    // The full source PDF: it works before extraction and isn't capped when the book was extracted with a window.
    pageCount: stored?.pageCount ?? pdfInfo?.pageCount ?? 0,
    spreadMode: activeConfig?.merged?.spread_mode === true,
  }
}

/**
 * Book metadata (title, authors) is only carried in by the part that contains page 1, so a split book stays
 * untitled until that part is merged.
 */
export function waitsForPageOne(status: SplitStatus | undefined, title: string | null | undefined): boolean {
  if (!status || status.exported.length === 0 || title) return false
  return !status.mergedRanges.some((r) => r.startPage <= 1 && r.endPage >= 1)
}
