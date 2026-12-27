// @vitest-environment jsdom
import React from "react"
import { act, cleanup, renderHook } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, expect, it, vi } from "vitest"
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: (strings: TemplateStringsArray) => strings[0] }) }))
vi.mock("@/api/client", () => ({ api: { getStepStatus: vi.fn(), prepareStoryboardContext: vi.fn() } }))
import { api } from "@/api/client"
import { useStoryboardProtection } from "./use-storyboard-protection"
afterEach(() => { cleanup(); vi.clearAllMocks() })
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }
it("rejects cancelled explicit preparation even when the transport ignores abort", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const response = deferred<never>()
  vi.mocked(api.prepareStoryboardContext).mockReturnValueOnce(response.promise)
  const hook = renderHook(() => useStoryboardProtection("a"), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
  let pending!: Promise<unknown>
  act(() => { pending = hook.result.current({ kind: "stage" }).catch(error => error); hook.result.current.cancel() })
  await act(async () => response.resolve({ pages: [], contextClosures: [] } as never))
  expect(await pending).toMatchObject({ name: "AbortError" })
  expect(api.getStepStatus).not.toHaveBeenCalled()
  client.clear()
})
it("SB-AC-5: rejects a late A-to-B-to-A protection response even when the API ignores abort", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const response = deferred<never>()
  vi.mocked(api.getStepStatus).mockReturnValueOnce(response.promise)
  const hook = renderHook(({ book }) => useStoryboardProtection(book), { initialProps: { book: "a" }, wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
  let pending!: Promise<unknown>
  act(() => { pending = hook.result.current().catch(error => error) })
  hook.rerender({ book: "b" }); hook.rerender({ book: "a" })
  await act(async () => response.resolve({ storyboardProtection: { pages: [] } } as never))
  expect(await pending).toMatchObject({ name: "AbortError" })
  client.clear()
})
it("SB-AC-5: Cancel invalidates the in-flight read without borrowing cached protection", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const response = deferred<never>()
  vi.mocked(api.getStepStatus).mockReturnValueOnce(response.promise)
  const hook = renderHook(() => useStoryboardProtection("a"), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
  let pending!: Promise<unknown>
  act(() => { pending = hook.result.current().catch(error => error); hook.result.current.cancel() })
  await act(async () => response.resolve({ storyboardProtection: { pages: [] } } as never))
  expect(await pending).toMatchObject({ name: "AbortError" })
  client.clear()
})
