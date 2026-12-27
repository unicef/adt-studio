import type { SetupRecommendation } from "@adt/types"
import { useBooks } from "@/hooks/use-books"

const SAMPLE_PAGES = 10
/** A first book this short is converted whole: a sample would save next to nothing. */
const SMALL_BOOK = 12

export function useFirstBook(): boolean | null {
  const { data, isSuccess } = useBooks()
  return isSuccess ? (data?.length ?? 0) === 0 : null
}

export function startsOnSample(pageCount: number, firstBook: boolean | null): boolean {
  return !!firstBook && pageCount > SMALL_BOOK
}

/** Once the person has opened Pages, what they see or choose there stands. */
export function sampleDecision(pageCount: number, firstBook: boolean | null, pagesSeen = false): boolean | "wait" {
  if (pagesSeen || pageCount <= SMALL_BOOK) return false
  return firstBook === null ? "wait" : startsOnSample(pageCount, firstBook)
}

export function sampleRange(rec: SetupRecommendation, pageCount: number): [number, number] {
  const total = Math.max(1, pageCount)
  const first = Math.min(total, Math.max(1, rec.pageRange?.start ?? (total > 1 ? 2 : 1)))
  return [first, Math.min(total, first + SAMPLE_PAGES - 1)]
}
