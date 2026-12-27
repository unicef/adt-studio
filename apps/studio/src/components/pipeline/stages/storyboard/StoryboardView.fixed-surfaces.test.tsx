// @vitest-environment jsdom
// #1206 F1: Storyboard navigation on fixed-layout pages uses the positioned
// render owners, through a real TanStack memory router and the real
// floating-save store. Data hooks and the section editor are stand-ins; the
// editor keeps a real local draft.
import React, { useEffect, useState } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider, useParams } from "@tanstack/react-router"

type Owner = { sectionId: string; isPruned?: boolean }
const state = vi.hoisted(() => ({
  semantic: {} as Record<string, string[]>,
  positioned: {} as Record<string, Owner[] | "unreadable" | undefined>,
}))
const interpolate = (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "")
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>, useLingui: () => ({ t: interpolate, i18n: { _: (d: { id?: string }) => d?.id ?? "" } }) }))
vi.mock("../../pipeline-i18n", () => ({ getStageLabelI18n: (stage: string) => stage }))
vi.mock("../../settings-tabs", () => ({ getSettingsTabLabel: (_stage: string, tab: string) => tab }))
vi.mock("../../components/FloatingSaveBar", () => ({ FloatingSaveBar: () => null }))
vi.mock("@/components/close-guard/CloseGuard", () => ({ useCloseIntent: () => {} }))
const owners = (pageId: string) => state.positioned[pageId]
const summary = () => Object.entries(state.semantic).map(([pageId, ids], index) => {
  const positioned = owners(pageId)
  return { pageId, pageNumber: index + 1, hasRendering: true, sectionCount: ids.length, sections: ids.map((sectionId, sectionIndex) => ({ sectionId, sectionIndex })),
    renderOwners: positioned === "unreadable" ? { status: "unreadable", version: 2 } : positioned ? { status: "positioned", version: 1, sections: positioned.map((owner, sectionIndex) => ({ ...owner, sectionIndex })) } : null }
})
vi.mock("@/hooks/use-pages", () => ({
  usePages: () => ({ data: summary() }),
  usePage: (_label: string, pageId: string) => {
    if (!pageId) return { data: undefined }
    const positioned = owners(pageId)
    return { data: { pageId, sectioningTree: { sections: (state.semantic[pageId] ?? []).map(sectionId => ({ sectionId, nodes: [], isPruned: false })) }, rendering: { sections: [] }, versions: {},
      renderTree: positioned === "unreadable" ? { status: "unreadable", version: 2 } : positioned ? { status: "positioned", version: 1, sections: positioned.map(owner => ({ isPruned: false, nodes: [], ...owner })) } : null } }
  },
}))
vi.mock("@/hooks/use-publication-feedback", () => ({ usePublicationComments: () => ({ data: { comments: [] }, isPending: false }) }))
vi.mock("./components/feedback/use-comments-mode", () => ({ useCommentsMode: () => ({ open: vi.fn() }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ stageState: () => "done", queueRun: vi.fn(), sourceUpdateStages: [], storyboardSourceDifferences: [] }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({}), useBookStructuredTextAvailability: () => true }))
vi.mock("@/hooks/use-books", () => ({ useBook: () => ({ data: { workingSource: "pdf" } }) }))
vi.mock("../../components/StepViewRouter", () => ({ useStepHeader: () => ({ setExtra: () => {}, setOnLabelClick: () => {} }) }))
const nav = vi.hoisted(() => ({ ctx: null as React.Context<{ sectionIndex: number; setSectionIndex: (index: number) => void; skipNextResetRef: { current: boolean } }> | null }))
vi.mock("@/routes/books.$label", async () => {
  const { createContext, useContext } = await import("react")
  nav.ctx = createContext({ sectionIndex: 0, setSectionIndex: (_: number) => {}, skipNextResetRef: { current: false as boolean } })
  return { useSectionNav: () => useContext(nav.ctx!) }
})
vi.mock("./components/StoryboardSectionDetail", async () => {
  const { useFloatingSave } = await import("../../components/floating-save")
  return { StoryboardSectionDetail: ({ sectionIndex, navigationExtra }: { sectionIndex: number; navigationExtra: React.ReactNode }) => {
    const [draft, setDraft] = useState("")
    useFloatingSave({ id: "storyboard-editor", stage: "storyboard", dirty: draft !== "", saving: false, onSave: () => {}, onSaveStay: async () => {}, onDiscard: () => setDraft("") })
    return <div><div data-testid="header">{navigationExtra}</div><div data-testid="editor-index">{sectionIndex}</div>
      <textarea aria-label="draft" value={draft} onChange={event => setDraft(event.target.value)} /></div>
  } }
})
vi.mock("./components/StoryboardQuizDetail", () => ({ StoryboardQuizDetail: () => null }))
vi.mock("./components/SectioningOverview", () => ({ SectioningOverview: () => null }))
vi.mock("./components/BookOutlineAudit", () => ({ BookOutlineAudit: () => null }))
vi.mock("../../components/StageRunCard", () => ({ StageRunCard: () => null }))
vi.mock("../../components/LoadingState", () => ({ LoadingState: () => <div>Loading</div> }))

const { StoryboardView } = await import("./StoryboardView")
const { FloatingSaveProvider } = await import("../../components/floating-save")
const { SettingsDirtyTabsProvider } = await import("@/hooks/use-settings-dirty-tabs")

let rerender = () => {}
function Layout() {
  const [sectionIndex, setSectionIndex] = useState(0)
  const [skipNextResetRef] = useState(() => ({ current: false }))
  const [, setTick] = useState(0)
  useEffect(() => { rerender = () => setTick(value => value + 1) }, [])
  const Ctx = nav.ctx!
  return <Ctx.Provider value={{ sectionIndex, setSectionIndex, skipNextResetRef }}><FloatingSaveProvider><SettingsDirtyTabsProvider><Outlet /></SettingsDirtyTabsProvider></FloatingSaveProvider></Ctx.Provider>
}
function Page() {
  const { pageId, step } = useParams({ strict: false }) as { pageId: string; step: string }
  return step === "storyboard" ? <StoryboardView bookLabel="book" selectedPageId={pageId} onSelectPage={() => {}} /> : <div data-testid="sectioning-route">{pageId}</div>
}
function mount(path: string) {
  const root = createRootRoute({ component: Layout })
  const pageRoute = createRoute({ getParentRoute: () => root, path: "/books/$label/$step/$pageId", component: Page,
    validateSearch: (search: Record<string, unknown>): { sectionId?: string } => (typeof search.sectionId === "string" ? { sectionId: search.sectionId } : {}) })
  const router = createRouter({ routeTree: root.addChildren([pageRoute]), history: createMemoryHistory({ initialEntries: [path] }) })
  render(<RouterProvider router={router} />)
  return router
}
const sectionButtons = () => Array.from(screen.getByTestId("header").querySelectorAll("button")).map(button => button.textContent)

afterEach(cleanup)
beforeEach(() => {
  // Audit fixture: pg001 semantic owners have no pg001_sec001; pg002's first
  // semantic ID coincides with its positioned owner; pg003 is reflowable;
  // pg004's positioned tree is unreadable.
  state.semantic = { pg001: ["pg001_sec002", "pg001_sec003"], pg002: ["pg002_sec001", "pg002_sec002"], pg003: ["pg003_sec001", "pg003_sec002"], pg004: ["pg004_sec001"] }
  state.positioned = { pg001: [{ sectionId: "pg001_sec001" }], pg002: [{ sectionId: "pg002_sec001" }], pg004: "unreadable" }
})

it("a fixed page navigates its one positioned owner; a reflowable page keeps its semantic sections", async () => {
  mount("/books/book/storyboard/pg001")
  await waitFor(() => expect(screen.getByTestId("editor-index").textContent).toBe("0"))
  expect(sectionButtons()).toEqual(["1"])
  cleanup()
  mount("/books/book/storyboard/pg003")
  await waitFor(() => expect(sectionButtons()).toEqual(["1", "2"]))
})

it.each(["pg001_sec001", "pg002_sec001"])("?sectionId=%s opens the positioned owner", async sectionId => {
  mount(`/books/book/storyboard/${sectionId.slice(0, 5)}?sectionId=${sectionId}`)
  await waitFor(() => expect(screen.getByTestId("editor-index").textContent).toBe("0"))
  expect(screen.queryByText(/unavailable/)).toBeNull()
})

it.each(["pg001_sec003", "pg002_sec002"])("a Sectioning identity %s on a fixed page explains and links to Sectioning", async sectionId => {
  const pageId = sectionId.slice(0, 5)
  const router = mount(`/books/book/storyboard/${pageId}?sectionId=${sectionId}`)
  const status = await screen.findByRole("status")
  expect(status.textContent).toContain("This section belongs to Sectioning.")
  expect(status.textContent).not.toMatch(/comment|No rendered content|unavailable/)
  expect(screen.queryByTestId("editor-index")).toBeNull()
  const link = screen.getByRole("link", { name: "Open it in Sectioning" })
  expect(link.getAttribute("href")).toBe(`/books/book/sectioning/${pageId}`)
  expect(screen.getByRole("link", { name: "Show the fixed page" }).getAttribute("href")).toBe(`/books/book/storyboard/${pageId}`)
  fireEvent.click(link)
  await waitFor(() => expect(router.state.location.pathname).toBe(`/books/book/sectioning/${pageId}`))
})

it("an identity found nowhere keeps the existing unavailable status", async () => {
  mount("/books/book/storyboard/pg001?sectionId=pg009_sec001")
  expect((await screen.findByRole("status")).textContent).toBe("This section is unavailable in the current book.")
})

it("an unreadable positioned page shows no semantic rows in its place", async () => {
  mount("/books/book/storyboard/pg004")
  expect((await screen.findByRole("status")).textContent).toContain("fixed layout could not be read")
  expect(screen.queryByTestId("editor-index")).toBeNull()
})

it("a regenerated positioned owner retains the open editor's draft against its original owner", async () => {
  mount("/books/book/storyboard/pg001")
  await waitFor(() => expect(screen.getByTestId("editor-index").textContent).toBe("0"))
  fireEvent.change(screen.getByLabelText("draft"), { target: { value: "unsaved" } })
  state.positioned.pg001 = [{ sectionId: "pg001_sec004" }]
  rerender()
  await screen.findByText(/Your unsaved editor is retained against its original version/)
  expect((screen.getByLabelText("draft") as HTMLTextAreaElement).value).toBe("unsaved")
})

it("the fixed content panel links the page to Sectioning and names the disabled actions", async () => {
  const { FixedLayoutContentPanel } = await import("./components/FixedLayoutContentPanel")
  const root = createRootRoute({ component: () => <FixedLayoutContentPanel open onClose={() => {}} bookLabel="book" pageId="pg001" /> })
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ["/"] }) })
  render(<RouterProvider router={router} />)
  const link = await screen.findByRole("link", { name: "Edit this page’s sections in Sectioning" })
  expect(link.getAttribute("href")).toBe("/books/book/sectioning/pg001")
  expect(screen.getByRole("note").textContent).toContain("fixed layout drawn from the PDF")
  expect(screen.getByRole("button", { name: "Section actions" })).toBeTruthy()
})
