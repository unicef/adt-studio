// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { OutputStatus, StageName } from "@adt/types"

const calls = vi.hoisted(() => ({ run: vi.fn(), review: vi.fn(), outputs: vi.fn(), disclosure: vi.fn() }))
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>, useLingui: () => ({
  i18n: { locale: "en" },
  t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
}) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({ apiKey: undefined }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ isRunning: false }) }))
vi.mock("../pipeline-i18n", () => ({ getStageLabelI18n: (value: string) => value }))
vi.mock("./floating-save", () => ({ useFloatingSaveDirtyEntries: () => [], useFloatingSave: () => {} }))
vi.mock("@/api/client", () => ({ api: { getOutputs: calls.outputs, getOutputDisclosure: calls.disclosure, runStages: calls.run, reviewOutput: calls.review } }))

const KEY = "adt.stage-attention-collapsed"
type Mounted = { CatalogSummary: typeof import("./OutputReview").CatalogSummary; StageOutputStatus: typeof import("./StageOutputStatus").StageOutputStatus; store: typeof import("@/hooks/use-stage-attention-collapse") }
/** Fresh module instances re-read localStorage, as an app restart does. */
async function restart(): Promise<Mounted> {
  cleanup()
  vi.resetModules()
  const store = await import("@/hooks/use-stage-attention-collapse")
  return { CatalogSummary: (await import("./OutputReview")).CatalogSummary, StageOutputStatus: (await import("./StageOutputStatus")).StageOutputStatus, store }
}

const clients: QueryClient[] = []
beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.resetAllMocks() })

function stale(kind: "translation" | "caption", id: string, overrides: Partial<OutputStatus> = {}): OutputStatus {
  return { identity: kind === "caption" ? { kind, id } : { kind, id, language: "fr" }, text: id,
    signature: `inputs-${id}`, contentHash: `content-${id}`, usable: true, current: false,
    protected: false, manual: false, excluded: false, missing: false, updateNeeded: true,
    warnings: [], pageIds: [], sectionIds: [], ...overrides }
}
const healthy = (kind: "translation" | "caption", id: string) => stale(kind, id, { current: true, updateNeeded: false })
const ALL: StageName[] = ["translate", "captions"]
const outputsKey = (book: string) => ["books", book, "outputs", false, undefined, 0]
const payload = (outputs: OutputStatus[]) => ({ outputs, missingStages: ALL, summary: { updates: 0, warnings: 0, missing: 0 } })

function client(books: Record<string, OutputStatus[] | undefined>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } })
  for (const [book, outputs] of Object.entries(books)) {
    queryClient.setQueryData(["books", book, "outputs", "summary"], { legacyBaselineRevision: 0, stages: {}, stagesWithoutMissing: {}, missingStages: ALL })
    if (outputs) queryClient.setQueryData(outputsKey(book), payload(outputs))
  }
  clients.push(queryClient)
  return queryClient
}
const within = (queryClient: QueryClient, ui: React.ReactNode) => <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
const box = (name: string) => screen.getByTestId(name)
const names = (name: string) => [...box(name).querySelectorAll("button")].filter((button) => !button.closest("[hidden]")).map((button) => button.textContent)
const click = (name: string, label: string) => {
  const button = [...box(name).querySelectorAll("button")].find((item) => item.textContent === label && !item.closest("[hidden]"))
  if (!button) throw new Error(`No visible "${label}" button in ${name}`)
  fireEvent.click(button)
}

const BOOKS = {
  "book-a": [stale("translation", "a-fr-1"), stale("translation", "a-fr-2"), stale("caption", "a-img")],
  "book-b": [stale("translation", "b-fr"), stale("caption", "b-img")],
}
function Pages({ CatalogSummary }: Pick<Mounted, "CatalogSummary">) {
  return <>
    <div data-testid="a-translate"><CatalogSummary bookLabel="book-a" stage="translate" collapsible /></div>
    <div data-testid="a-captions"><CatalogSummary bookLabel="book-a" stage="captions" collapsible /></div>
    <div data-testid="b-translate"><CatalogSummary bookLabel="book-b" stage="translate" collapsible /></div>
    <div data-testid="b-captions"><CatalogSummary bookLabel="book-b" stage="captions" collapsible /></div>
  </>
}

it("remembers the choice per book and stage across remounts and restarts", async () => {
  let app = await restart()
  let view = render(within(client(BOOKS), <Pages {...app} />))
  for (const name of ["a-translate", "a-captions", "b-translate", "b-captions"]) expect(names(name)).toEqual(expect.arrayContaining(["Update all", "Review items", "Collapse"]))

  click("a-translate", "Collapse")
  click("b-captions", "Collapse")
  const expectChoice = () => {
    expect(names("a-translate")).toEqual(["Review"])
    expect(box("a-translate").textContent).toContain("Items needing attention: 2")
    expect(names("b-captions")).toEqual(["Review"])
    expect(box("b-captions").textContent).toContain("Items needing attention: 1")
    // Same stage in the other book, and the other stage in the same book, stay full.
    expect(names("b-translate")).toEqual(expect.arrayContaining(["Update all", "Collapse"]))
    expect(names("a-captions")).toEqual(expect.arrayContaining(["Update all", "Collapse"]))
  }
  expectChoice()
  expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ "book-a": ["translate"], "book-b": ["captions"] })

  // Leaving the page and coming back.
  view.unmount()
  view = render(within(client(BOOKS), <Pages {...app} />))
  expectChoice()

  // Quitting and reopening the app: nothing but localStorage carries over.
  view.unmount()
  app = await restart()
  render(within(client(BOOKS), <Pages {...app} />))
  expectChoice()

  click("a-translate", "Review")
  expect(names("a-translate")).toEqual(expect.arrayContaining(["Update all", "Review items", "Collapse"]))
  expect(names("b-captions")).toEqual(["Review"])
  expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ "book-b": ["captions"] })
  expect(calls.run).not.toHaveBeenCalled()
  expect(calls.review).not.toHaveBeenCalled()
})

it("forgets the choice at a confirmed zero so the next warnings appear in full", async () => {
  const app = await restart()
  const queryClient = client(BOOKS)
  render(within(queryClient, <Pages {...app} />))
  click("a-translate", "Collapse")
  click("a-captions", "Collapse")

  // Translate is resolved; Captions still has its item.
  act(() => { queryClient.setQueryData(outputsKey("book-a"), payload([healthy("translation", "a-fr-1"), healthy("translation", "a-fr-2"), stale("caption", "a-img")])) })
  await waitFor(() => expect(box("a-translate").textContent).toBe(""))
  await waitFor(() => expect(app.store.isStageAttentionCollapsed("book-a", "translate")).toBe(false))
  expect(app.store.isStageAttentionCollapsed("book-a", "captions")).toBe(true)
  expect(names("a-captions")).toEqual(["Review"])

  act(() => { queryClient.setQueryData(outputsKey("book-a"), payload([stale("translation", "a-fr-1"), healthy("translation", "a-fr-2"), stale("caption", "a-img")])) })
  await waitFor(() => expect(box("a-translate").textContent).toContain("Items needing attention: 1"))
  expect(names("a-translate")).toEqual(expect.arrayContaining(["Update all", "Review items", "Collapse"]))
  expect(names("a-captions")).toEqual(["Review"])
})

it("does not treat loading, a failed read or a refetch in flight as zero", async () => {
  const app = await restart()
  app.store.setStageAttentionCollapsed("book-a", "translate", true)
  const collapsed = () => app.store.isStageAttentionCollapsed("book-a", "translate")
  const page = <div data-testid="a-translate"><app.CatalogSummary bookLabel="book-a" stage="translate" collapsible /></div>

  // Loading: nothing to show yet.
  let settle!: (value: unknown) => void
  calls.outputs.mockImplementation(() => new Promise((resolve) => { settle = resolve }))
  let view = render(within(client({ "book-a": undefined }), page))
  await waitFor(() => expect(calls.outputs).toHaveBeenCalledTimes(1))
  expect(box("a-translate").textContent).toBe("")
  expect(collapsed()).toBe(true)
  // The loaded stage has items, so the remembered choice applies.
  await act(async () => { settle(payload(BOOKS["book-a"])) })
  await waitFor(() => expect(names("a-translate")).toEqual(["Review"]))
  view.unmount()

  // A failed first read.
  calls.outputs.mockRejectedValue(new Error("Book is busy"))
  view = render(within(client({ "book-a": undefined }), page))
  await waitFor(() => expect(screen.getByText("Book is busy")).toBeTruthy())
  expect(collapsed()).toBe(true)
  view.unmount()

  // An older zero that is being refreshed, and whose refresh then fails.
  let fail!: (error: Error) => void
  calls.outputs.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject }))
  const queryClient = client({ "book-a": undefined })
  queryClient.setQueryData(outputsKey("book-a"), payload([healthy("translation", "a-fr-1")]), { updatedAt: Date.now() - 60_000 })
  calls.outputs.mockClear()
  view = render(within(queryClient, page))
  await waitFor(() => expect(calls.outputs).toHaveBeenCalledTimes(1))
  expect(collapsed()).toBe(true)
  await act(async () => { fail(new Error("Book is busy")) })
  await waitFor(() => expect(screen.getByText("Book is busy")).toBeTruthy())
  expect(collapsed()).toBe(true)
  view.unmount()

  // The same zero, once a read settles successfully, is the confirmation.
  render(within(client({ "book-a": [healthy("translation", "a-fr-1")] }), page))
  await waitFor(() => expect(collapsed()).toBe(false))
})

const audio = (id: string, overrides: Partial<OutputStatus> = {}): OutputStatus =>
  ({ ...stale("caption", id), identity: { kind: "audio", id, language: "fr" }, ...overrides })
const absent = audio("s-1", { missing: true, usable: false, updateNeeded: false })

it("keeps a Speech choice while a Speech run hides its Missing output", async () => {
  const app = await restart()
  const queryClient = client({ "book-a": undefined })
  const page = (speechRunActive: boolean) => within(queryClient, <div data-testid="a-speech"><app.CatalogSummary bookLabel="book-a" stage="speech" collapsible speechRunActive={speechRunActive} /></div>)
  // Reads are dated explicitly so the test never depends on the clock's
  // resolution; the earlier ones stay inside the query's fresh window.
  const set = (outputs: OutputStatus[], missingStages: StageName[], updatedAt: number) => act(() => { queryClient.setQueryData(outputsKey("book-a"), { ...payload(outputs), missingStages }, { updatedAt }) })
  const collapsed = () => app.store.isStageAttentionCollapsed("book-a", "speech")
  const before = Date.now() - 10_000
  const after = () => Date.now() + 3_600_000

  // A failed first run: Missing is attention, and the user collapses it.
  set([absent], ["speech"], before)
  const view = render(page(false))
  click("a-speech", "Collapse")
  expect(names("a-speech")).toEqual(["Review"])

  // Retry is queued or running: the server leaves speech out of missingStages,
  // so the box is empty, as before, but the choice is kept.
  view.rerender(page(true))
  set([absent], [], before + 1)
  await waitFor(() => expect(box("a-speech").textContent).toBe(""))
  await act(async () => {})
  expect(collapsed()).toBe(true)

  // The run has ended, but the read on screen still describes it.
  view.rerender(page(false))
  await act(async () => {})
  expect(collapsed()).toBe(true)

  // The fresh read: the retry failed again, and the same choice still applies.
  set([absent], ["speech"], after())
  await waitFor(() => expect(names("a-speech")).toEqual(["Review"]))

  // It succeeded: a real zero forgets the choice.
  set([audio("s-1", { current: true, updateNeeded: false })], ["speech"], after())
  await waitFor(() => expect(collapsed()).toBe(false))
})

it("forgets a Speech choice when Speech was never attempted and its Missing output is not shown", async () => {
  const app = await restart()
  const queryClient = client({ "book-a": undefined })
  const set = (outputs: OutputStatus[]) => act(() => { queryClient.setQueryData(outputsKey("book-a"), { ...payload(outputs), missingStages: [] }) })
  const collapsed = () => app.store.isStageAttentionCollapsed("book-a", "speech")
  const warned = audio("s-2", { warnings: [{ reason: "source-changed" }], updateNeeded: false })

  // Collapsed on a warning alone; Speech has never run, so Missing is not shown.
  set([absent, warned])
  render(within(queryClient, <div data-testid="a-speech"><app.CatalogSummary bookLabel="book-a" stage="speech" collapsible /></div>))
  click("a-speech", "Collapse")
  expect(box("a-speech").textContent).toContain("Items needing attention: 1")

  // The warning is resolved: nothing is shown, so this is a real zero.
  set([absent, audio("s-2", { current: true, updateNeeded: false })])
  await waitFor(() => expect(box("a-speech").textContent).toBe(""))
  await waitFor(() => expect(collapsed()).toBe(false))

  // The first Missing items, once Speech has been attempted, appear in full.
  act(() => { queryClient.setQueryData(outputsKey("book-a"), { ...payload([absent]), missingStages: ["speech"] }) })
  await waitFor(() => expect(names("a-speech")).toEqual(expect.arrayContaining(["Update all", "Collapse"])))
})

it("keeps the choice while a conflict is the stage's only remaining item", async () => {
  const app = await restart()
  const queryClient = client({ "book-a": undefined })
  const conflict = { id: "a-fr-1", texts: ["Bonjour", "Salut"], pageIds: ["pg001"], sectionIds: [] }
  const set = (outputs: OutputStatus[], conflicts: Array<typeof conflict>) => act(() => { queryClient.setQueryData(outputsKey("book-a"), { ...payload(outputs), conflicts }) })
  const collapsed = () => app.store.isStageAttentionCollapsed("book-a", "translate")

  set([stale("translation", "a-fr-1"), healthy("caption", "a-img")], [conflict])
  render(within(queryClient, <>
    <div data-testid="a-translate"><app.CatalogSummary bookLabel="book-a" stage="translate" collapsible /></div>
    <div data-testid="a-captions"><app.CatalogSummary bookLabel="book-a" stage="captions" collapsible /></div>
  </>))
  click("a-translate", "Collapse")
  expect(box("a-translate").textContent).toContain("Items needing attention: 2")

  // The stale item is resolved; the conflict is still shown and still counted.
  set([healthy("translation", "a-fr-1"), healthy("caption", "a-img")], [conflict])
  await waitFor(() => expect(box("a-translate").textContent).toContain("Items needing attention: 1"))
  await act(async () => {})
  expect(collapsed()).toBe(true)
  expect(names("a-translate")).toEqual(["Review"])
  // Another stage's conflict is not this stage's item.
  expect(box("a-captions").textContent).toBe("")

  // The conflict is resolved too: a real zero.
  set([healthy("translation", "a-fr-1"), healthy("caption", "a-img")], [])
  await waitFor(() => expect(box("a-translate").textContent).toBe(""))
  await waitFor(() => expect(collapsed()).toBe(false))
})

it("resets only where the stage page opted in", async () => {
  const app = await restart()
  app.store.setStageAttentionCollapsed("book-a", "translate", true)
  render(within(client({ "book-a": [healthy("translation", "a-fr-1")] }), <app.CatalogSummary bookLabel="book-a" stage="translate" expanded />))
  await act(async () => {})
  expect(app.store.isStageAttentionCollapsed("book-a", "translate")).toBe(true)
})

it("the sidebar warning dialog is always full, whatever is remembered", async () => {
  const app = await restart()
  app.store.setStageAttentionCollapsed("book-a", "translate", true)
  render(within(client(BOOKS), <app.StageOutputStatus bookLabel="book-a" stage="translate" summary={{ applicable: 2, current: false, updates: 2, warnings: 0, missing: 0 }} />))
  fireEvent.click(screen.getByRole("button", { name: /^Review translate outputs/ }))
  const dialog = await screen.findByRole("dialog")
  const buttons = [...dialog.querySelectorAll("button")].map((button) => button.textContent)
  expect(buttons).toEqual(expect.arrayContaining(["Update all", "Hide details"]))
  expect(buttons).not.toContain("Review")
  expect(buttons).not.toContain("Collapse")
  expect(dialog.querySelector("[hidden]")).toBeNull()
  expect(dialog.textContent).toContain("a-fr-1")
  // Looking at the dialog neither uses nor changes the stage page's choice.
  expect(app.store.isStageAttentionCollapsed("book-a", "translate")).toBe(true)
})

it("Export's summary is always full, whatever is remembered", async () => {
  const app = await restart()
  for (const stage of ALL) app.store.setStageAttentionCollapsed("book-a", stage, true)
  const queryClient = client({ "book-a": undefined })
  const features = { glossary: true }
  queryClient.setQueryData(["books", "book-a", "outputs", true, features, 0], { outputs: BOOKS["book-a"], summary: { updates: 3, warnings: 0, missing: 0 } })
  // The mount ExportDialog uses: disclosure, feature toggles, no stage.
  render(within(queryClient, <div data-testid="export"><app.CatalogSummary bookLabel="book-a" disclosure features={features} /></div>))
  expect(box("export").textContent).toContain("Items needing attention: 3")
  expect(names("export")).toEqual(expect.arrayContaining(["Review items"]))
  expect(names("export")).not.toContain("Review")
  expect(names("export")).not.toContain("Collapse")
  expect(box("export").querySelector("[hidden]")).toBeNull()
  expect(app.store.isStageAttentionCollapsed("book-a", "translate")).toBe(true)
})
