import { useEffect, useRef } from "react"
import { useRouterState } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import { api, type PageSummaryItem } from "@/api/client"
import { getScenario, startScenario, stopScenario } from "./simulate"
import { stepOf, useVariant } from "./variants"
import { failScenario } from "./failScenario"

/**
 * Lab `failsim`: keeps a FaultScenario for the open stage in the chosen state, so every outcome is
 * reachable on every stage. Back to "real" removes the scenario it made (never one a link set).
 */
export function FailSimDriver() {
  const kind = useVariant("failsim")
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const queryClient = useQueryClient()
  const book = pathname.match(/^\/pipeline\/([^/]+)/)?.[1] ?? null
  const step = stepOf(pathname)
  const slug = step?.slug === "storyboard" ? "storyboard" : (step?.slug ?? null)
  const applied = useRef<string | null>(null)

  useEffect(() => {
    const current = getScenario()
    const mine = current?.kind === "fault" && current.origin === "failsim"
    if (kind === "real" || !book || !slug) {
      if (mine) stopScenario()
      applied.current = null
      return
    }
    const key = `${book}|${slug}|${kind}`
    if (applied.current === key && mine) return
    applied.current = key
    // Already running from the link (frame.ts) and complete: keep it (restarting would refetch the screen).
    const runningKey = mine ? (current.failKey ?? "") : ""
    if ((runningKey === key && kind !== "partial") || runningKey === `${key}+ids`) return
    let cancelled = false
    let started = false
    const cached = queryClient.getQueryData<PageSummaryItem[]>(["books", book, "pages"])
    const pages = cached && cached.length > 0 ? Promise.resolve(cached) : api.getPages(book).catch(() => [] as PageSummaryItem[])
    void pages.then((list) => {
      if (cancelled) return
      started = true
      const scenario = failScenario(book, slug, kind, list)
      if (scenario) startScenario(scenario)
      else if (mine) stopScenario()
    })
    return () => {
      cancelled = true
      // A run cancelled before it started its scenario (StrictMode's first effect run) must not count as applied.
      if (!started) applied.current = null
    }
  }, [kind, book, slug, queryClient])

  return null
}
