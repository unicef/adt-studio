// @vitest-environment jsdom
import type { ReactNode } from "react"
import { QueryClient } from "@tanstack/react-query"
import { createMemoryHistory, createRootRouteWithContext, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router"
import { cleanup, render, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

const announce = vi.hoisted(() => vi.fn())
const books = [{ label: "raven", title: "Hyena and Raven" }]
vi.mock("@lingui/react/macro", async () => (await import("@/components/parts/testing/linguiMock")).linguiMock)
vi.mock("@lingui/core/macro", async () => (await import("@/components/parts/testing/linguiMock")).linguiCoreMock)
vi.mock("@/components/a11y/LiveRegionAnnouncer", () => ({ useAnnouncer: () => ({ announce }) }))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (stage: string) => ({ storyboard: "Storyboard", glossary: "Glossary" })[stage] ?? stage }))
vi.mock("@/hooks/use-books", () => ({ booksQueryOptions: () => ({ queryKey: ["books"], queryFn: () => books }), useBooks: () => ({ data: books }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRunStatus: () => ({ isRunning: false }), BookRunProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock("@/components/app/screens/pipeline/shared/ensurePages", () => ({ ensurePages: vi.fn() }))
vi.mock("@/components/app/screens/pipeline/canvas/warmCanvasPage", () => ({ useWarmCanvasPage: vi.fn() }))
vi.mock("@/components/app/screens/pipeline/runs/ProtectedRunConsent", () => ({ ProtectedRunConsentProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock("@/components/app/screens/pipeline/chrome/PipelineChrome", () => ({ PipelineChrome: ({ children }: { children: ReactNode }) => children }))
vi.mock("@/components/app/screens/pipeline/debug/PipelineDebugDock", () => ({ PipelineDebugDock: ({ children }: { children: ReactNode }) => children }))
vi.mock("@/components/pipeline/components/PageErrorDecisionDialog", () => ({ PageErrorDecisionDialog: () => null }))
vi.mock("@/components/app/ui/BootSkeleton", () => ({ PipelineBootSkeleton: () => null }))
vi.mock("@/components/app/ui/ScreenFallback", () => ({ ScreenFallback: () => null }))

import { Route as BookRoute } from "@/routes/_app.pipeline.$label"

afterEach(() => {
  cleanup()
  announce.mockReset()
})

/** The real book route, with the addresses under it, as routeTree.gen.ts puts them together. */
function openAt(path: string) {
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({ component: Outlet })
  const app = createRoute({ getParentRoute: () => root, id: "/_app", component: Outlet })
  const book = BookRoute.update({ id: "/pipeline/$label", path: "/pipeline/$label", getParentRoute: () => app } as never)
  const under = ["sharing", "pages/$pageId", "$step"].map((child) => createRoute({ getParentRoute: () => book, path: child, component: () => null } as never))
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([book.addChildren(under as never)])]) as never,
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { queryClient: new QueryClient() } as never,
  })
  render(<RouterProvider router={router as never} />)
}

it.each([
  ["/pipeline/raven/sharing", "Sharing · Hyena and Raven"],
  ["/pipeline/raven/pages/pg003", "Storyboard · Hyena and Raven"],
  ["/pipeline/raven/glossary", "Glossary · Hyena and Raven"],
])("%s is titled and announced as %s", async (path, title) => {
  openAt(path)
  await waitFor(() => expect(document.title.startsWith(`${title} · ADT Studio`)).toBe(true))
  expect(announce).toHaveBeenCalledExactlyOnceWith(title)
})
