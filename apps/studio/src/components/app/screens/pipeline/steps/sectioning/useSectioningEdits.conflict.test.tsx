// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { PageDetail } from "@/api/client"

vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ i18n: { locale: "en" }, t: (strings: TemplateStringsArray) => strings.join("") }), Trans: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: () => "" }))
const leave = vi.hoisted(() => ({ entry: null as unknown, open: false }))
vi.mock("@/components/pipeline/components/floating-save", () => ({ useFloatingSave: (entry: unknown) => { leave.entry = entry }, useLeaveQuestionOpen: () => leave.open, PendingChip: () => null }))
const { told, untold } = vi.hoisted(() => ({ told: vi.fn(), untold: vi.fn() }))
vi.mock("@/components/ui/sonner", () => ({ toast: { error: told, dismiss: untold } }))
vi.mock("@/hooks/use-downstream-with-output", () => ({ useDownstreamWithOutput: () => [] }))

const prepareMerge = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/use-storyboard-merge-consent", () => ({ useStoryboardMergeConsent: () => prepareMerge }))

const { api, ApiError } = await import("@/api/client")
const { pageQueryOptions } = await import("@/hooks/use-pages")
const { useSectioningEdits } = await import("./useSectioningEdits")

const section = (sectionId: string, sectionType: string, isPruned = false) => ({ sectionId, sectionType, isPruned, nodes: [], backgroundColor: "", textColor: "", pageNumber: 1 })
const pageAt = (version: number, sections: ReturnType<typeof section>[]) =>
  ({ pageId: "pg001", pageNumber: 1, versions: { sectioning: version }, sectioningTree: { reasoning: "", sections } }) as unknown as PageDetail

let book: PageDetail
const inBook = () => book.sectioningTree!.sections.map((entry) => `${entry.sectionType}${entry.isPruned ? " out" : ""}`)

/** What the server says about the page being joined: who made its Storyboard, and at which version. */
const builtBy = (classification: string, renderingVersion = 3, warnings: string[] = []) => ({ consent: { action: "merge", pages: [{ pageId: "pg001", exists: true, classification, renderingVersion }] }, targetBaseVersion: 1, warnings })

beforeEach(() => {
  prepareMerge.mockReset().mockResolvedValue(builtBy("ai"))
  vi.spyOn(api, "getPage").mockImplementation(async () => book)
  vi.spyOn(api, "updateSectioning").mockImplementation((async (_label: string, _page: string, body: { baseVersion: number; sections: ReturnType<typeof section>[] }) => {
    if (body.baseVersion !== book.versions.sectioning) throw new ApiError("The page changed", 409)
    book = pageAt(body.baseVersion + 1, body.sections)
    return { version: body.baseVersion + 1 }
  }) as never)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  told.mockReset()
  leave.open = false
})

function setup() {
  const before = pageAt(1, [section("s1", "text"), section("s2", "text")])
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(pageQueryOptions("raven", "pg001").queryKey, before)
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook(
    () => {
      const { data } = useQuery(pageQueryOptions("raven", "pg001"))
      return useSectioningEdits("raven", "pg001", data ?? before, { autoSave: true })
    },
    { wrapper },
  )
}

it("keeps someone else's change to another part when the person tries again", async () => {
  book = pageAt(5, [section("s1", "text"), section("s2", "credits")])
  const { result } = setup()
  act(() => result.current.changeSection(section("s1", "cover") as never, { now: true }))
  await waitFor(() => expect(result.current.canRetry).toBe(true))
  expect(result.current.conflict).toBeNull()
  act(() => result.current.saveNow())
  await waitFor(() => expect(inBook()).toEqual(["cover", "credits"]))
})

it("asks which to keep when both changed the same part", async () => {
  book = pageAt(5, [section("s1", "credits"), section("s2", "text")])
  const { result } = setup()
  act(() => result.current.changeSection(section("s1", "cover") as never, { now: true }))
  await waitFor(() => expect(result.current.conflict).not.toBeNull())
  act(() => result.current.conflict?.resolve("draft"))
  await waitFor(() => expect(inBook()).toEqual(["cover", "text"]))
  expect(result.current.conflict).toBeNull()
})

it("loads the latest values and still saves what did not overlap", async () => {
  book = pageAt(5, [section("s1", "credits"), section("s2", "text")])
  const { result } = setup()
  act(() => result.current.changeSection(section("s1", "cover", true) as never, { now: true }))
  await waitFor(() => expect(result.current.conflict).not.toBeNull())
  act(() => result.current.conflict?.resolve("latest"))
  await waitFor(() => expect(inBook()).toEqual(["credits out", "text"]))
})

it("moves the change first when the newer page did not load, and sends nothing until it has", async () => {
  book = pageAt(5, [section("s1", "text"), section("s2", "credits")])
  const { result } = setup()
  vi.mocked(api.getPage).mockRejectedValue(new Error("offline"))
  act(() => result.current.changeSection(section("s1", "cover") as never, { now: true }))
  await waitFor(() => expect(result.current.canRetry).toBe(true))
  act(() => result.current.saveNow())
  await waitFor(() => expect(result.current.saving).toBe(false))
  expect([vi.mocked(api.updateSectioning).mock.calls.length, result.current.canRetry, !!result.current.saveError]).toEqual([1, true, true])
  vi.mocked(api.getPage).mockImplementation(async () => book)
  act(() => result.current.saveNow())
  await waitFor(() => expect(inBook()).toEqual(["cover", "credits"]))
  expect(result.current.saveError).toBeNull()
})

it("asks which to keep when the newer page loads on the second try", async () => {
  book = pageAt(5, [section("s1", "credits"), section("s2", "text")])
  const { result } = setup()
  vi.mocked(api.getPage).mockRejectedValue(new Error("offline"))
  act(() => result.current.changeSection(section("s1", "cover") as never, { now: true }))
  await waitFor(() => expect(result.current.canRetry).toBe(true))
  vi.mocked(api.getPage).mockImplementation(async () => book)
  act(() => result.current.saveNow())
  await waitFor(() => expect(result.current.conflict).not.toBeNull())
  expect(inBook()).toEqual(["credits", "text"])
  act(() => result.current.conflict?.resolve("draft"))
  await waitFor(() => expect(inBook()).toEqual(["cover", "text"]))
})

it("offers only the saved page when a split comes second, in the UI's own words", async () => {
  book = pageAt(1, [section("s1", "text"), section("s2", "text")])
  vi.spyOn(api, "splitSection").mockRejectedValue(new ApiError("Content changed. Your draft has not been saved. Refresh before retrying.", 409))
  const { result } = setup()
  act(() => result.current.splitNow(0, { beforeNodeIndex: 1 }))
  await waitFor(() => expect(result.current.structuralFailure?.changed).toBe(true))
  expect([result.current.conflict, result.current.canRetry, result.current.lastStructural]).toEqual([null, false, null])
  expect(result.current.saveError).toBe("This page was changed meanwhile. Your change was not saved.")
  act(() => result.current.structuralFailure?.loadLatest())
  expect([result.current.structuralFailure, result.current.saveError]).toEqual([null, null])
})

it("does not blame another person when a join fails for another reason", async () => {
  book = pageAt(1, [section("s1", "text"), section("s2", "text")])
  vi.spyOn(api, "mergeSection").mockRejectedValue(new TypeError("Failed to fetch"))
  const { result } = setup()
  act(() => result.current.joinNow(0, "next"))
  await waitFor(() => expect(result.current.structuralFailure?.changed).toBe(false))
  expect(result.current.saveError).toBe("The change could not be saved. Try again.")
  // The next change takes the message away.
  act(() => result.current.changeSection(section("s1", "cover") as never, { now: true }))
  await waitFor(() => expect(inBook()).toEqual(["cover", "text"]))
  expect([result.current.structuralFailure, result.current.saveError]).toEqual([null, null])
})

it("says nothing when the other person already made the same change", async () => {
  book = pageAt(5, [section("s1", "cover"), section("s2", "text")])
  const { result } = setup()
  act(() => result.current.changeSection(section("s1", "cover") as never, { now: true }))
  await waitFor(() => expect(vi.mocked(api.updateSectioning)).toHaveBeenCalled())
  await waitFor(() => expect([result.current.dirty, result.current.saving]).toEqual([false, false]))
  expect([result.current.saveError, result.current.conflict, result.current.mergedSections[0].sectionType]).toEqual([null, null, "cover"])
})

it("splits after a waiting change that a newer save already made, on that newer page", async () => {
  book = pageAt(5, [section("s1", "cover"), section("s2", "text")])
  const split = vi.spyOn(api, "splitSection").mockResolvedValue({ sectioningVersion: 6, renderingVersion: null } as never)
  const { result } = setup()
  act(() => result.current.changeSection(section("s1", "cover") as never))
  act(() => result.current.splitNow(1, { beforeNodeIndex: 1 }))
  await waitFor(() => expect(split).toHaveBeenCalled())
  expect(split.mock.calls[0].at(-1)).toBe(5)
  await waitFor(() => expect(result.current.lastStructural).not.toBeNull())
  expect(result.current.saveError).toBeNull()
})

it("does not send the split to a newer page whose parts are in other places", async () => {
  book = pageAt(5, [section("s0", "text"), section("s1", "cover"), section("s2", "text")])
  const split = vi.spyOn(api, "splitSection").mockRejectedValue(new ApiError("Content changed.", 409))
  const { result } = setup()
  act(() => result.current.changeSection(section("s1", "cover") as never))
  act(() => result.current.splitNow(1, { beforeNodeIndex: 1 }))
  await waitFor(() => expect(result.current.structuralFailure?.changed).toBe(true))
  expect(split.mock.calls[0].at(-1)).toBe(1)
})

const guard = () => leave.entry as { dirty: boolean; onSave?: unknown; onSaveStay?: unknown; onDiscard: () => void }

it("asks before leaving while a conflict waits, and only offers to discard it", async () => {
  book = pageAt(5, [section("s1", "credits"), section("s2", "text")])
  const { result } = setup()
  expect(guard().dirty).toBe(false)
  act(() => result.current.changeSection(section("s1", "cover") as never, { now: true }))
  await waitFor(() => expect(result.current.conflict).not.toBeNull())
  expect([guard().dirty, guard().onSave, guard().onSaveStay]).toEqual([true, undefined, undefined])
  act(() => guard().onDiscard())
  expect([guard().dirty, result.current.conflict, result.current.saveError]).toEqual([false, null, null])
  expect(inBook()).toEqual(["credits", "text"])
})

it("asks before leaving with a change that was not saved, until it is", async () => {
  book = pageAt(1, [section("s1", "text"), section("s2", "text")])
  const { result } = setup()
  vi.mocked(api.updateSectioning).mockRejectedValueOnce(new TypeError("Failed to fetch"))
  act(() => result.current.changeSection(section("s1", "cover") as never, { now: true }))
  await waitFor(() => expect(result.current.canRetry).toBe(true))
  expect(guard().dirty).toBe(true)
  act(() => result.current.saveNow())
  await waitFor(() => expect(inBook()).toEqual(["cover", "text"]))
  await waitFor(() => expect(guard().dirty).toBe(false))
})

it("does not ask about a refused split: nothing is waiting", async () => {
  book = pageAt(1, [section("s1", "text"), section("s2", "text")])
  vi.spyOn(api, "splitSection").mockRejectedValue(new ApiError("Content changed.", 409))
  const { result } = setup()
  act(() => result.current.splitNow(0, { beforeNodeIndex: 1 }))
  await waitFor(() => expect(result.current.structuralFailure).not.toBeNull())
  expect(guard().dirty).toBe(false)
})

/** The page view as the step mounts it: one hook, the page changing under it. */
function visitPages(options: { costly?: boolean } = {}) {
  const pageOf = (pageId: string) => ({ ...pageAt(1, [section("s1", "text"), section("s2", "text")]), pageId, pageNumber: pageId === "pg001" ? 1 : 2 }) as PageDetail
  book = pageOf("pg001")
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const consequences = options.costly ? { storyboard: true, descriptions: 0 } : null
  const pages: Record<string, PageDetail> = { pg001: pageOf("pg001"), pg002: pageOf("pg002") }
  return renderHook(({ pageId }) => useSectioningEdits("raven", pageId, pages[pageId], { autoSave: true, consequences }), { wrapper, initialProps: { pageId: "pg001" } })
}

it("saves a change at once when the page or the step is left before the timer", async () => {
  const page = visitPages()
  act(() => page.result.current.changeSection(section("s1", "cover") as never))
  expect(guard().dirty).toBe(false)
  page.rerender({ pageId: "pg002" })
  expect(vi.mocked(api.updateSectioning).mock.calls.map(([, id, body]) => [id, body.baseVersion])).toEqual([["pg001", 1]])
  await waitFor(() => expect(inBook()).toEqual(["cover", "text"]))
  expect([page.result.current.dirty, page.result.current.saving, page.result.current.lastChange]).toEqual([false, false, null])
  page.unmount()

  const step = visitPages()
  act(() => step.result.current.changeSection(section("s2", "credits") as never))
  step.unmount()
  await waitFor(() => expect(inBook()).toEqual(["text", "credits"]))
  expect(told).not.toHaveBeenCalled()
})

it("does not touch the next page's change when the save made on leaving ends", async () => {
  const { result, rerender } = visitPages()
  let finish = () => {}
  vi.mocked(api.updateSectioning).mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ version: 2 } as never) }))
  act(() => result.current.changeSection(section("s1", "cover") as never))
  rerender({ pageId: "pg002" })
  act(() => result.current.changeSection(section("s1", "credits") as never))
  await act(async () => finish())
  expect([result.current.dirty, result.current.mergedSections[0].sectionType]).toEqual([true, "credits"])
  await waitFor(() => expect(vi.mocked(api.updateSectioning).mock.calls.map(([, id]) => id)).toEqual(["pg001", "pg002"]))
})

it("says so when the save made on leaving fails, and has the change again on the page", async () => {
  const { result, rerender } = visitPages()
  vi.mocked(api.updateSectioning).mockRejectedValueOnce(new TypeError("Failed to fetch"))
  act(() => result.current.changeSection(section("s1", "cover") as never))
  rerender({ pageId: "pg002" })
  await waitFor(() => expect(told).toHaveBeenCalledTimes(1))
  expect([result.current.saveError, result.current.canRetry]).toEqual([null, false])
  rerender({ pageId: "pg001" })
  await waitFor(() => expect(result.current.canRetry).toBe(true))
  expect(guard().dirty).toBe(true)
  expect(untold).toHaveBeenCalledWith(told.mock.calls[0][1].id)
  act(() => result.current.saveNow())
  await waitFor(() => expect(inBook()).toEqual(["cover", "text"]))
})

it("asks before leaving with a change that costs later stages' output, and doesn't ask twice", async () => {
  leave.open = true
  const { result, rerender, unmount } = visitPages({ costly: true })
  act(() => result.current.changeSection(section("s1", "cover") as never, { now: true }))
  expect(guard().dirty).toBe(true)
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(result.current.pendingOp).toBeNull()
  leave.open = false
  rerender({ pageId: "pg001" })
  await waitFor(() => expect(result.current.pendingOp).not.toBeNull())
  unmount()
  expect(vi.mocked(api.updateSectioning)).not.toHaveBeenCalled()
})

const MANUAL = ["Page 1 has manual edits. Edits in the sections being merged will be lost."]

it("says what a join would lose on a page edited by hand, and joins only when agreed to", async () => {
  book = pageAt(1, [section("s1", "text"), section("s2", "text")])
  const agreement = builtBy("manual", 3, MANUAL)
  prepareMerge.mockResolvedValue(agreement)
  const merge = vi.spyOn(api, "mergeSection").mockResolvedValue({ sectioningVersion: 2, renderingVersion: 4 } as never)
  const { result } = setup()
  act(() => result.current.joinNow(0, "next"))
  await waitFor(() => expect(result.current.pendingOp?.description).toBe(MANUAL[0]))
  expect(merge).not.toHaveBeenCalled()
  act(() => result.current.confirmPendingOp())
  await waitFor(() => expect(merge).toHaveBeenCalledWith("raven", "pg001", 0, "next", false, 1, agreement.consent))
  await waitFor(() => expect(result.current.lastStructural?.kind).toBe("join"))
})

it("doesn't join when the page was edited by hand after the question", async () => {
  book = pageAt(1, [section("s1", "text"), section("s2", "text")])
  prepareMerge.mockResolvedValueOnce(builtBy("ai")).mockResolvedValueOnce(builtBy("manual", 4, MANUAL))
  const merge = vi.spyOn(api, "mergeSection")
  const { result } = setup()
  act(() => result.current.joinNow(0, "next"))
  await waitFor(() => expect(result.current.structuralFailure?.changed).toBe(true))
  expect(merge).not.toHaveBeenCalled()
})

it("joins the next page with the agreement for both pages, asked once", async () => {
  book = pageAt(1, [section("s1", "text"), section("s2", "text")])
  const agreement = { ...builtBy("manual", 3, MANUAL), targetBaseVersion: 9 }
  prepareMerge.mockResolvedValue(agreement)
  const merge = vi.spyOn(api, "mergeSectionCrossPage").mockResolvedValue({ targetPageId: "pg002" } as never)
  const { result } = setup()
  const at = { sectionIndex: 1, direction: "next", crossPage: true } as const
  act(() => result.current.requestSectionMerge("merge", at))
  await waitFor(() => expect(result.current.pendingOp?.description).toContain(MANUAL[0]))
  act(() => result.current.confirmPendingOp())
  await waitFor(() => expect(merge).toHaveBeenCalledWith("raven", "pg001", 1, "next", 1, 9, agreement.consent))
  expect(result.current.pendingOp).toBeNull()
})

it("Undo takes the Storyboard back with the page as it is, and only if the change's own version is still there", async () => {
  book = pageAt(1, [section("s1", "text"), section("s2", "text")])
  ;(book.versions as { rendering: number }).rendering = 3
  book.rendering = { sections: [{ sectionIndex: 0 }] } as never
  vi.spyOn(api, "mergeSection").mockResolvedValue({ sectioningVersion: 2, renderingVersion: 4 } as never)
  const own = { pageId: "pg001", renderingVersion: 4 }
  const status = vi.spyOn(api, "getStoryboardRevertStatus").mockResolvedValue({ protection: { inputReceipt: "r", pages: [own] } } as never)
  const restore = vi.spyOn(api, "restoreVersion").mockResolvedValue({} as never)
  const { result } = setup()
  act(() => result.current.joinNow(0, "next"))
  await waitFor(() => expect(result.current.lastStructural).not.toBeNull())
  act(() => result.current.lastStructural?.undo())
  await waitFor(() => expect(restore).toHaveBeenCalledTimes(2))
  expect(restore.mock.calls).toEqual([
    ["raven", "page-sectioning", "pg001", 1, 2],
    ["raven", "web-rendering", "pg001", 3, 4, { action: "restore", inputReceipt: "r", pages: [own], sectionIds: [] }],
  ])
  expect(status).toHaveBeenCalledWith("raven", "pg001", true)
})

it("Undo takes back only the parts when the page had nothing built: the server refuses such a version", async () => {
  book = pageAt(1, [section("s1", "text"), section("s2", "text")])
  ;(book.versions as { rendering: number }).rendering = 3
  book.rendering = { sections: [] } as never
  vi.spyOn(api, "mergeSection").mockResolvedValue({ sectioningVersion: 2, renderingVersion: 4 } as never)
  const restore = vi.spyOn(api, "restoreVersion").mockResolvedValue({} as never)
  const { result } = setup()
  act(() => result.current.joinNow(0, "next"))
  await waitFor(() => expect(result.current.lastStructural).not.toBeNull())
  act(() => result.current.lastStructural?.undo())
  await waitFor(() => expect(result.current.structuralBusy).toBe(false))
  expect(restore.mock.calls).toEqual([["raven", "page-sectioning", "pg001", 1, 2]])
  expect(result.current.structuralFailure).toBeNull()
})
