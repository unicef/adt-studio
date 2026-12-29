// @vitest-environment jsdom
// #1204 / #736 acceptance: an unsaved Easy Read draft across a real picker
// restore. Real EasyReadEditor, VersionPicker, restore lock and API client; only
// `fetch` is replaced by an in-memory book that applies the API's baseVersion
// guards (409 VERSION_CONFLICT) and pointer-move restore. Contract under test is
// SPEC-0001 "pending saves": a restore locks the owning editor; cancellation and
// failure keep the draft; a successful restore acknowledges (replaces) it; the
// next edit is based on the restored version. No dirty-restore prompt is
// asserted or added: only Storyboard has that policy (SPEC-0002 SB-AC-7).
import React, { useState, type ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { EasyReadResponse, EasyReadSectionBlock } from "@/api/client"

const join = (strings: TemplateStringsArray, ...values: unknown[]) =>
  strings.reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "")
type FloatingEntry = { onSaveStay?: () => Promise<void> }
const ui = vi.hoisted(() => ({ setExtra: (_extra: ReactNode) => {}, stay: undefined as undefined | (() => Promise<void>),
  toastError: vi.fn(), toastSuccess: vi.fn() }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: join, i18n: { locale: "en", _: (d: { message: string }) => d.message } }),
}))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ message: join(strings, ...values) }) }))
// The floating bar's Save & leave calls the picker's registered onSaveStay.
vi.mock("../../components/floating-save", () => ({
  useFloatingSave: (entry: FloatingEntry) => { ui.stay = entry.onSaveStay },
  useFloatingSaveDirtyEntries: () => [],
  PendingChip: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock("../../components/StepViewRouter", () => ({ useStepHeader: () => ({ setExtra: ui.setExtra }) }))
vi.mock("../../components/OutputReview", () => ({ OutputReview: () => null }))
vi.mock("./components/PageJumper", () => ({ PageJumper: () => null }))
vi.mock("./components/PageCover", () => ({ PageCover: () => null }))
vi.mock("../../components/PageLightbox", () => ({ PageLightbox: () => null }))
vi.mock("@/components/ui/sonner", () => ({ toast: { success: ui.toastSuccess, error: ui.toastError } }))

const { TooltipProvider } = await import("@/components/ui/tooltip")
const { EasyReadEditor } = await import("./EasyReadEditor")

const SIGNATURE = "source-sig"
const doc = (text: string): EasyReadSectionBlock[] => [{ pageId: "pg001", pageNumber: 1, sectionId: "pg001_sec001", sectionIndex: 0,
  sectionType: "text", entries: [{ sourceId: "pg001_t001", easyReadId: "pg001_t001_easy_read", originalText: "The Nile floods every year.",
    text, pageId: "pg001", sectionId: "pg001_sec001", sectionIndex: 0 }] }]

/** One book's `easy-read/book` history: rows are never rewritten; restore moves the pointer. */
function createBook() {
  const rows = new Map<number, EasyReadSectionBlock[]>([[1, doc("Historical Easy Read")], [2, doc("Saved v2 Easy Read")]])
  let current = 2
  const requests: string[] = []
  const unexpected: string[] = []
  let holdRestore: null | ((respond: () => void) => void) = null
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
  const conflict = () => json(409, { error: "Content changed. Your draft has not been saved. Refresh before retrying.", code: "VERSION_CONFLICT", currentVersion: current })
  const read = (): EasyReadResponse => ({ version: current, sourceSignature: SIGNATURE, generatedAt: "2026-01-01T00:00:00.000Z", blocks: rows.get(current)! } as EasyReadResponse)
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://studio.test")
    const method = init?.method ?? "GET"
    const path = url.pathname.replace(/^\/api/, "")
    requests.push(`${method} ${path}`)
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
    if (method === "GET" && path === "/books/book/easy-read") return json(200, read())
    if (method === "GET" && path === "/books/book/debug/versions/easy-read/book")
      return json(200, { versions: [...rows.keys()].sort((a, b) => b - a).map(version => ({ version, data: { ...read(), version, blocks: rows.get(version) } })) })
    if (method === "POST" && path === "/books/book/versions/easy-read/book/restore") {
      const respond = () => {
        if (body.baseVersion !== current) return conflict()
        if (!rows.has(body.version as number)) return json(404, { error: "Version not found" })
        current = body.version as number
        return json(200, { node: "easy-read", itemId: "book", version: current })
      }
      if (!holdRestore) return respond()
      const hold = holdRestore
      holdRestore = null
      return new Promise<Response>(resolve => hold(() => resolve(respond())))
    }
    if (method === "PUT" && path === "/books/book/easy-read") {
      if (body.baseVersion !== current || body.sourceSignature !== SIGNATURE) return conflict()
      current = Math.max(...rows.keys()) + 1
      rows.set(current, body.blocks as EasyReadSectionBlock[])
      return json(200, { version: current })
    }
    unexpected.push(`${method} ${path}`)
    return json(404, { error: "not in this synthetic book" })
  }
  return {
    rows, requests, unexpected, fetchImpl,
    get current() { return current },
    /** Another window saves first, so the screen's base becomes stale. */
    otherWriterSaves(text: string) { current = Math.max(...rows.keys()) + 1; rows.set(current, doc(text)) },
    holdNextRestore() { let release!: () => void; holdRestore = respond => { release = respond }; return () => release() },
  }
}

let client: QueryClient
let book: ReturnType<typeof createBook>
beforeEach(() => {
  vi.clearAllMocks()
  ui.stay = undefined
  book = createBook()
  vi.stubGlobal("fetch", vi.fn(book.fetchImpl))
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} })
})
afterEach(() => { cleanup(); client?.clear(); vi.unstubAllGlobals() })

function mount() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  function WithHeader() {
    const [extra, setExtra] = useState<ReactNode>(null)
    ui.setExtra = setExtra
    return <>{extra}<EasyReadEditor bookLabel="book" isRunning={false} hasStructuredTextProvider onRegenerate={vi.fn()} /></>
  }
  render(<QueryClientProvider client={client}><TooltipProvider><WithHeader /></TooltipProvider></QueryClientProvider>)
}
const editor = () => screen.getByLabelText("Easy Read text") as HTMLTextAreaElement
const locked = () => editor().matches(":disabled") || !!editor().closest("[inert]")
const writes = () => book.requests.filter(request => !request.startsWith("GET"))
const openPicker = async (version: number) => fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^v\\s*${version}$`) }))
const pick = async (version: number) => fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^v\\s*${version}\\b`) }))

it("keeps an unsaved Easy Read draft through cancel, stale refusal and pending restore; a confirmed restore replaces it and the successor saves on the restored version", async () => {
  mount()
  await waitFor(() => expect(editor().value).toBe("Saved v2 Easy Read"))
  fireEvent.change(editor(), { target: { value: "Unsaved draft A" } })

  // 1. Cancel: open the history and close it without choosing a version.
  await openPicker(2)
  await screen.findByRole("button", { name: /^v\s*1\b/ })
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
  await waitFor(() => expect(screen.queryByRole("button", { name: /^v\s*1\b/ })).toBeNull())
  expect(writes()).toEqual([])
  expect(editor().value).toBe("Unsaved draft A")

  // 2. Stale refusal: another window saved v3, so restore with base v2 is refused.
  book.otherWriterSaves("Other window v3")
  await openPicker(2)
  await pick(1)
  await waitFor(() => expect(ui.toastError).toHaveBeenCalledWith("Couldn't restore v1. Please try again."))
  await waitFor(() => expect(locked()).toBe(false))
  expect(writes()).toEqual(["POST /books/book/versions/easy-read/book/restore"])
  expect(book.current).toBe(3)
  expect(editor().value).toBe("Unsaved draft A")
  expect(ui.toastSuccess).not.toHaveBeenCalled()

  // An incoming refetch of v3 does not discard the draft either.
  await act(async () => { await client.invalidateQueries({ queryKey: ["books", "book", "easy-read"] }) })
  await openPicker(3)
  expect(editor().value).toBe("Unsaved draft A")

  // 3. Pending restore: typing and Save & leave are refused and write nothing.
  const release = book.holdNextRestore()
  await pick(1)
  await waitFor(() => expect(writes()).toHaveLength(2))
  await waitFor(() => expect(locked()).toBe(true))
  fireEvent.change(editor(), { target: { value: "Typed while restoring" } })
  expect(editor().value).toBe("Unsaved draft A")
  await expect(ui.stay!()).rejects.toThrow("Please wait for the current operation to finish")
  expect(writes().filter(request => request.startsWith("PUT"))).toEqual([])

  // 4. Confirmed restore succeeds: pointer moves to v1, no row is written or lost,
  // and the draft is acknowledged (replaced by the restored text), per contract.
  await act(async () => { release() })
  await waitFor(() => expect(ui.toastSuccess).toHaveBeenCalledWith("Restored to v1"))
  await waitFor(() => expect(editor().value).toBe("Historical Easy Read"))
  expect(locked()).toBe(false)
  expect(book.current).toBe(1)
  expect([...book.rows.keys()]).toEqual([1, 2, 3])
  expect(book.rows.get(2)![0].entries[0].text).toBe("Saved v2 Easy Read")
  expect(book.rows.get(3)![0].entries[0].text).toBe("Other window v3")

  // 5. Successor typed after the restore saves through Save & leave on base v1.
  fireEvent.change(editor(), { target: { value: "Successor after restore" } })
  await act(async () => { await ui.stay!() })
  const put = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PUT")!
  expect(JSON.parse(String(put[1]!.body))).toMatchObject({ baseVersion: 1, sourceSignature: SIGNATURE })
  expect(book.current).toBe(4)
  expect(book.rows.get(4)![0].entries[0].text).toBe("Successor after restore")
  expect([...book.rows.keys()]).toEqual([1, 2, 3, 4])
  await waitFor(() => expect(editor().value).toBe("Successor after restore"))
  expect(writes()).toEqual([
    "POST /books/book/versions/easy-read/book/restore",
    "POST /books/book/versions/easy-read/book/restore",
    "PUT /books/book/easy-read",
  ])
  expect(book.unexpected).toEqual([])
})
