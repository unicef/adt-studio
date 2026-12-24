// @vitest-environment jsdom
import React from "react"
import { act, renderHook } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  packageAdt: vi.fn(),
  warn: vi.fn(),
  running: [] as Array<{ taskId: string; kind: string; status: string }>,
}))

vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: (s: TemplateStringsArray) => s.join("") }) }))
vi.mock("@/api/client", async () => {
  const actual = await vi.importActual<typeof import("@/api/client")>("@/api/client")
  return { ...actual, api: { packageAdt: mocks.packageAdt } }
})
vi.mock("@/hooks/use-book-tasks", () => ({
  bookTasksKey: (label: string) => ["books", label, "tasks"],
  useBookTasks: () => ({ getTask: () => undefined, runningTasks: mocks.running }),
}))
vi.mock("@/lib/packaging-warnings", async () => ({ ...(await vi.importActual<object>("@/lib/packaging-warnings")), toastPackagingWarnings: mocks.warn }))
vi.mock("@/hooks/use-books", () => ({ usePackageAdtStatus: () => ({ data: undefined }) }))

const { ApiError } = await import("@/api/client")
const { usePreviewPackage, BUSY_RETRY_MS, BUSY_RETRY_LIMIT } = await import("./usePreviewPackage")

const busy = () => new ApiError("This book may still be in use", 409, "BOOK_BUSY")

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { ...renderHook(() => usePreviewPackage("raven", true), { wrapper }), client }
}

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  mocks.packageAdt.mockReset()
  mocks.running = []
})
afterEach(() => vi.useRealTimers())

describe("usePreviewPackage while another task holds the book", () => {
  it("keeps building and asks again quietly after BOOK_BUSY", async () => {
    mocks.packageAdt.mockRejectedValueOnce(busy()).mockResolvedValueOnce({ status: "completed", version: "v2" })
    const { result } = setup()
    await flush()
    expect(result.current.status).toBe("packaging")
    expect(result.current.error).toBeNull()
    await flush(BUSY_RETRY_MS)
    expect(mocks.packageAdt).toHaveBeenCalledTimes(2)
    expect(result.current.status).toBe("ready")
    expect(result.current.version).toBe("v2")
  })

  it("waits for a packaging already running before asking again", async () => {
    mocks.running = [{ taskId: "task-2", kind: "package-adt", status: "running" }]
    mocks.packageAdt.mockRejectedValueOnce(busy()).mockResolvedValueOnce({ status: "completed", version: "v3" })
    const { result, rerender } = setup()
    for (let i = 0; i < 5; i++) await flush(BUSY_RETRY_MS)
    expect(mocks.packageAdt).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBe("packaging")
    mocks.running = []
    rerender()
    await flush(BUSY_RETRY_MS)
    expect(mocks.packageAdt).toHaveBeenCalledTimes(2)
    expect(result.current.status).toBe("ready")
  })

  it("gives up with the error once the book stays busy too long", async () => {
    mocks.packageAdt.mockRejectedValue(busy())
    const { result } = setup()
    await flush()
    for (let i = 0; i < BUSY_RETRY_LIMIT; i++) await flush(BUSY_RETRY_MS)
    expect(result.current.status).toBe("error")
    expect(mocks.packageAdt).toHaveBeenCalledTimes(BUSY_RETRY_LIMIT + 1)
  })

  it("shows any other failure at once", async () => {
    mocks.packageAdt.mockRejectedValueOnce(new ApiError("Packaging failed: boom", 500))
    const { result } = setup()
    await flush()
    expect(result.current.status).toBe("error")
    expect(result.current.error).toBe("Packaging failed: boom")
  })
})

it("reads the accessibility findings again and says what was left out after a build", async () => {
  const left = { kind: "orphaned-rendering", pageId: "pg004" }
  const built = { status: "completed", version: "v2", warnings: [left, { kind: "storyboard-source-changed", pageId: "pg002" }] }
  mocks.packageAdt.mockResolvedValueOnce(built)
  const { client, result } = setup()
  const invalidate = vi.spyOn(client, "invalidateQueries")
  await flush()
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["debug", "accessibility", "raven"] })
  // Pages changed since the build are said in the preview itself, not in the pop-up too.
  expect(mocks.warn).toHaveBeenCalledWith({ warnings: [left] }, undefined)
  expect(result.current.sourceChanged).toBe(true)
})
