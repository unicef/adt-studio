import { createFileRoute, redirect } from "@tanstack/react-router"
import { isDockSlug } from "@/components/app/screens/pipeline/shared/plugins"
import { stageOutputQuery } from "@/components/app/screens/pipeline/shared/stageOutput"

const PREFETCH_CAP_MS = 1200

export interface StepSearch {
  page?: string
  /** The selected item of a results screen (lab `resultsview` "page"), written with replace. */
  sel?: string
  /** Extract page view: `look` walks only the pages to check, frozen when entered. */
  scope?: "look"
  /** Sectioning grid: the filter chip that is on (`look`, `left-out`, `activities`, `scanned`), so a reload or a link keeps it. */
  filter?: string
}

export const Route = createFileRoute("/_app/pipeline/$label/$step/")({
  validateSearch: (search: Record<string, unknown>): StepSearch => ({
    ...(typeof search.page === "string" && search.page ? { page: search.page } : {}),
    ...(typeof search.sel === "string" && search.sel ? { sel: search.sel } : {}),
    ...(search.scope === "look" ? { scope: "look" as const } : {}),
    ...(typeof search.filter === "string" && /^[a-z-]{1,24}$/.test(search.filter) ? { filter: search.filter } : {}),
  }),
  beforeLoad: ({ params }) => {
    if (!isDockSlug(params.step)) {
      throw redirect({ to: "/pipeline/$label", params: { label: params.label }, replace: true })
    }
  },
  // R01 (round 2): stages with a results rail open on the frame that stays — their output is fetched
  // before the first frame (capped, so a slow server never holds the route).
  loader: async ({ context, params }) => {
    const query = stageOutputQuery(params.label, params.step)
    if (!query) return
    const prefetch = context.queryClient.prefetchQuery({ queryKey: query.queryKey, queryFn: query.queryFn }).catch(() => undefined)
    await Promise.race([prefetch, new Promise((resolve) => setTimeout(resolve, PREFETCH_CAP_MS))])
  },
  // The step screen itself is drawn by the `$step` layout so the settings dialog can open over it.
  component: () => null,
})
