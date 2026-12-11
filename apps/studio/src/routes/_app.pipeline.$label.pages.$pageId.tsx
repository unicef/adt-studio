import { STEP_PENDING_MS } from "@/components/app/screens/pipeline/shared/stageSwitch"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { WorkspaceScreen } from "@/components/app/screens/pipeline/WorkspaceScreen"
import { ensurePages } from "@/components/app/screens/pipeline/shared/ensurePages"
import { pagesQueryOptions } from "@/hooks/use-pages"

export const Route = createFileRoute("/_app/pipeline/$label/pages/$pageId")({
  beforeLoad: async ({ context, params }) => {
    const pages =
      context.queryClient.getQueryData(pagesQueryOptions(params.label).queryKey) ??
      (await ensurePages(context.queryClient, params.label))
    if (!pages.some((page) => page.pageId === params.pageId)) {
      throw redirect({ to: "/pipeline/$label", params: { label: params.label }, replace: true })
    }
  },
  component: PageWorkspaceRoute,
  // A stage change into the storyboard keeps the stage's picture (the cross-fade) instead of the book's boot skeleton.
  pendingMs: STEP_PENDING_MS,
})

function PageWorkspaceRoute() {
  const { label, pageId } = Route.useParams()
  return <WorkspaceScreen label={label} pageId={pageId} />
}
