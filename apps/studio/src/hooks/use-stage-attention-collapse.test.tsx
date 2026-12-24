// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, renderHook } from "@testing-library/react"
import type { OutputScopeSummary, OutputStageSummaryResponse, StageName } from "@adt/types"

const KEY = "adt.stage-attention-collapsed"
type Module = typeof import("./use-stage-attention-collapse")
/** A fresh module instance reads localStorage again, as an app restart does. */
async function restart(): Promise<Module> {
  vi.resetModules()
  return import("./use-stage-attention-collapse")
}

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const scope = (overrides: Partial<OutputScopeSummary> = {}): OutputScopeSummary =>
  ({ applicable: 1, current: true, updates: 0, reviews: 0, warnings: 0, missing: 0, ...overrides })
const summary = (overrides: Partial<OutputStageSummaryResponse> = {}): OutputStageSummaryResponse =>
  ({ stages: {}, stagesWithoutMissing: {}, missingStages: [], ...overrides })
/** `at` is when the read settled; reads are an hour apart from "now" so the
 * test never depends on the clock's resolution. */
const settled = (data: OutputStageSummaryResponse, at = Date.now() - 3_600_000) => ({ data, isSuccess: true, isFetching: false, isPlaceholderData: false, dataUpdatedAt: at })
const later = () => Date.now() + 3_600_000

describe("stage attention collapse preference", () => {
  it("defaults to full and keeps two books and two stages independent", async () => {
    const store = await restart()
    expect(store.isStageAttentionCollapsed("book-a", "translate")).toBe(false)
    store.setStageAttentionCollapsed("book-a", "translate", true)
    expect(store.isStageAttentionCollapsed("book-a", "translate")).toBe(true)
    expect(store.isStageAttentionCollapsed("book-a", "captions")).toBe(false)
    expect(store.isStageAttentionCollapsed("book-b", "translate")).toBe(false)
    store.setStageAttentionCollapsed("book-b", "captions", true)
    store.setStageAttentionCollapsed("book-a", "translate", false)
    expect(store.isStageAttentionCollapsed("book-a", "translate")).toBe(false)
    expect(store.isStageAttentionCollapsed("book-b", "captions")).toBe(true)
  })

  it("survives a restart, stores only collapsed entries and leaves nothing behind once full again", async () => {
    let store = await restart()
    store.setStageAttentionCollapsed("book-a", "translate", true)
    store.setStageAttentionCollapsed("book-b", "speech", true)
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ "book-a": ["translate"], "book-b": ["speech"] })
    store = await restart()
    expect(store.isStageAttentionCollapsed("book-a", "translate")).toBe(true)
    expect(store.isStageAttentionCollapsed("book-b", "speech")).toBe(true)
    expect(store.isStageAttentionCollapsed("book-b", "translate")).toBe(false)
    store.setStageAttentionCollapsed("book-a", "translate", false)
    store.setStageAttentionCollapsed("book-b", "speech", false)
    expect(localStorage.getItem(KEY)).toBeNull()
    store = await restart()
    expect(store.isStageAttentionCollapsed("book-a", "translate")).toBe(false)
  })

  it.each([
    ["corrupt JSON", "{not json"],
    ["a non-object", "[\"translate\"]"],
    ["unknown stages and malformed books", JSON.stringify({ "book-a": ["no-such-stage", 7], "book-b": "translate" })],
  ])("falls back to full on %s", async (_name, raw) => {
    localStorage.setItem(KEY, raw)
    const store = await restart()
    expect(store.isStageAttentionCollapsed("book-a", "translate")).toBe(false)
    expect(store.isStageAttentionCollapsed("book-b", "translate")).toBe(false)
    store.setStageAttentionCollapsed("book-a", "translate", true)
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ "book-a": ["translate"] })
  })

  it.each(["toString", "constructor", "hasOwnProperty", "__proto__", "valueOf"])("treats a book labelled %s like any other book", async (label) => {
    let store = await restart()
    // Never collapsed: must read as full, not throw on an inherited member.
    expect(store.isStageAttentionCollapsed(label, "translate")).toBe(false)
    expect(() => store.clearBookAttentionCollapse(label)).not.toThrow()
    expect(localStorage.getItem(KEY)).toBeNull()

    store.setStageAttentionCollapsed(label, "translate", true)
    store.setStageAttentionCollapsed("book-a", "captions", true)
    expect(store.isStageAttentionCollapsed(label, "translate")).toBe(true)
    expect(store.isStageAttentionCollapsed(label, "captions")).toBe(false)
    expect(store.isStageAttentionCollapsed("book-a", "translate")).toBe(false)
    const stored = JSON.parse(localStorage.getItem(KEY)!) as Record<string, unknown>
    expect(Object.keys(stored).sort()).toEqual([label, "book-a"].sort())
    expect(({} as Record<string, unknown>).translate).toBeUndefined()

    store = await restart()
    expect(store.isStageAttentionCollapsed(label, "translate")).toBe(true)
    expect(store.isStageAttentionCollapsed("book-a", "captions")).toBe(true)
    expect(store.isStageAttentionCollapsed("toString", "captions")).toBe(false)
    store.clearBookAttentionCollapse(label)
    expect(store.isStageAttentionCollapsed(label, "translate")).toBe(false)
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ "book-a": ["captions"] })
  })

  it("ignores a stored stage that has no attention box", async () => {
    localStorage.setItem(KEY, JSON.stringify({ "book-a": ["extract", "translate"], "book-b": ["extract"] }))
    const store = await restart()
    expect(store.isStageAttentionCollapsed("book-a", "translate")).toBe(true)
    store.setStageAttentionCollapsed("book-a", "translate", false)
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it("keeps working for the session when storage refuses writes", async () => {
    const store = await restart()
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota") })
    store.setStageAttentionCollapsed("book-a", "translate", true)
    expect(store.isStageAttentionCollapsed("book-a", "translate")).toBe(true)
    write.mockRestore()
  })

  it("re-renders subscribers, follows another window, and forgets a deleted book", async () => {
    const store = await restart()
    const a = renderHook(() => store.useStageAttentionCollapsed("book-a", "translate"))
    const b = renderHook(() => store.useStageAttentionCollapsed("book-b", "translate"))
    const none = renderHook(() => store.useStageAttentionCollapsed("book-a", undefined))
    act(() => a.result.current[1](true))
    act(() => none.result.current[1](true))
    expect(a.result.current[0]).toBe(true)
    expect(b.result.current[0]).toBe(false)
    expect(none.result.current[0]).toBe(false)

    act(() => {
      localStorage.setItem(KEY, JSON.stringify({ "book-b": ["translate"] }))
      window.dispatchEvent(new StorageEvent("storage", { key: KEY }))
    })
    expect(a.result.current[0]).toBe(false)
    expect(b.result.current[0]).toBe(true)

    act(() => window.dispatchEvent(new StorageEvent("storage", { key: "adt.library" })))
    expect(b.result.current[0]).toBe(true)

    act(() => store.clearBookAttentionCollapse("book-b"))
    expect(b.result.current[0]).toBe(false)
    expect(localStorage.getItem(KEY)).toBeNull()
  })
})

describe("zero reset from the sidebar summary", () => {
  const collapse = (store: Module, stages: StageName[]) => stages.forEach((stage) => store.setStageAttentionCollapsed("book-a", stage, true))

  it("resets only stages confirmed at zero, including a stage with no outputs at all, and only for that book", async () => {
    const store = await restart()
    collapse(store, ["translate", "captions", "speech"])
    store.setStageAttentionCollapsed("book-b", "captions", true)
    const data = summary({
      stages: { translate: scope({ warnings: 2 }), captions: scope() },
      stagesWithoutMissing: { translate: scope({ warnings: 2 }), captions: scope() },
      missingStages: ["translate", "captions"],
    })
    renderHook(() => store.useResetStageAttentionCollapseAtZero("book-a", settled(data), false))
    expect(store.isStageAttentionCollapsed("book-a", "translate")).toBe(true)
    expect(store.isStageAttentionCollapsed("book-a", "captions")).toBe(false)
    expect(store.isStageAttentionCollapsed("book-a", "speech")).toBe(false)
    expect(store.isStageAttentionCollapsed("book-b", "captions")).toBe(true)
  })

  // Each kind of item the stage page shows keeps the choice on its own. After a
  // prompt edit every item of a stage can be "Needs review" and nothing else.
  it.each(["updates", "reviews", "warnings", "missing"] as const)("keeps a stage whose only items are %s, and resets it once they are gone", async (count) => {
    const store = await restart()
    collapse(store, ["translate", "captions"])
    const only = scope({ [count]: 3, current: false })
    const data = (translate: OutputScopeSummary) => summary({
      stages: { translate, captions: scope() },
      // Missing output is left out of this view, as the server does.
      stagesWithoutMissing: { translate: count === "missing" ? scope() : translate, captions: scope() },
      missingStages: ["translate", "captions"],
    })
    const view = renderHook((query: ReturnType<typeof settled>) => store.useResetStageAttentionCollapseAtZero("book-a", query, false), { initialProps: settled(data(only)) })
    expect(store.isStageAttentionCollapsed("book-a", "translate")).toBe(true)
    // The same read did reset the stage that is at zero.
    expect(store.isStageAttentionCollapsed("book-a", "captions")).toBe(false)

    view.rerender(settled(data(scope())))
    expect(store.isStageAttentionCollapsed("book-a", "translate")).toBe(false)
  })

  it("counts Missing output only after the stage's first attempt, like the stage page", async () => {
    const store = await restart()
    collapse(store, ["captions", "translate"])
    const data = summary({
      stages: { captions: scope({ missing: 3 }), translate: scope({ missing: 4 }) },
      stagesWithoutMissing: { captions: scope(), translate: scope() },
      missingStages: ["captions"],
    })
    renderHook(() => store.useResetStageAttentionCollapseAtZero("book-a", settled(data), false))
    expect(store.isStageAttentionCollapsed("book-a", "captions")).toBe(true)
    expect(store.isStageAttentionCollapsed("book-a", "translate")).toBe(false)
  })

  // What the server reports both while a Speech run is queued or running and
  // for a Speech stage never attempted: speech is left out of missingStages
  // although its outputs are missing. Only run state tells them apart.
  const hidden = () => summary({
    stages: { speech: scope({ missing: 4, current: false }), captions: scope({ missing: 2, current: false }) },
    stagesWithoutMissing: { speech: scope(), captions: scope() },
    missingStages: [],
  })
  type Props = { query: ReturnType<typeof settled>; active: boolean }
  const mount = (store: Module, initialProps: Props) =>
    renderHook(({ query, active }: Props) => store.useResetStageAttentionCollapseAtZero("book-a", query, active), { initialProps })

  it("keeps a Speech choice while a Speech run is queued or running, through a failed run, and resets at a real zero", async () => {
    const store = await restart()
    collapse(store, ["speech", "captions"])
    const during = settled(hidden())
    const view = mount(store, { query: during, active: true })
    expect(store.isStageAttentionCollapsed("book-a", "speech")).toBe(true)
    // Other stages keep the existing first-attempt rule.
    expect(store.isStageAttentionCollapsed("book-a", "captions")).toBe(false)

    // The run has just ended, but the read on screen still describes the run.
    view.rerender({ query: during, active: false })
    expect(store.isStageAttentionCollapsed("book-a", "speech")).toBe(true)

    // The fresh read: the run failed, Missing is attention again, still collapsed.
    view.rerender({ query: settled(summary({ stages: { speech: scope({ missing: 1, current: false }) }, stagesWithoutMissing: { speech: scope() }, missingStages: ["speech"] }), later()), active: false })
    expect(store.isStageAttentionCollapsed("book-a", "speech")).toBe(true)

    // Nothing missing and nothing else: a real zero.
    view.rerender({ query: settled(summary({ stages: { speech: scope() }, stagesWithoutMissing: { speech: scope() }, missingStages: [] }), later()), active: false })
    expect(store.isStageAttentionCollapsed("book-a", "speech")).toBe(false)
  })

  it("resets a never-attempted Speech stage whose Missing output is not shown: a real visible zero", async () => {
    const store = await restart()
    collapse(store, ["speech"])
    mount(store, { query: settled(hidden()), active: false })
    expect(store.isStageAttentionCollapsed("book-a", "speech")).toBe(false)
  })

  it("resets Speech after a run that ended without an attempt, once a newer read arrives", async () => {
    const store = await restart()
    collapse(store, ["speech"])
    const view = mount(store, { query: settled(hidden()), active: true })
    view.rerender({ query: settled(hidden()), active: false })
    expect(store.isStageAttentionCollapsed("book-a", "speech")).toBe(true)
    // Cancelled before any step ran: the same shape, read after the run.
    view.rerender({ query: settled(hidden(), later()), active: false })
    expect(store.isStageAttentionCollapsed("book-a", "speech")).toBe(false)
  })

  it("keeps Speech warnings collapsed whatever the run state", async () => {
    const store = await restart()
    collapse(store, ["speech"])
    const data = summary({ stages: { speech: scope({ missing: 4, warnings: 1 }) }, stagesWithoutMissing: { speech: scope({ warnings: 1 }) }, missingStages: [] })
    mount(store, { query: settled(data), active: false })
    expect(store.isStageAttentionCollapsed("book-a", "speech")).toBe(true)
  })

  it.each([
    ["loading", { data: undefined, isSuccess: false, isFetching: true }],
    ["a failed refresh over an older zero", { data: summary(), isSuccess: false, isFetching: false }],
    ["a refetch in flight over an older zero", { data: summary(), isSuccess: true, isFetching: true }],
    ["placeholder data", { data: summary(), isSuccess: true, isFetching: false, isPlaceholderData: true }],
    ["a query result without status", { data: summary() }],
  ])("never resets from %s", async (_name, query) => {
    const store = await restart()
    collapse(store, ["translate"])
    const view = renderHook((props: Parameters<Module["useResetStageAttentionCollapseAtZero"]>[1]) => store.useResetStageAttentionCollapseAtZero("book-a", props, false), { initialProps: query })
    expect(store.isStageAttentionCollapsed("book-a", "translate")).toBe(true)
    // The same zero, once settled, is the confirmation.
    view.rerender(settled(summary()))
    expect(store.isStageAttentionCollapsed("book-a", "translate")).toBe(false)
  })
})
