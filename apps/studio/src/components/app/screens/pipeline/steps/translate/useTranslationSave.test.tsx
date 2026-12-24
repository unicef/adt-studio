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

it("lists the text saved last at the end, with the time of that save", async () => {
  book = catalog(1, texts("Uno", "Dos"))
  const { result } = setup()
  const isSaved = (id: string, text: string) => waitFor(() => expect(result.current.rows.get(id)).toMatchObject({ state: "saved", text }))
  act(() => result.current.save("t1", "Uno 1", "Uno"))
  await isSaved("t1", "Uno 1")
  act(() => result.current.save("t2", "Dos 1", "Dos"))
  await isSaved("t2", "Dos 1")
  act(() => result.current.save("t1", "Uno 2", "Uno 1"))
  await isSaved("t1", "Uno 2")
  expect([...result.current.rows.keys()]).toEqual(["t2", "t1"])
  expect(result.current.rows.get("t1")!.at).toBeGreaterThanOrEqual(result.current.rows.get("t2")!.at!)
})

it("does not save by itself over a book text that changed since", async () => {
  book = catalog(4, texts("Uno", "Dos"), "s2")
  const { result } = setup()
  act(() => result.current.save("t1", "Uno, mío", "Uno"))
  await waitFor(() => expect(result.current.rows.get("t1")?.state).toBe("failed"))
  expect(result.current.rows.get("t1")?.conflict).toBeUndefined()
  expect(update).toHaveBeenCalledOnce()
})

/** Two languages, each with its own text for the same ids; a save waits until the test lets it through. */
function setupTwo() {
  const block = (entries: { id: string; text: string }[]) => ({ entries, version: 1, sourceSignature: "s1" })
  const start = { ...catalog(1, []), translations: { es: block(texts("Uno", "Dos")), fr: block(texts("Un", "Deux")) } } as unknown as TextCatalogResponse
  book = start
  const waiting: (() => void)[] = []
  const calls: { language: string; baseVersion: number; text: string }[] = []
  update.mockImplementation((async (_label: string, item: string, body: { baseVersion: number; entries: { id: string; text: string }[] }) => {
    calls.push({ language: item, baseVersion: body.baseVersion, text: body.entries[0].text })
    await new Promise<void>((go) => waiting.push(go))
    const now = book.translations[item] as unknown as { version: number }
    if (body.baseVersion !== now.version) throw new ApiError("Translation changed", 409)
    book = { ...book, translations: { ...book.translations, [item]: { ...block(body.entries), version: now.version + 1 } } } as unknown as TextCatalogResponse
    return { version: now.version + 1 }
  }) as never)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(KEY, start)
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const view = renderHook(({ language }) => useTranslationSave("raven", language, false), { wrapper, initialProps: { language: "es" } })
  const letThrough = async () => {
    await waitFor(() => expect(waiting.length).toBeGreaterThan(0))
    await act(async () => waiting.shift()!())
  }
  const first = (language: string) => book.translations[language].entries[0].text
  return { ...view, calls, letThrough, first }
}

it("keeps a save that ends after a language switch, and its Undo, in the language it was made in", async () => {
  const { result, rerender, calls, letThrough, first } = setupTwo()
  act(() => result.current.save("t1", "Uno, mío", "Uno"))
  rerender({ language: "fr" })
  await letThrough()
  await waitFor(() => expect(first("es")).toBe("Uno, mío"))
  expect(result.current.rows.size).toBe(0)
  act(() => result.current.undo("t1"))
  expect(calls).toHaveLength(1)

  rerender({ language: "es" })
  expect(result.current.rows.get("t1")?.state).toBe("saved")
  act(() => result.current.undo("t1"))
  await letThrough()
  await waitFor(() => expect(first("es")).toBe("Uno"))
  expect(first("fr")).toBe("Un")
})

it("keeps a failed save for its own language, and tries it again there", async () => {
  const { result, rerender, letThrough, first } = setupTwo()
  update.mockImplementationOnce((async () => {
    await new Promise((go) => setTimeout(go, 5))
    throw new Error("offline")
  }) as never)
  act(() => result.current.save("t1", "Uno, mío", "Uno"))
  rerender({ language: "fr" })
  await waitFor(() => expect(result.current.failedAnywhere).not.toBeNull())
  expect(result.current.rows.size).toBe(0)
  expect(result.current.error).toBeNull()
  act(() => result.current.failedAnywhere!.retry())
  await letThrough()
  await waitFor(() => expect(first("es")).toBe("Uno, mío"))
  expect(first("fr")).toBe("Un")
  expect(result.current.failedAnywhere).toBeNull()
})

it("saves the queued text of the language that was left against that language's own version", async () => {
  const { result, rerender, calls, letThrough, first } = setupTwo()
  act(() => result.current.save("t1", "Uno 1", "Uno"))
  act(() => result.current.save("t1", "Uno 2", "Uno 1"))
  rerender({ language: "fr" })
  act(() => result.current.save("t1", "Un, moi", "Un"))
  await letThrough()
  await letThrough()
  await letThrough()
  await waitFor(() => expect(result.current.rows.get("t1")?.state).toBe("saved"))
  expect(calls.map(({ language, baseVersion }) => [language, baseVersion])).toEqual([["es", 1], ["es", 2], ["fr", 1]])
  expect([first("es"), first("fr")]).toEqual(["Uno 2", "Un, moi"])
})

it("asks about a conflict in the language it is in", async () => {
  const { result, rerender, letThrough } = setupTwo()
  act(() => result.current.save("t1", "Uno, mío", "Uno"))
  rerender({ language: "fr" })
  book = { ...book, translations: { ...book.translations, es: { entries: texts("Uno, suyo", "Dos"), version: 5, sourceSignature: "s1" } } } as unknown as TextCatalogResponse
  await letThrough()
  await waitFor(() => expect(api.getTextCatalog).toHaveBeenCalled())
  expect(result.current.rows.size).toBe(0)
  rerender({ language: "es" })
  await waitFor(() => expect(result.current.rows.get("t1")).toMatchObject({ conflict: true, text: "Uno, mío", previous: "Uno, suyo" }))
})
