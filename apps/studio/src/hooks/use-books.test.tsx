// @vitest-environment jsdom
import React, { type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { api } from "@/api/client"
import { useBook, useBooks, useDeleteBook } from "./use-books"
import { clearBookAttentionCollapse, isStageAttentionCollapsed, setStageAttentionCollapsed } from "./use-stage-attention-collapse"

vi.mock("@/api/client", () => ({ api: { getBooks: vi.fn(), getBook: vi.fn(), deleteBook: vi.fn() } }))
afterEach(() => { cleanup(); vi.clearAllMocks() })

it("refreshes an unverified Library summary on SPA return after book access", async () => {
  const pending = { label: "book", storyboardVerificationPending: true, completedStages: [] }
  const verified = { label: "book", completedStages: ["storyboard", "preview"] }
  vi.mocked(api.getBooks).mockResolvedValueOnce([pending] as Awaited<ReturnType<typeof api.getBooks>>)
    .mockResolvedValueOnce([verified] as Awaited<ReturnType<typeof api.getBooks>>)
  vi.mocked(api.getBook).mockResolvedValue(verified as Awaited<ReturnType<typeof api.getBook>>)
  // Match the application's five-minute cache, keeping the same client across
  // navigation. A full page reload would hide this regression.
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 5 * 60 * 1000, retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  try {
    const library = renderHook(() => useBooks(), { wrapper })
    await waitFor(() => expect(library.result.current.data).toEqual([pending]))
    library.unmount()
    const book = renderHook(() => useBook("book"), { wrapper })
    await waitFor(() => expect(book.result.current.isSuccess).toBe(true))
    book.unmount()
    const returned = renderHook(() => useBooks(), { wrapper })
    await waitFor(() => expect(returned.result.current.data).toEqual([verified]))
    expect(api.getBooks).toHaveBeenCalledTimes(2)
  } finally { client.clear() }
})

describe("deleting a book and its remembered collapsed stages", () => {
  const KEY = "adt.stage-attention-collapsed"
  const remembered = () => JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, string[]>
  function mount() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    return { client, hook: renderHook(() => useDeleteBook(), { wrapper }) }
  }
  beforeEach(() => {
    setStageAttentionCollapsed("book-a", "translate", true)
    setStageAttentionCollapsed("book-a", "captions", true)
    setStageAttentionCollapsed("book-b", "captions", true)
  })
  afterEach(() => { for (const book of ["book-a", "book-b"]) clearBookAttentionCollapse(book) })

  it("forgets the deleted book's stages and no other book's", async () => {
    vi.mocked(api.deleteBook).mockResolvedValue(undefined as Awaited<ReturnType<typeof api.deleteBook>>)
    const { client, hook } = mount()
    try {
      await act(async () => { await hook.result.current.mutateAsync("book-a") })
      expect(api.deleteBook).toHaveBeenCalledWith("book-a")
      // A later book reusing the label starts with full boxes.
      expect(isStageAttentionCollapsed("book-a", "translate")).toBe(false)
      expect(isStageAttentionCollapsed("book-a", "captions")).toBe(false)
      expect(isStageAttentionCollapsed("book-b", "captions")).toBe(true)
      expect(remembered()).toEqual({ "book-b": ["captions"] })
    } finally { client.clear() }
  })

  it("keeps the choice when the delete fails: the book is still there", async () => {
    vi.mocked(api.deleteBook).mockRejectedValue(new Error("Book is busy"))
    const { client, hook } = mount()
    try {
      await act(async () => { await expect(hook.result.current.mutateAsync("book-a")).rejects.toThrow("Book is busy") })
      expect(isStageAttentionCollapsed("book-a", "translate")).toBe(true)
      expect(isStageAttentionCollapsed("book-a", "captions")).toBe(true)
      expect(remembered()).toEqual({ "book-a": ["translate", "captions"], "book-b": ["captions"] })
    } finally { client.clear() }
  })
})
