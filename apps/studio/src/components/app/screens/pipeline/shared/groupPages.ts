export type PageGroup = number[]

/**
 * The PDF pages (1-based) each book page is made from, as Extract groups them (`computeGroups` in @adt/pdf). `pairs`
 * are the first pages of the spreads marked by hand; a book in spread mode pairs its pages itself and ignores them.
 */
export function groupPages(start: number, end: number, spread: boolean, pairs: readonly number[] = []): PageGroup[] {
  const groups: PageGroup[] = []
  const leads = new Set(spread ? [] : pairs)
  let page = start
  while (page <= end) {
    const joined = page < end && (spread ? page !== start : leads.has(page))
    groups.push(joined ? [page, page + 1] : [page])
    page += joined ? 2 : 1
  }
  return groups
}

export function countGroups(start: number, end: number, spread: boolean): number {
  const pages = Math.max(0, end - start + 1)
  if (!spread || pages <= 1) return pages
  return 1 + Math.ceil((pages - 1) / 2)
}
