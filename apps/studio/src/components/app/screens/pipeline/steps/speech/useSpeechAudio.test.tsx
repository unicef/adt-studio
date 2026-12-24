// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { api } from "@/api/client"

vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: "" }) }))
vi.mock("@/hooks/use-outputs", () => ({ useOutputs: () => ({ data: undefined }) }))
const { useSpeechAudio } = await import("./useSpeechAudio")

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it("keeps a clip's audio action and its error in the language it was started in", async () => {
  vi.spyOn(api, "getWordTimestamps").mockResolvedValue({ entries: {} } as never)
  let fail = () => {}
  vi.spyOn(api, "generateGeminiTTSForItem").mockImplementation((() => new Promise((_go, reject) => (fail = () => reject(new Error("no voice"))))) as never)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const { result, rerender } = renderHook(({ language }) => useSpeechAudio("raven", language, "primary"), { wrapper, initialProps: { language: "es" } })
  act(() => result.current.generate.mutate("t1"))
  await waitFor(() => expect(result.current.busy.generating).toBe("t1"))
  rerender({ language: "fr" })
  expect(result.current.busy.generating).toBeUndefined()
  await act(async () => fail())
  await waitFor(() => expect(result.current.generate.isError).toBe(true))
  expect(result.current.errorFor("t1")).toBeUndefined()
  rerender({ language: "es" })
  expect(result.current.errorFor("t1")?.message).toBe("no voice")
})
