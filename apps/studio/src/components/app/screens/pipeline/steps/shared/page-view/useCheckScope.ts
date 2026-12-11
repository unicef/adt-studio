import { useCallback, useEffect, useMemo, useState } from "react"
import { sharedOpen, usePageMotion } from "../pageMotion"
import { usePreparePage } from "../usePreparePage"
import { useNavigate, useSearch } from "@tanstack/react-router"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"

export type CheckScope = "all" | "look"

/**
 * A page view's scope (Extract, later Sectioning; design §2.1): every page, or only the pages to check, kept in the URL as `?scope=look` next to `?page=`.
 * The "To check" list is frozen when the scope is entered (the page ids at that moment), so a page that gets checked
 * stays in the list and "1 of 2" never jumps. It is rebuilt when the scope is left and entered again, or after the
 * grid (the scope leaves the URL when the page closes, and the grid keeps its "to check" filter).
 */
export function useCheckScope({
  label,
  slug,
  pages,
  needsLook,
  ready,
  pageId,
  onBackToGrid,
}: {
  label: string
  slug: string
  pages: readonly PipelinePage[]
  needsLook: ReadonlySet<string>
  /** The left-out review knows which pages need a look (its query has answered). */
  ready: boolean
  pageId: string | null
  /** The page closed while in scope: the grid shows its "to check" filter. */
  onBackToGrid: () => void
}) {
  const search = useSearch({ strict: false }) as { scope?: string }
  const navigate = useNavigate()
  const scope: CheckScope = search.scope === "look" ? "look" : "all"
  const [frozen, setFrozen] = useState<string[] | null>(null)

  const { mark } = usePageMotion(slug, pages)
  const prepare = usePreparePage(label)
  const go = useCallback(
    (next: { page?: string | null; scope?: CheckScope }, replace: boolean) => {
      const nav = (viewTransition: boolean) =>
        navigate({
          to: "/pipeline/$label/$step",
          params: { label, step: slug },
          search: (prev) => ({
            ...prev,
            ...(next.page !== undefined ? { page: next.page ?? undefined } : {}),
            ...(next.scope !== undefined ? { scope: next.scope === "look" ? ("look" as const) : undefined } : {}),
          }),
          replace,
          viewTransition,
        })
      // Lab `pagemotion` A / B: a page move animates (opening from the grid, the rail, entering the scope);
      // B's open from the grid grows the clicked card (see pageMotion.ts).
      const moves = next.page !== undefined && next.page !== pageId
      const motion = moves ? mark(pageId, next.page ?? null) : "today"
      const target = next.page
      if (motion === "b" && pageId === null && target) return sharedOpen(target, () => prepare(target), () => nav(true))
      void nav(motion !== "today")
    },
    [navigate, label, slug, mark, pageId, prepare],
  )

  // Freeze the list once the review knows the pages; drop it when the scope is left.
  const lookIds = useMemo(() => pages.filter((page) => needsLook.has(page.pageId)).map((page) => page.pageId), [pages, needsLook])
  if (scope === "all" && frozen !== null) setFrozen(null)
  if (scope === "look" && frozen === null && ready && lookIds.length > 0) setFrozen(lookIds)

  // A scope URL without anything to check, or on a page outside the list, falls back to all pages.
  useEffect(() => {
    if (search.scope !== "look") return
    if (!pageId) {
      onBackToGrid()
      go({ scope: "all" }, true)
      return
    }
    if (!ready) return
    if (frozen === null ? lookIds.length === 0 : !frozen.includes(pageId)) go({ scope: "all" }, true)
  }, [search.scope, pageId, ready, frozen, lookIds.length, go, onBackToGrid])

  const byId = useMemo(() => new Map(pages.map((page) => [page.pageId, page])), [pages])
  const list = useMemo(
    () => (scope === "look" && frozen ? frozen.flatMap((id) => byId.get(id) ?? []) : (pages as PipelinePage[])),
    [scope, frozen, byId, pages],
  )
  const inScope = scope === "look" && frozen !== null
  const position = pageId ? list.findIndex((page) => page.pageId === pageId) + 1 : 0

  /** Enter the scope, at this page or at the nearest page to check. */
  const enter = useCallback(
    (from: PipelinePage | null) => {
      if (lookIds.length === 0) return
      setFrozen(lookIds)
      const here = from && lookIds.includes(from.pageId) ? from.pageId : null
      const after = from ? pages.find((page) => page.pageNumber > from.pageNumber && needsLook.has(page.pageId)) : null
      const target = here ?? after?.pageId ?? lookIds[0]
      go({ page: target, scope: "look" }, target === pageId)
    },
    [lookIds, pages, needsLook, go, pageId],
  )
  const leave = useCallback(() => go({ scope: "all" }, true), [go])
  /** Open a page from the grid; the grid's "to check" filter opens it in scope. */
  const openFromGrid = useCallback((target: string, look: boolean) => go({ page: target, scope: look ? "look" : "all" }, false), [go])
  /** Open a page from the rail: one outside the list leaves the scope (nothing else moves). */
  const openFromRail = useCallback(
    (target: string) => go({ page: target, scope: inScope && frozen && !frozen.includes(target) ? "all" : undefined }, true),
    [go, inScope, frozen],
  )

  return {
    scope: inScope ? ("look" as const) : ("all" as const),
    /** The frozen "To check" list (in scope) or every page: what ‹ › walk. */
    list,
    lookIds: frozen ?? lookIds,
    position,
    total: list.length,
    enter,
    leave,
    openFromGrid,
    openFromRail,
  }
}

export type CheckScopeApi = ReturnType<typeof useCheckScope>
