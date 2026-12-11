import { useEffect } from "react"
import { useRouter, useSearch } from "@tanstack/react-router"

export type PageLinkStep = "none" | "wait" | "go" | "drop"

/**
 * What a results screen without a page view does with a page link (`?page=`): nothing to do, wait for its
 * pages, scroll to the page then drop the link, or only drop it. `keys` is null while the pages load; a
 * screen that has no page to land on (`follow` false: Glossary, Quizzes) drops it straight away, so the
 * header never names a page the screen isn't showing.
 */
export function pageLinkStep(page: string | null, keys: readonly string[] | null, follow: boolean): PageLinkStep {
  if (!page) return "none"
  if (!follow) return "drop"
  if (keys === null) return "wait"
  return keys.includes(page) ? "go" : "drop"
}

/** Follows a page link once: scrolls to the page (`go`) when it has one, then takes `page` out of the address. */
export function usePageLink(keys: readonly string[] | null, go: ((key: string) => void) | null, follow = true) {
  const router = useRouter()
  const search = useSearch({ strict: false })
  const page = typeof search.page === "string" && search.page ? search.page : null
  const step = pageLinkStep(page, keys, follow && !!go)
  useEffect(() => {
    if (step === "none" || step === "wait" || !page) return
    const frame = requestAnimationFrame(() => {
      if (step === "go") go?.(page)
      void router.navigate({
        to: router.state.location.pathname,
        search: (previous: Record<string, unknown>) => {
          const next = { ...previous }
          delete next.page
          return next
        },
        replace: true,
      } as never)
    })
    return () => cancelAnimationFrame(frame)
  }, [step, page, go, router])
}
