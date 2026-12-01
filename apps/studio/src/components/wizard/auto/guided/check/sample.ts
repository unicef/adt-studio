import type { SetupRecommendation } from "@adt/types"
import { useBooks } from "@/hooks/use-books"
import { LARGE_BOOK } from "./screens"

/** How many pages the sample has. */
export const SAMPLE_PAGES = 10
/** A first book this short is converted whole: a sample would save next to nothing. */
const SMALL_BOOK = 12

/** Why the Pages screen starts on a sample instead of every page: a big book, or the user's first book. */
export type SampleWhy = "big" | "first"

/** The library has no books yet (null until it has loaded). */
export function useFirstBook(): boolean | null {
  const { data, isSuccess } = useBooks()
  return isSuccess ? (data?.length ?? 0) === 0 : null
}

/** Whether to recommend a sample: a big book always, a first book unless it's short. */
export function sampleWhy(pageCount: number, firstBook: boolean | null): SampleWhy | null {
  if (pageCount > LARGE_BOOK) return "big"
  if (firstBook && pageCount > SMALL_BOOK) return "first"
  return null
}

/**
 * Whether the sample can be decided yet: a big book or a short one never waits, but a book in
 * between gets one only as the user's first, so it waits ("wait") until the library has loaded.
 */
export function sampleDecision(pageCount: number, firstBook: boolean | null): SampleWhy | null | "wait" {
  if (pageCount > LARGE_BOOK || pageCount <= SMALL_BOOK) return sampleWhy(pageCount, firstBook)
  return firstBook === null ? "wait" : sampleWhy(pageCount, firstBook)
}

/** The sample: SAMPLE_PAGES pages from where the book's content starts (past the cover and opening pages the engine found). */
export function sampleRange(rec: SetupRecommendation, pageCount: number): [number, number] {
  const total = Math.max(1, pageCount)
  const first = Math.min(total, Math.max(1, rec.pageRange?.start ?? (total > 1 ? 2 : 1)))
  return [first, Math.min(total, first + SAMPLE_PAGES - 1)]
}
