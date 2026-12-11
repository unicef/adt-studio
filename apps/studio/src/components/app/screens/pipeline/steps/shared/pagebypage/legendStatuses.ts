import type { PageStatus } from "./PageStatus"
import { PAGE_STATUS_PRIORITY } from "./pageStatusPriority"

/**
 * The marks the page list's legend explains: only those some page shows, in `PAGE_STATUS_PRIORITY` order, then
 * `edited` (the pencil) when any page was edited. None: no legend.
 */
export function legendStatuses(entries: readonly { status?: PageStatus; edited?: boolean }[]): Array<PageStatus | "edited"> {
  const shown = new Set(entries.map((entry) => entry.status))
  const marks: Array<PageStatus | "edited"> = PAGE_STATUS_PRIORITY.filter((status) => shown.has(status))
  if (entries.some((entry) => entry.edited)) marks.push("edited")
  return marks
}
