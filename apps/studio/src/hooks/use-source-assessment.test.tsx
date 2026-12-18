// @vitest-environment jsdom
import React, { type ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { api, type SourceAssessmentResponse } from "@/api/client"
import { invalidateBookQueries } from "./run-query-invalidation"
import { useApplySpreads, useReassessSource, useSourceAssessment } from "./use-source-assessment"

vi.mock("@/api/client", () => ({ api: { applySpreads: vi.fn(), getSourceAssessment: vi.fn(), reassessSource: vi.fn() } }))
afterEach(() => { cleanup(); vi.clearAllMocks() })

const NONE: SourceAssessmentResponse = { version: null, assessment: null, freshness: null, assessedWith: null }
const assessed = (version: number, freshness: SourceAssessmentResponse["freshness"] = "current") =>
  ({ version, assessment: { schemaVersion: 1 }, freshness, assessedWith: { olderRules: false, differentSettings: false } }) as unknown as SourceAssessmentResponse

/** Watches a query, so that invalidating it fetches it again. */
function useQueryObserver(client: QueryClient, queryKey: string[], queryFn: () => Promise<unknown>) {
  return useQuery({ queryKey, queryFn }, client)
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 5 * 60 * 1000, retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { client, wrapper }
}

it("reads the book's source assessment with its freshness", async () => {
  vi.mocked(api.getSourceAssessment).mockResolvedValue(assessed(2, "pages-changed"))
  const { client, wrapper } = setup()
  try {
    const { result } = renderHook(() => useSourceAssessment("book"), { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual(assessed(2, "pages-changed"))
    expect(vi.mocked(api.getSourceAssessment).mock.calls[0][0]).toBe("book")
    // The request can be cancelled with the query.
    expect(vi.mocked(api.getSourceAssessment).mock.calls[0][1]).toBeInstanceOf(AbortSignal)
  } finally { client.clear() }
})

it("is read again when a run of the book ends, with the book's other data", async () => {
  vi.mocked(api.getSourceAssessment).mockResolvedValueOnce(NONE).mockResolvedValueOnce(assessed(1))
  const { client, wrapper } = setup()
  try {
    const { result } = renderHook(() => useSourceAssessment("book"), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual(NONE))

    // Extract completed: the refresh every finished run makes.
    await invalidateBookQueries(client, "book")
    await waitFor(() => expect(result.current.data).toEqual(assessed(1)))
    expect(api.getSourceAssessment).toHaveBeenCalledTimes(2)

    // Another book's run leaves it alone.
    await invalidateBookQueries(client, "other-book")
    expect(api.getSourceAssessment).toHaveBeenCalledTimes(2)
  } finally { client.clear() }
})

it("asks nothing without a book, or when it is turned off", async () => {
  const { client, wrapper } = setup()
  try {
    renderHook(() => useSourceAssessment(""), { wrapper })
    renderHook(() => useSourceAssessment("book", { enabled: false }), { wrapper })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(api.getSourceAssessment).not.toHaveBeenCalled()
  } finally { client.clear() }
})

it("a Reassess shows its answer at once and has everything that counts from the assessment read again", async () => {
  vi.mocked(api.getSourceAssessment).mockResolvedValue(assessed(1, "pages-changed"))
  vi.mocked(api.reassessSource).mockResolvedValue(assessed(2))
  const { client, wrapper } = setup()
  const reads = { pages: vi.fn(async () => []), stepStatus: vi.fn(async () => ({})), library: vi.fn(async () => []), otherBook: vi.fn(async () => []) }
  try {
    const { result } = renderHook(() => ({ read: useSourceAssessment("book"), reassess: useReassessSource("book") }), { wrapper })
    await waitFor(() => expect(result.current.read.data).toEqual(assessed(1, "pages-changed")))
    await client.fetchQuery({ queryKey: ["books", "book", "pages"], queryFn: reads.pages })
    await client.fetchQuery({ queryKey: ["books", "book", "step-status"], queryFn: reads.stepStatus })
    await client.fetchQuery({ queryKey: ["books"], queryFn: reads.library })
    await client.fetchQuery({ queryKey: ["books", "other-book", "pages"], queryFn: reads.otherBook })
    // The observers that make an invalidated query fetch again.
    renderHook(() => [
      useQueryObserver(client, ["books", "book", "pages"], reads.pages),
      useQueryObserver(client, ["books", "book", "step-status"], reads.stepStatus),
      useQueryObserver(client, ["books"], reads.library),
      useQueryObserver(client, ["books", "other-book", "pages"], reads.otherBook),
    ], { wrapper })

    // The answer is shown before the read that follows it returns.
    vi.mocked(api.getSourceAssessment).mockReturnValue(new Promise(() => {}))
    await act(async () => { await result.current.reassess.mutateAsync() })

    expect(api.reassessSource).toHaveBeenCalledWith("book")
    // The read that follows never returns here, so this is the mutation's own answer.
    await waitFor(() => expect(result.current.read.data).toEqual(assessed(2)))
    await waitFor(() => expect(reads.pages).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(reads.stepStatus).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(reads.library).toHaveBeenCalledTimes(2))
    expect(reads.otherBook).toHaveBeenCalledTimes(1)
  } finally { client.clear() }
})

it("a Reassess that is refused leaves the assessment as it was", async () => {
  vi.mocked(api.getSourceAssessment).mockResolvedValue(assessed(1))
  vi.mocked(api.reassessSource).mockRejectedValue(new Error("EXTRACTION_INCOMPLETE"))
  const { client, wrapper } = setup()
  try {
    const { result } = renderHook(() => ({ read: useSourceAssessment("book"), reassess: useReassessSource("book") }), { wrapper })
    await waitFor(() => expect(result.current.read.data).toEqual(assessed(1)))

    await act(async () => { await result.current.reassess.mutateAsync().catch(() => {}) })

    await waitFor(() => expect(result.current.reassess.isError).toBe(true))
    expect(result.current.read.data).toEqual(assessed(1))
    expect(api.getSourceAssessment).toHaveBeenCalledTimes(1)
  } finally { client.clear() }
})

it.each([true, false])("refreshes assessment surfaces after a spread splice (success %s)", async (success) => {
  const { client, wrapper } = setup()
  const keys = [["books"], ["books", "book"], ...["pages", "source-assessment", "step-status"].map(key => ["books", "book", key])]
  const other = ["books", "another", "source-assessment"]
  try {
    for (const key of [...keys, other]) client.setQueryData(key, {})
    if (success) vi.mocked(api.applySpreads).mockResolvedValueOnce({ merged: 1, removed: 2, pageCount: 7 })
    else vi.mocked(api.applySpreads).mockRejectedValueOnce(new Error("partial splice"))
    const { result } = renderHook(() => useApplySpreads("book"), { wrapper })
    await act(async () => { await result.current.mutateAsync([4]).catch(() => {}) })
    expect(api.applySpreads).toHaveBeenCalledWith("book", [4])
    for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true)
    expect(client.getQueryState(other)?.isInvalidated).toBe(false)
  } finally { client.clear() }
})
