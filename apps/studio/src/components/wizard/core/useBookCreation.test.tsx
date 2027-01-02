// @vitest-environment jsdom
import React, { type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, renderHook } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { api } from "@/api/client"
import { useBookCreation } from "./useBookCreation"

// Only startExtract's boundary is under test: the HTTP call, navigation, the
// create mutation and the credential source are replaced; the hook itself and
// the TanStack Query cache are real.
const { navigate, createBookMutateAsync } = vi.hoisted(() => ({
  navigate: vi.fn(),
  createBookMutateAsync: vi.fn(),
}))

// What the hook links to after creating a book names the settings tabs, which carry translated messages.
vi.mock("@lingui/core/macro", async () => (await import("@/components/app/screens/pipeline/sharing/linguiMock")).coreMacro)
vi.mock("@/api/client", () => ({ api: { runStages: vi.fn() } }))
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }))
vi.mock("@/hooks/use-books", () => ({ useCreateBook: () => ({ mutateAsync: createBookMutateAsync }) }))
// Keeps the wizard presets (and their Lingui macros) out of this test; createBook is not exercised.
vi.mock("./bookCreationConfig", () => ({ buildConfigOverrides: () => ({}) }))
// Synthetic credentials only — never real keys.
vi.mock("@/hooks/use-api-key", () => ({
  useApiKey: () => ({
    apiKey: "sk-test-synthetic",
    hasStructuredTextProvider: true,
    anthropicKey: "",
    googleKey: "",
    customBaseUrl: "",
    customApiKey: "",
    azureKey: "",
    azureRegion: "",
    geminiKey: "",
  }),
}))

type RunStagesResult = Awaited<ReturnType<typeof api.runStages>>

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const accepted = (label: string): RunStagesResult => ({
  id: "run-1",
  status: "queued",
  label,
  fromStage: "extract",
  toStage: "extract",
})

const LABEL = "volcanoes"
const OTHER = "rivers"
const stepStatusKey = (label: string) => ["books", label, "step-status"]
const QUEUED = { stages: { extract: "queued" }, steps: {}, error: null }

let client: QueryClient

function mount() {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(() => useBookCreation(), { wrapper })
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
})

afterEach(() => {
  cleanup()
  client.clear()
  vi.mocked(api.runStages).mockReset()
  navigate.mockReset()
  createBookMutateAsync.mockReset()
})

describe("useBookCreation.startExtract", () => {
  it("seeds a queued Extract status before the extract-only run request and keeps it after kickoff", async () => {
    const kickoff = deferred<RunStagesResult>()
    let statusWhenRequested: unknown = "not requested"
    vi.mocked(api.runStages).mockImplementation(() => {
      statusWhenRequested = client.getQueryData(stepStatusKey(LABEL))
      return kickoff.promise
    })
    const hook = mount()

    let started!: Promise<void>
    act(() => {
      started = hook.result.current.startExtract(LABEL)
    })

    // The cache entry the book page reads is already "queued" while the request is in flight.
    expect(statusWhenRequested).toEqual(QUEUED)
    expect(api.runStages).toHaveBeenCalledTimes(1)
    expect(api.runStages).toHaveBeenCalledWith(
      LABEL,
      "sk-test-synthetic",
      { fromStage: "extract", toStage: "extract" },
      expect.any(Object),
    )

    await act(async () => {
      kickoff.resolve(accepted(LABEL))
      await started
    })

    expect(client.getQueryData(stepStatusKey(LABEL))).toEqual(QUEUED)
    // Kicking off does not open the book or create anything on its own.
    expect(navigate).not.toHaveBeenCalled()
    expect(createBookMutateAsync).not.toHaveBeenCalled()

    hook.unmount()
  })

  it("rolls back only that book's seeded status on a rejected kickoff, rethrows, and seeds again on retry", async () => {
    const bookDetail = { label: LABEL }
    const pages = [{ pageId: "p1" }]
    const otherStatus = { stages: { extract: "running" }, steps: {}, error: null }
    client.setQueryData(["books", LABEL], bookDetail)
    client.setQueryData(["books", LABEL, "pages"], pages)
    client.setQueryData(stepStatusKey(OTHER), otherStatus)

    const failure = new Error("synthetic kickoff failure")
    const firstKickoff = deferred<RunStagesResult>()
    vi.mocked(api.runStages).mockReturnValueOnce(firstKickoff.promise)
    const hook = mount()

    let firstAttempt!: Promise<void>
    act(() => {
      firstAttempt = hook.result.current.startExtract(LABEL)
    })
    expect(client.getQueryData(stepStatusKey(LABEL))).toEqual(QUEUED)

    let caught: unknown
    await act(async () => {
      firstKickoff.reject(failure)
      try {
        await firstAttempt
      } catch (error) {
        caught = error
      }
    })

    // The caller sees the very same error.
    expect(caught).toBe(failure)
    // The seeded status is gone from the cache, not left reading "queued".
    expect(client.getQueryCache().find({ queryKey: stepStatusKey(LABEL), exact: true })).toBeUndefined()
    // The book detail, pages and another book's status stay cached.
    expect(client.getQueryData(["books", LABEL])).toBe(bookDetail)
    expect(client.getQueryData(["books", LABEL, "pages"])).toBe(pages)
    expect(client.getQueryData(stepStatusKey(OTHER))).toBe(otherStatus)

    // A later successful kickoff seeds the queued status again.
    const secondKickoff = deferred<RunStagesResult>()
    vi.mocked(api.runStages).mockReturnValueOnce(secondKickoff.promise)
    let secondAttempt!: Promise<void>
    act(() => {
      secondAttempt = hook.result.current.startExtract(LABEL)
    })
    expect(client.getQueryData(stepStatusKey(LABEL))).toEqual(QUEUED)

    await act(async () => {
      secondKickoff.resolve(accepted(LABEL))
      await secondAttempt
    })

    expect(api.runStages).toHaveBeenCalledTimes(2)
    expect(client.getQueryData(stepStatusKey(LABEL))).toEqual(QUEUED)
    expect(client.getQueryData(stepStatusKey(OTHER))).toBe(otherStatus)
    expect(navigate).not.toHaveBeenCalled()
    expect(createBookMutateAsync).not.toHaveBeenCalled()

    hook.unmount()
  })
})
