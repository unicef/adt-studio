import { createFileRoute, Link, Outlet, notFound, useMatchRoute, useParams } from "@tanstack/react-router"
import { Trans, useLingui } from "@lingui/react/macro"
import { PageErrorDecisionDialog } from "@/components/pipeline/components/PageErrorDecisionDialog"
import { BookRunProvider, useBookRunStatus } from "@/hooks/use-book-run"
import { booksQueryOptions, useBooks } from "@/hooks/use-books"
import { ensurePages } from "@/components/app/screens/pipeline/shared/ensurePages"
import { PipelineDebugDock } from "@/components/app/screens/pipeline/debug/PipelineDebugDock"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { usePageTitle } from "@/hooks/use-page-title"
import { ScreenFallback } from "@/components/app/ui/ScreenFallback"
import { PipelineBootSkeleton } from "@/components/app/ui/BootSkeleton"
import { APP_PATHS } from "@/components/app/nav"
import { PipelineChrome } from "@/components/app/screens/pipeline/chrome/PipelineChrome"
import { useWarmCanvasPage } from "@/components/app/screens/pipeline/canvas/warmCanvasPage"
import { ProtectedRunConsentProvider } from "@/components/app/screens/pipeline/runs/ProtectedRunConsent"

export const Route = createFileRoute("/_app/pipeline/$label")({
  beforeLoad: async ({ context, params }) => {
    const listed = (books: { label: string }[]) => books.some((book) => book.label === params.label)
    // A book added a moment ago is not in the cached library list yet: ask again before saying it does not exist.
    if (
      !listed(await context.queryClient.ensureQueryData(booksQueryOptions())) &&
      !listed(await context.queryClient.fetchQuery({ ...booksQueryOptions(), staleTime: 0 }))
    ) {
      throw notFound()
    }
    // A book with no extraction has no page database yet, so this 404s. That is
    // a legitimate state — the workspace opens on its empty canvas — so warming
    // the cache here must not fail the route.
    await ensurePages(context.queryClient, params.label)
  },
  component: PipelineLayout,
  pendingComponent: PipelineBootSkeleton,
  pendingMs: 120,
  // The router types a route error as `unknown` (anything can be thrown in a loader).
  errorComponent: ({ error }) => <ScreenFallback error={error instanceof Error ? error : new Error(String(error))} />,
  notFoundComponent: BookNotFound,
})

function BookNotFound() {
  return (
    <div className="grid h-full place-items-center gap-3 p-6 text-center text-sm">
      <p className="text-muted-foreground">
        <Trans>This book is not in your library.</Trans>
      </p>
      <Link to={APP_PATHS.library} className="font-semibold text-brand-700 hover:underline">
        <Trans>Back to library</Trans>
      </Link>
    </div>
  )
}

function PipelineLayout() {
  const { label } = Route.useParams()
  const bookRun = useBookRunStatus(label)
  const booksQuery = useBooks()
  const book = booksQuery.data?.find((entry) => entry.label === label)

  const { step } = useParams({ strict: false }) as { step?: string }
  const { t } = useLingui()
  const sharing = !!useMatchRoute()({ to: "/pipeline/$label/sharing" })
  // Said on every change of step: without it a screen reader gives no sign that the view changed (as develop).
  usePageTitle(`${sharing ? t`Sharing` : getStageLabelI18n(step ?? "storyboard")} · ${book?.title ?? label}`)
  useWarmCanvasPage(label)

  return (
    <BookRunProvider value={bookRun}>
      <ProtectedRunConsentProvider key={label} label={label}>
        <PipelineDebugDock label={label} isRunning={bookRun.isRunning}>
          <PipelineChrome label={label}>
            <Outlet />
          </PipelineChrome>
        </PipelineDebugDock>
      </ProtectedRunConsentProvider>
      <PageErrorDecisionDialog />
    </BookRunProvider>
  )
}
