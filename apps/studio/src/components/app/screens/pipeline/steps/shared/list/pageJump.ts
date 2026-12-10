export function pageNumbersOf(page: { pageId: string; pageNumber: number }): number[] {
  const digits = page.pageId.replace(/^pg/, "").match(/\d{3}/g)
  const numbers = digits ? digits.map(Number) : []
  return numbers.includes(page.pageNumber) ? numbers : [page.pageNumber, ...numbers]
}

export function findPageByNumber<P extends { pageId: string; pageNumber: number }>(pages: readonly P[], value: string): P | null {
  const wanted = Number.parseInt(value.trim(), 10)
  if (!Number.isFinite(wanted)) return null
  return pages.find((page) => pageNumbersOf(page).includes(wanted)) ?? null
}

/**
 * The grid's Find: a bare number finds pages the way Go to page does (any page whose range holds it, so joined
 * pages answer to both numbers), and only falls back to the text when no page has that number. Words search the text.
 */
export function pageQueryMatcher<P extends { pageId: string; pageNumber: number }>(pages: readonly P[], query: string, textOf: (page: P) => string): (page: P) => boolean {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return () => true
  if (/^\d+$/.test(needle)) {
    const wanted = Number(needle)
    if (pages.some((page) => pageNumbersOf(page).includes(wanted))) return (page) => pageNumbersOf(page).includes(wanted)
  }
  return (page) => textOf(page).toLocaleLowerCase().includes(needle)
}
