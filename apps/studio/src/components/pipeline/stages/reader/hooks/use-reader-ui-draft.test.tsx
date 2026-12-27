// @vitest-environment jsdom
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

const api = vi.hoisted(() => ({
  readerSourceFile: vi.fn(),
  readerSourceTree: vi.fn(),
  saveReaderSource: vi.fn(),
  followGlobalReader: vi.fn(),
}))

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, i) => text + part + String(values[i] ?? ""), ""),
  }),
}))

vi.mock("@/api/client", () => ({
  api,
  apiErrorStatus: (error: unknown) => (error as { status?: number } | null)?.status ?? null,
}))

import { useReaderUiDraft } from "./use-reader-ui-draft"

function deferred() {
  let resolve!: (value: { version: number }) => void
  const promise = new Promise<{ version: number }>((done) => { resolve = done })
  return { promise, resolve }
}

function setup(stored: { content: string; followsGlobal: boolean }) {
  api.readerSourceFile.mockResolvedValue({ path: "reader-ui.json", layer: stored.followsGlobal ? "base" : "book", version: 1, headVersion: 1, outdated: false, content: stored.content, baseHash: null })
  api.readerSourceTree.mockResolvedValue({ followsGlobal: stored.followsGlobal, files: [] })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook(() => useReaderUiDraft("book"), { wrapper })
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset()
})

afterEach(cleanup)

describe("useReaderUiDraft", () => {
  it("AC-38: keeps edits made while a save is running", async () => {
    const { result } = setup({ content: "{}", followsGlobal: true })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    const pending = deferred()
    api.saveReaderSource.mockReturnValue(pending.promise)

    act(() => result.current.setRadius(1))
    act(() => result.current.save())
    act(() => result.current.setFont("serif"))
    await act(async () => {
      pending.resolve({ version: 2 })
      await pending.promise
    })

    await waitFor(() => expect(result.current.isSaving).toBe(false))
    expect(result.current.value).toMatchObject({ radius: 1, font: "serif" })
    expect(result.current.dirty).toBe(true)
  })

  it("AC-38: Reset to default puts a customized book back on the default reader instead of saving an empty design", async () => {
    const { result } = setup({ content: JSON.stringify({ radius: 1 }), followsGlobal: false })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.customized).toBe(true)
    api.followGlobalReader.mockResolvedValue({ version: 2 })

    act(() => result.current.resetToDefaults())
    expect(result.current.dirty).toBe(true)
    await act(async () => {
      await result.current.saveAndStay()
    })

    expect(api.followGlobalReader).toHaveBeenCalledWith("/books/book/reader-source")
    expect(api.saveReaderSource).not.toHaveBeenCalled()
  })

  it("offers Reset on a book left detached with an empty design", async () => {
    const { result } = setup({ content: "{}", followsGlobal: false })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.customized).toBe(true)
    act(() => result.current.resetToDefaults())
    expect(result.current.dirty).toBe(true)
  })

  it("reports that the reader source is missing from this installation", async () => {
    api.readerSourceTree.mockRejectedValue(Object.assign(new Error("unavailable"), { status: 503 }))
    api.readerSourceFile.mockRejectedValue(Object.assign(new Error("unavailable"), { status: 503 }))
    const client = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { result } = renderHook(() => useReaderUiDraft("book"), { wrapper })
    await waitFor(() => expect(result.current.unavailable).toBe(true))
    expect(api.readerSourceTree).toHaveBeenCalledTimes(1)
  })
})
