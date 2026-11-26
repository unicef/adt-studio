import { createFileRoute, redirect } from "@tanstack/react-router"
import { StepScreen } from "@/components/app/screens/pipeline/StepScreen"
import { isDockSlug } from "@/components/app/screens/pipeline/shared/plugins"
import { stageOutputQuery } from "@/components/app/screens/pipeline/shared/stageOutput"

const PREFETCH_CAP_MS = 1200

export interface StepSearch {
  page?: string
  /** The selected item of a results screen (lab `resultsview` a), written with replace. */
  sel?: string
  /** Lab `setupux` a: the open lens; b: the open step of the Setup guide. */
  lens?: string
  step?: string
}

export const Route = createFileRoute("/_app/pipeline/$label/$step/")({
  validateSearch: (search: Record<string, unknown>): StepSearch => ({
    ...(typeof search.page === "string" && search.page ? { page: search.page } : {}),
    ...(typeof search.sel === "string" && search.sel ? { sel: search.sel } : {}),
    ...(typeof search.lens === "string" && search.lens ? { lens: search.lens } : {}),
    ...(typeof search.step === "string" && search.step ? { step: search.step } : {}),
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
  component: StepRoute,
})

function StepRoute() {
  const { label, step } = Route.useParams()
  if (!isDockSlug(step)) return null
  return <StepScreen label={label} slug={step} />
}
