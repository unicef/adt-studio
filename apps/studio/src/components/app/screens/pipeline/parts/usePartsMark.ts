import { countPages } from "@/components/parts/parts-utils"
import { useBookParts, type BookParts } from "@/components/parts/useBookParts"

export interface PartsMarkState {
  /** The book has a Split & merge window: it is split, and is not itself a part. */
  hasWindow: boolean
  /** Nothing is out any more: every page came back, or the whole book was read here and nothing was handed out. */
  complete: boolean
  merged: number
  total: number
}

export function partsMarkState({ loading, relevant, partInfo, status, pageCount }: BookParts): PartsMarkState {
  return {
    hasWindow: !loading && relevant && !partInfo,
    complete: status?.fullyMerged === true,
    merged: status ? countPages(status.mergedRanges) : 0,
    total: status?.pageCount ?? pageCount,
  }
}

export function usePartsMark(label: string): PartsMarkState {
  return partsMarkState(useBookParts(label))
}
