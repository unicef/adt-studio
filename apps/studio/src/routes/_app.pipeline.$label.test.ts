import { QueryClient } from "@tanstack/react-query"
import { beforeEach, expect, it, vi } from "vitest"

const getBooks = vi.hoisted(() => vi.fn())
vi.mock("@lingui/react/macro", async () => (await import("@/components/parts/testing/linguiMock")).linguiMock)
vi.mock("@lingui/core/macro", async () => (await import("@/components/parts/testing/linguiMock")).linguiCoreMock)
vi.mock("@/api/client", async (original) => ({ ...(await original<object>()), api: { getBooks } }))
vi.mock("@/components/app/screens/pipeline/shared/ensurePages", () => ({ ensurePages: vi.fn() }))
vi.mock("@/components/app/screens/pipeline/chrome/PipelineChrome", () => ({ PipelineChrome: () => null }))
vi.mock("@/components/app/screens/pipeline/debug/PipelineDebugDock", () => ({ PipelineDebugDock: () => null }))
vi.mock("@/components/app/ui/BootSkeleton", () => ({ PipelineBootSkeleton: () => null }))

import { Route } from "@/routes/_app.pipeline.$label"

const open = (queryClient: QueryClient, label: string) =>
  (Route.options.beforeLoad as unknown as (input: object) => Promise<void>)({ context: { queryClient }, params: { label } })

let queryClient: QueryClient
beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(["books"], [{ label: "raven" }])
  getBooks.mockReset().mockResolvedValue([{ label: "raven" }, { label: "just-added" }])
})

it("opens a book added after the library list was read", async () => {
  await expect(open(queryClient, "just-added")).resolves.toBeUndefined()
})

it("does not read the library again for a book it already knows", async () => {
  await open(queryClient, "raven")
  expect(getBooks).not.toHaveBeenCalled()
})

it("still says when a book does not exist", async () => {
  await expect(open(queryClient, "nowhere")).rejects.toMatchObject({ isNotFound: true })
})
