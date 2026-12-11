import { useCallback, useEffect, useRef } from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { usePipelineState } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { sharedBack, sharedOpen, usePageMotion } from "./pageMotion"
import { usePreparePage } from "./usePreparePage"

export interface PageParam {
  pageParam: string | null
  openPage: (pageId: string) => void
  stepPage: (pageId: string) => void
  closeDetail: () => void
}

export function usePageParam(label: string, slug: string, { viewTransition = true }: { viewTransition?: boolean } = {}): PageParam {
  const search = useSearch({ strict: false })
  const navigate = useNavigate()
  const { pages } = usePipelineState(label)
  const { mark } = usePageMotion(slug, pages)
  const prepare = usePreparePage(label)

  const pageParam = typeof search.page === "string" && search.page ? search.page : null

  const go = useCallback(
    (page: string | null, replace: boolean, transition = false) =>
      navigate({
        to: "/pipeline/$label/$step",
        params: { label, step: slug },
        search: (prev) => ({ ...prev, page: page ?? undefined }),
        replace,
        viewTransition: transition,
      }),
    [navigate, label, slug],
  )

  const detailOpen = pageParam !== null
  // A page panel (Old grid+ panel / split) slides in over the grid that stays: no view transition.
  // Lab `pagemotion` (see pageMotion.ts): under A / B moving from page to page animates too, and B's open and back
  // start their own transition so the shared picture can arrive first.
  const openPage = useCallback(
    (pageId: string) => {
      const motion = mark(pageParam, pageId)
      if (motion === "b" && !detailOpen && viewTransition) return sharedOpen(pageId, () => prepare(pageId), () => go(pageId, false, true))
      void go(pageId, false, viewTransition && (!detailOpen || motion !== "today"))
    },
    [go, detailOpen, viewTransition, mark, pageParam, prepare],
  )
  const stepPage = useCallback((pageId: string) => void go(pageId, true, mark(pageParam, pageId) !== "today"), [go, mark, pageParam])
  const closeDetail = useCallback(() => {
    const motion = mark(pageParam, null)
    if (motion === "b" && pageParam && viewTransition) return sharedBack(pageParam, () => go(null, false, true))
    void go(null, false, viewTransition)
  }, [go, viewTransition, mark, pageParam])

  return { pageParam, openPage, stepPage, closeDetail }
}

export function useDetailFocus(pageParam: string | null) {
  const lastOpened = useRef<string | null>(null)
  useEffect(() => {
    let frame = 0
    if (pageParam) {
      lastOpened.current = pageParam
      frame = requestAnimationFrame(() => {
        // Lab left rail: a page opened from the rail's arrow keys keeps the focus in the rail (left-rail §2.8).
        if (document.activeElement?.closest("nav[data-rail-form], [data-rail-handle]")) return
        // Old grid+ panel / split: the page panel takes the focus, unless it already holds it (← / → inside it).
        const panel = document.querySelector<HTMLElement>("[data-page-panel]")
        if (panel) {
          if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true })
          return
        }
        document.querySelector<HTMLElement>("[data-step-heading]")?.focus({ preventScroll: true })
      })
    } else if (lastOpened.current) {
      const pageId = lastOpened.current
      frame = requestAnimationFrame(() => {
        // Lab `resultsview` "page": the results screen puts the focus back on its own card (RV03).
        if (document.querySelector("[data-results-frame]")) return
        const card = document.querySelector<HTMLElement>(`[data-page-card="${CSS.escape(pageId)}"]`)
        if (!card) {
          document.querySelector<HTMLElement>("[data-step-heading]")?.focus({ preventScroll: true })
          return
        }
        // Old grid+ keeps its own scroll (the grid stayed under the panel, or was put back where it was).
        if (card.closest("[data-oldgrid]")) {
          const focusable = card.matches("button") ? card : card.querySelector<HTMLElement>("[data-card-open]")
          ;(focusable ?? card).focus({ preventScroll: true })
          return
        }
        card.scrollIntoView({ block: "center" })
        card.focus({ preventScroll: true })
      })
    }
    return () => cancelAnimationFrame(frame)
  }, [pageParam])
}
