import { STEP_PENDING_MS } from "@/components/app/screens/pipeline/shared/stageSwitch"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { isDockSlug } from "@/components/app/screens/pipeline/shared/plugins"
import { stageOutputQuery } from "@/components/app/screens/pipeline/shared/stageOutput"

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
  // R01 (round 2): stages that can be idle with results fetch their output as the route starts, so the step's
  // first frame is usually the one that stays. Not awaited: holding the route made the book's pending skeleton
  // show between stages, then the step's own loader — two placeholders. The stage change's cross-fade holds the
  // old picture while this loads instead (`switchStage`), and the step's loader takes the shape `stageShape` says.
  loader: ({ context, params }) => {
    const query = stageOutputQuery(params.label, params.step)
    if (query) void context.queryClient.prefetchQuery({ queryKey: query.queryKey, queryFn: query.queryFn }).catch(() => undefined)
  },
  // A stage change never shows the book's boot skeleton: the step draws its own one placeholder (`stageShape`)
  // and the stage cross-fade holds the old picture meanwhile (`switchStage`).
  pendingMs: STEP_PENDING_MS,
  // The step screen itself is drawn by the `$step` layout so the settings dialog can open over it.
  component: () => null,
})
