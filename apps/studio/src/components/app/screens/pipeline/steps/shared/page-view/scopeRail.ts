import type { RailEntry } from "../ui"

/**
 * The page strip in a page view with a "To check" scope (Extract, later Sectioning): in scope, a "To check · n"
 * group with the frozen list first, then "Other pages" faded; otherwise every page in book order.
 */
export function scopeRailEntries<P extends { pageId: string }>({
  inScope,
  list,
  pages,
  entryOf,
  toCheckTitle,
  othersTitle,
}: {
  inScope: boolean
  /** The frozen "To check" list (in scope). */
  list: readonly P[]
  pages: readonly P[]
  /** One page's row; `dim` for the pages outside the list. */
  entryOf: (page: P, dim: boolean) => RailEntry
  toCheckTitle: string
  othersTitle: string
}): RailEntry[] {
  if (!inScope) return pages.map((page) => entryOf(page, false))
  const inList = new Set(list.map((page) => page.pageId))
  return [
    { key: "caption:look", title: toCheckTitle, count: list.length, caption: true, check: "look" },
    ...list.map((page) => entryOf(page, false)),
    { key: "caption:other", title: othersTitle, count: pages.length - list.length, caption: true },
    ...pages.filter((page) => !inList.has(page.pageId)).map((page) => entryOf(page, true)),
  ]
}
