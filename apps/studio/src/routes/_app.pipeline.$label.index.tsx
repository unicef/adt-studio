import { STEP_PENDING_MS } from "@/components/app/screens/pipeline/shared/stageSwitch"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { WorkspaceScreen } from "@/components/app/screens/pipeline/WorkspaceScreen"
import { lastPage } from "@/components/app/screens/pipeline/shared/workspacePrefs"
import { ensurePages } from "@/components/app/screens/pipeline/shared/ensurePages"
import { pagesQueryOptions } from "@/hooks/use-pages"
import { api } from "@/api/client"
import { getVariant } from "@/components/app/lab/variants"
import { consumeEntryGateSkip, entryStage } from "@/components/app/screens/pipeline/shared/entryGate"

export const Route = createFileRoute("/_app/pipeline/$label/")({
  // The workspace always lives on a page route. This is the entry point every
  // "close" lands on, so it resolves which page that is: the one the canvas was
  // last showing, else the book's first.
  beforeLoad: async ({ context, params }) => {
    // A book whose Extract hasn't run opens on Extract's not-run screen; "close" and the dock's Storyboard skip this once.
    if (!consumeEntryGateSkip()) {
      // One source decides where the book opens: the run status (the same data the stages read), awaited
      // before anything is drawn, so a slow server can't send the same book to a different stage each time.
      const status = await context.queryClient.ensureQueryData({
        queryKey: ["books", params.label, "step-status"],
        queryFn: () => api.getStepStatus(params.label),
      })
      const foundation = entryStage(status.stages, getVariant("entry"))
      if (foundation) {
        throw redirect({
          to: "/pipeline/$label/$step",
          params: { label: params.label, step: foundation },
          replace: true,
        })
      }
    }
    const pages =
      context.queryClient.getQueryData(pagesQueryOptions(params.label).queryKey) ??
      (await ensurePages(context.queryClient, params.label))
    if (pages.length === 0) return
    const remembered = lastPage(params.label)
    const pageId = pages.some((page) => page.pageId === remembered)
      ? remembered!
      : pages[0].pageId
    throw redirect({
      to: "/pipeline/$label/pages/$pageId",
      params: { label: params.label, pageId },
      search: ((previous: Record<string, unknown>) =>
        typeof previous.preview === "string" ? { preview: previous.preview } : {}) as never,
      replace: true,
    })
  },
  component: EmptyWorkspaceRoute,
  // A stage change into the storyboard keeps the stage's picture (the cross-fade) instead of the book's boot skeleton.
  pendingMs: STEP_PENDING_MS,
})

function EmptyWorkspaceRoute() {
  const { label } = Route.useParams()
  return <WorkspaceScreen label={label} pageId={null} />
}
