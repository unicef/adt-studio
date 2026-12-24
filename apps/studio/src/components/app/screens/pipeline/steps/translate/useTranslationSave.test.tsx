// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { TextCatalogResponse } from "@/api/client"

vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }) }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }) }))

const { api, ApiError } = await import("@/api/client")
const { useTranslationSave } = await import("./useTranslationSave")

const KEY = ["books", "raven", "text-catalog"]
const texts = (one: string, two: string) => [{ id: "t1", text: one }, { id: "t2", text: two }]
function catalog(version: number, entries: { id: string; text: string }[], source = "s1"): TextCatalogResponse {
  return { entries: texts("One", "Two"), generatedAt: "", version: 1, speechTexts: {}, translations: { es: { entries, version, sourceSignature: source } } } as unknown as TextCatalogResponse
}

/** What the book has; `updateTranslation` rejects a save made against anything else. */
let book: TextCatalogResponse
const saved = () => book.translations.es.entries.map((entry) => entry.text)
let update: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.spyOn(api, "getTextCatalog").mockImplementation(async () => book)
  update = vi.spyOn(api, "updateTranslation").mockImplementation((async (_label: string, _item: string, body: { baseVersion: number; sourceSignature: string; entries: { id: string; text: string }[] }) => {
    const now = book.translations.es as unknown as { version: number; sourceSignature: string }
    if (body.baseVersion !== now.version || body.sourceSignature !== now.sourceSignature) throw new ApiError("Translation changed", 409)
    book = catalog(now.version + 1, body.entries, now.sourceSignature)
    return { version: now.version + 1 }
  }) as never)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(KEY, catalog(1, texts("Uno", "Dos")))
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook(() => useTranslationSave("raven", "es", false), { wrapper })
}

it("saves on top of a newer translation that changed other texts", async () => {
  book = catalog(4, texts("Uno", "Dos, suyo"))
  const { result } = setup()
  act(() => result.current.save("t1", "Uno, mío", "Uno"))
  await waitFor(() => expect(result.current.rows.get("t1")?.state).toBe("saved"))
  expect(saved()).toEqual(["Uno, mío", "Dos, suyo"])
  expect(result.current.error).toBeNull()
})

it("asks when the same text changed there too, and keeps the person's text on request", async () => {
  book = catalog(4, texts("Uno, suyo", "Dos"))
  const { result } = setup()
  act(() => result.current.save("t1", "Uno, mío", "Uno"))
  await waitFor(() => expect(result.current.rows.get("t1")).toMatchObject({ state: "failed", conflict: true, text: "Uno, mío", previous: "Uno, suyo" }))
  expect(update).toHaveBeenCalledOnce()
  act(() => result.current.resolve("t1", "draft"))
  await waitFor(() => expect(result.current.rows.get("t1")?.state).toBe("saved"))
  expect(saved()[0]).toBe("Uno, mío")
})

it("lets the newer text stand without saving anything", async () => {
  book = catalog(4, texts("Uno, suyo", "Dos"))
  const { result } = setup()
  act(() => result.current.save("t1", "Uno, mío", "Uno"))
  await waitFor(() => expect(result.current.rows.get("t1")?.conflict).toBe(true))
  act(() => result.current.resolve("t1", "latest"))
  expect(result.current.rows.size).toBe(0)
  expect(result.current.error).toBeNull()
  expect(update).toHaveBeenCalledOnce()
  expect(saved()[0]).toBe("Uno, suyo")
})

it("does not save by itself over a book text that changed since", async () => {
  book = catalog(4, texts("Uno", "Dos"), "s2")
  const { result } = setup()
  act(() => result.current.save("t1", "Uno, mío", "Uno"))
  await waitFor(() => expect(result.current.rows.get("t1")?.state).toBe("failed"))
  expect(result.current.rows.get("t1")?.conflict).toBeUndefined()
  expect(update).toHaveBeenCalledOnce()
})
