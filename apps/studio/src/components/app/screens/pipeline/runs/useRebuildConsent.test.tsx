// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, i) => text + part + (values[i] ?? ""), "") }),
}))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (slug: string) => slug }))
const api = vi.hoisted(() => ({ getStepStatus: vi.fn(), prepareStoryboardContext: vi.fn(), getPage: vi.fn(), reRenderPage: vi.fn(), reRenderPages: vi.fn() }))
vi.mock("@/api/client", () => ({ api }))

const { useRebuildConsent, submitRebuild } = await import("./useRebuildConsent")

const INPUT = "a".repeat(64)
const CONFIG = "b".repeat(64)
const page = (pageNumber: number, classification: string, more = {}) => ({
  pageId: `pg00${pageNumber}`, pageNumber, exists: true, classification, renderingVersion: 4, sourceVersion: 2, treeVersion: 0, activityVersion: 0,
  sectionIds: [`s${pageNumber}a`, `s${pageNumber}b`], receipt: INPUT, contentReceipt: INPUT, ...more,
})
const book = (pages: unknown[], more = {}) => api.getStepStatus.mockResolvedValue({ storyboardProtection: { targetLayout: "reflowable", layoutSwitch: false, inputReceipt: INPUT, configurationReceipt: CONFIG, pages, workCount: 0, ...more } })

let prepare: ReturnType<typeof useRebuildConsent>["prepare"]
let client: QueryClient
function Probe() {
  const consent = useRebuildConsent("raven")
  prepare = consent.prepare
  return consent.dialog
}
const start = (...args: Parameters<typeof prepare>) => {
  const settled = vi.fn()
  act(() => void prepare(...args).then(settled, settled))
  return settled
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(["books", "raven", "pages", "pg002"], { versions: { sectioning: 2, rendering: 4 }, sectioningTree: { sections: [{ sectionId: "s2a" }, { sectionId: "s2b" }] } })
  api.prepareStoryboardContext.mockResolvedValue({ contextClosures: [{ pageId: "pg002" }, { pageId: "pg009" }] })
  render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it("rebuilds a page the AI made without a question", async () => {
  book([page(2, "ai")])
  const settled = start(["pg002"])
  await waitFor(() => expect(settled).toHaveBeenCalledWith([{ pageId: "pg002", origin: { kind: "stage", scope: "page" }, sectionIds: [] }]))
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("asks before a page edited by hand is replaced, and keeps it on Cancel", async () => {
  book([page(2, "manual")])
  const kept = start(["pg002"])
  expect((await screen.findByRole("dialog")).textContent).toContain("Page 2 has manual edits. They will be lost. Previous versions stay in history.")
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  await waitFor(() => expect(kept).toHaveBeenCalledWith(null))

  const agreed = start(["pg002"], { instruction: " bigger " })
  fireEvent.click(await screen.findByRole("button", { name: "Rebuild page" }))
  await waitFor(() => expect(agreed).toHaveBeenCalled())
  expect(agreed.mock.calls[0][0]).toEqual([
    {
      pageId: "pg002",
      origin: { kind: "page-rerender", scope: "page", userInstruction: "bigger" },
      sectionIds: [],
      consent: { action: "stage", inputReceipt: INPUT, configurationReceipt: CONFIG, pages: [page(2, "manual")], sectionIds: [], contextClosures: [{ pageId: "pg002" }] },
    },
  ])
})

it("of several pages keeps the ones edited by hand unless they are ticked", async () => {
  book([page(1, "ai"), page(2, "manual"), page(3, "unknown"), page(4, "manual"), page(5, "ai", { legacyBlank: "no-content" })])
  const some = start(["pg001", "pg002", "pg003", "pg005"])
  // Only the pages asked for are named.
  expect((await screen.findByRole("dialog")).textContent).not.toContain("4")
  fireEvent.click(screen.getByRole("button", { name: "Rebuild pages" }))
  await waitFor(() => expect(some).toHaveBeenCalled())
  expect(some.mock.calls[0][0]).toEqual([{ pageId: "pg001", origin: { kind: "stage", scope: "page" }, sectionIds: [] }])

  const ticked = start(["pg001", "pg002", "pg003"])
  fireEvent.click(await screen.findByRole("checkbox", { name: "Also regenerate pages edited manually" }))
  fireEvent.click(screen.getByRole("button", { name: "Rebuild pages" }))
  await waitFor(() => expect(ticked).toHaveBeenCalled())
  const requests = ticked.mock.calls[0][0]
  expect(requests.map((request: { pageId: string; consent?: { pages: { pageId: string }[] } }) => [request.pageId, request.consent?.pages.map((each) => each.pageId)])).toEqual([["pg001", undefined], ["pg002", ["pg002"]]])
})

it("has nothing to do while every page is kept", async () => {
  book([page(2, "manual"), page(3, "manual")])
  start(["pg002", "pg003"])
  await screen.findByRole("dialog")
  expect((screen.getByRole("button", { name: "Rebuild pages" }) as HTMLButtonElement).disabled).toBe(true)
})

it("rebuilds one section for its own owner, and refuses when the page on screen is an older one", async () => {
  book([page(2, "manual")])
  const settled = start(["pg002"], { sectionIndex: 1, instruction: "shorter" })
  await waitFor(() => expect(settled).toHaveBeenCalled())
  expect(settled.mock.calls[0][0]).toEqual([
    {
      pageId: "pg002",
      origin: { kind: "section-rerender", scope: "section", userInstruction: "shorter" },
      sectionIds: ["s2b"],
      consent: { action: "section", inputReceipt: INPUT, pages: [page(2, "manual")], sectionIds: ["s2b"], contextClosures: [{ pageId: "pg002" }] },
    },
  ])
  book([page(2, "manual", { renderingVersion: 5 })])
  const stale = start(["pg002"], { sectionIndex: 1 })
  await waitFor(() => expect(stale).toHaveBeenCalledWith(new Error("Saved content could not be verified. Try again.")))
})

it("builds a page emptied by a merge whole, even from one of its sections", async () => {
  book([page(2, "merge-invalidated")])
  const settled = start(["pg002"], { sectionIndex: 1 })
  await waitFor(() => expect(settled).toHaveBeenCalledWith([{ pageId: "pg002", origin: { kind: "stage", scope: "page" }, sectionIds: [] }]))
})

it("sends one page for itself and several as one task", () => {
  const origin = { kind: "stage", scope: "page" } as const
  const section = { pageId: "pg002", origin: { kind: "merge-render", scope: "section" } as const, sectionIds: ["s2a"] }
  void submitRebuild("raven", "key", [section], 0)
  expect(api.reRenderPage).toHaveBeenCalledWith("raven", "pg002", "key", 0, undefined, { origin: section.origin, targetSectionId: "s2a" })
  const requests = [{ pageId: "pg001", origin, sectionIds: [] }, { pageId: "pg002", origin, sectionIds: [] }]
  void submitRebuild("raven", "key", requests)
  expect(api.reRenderPages).toHaveBeenCalledWith("raven", ["pg001", "pg002"], "key", { requests })
})
