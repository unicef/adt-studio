// @vitest-environment jsdom
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { api } from "@/api/client"
import { useReaderStatus } from "./use-reader-status"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it.each([
  [{ available: true, followsGlobal: true }, { customized: false, hidden: false }],
  [{ available: true, followsGlobal: false }, { customized: true, hidden: false }],
  [{ available: false, followsGlobal: true }, { customized: false, hidden: true }],
  [{ available: false, followsGlobal: false }, { customized: true, hidden: false }],
])("AC-41: status %j gives %j", async (status, expected) => {
  const read = vi.spyOn(api, "readerSourceStatus").mockResolvedValue(status)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useReaderStatus("book"), { wrapper })

  expect(result.current).toEqual({ customized: false, hidden: false })
  await waitFor(() => expect(read).toHaveBeenCalledWith("/books/book/reader-source"))
  await waitFor(() => expect(result.current).toEqual(expected))
})
