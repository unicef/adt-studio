// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, expect, it, vi } from "vitest"

const server = vi.hoisted(() => ({ getBookConfig: vi.fn(), updateBookConfig: vi.fn() }))
vi.mock("@/api/client", () => ({ api: server }))
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }) }))

const { usePersistConfig } = await import("./use-persist-config")

const setup = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook(() => usePersistConfig("raven"), { wrapper })
}

beforeEach(() => {
  server.getBookConfig.mockReset()
  server.updateBookConfig.mockReset().mockResolvedValue({ config: {} })
})

// The Languages start page saves by itself as it opens: on a slow read it replaced the whole config with its one field.
it("keeps the book's other settings when it saves before they were read", async () => {
  let answer: (value: unknown) => void = () => {}
  server.getBookConfig.mockReturnValue(new Promise((resolve) => (answer = resolve)))
  const { result } = setup()
  act(() => result.current({ output_languages: ["pt-BR"] }))
  expect(server.updateBookConfig).not.toHaveBeenCalled()
  await act(async () => answer({ config: { start_page: 1, end_page: 30 } }))
  await waitFor(() => expect(server.updateBookConfig).toHaveBeenCalledWith("raven", { start_page: 1, end_page: 30, output_languages: ["pt-BR"] }))
  expect(server.updateBookConfig).toHaveBeenCalledTimes(1)
})

it("saves nothing when the book's settings can't be read", async () => {
  server.getBookConfig.mockRejectedValue(new Error("offline"))
  const { result } = setup()
  await act(async () => result.current({ output_languages: ["pt-BR"] }))
  await waitFor(() => expect(server.getBookConfig).toHaveBeenCalled())
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))))
  expect(server.updateBookConfig).not.toHaveBeenCalled()
})
