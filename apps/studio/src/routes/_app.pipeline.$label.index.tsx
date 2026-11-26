import { createFileRoute, redirect } from "@tanstack/react-router"
import { WorkspaceScreen } from "@/components/app/screens/pipeline/WorkspaceScreen"
import { lastPage } from "@/components/app/screens/pipeline/shared/workspacePrefs"
import { ensurePages } from "@/components/app/screens/pipeline/shared/ensurePages"
import { pagesQueryOptions } from "@/hooks/use-pages"
import { api } from "@/api/client"
import { STAGE_ORDER } from "@adt/types"
import { getVariant } from "@/components/app/lab/variants"
import { consumeEntryGateSkip } from "@/components/app/screens/pipeline/shared/entryGate"

/** Stages the gated entry sends a book to until they are done; after them the book opens on the storyboard. */
const GATED_FOUNDATIONS = new Set<string>(["extract", "sectioning"])

export const Route = createFileRoute("/_app/pipeline/$label/")({
  // The workspace always lives on a page route. This is the entry point every
  // "close" lands on, so it resolves which page that is: the one the canvas was
  // last showing, else the book's first.
  beforeLoad: async ({ context, params }) => {
    if (getVariant("entry") !== "current" && !consumeEntryGateSkip()) {
      // One source decides where the book opens: the run status (the same data the stages read), awaited
      // before anything is drawn, so a slow server can't send the same book to a different stage each time.
      const status = await context.queryClient.ensureQueryData({
        queryKey: ["books", params.label, "step-status"],
        queryFn: () => api.getStepStatus(params.label),
      })
      const foundation = STAGE_ORDER.find((stage) => GATED_FOUNDATIONS.has(stage) && status.stages[stage] !== "done")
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
})

function EmptyWorkspaceRoute() {
  const { label } = Route.useParams()
  return <WorkspaceScreen label={label} pageId={null} />
}
