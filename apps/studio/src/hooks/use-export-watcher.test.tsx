// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ saveFile: vi.fn(), electron: true, toast: vi.fn() }))
vi.mock("@lingui/core/macro", () => ({ msg: (parts: TemplateStringsArray) => parts.join("") }))
vi.mock("@lingui/react", () => ({ useLingui: () => ({ i18n: { _: (text: string) => text } }) }))
vi.mock("@/api/client", () => ({
  api: { prepareExport: async () => ({}), exportAdt: async () => (mocks.electron ? { arrayBuffer: async () => new ArrayBuffer(1) } : null) },
}))
vi.mock("@/lib/packaging-warnings", () => ({ toastPackagingWarnings: mocks.toast }))
vi.mock("@/lib/utils", () => ({ isElectron: () => mocks.electron }))
vi.mock("./use-book-tasks", () => ({ useBookTasks: () => ({ getTask: () => undefined }) }))
const { useExportWatcherSetup } = await import("./use-export-watcher")
afterEach(cleanup)

const start = async () => {
  ;(window as unknown as { api: unknown }).api = { saveFile: mocks.saveFile }
  const client = new QueryClient()
  client.setQueryData(["books", "raven", "pages"], [{ pageId: "pg003", pageNumber: 31 }])
  const { result } = renderHook(() => useExportWatcherSetup("raven"), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
  await act(async () => result.current.startExport("adt"))
  await waitFor(() => expect(result.current.isPreparing).toBe(false))
  return result
}

it("is done when the file is saved, not when the save dialog opens", async () => {
  let answer = (_: string | null) => {}
  mocks.saveFile.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
  const result = await start()
  expect(result.current.saved).toBeNull()
  await act(async () => answer("/books/raven-adt.zip"))
  expect(result.current.saved).toEqual({ format: "adt" })
})

it("isn't done when the save dialog is cancelled", async () => {
  mocks.saveFile.mockResolvedValue(null)
  const result = await start()
  expect(result.current).toMatchObject({ saved: null, error: null })
})

it("is done in the browser once the download starts", async () => {
  mocks.electron = false
  const result = await start()
  expect(result.current.saved).toEqual({ format: "adt" })
})

it("names the pages of its warnings by number, or by id when the book no longer lists them", async () => {
  mocks.saveFile.mockResolvedValue(null)
  await start()
  const pageName = mocks.toast.mock.lastCall![2]
  expect([pageName("pg003"), pageName("gone")]).toEqual(["31", "gone"])
})
