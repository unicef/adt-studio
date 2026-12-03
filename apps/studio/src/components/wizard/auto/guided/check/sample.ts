import type { SetupRecommendation } from "@adt/types"
import { useBooks } from "@/hooks/use-books"

/** How many pages the sample has. */
export const SAMPLE_PAGES = 10
/** A first book this short is converted whole: a sample would save next to nothing. */
const SMALL_BOOK = 12

/** Why the Pages screen starts on a sample instead of every page: the user's first book (a big book only gets a warning). */
export type SampleWhy = "first"

/** The library has no books yet (null until it has loaded). */
export function useFirstBook(): boolean | null {
  const { data, isSuccess } = useBooks()
  return isSuccess ? (data?.length ?? 0) === 0 : null
}

/** Whether to start on a sample: only for the user's first book, unless it's short. Every other book keeps all its pages. */
export function sampleWhy(pageCount: number, firstBook: boolean | null): SampleWhy | null {
  return firstBook && pageCount > SMALL_BOOK ? "first" : null
}

/** Whether the sample can be decided yet: a short book never waits; a longer one waits ("wait") until the library has loaded. */
export function sampleDecision(pageCount: number, firstBook: boolean | null): SampleWhy | null | "wait" {
  if (pageCount <= SMALL_BOOK) return null
  return firstBook === null ? "wait" : sampleWhy(pageCount, firstBook)
}

/** The sample: SAMPLE_PAGES pages from where the book's content starts (past the cover and opening pages the engine found). */
export function sampleRange(rec: SetupRecommendation, pageCount: number): [number, number] {
  const total = Math.max(1, pageCount)
  const first = Math.min(total, Math.max(1, rec.pageRange?.start ?? (total > 1 ? 2 : 1)))
  return [first, Math.min(total, first + SAMPLE_PAGES - 1)]
}
