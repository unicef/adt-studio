import { useMemo } from "react"
import { useLingui } from "@lingui/react/macro"
import { pageNumbersOf } from "./pageJump"

type NamedPage = { pageId: string; pageNumber: number }

/** A page's name, the same on every screen: "Page 6", or "Pages 6–7" for a spread. */
export function usePageWords() {
  const { t } = useLingui()
  return useMemo(() => {
    const ends = (page: NamedPage) => {
      const numbers = pageNumbersOf(page)
      return { count: numbers.length, first: numbers[0], last: numbers[numbers.length - 1] }
    }
    return {
      /** "Pages 4–5" / "Page 1". */
      page: (page: NamedPage) => {
        const { count, first, last } = ends(page)
        return count > 1 ? t`Pages ${first}–${last}` : t`Page ${page.pageNumber}`
      },
      /** "pages 4–5" / "page 1", inside a sentence. */
      pageInText: (page: NamedPage) => {
        const { count, first, last } = ends(page)
        return count > 1 ? t`pages ${first}–${last}` : t`page ${page.pageNumber}`
      },
      /** How many PDF pages it joins, for the verb: "Page 6 is…", "Pages 6–7 are…". */
      size: (page: NamedPage) => ends(page).count,
    }
  }, [t])
}
