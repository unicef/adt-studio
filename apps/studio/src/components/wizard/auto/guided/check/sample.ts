import type { SetupRecommendation } from "@adt/types"
import { useBooks } from "@/hooks/use-books"

/** How many pages the sample has. */
const SAMPLE_PAGES = 10
/** A first book this short is converted whole: a sample would save next to nothing. */
const SMALL_BOOK = 12

/** The library has no books yet (null until it has loaded). */
export function useFirstBook(): boolean | null {
  const { data, isSuccess } = useBooks()
  return isSuccess ? (data?.length ?? 0) === 0 : null
}

/**
 * Whether the Pages screen starts on a sample instead of every page: only for the user's first
 * book, unless it's short. Every other book keeps all its pages (a big one only gets a warning).
 */
export function startsOnSample(pageCount: number, firstBook: boolean | null): boolean {
  return !!firstBook && pageCount > SMALL_BOOK
}

/** Whether the sample can be decided yet: a short book never waits; a longer one waits ("wait") until the library has loaded. */
export function sampleDecision(pageCount: number, firstBook: boolean | null): boolean | "wait" {
  if (pageCount <= SMALL_BOOK) return false
  return firstBook === null ? "wait" : startsOnSample(pageCount, firstBook)
}

/** The sample: SAMPLE_PAGES pages from where the book's content starts (past the cover and opening pages the engine found). */
export function sampleRange(rec: SetupRecommendation, pageCount: number): [number, number] {
  const total = Math.max(1, pageCount)
  const first = Math.min(total, Math.max(1, rec.pageRange?.start ?? (total > 1 ? 2 : 1)))
  return [first, Math.min(total, first + SAMPLE_PAGES - 1)]
}
