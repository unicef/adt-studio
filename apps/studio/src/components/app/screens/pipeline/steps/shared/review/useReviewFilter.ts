import { useMemo, useRef, useState } from "react"
import type { StageReview } from "./useStageReview"

/**
 * "Review items" on a results screen: only the listed items that may need attention, until none is left. An item
 * stays while the filter is on, so settling it doesn't make its card vanish under the cursor.
 */
export function useReviewFilter(review: StageReview, listed: ReadonlySet<string>) {
  const { scope, marks } = review
  const [onFor, setOnFor] = useState<string | null>(null)
  const open = useMemo(() => [...marks.affected].filter((id) => listed.has(id)), [marks.affected, listed])
  const only = onFor === scope && open.length > 0
  const kept = useRef<ReadonlySet<string> | null>(null)
  const ids = useMemo(() => {
    kept.current = only ? new Set([...(kept.current ?? []), ...open]) : null
    return kept.current
  }, [only, open])
  return {
    only,
    /** The items to show; null shows them all. */
    ids,
    /** Not set when no listed item is affected: there is nothing to narrow to. */
    setOnly: open.length > 0 ? (next: boolean) => setOnFor(next ? scope : null) : undefined,
    clear: () => setOnFor(null),
  }
}
