// @vitest-environment jsdom
import React, { type ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { api, type SourceAssessmentResponse } from "@/api/client"
import { invalidateBookQueries } from "./run-query-invalidation"
import { useSourceAssessment } from "./use-source-assessment"

vi.mock("@/api/client", () => ({ api: { getSourceAssessment: vi.fn() } }))
afterEach(() => { cleanup(); vi.clearAllMocks() })

const NONE: SourceAssessmentResponse = { version: null, assessment: null, freshness: null }
const assessed = (version: number, freshness: SourceAssessmentResponse["freshness"] = "current") =>
  ({ version, assessment: { schemaVersion: 1 }, freshness }) as unknown as SourceAssessmentResponse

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
