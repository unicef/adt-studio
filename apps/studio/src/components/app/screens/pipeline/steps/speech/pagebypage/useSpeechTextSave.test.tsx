// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { api, type TextCatalogResponse } from "@/api/client"
import { useSpeechTextSave } from "./useSpeechTextSave"

const KEY = ["books", "raven", "text-catalog"]
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** A clip has the same id in both languages; Spanish is at version 7 and French at 2. A save waits until the test lets it through. */
function setup() {
  const block = (version: number) => ({ version, sourceSignature: "s1", entries: [{ id: "t1", displayText: "x", speechText: "x" }] })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(KEY, { entries: [], version: 1, translations: {}, speechTexts: { es: block(7), fr: block(2) } } as unknown as TextCatalogResponse)
  const waiting: { go: () => void; fail: () => void }[] = []
  const update = vi.spyOn(api, "updateCoreTtsEntry").mockImplementation((async (_label: string, _language: string, id: string, text: string, baseVersion: number) => {
    await new Promise<void>((go, reject) => waiting.push({ go, fail: () => reject(new Error("offline")) }))
    return { version: baseVersion + 1, entry: { id, displayText: "x", speechText: text } }
  }) as never)
  const restore = vi.spyOn(api, "restoreVersion").mockResolvedValue({} as never)
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const view = renderHook(({ language }) => useSpeechTextSave("raven", language), { wrapper, initialProps: { language: "es" } })
  const end = async (how: "go" | "fail") => {
    await waitFor(() => expect(waiting.length).toBeGreaterThan(0))
    await act(async () => waiting.shift()![how]())
  }
  return { ...view, update, restore, end }
}

it("keeps a save that ends after a language switch, its version and its Undo in the language it was made in", async () => {
  const { result, rerender, update, restore, end } = setup()
  act(() => result.current.save("t1", "hola"))
  rerender({ language: "fr" })
  act(() => result.current.save("t1", "salut"))
  await end("go")
  expect(result.current.rows.get("t1")).toMatchObject({ state: "saving", text: "salut" })
  await end("go")
  await waitFor(() => expect(result.current.rows.get("t1")).toMatchObject({ state: "saved", text: "salut", previousVersion: 2, savedVersion: 3 }))
  expect(update.mock.calls.map((call) => [call[1], call[4]])).toEqual([["es", 7], ["fr", 2]])

  rerender({ language: "es" })
  expect(result.current.rows.get("t1")).toMatchObject({ state: "saved", text: "hola", savedVersion: 8 })
  act(() => result.current.undo("t1"))
  await waitFor(() => expect(restore).toHaveBeenCalledWith("raven", "core-tts-catalog", "es", 7, 8))
})

it("tries a failed save again in its own language", async () => {
  const { result, rerender, update, end } = setup()
  act(() => result.current.save("t1", "hola"))
  rerender({ language: "fr" })
  await end("fail")
  await waitFor(() => expect(result.current.source.saveError?.message).toBe("offline"))
  expect(result.current.rows.size).toBe(0)
  act(() => result.current.source.retry?.())
  await end("go")
  await waitFor(() => expect(result.current.source.saveError).toBeNull())
  expect(update.mock.calls.map((call) => [call[1], call[3]])).toEqual([["es", "hola"], ["es", "hola"]])
})
