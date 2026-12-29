// @vitest-environment jsdom
// #1206: source-notice owner links through a real TanStack memory router, the
// real UnsavedChangesGuard and floating-save store. Data hooks and the section
// editor are stand-ins; the editor keeps a real local draft and mount count.
import React, { useEffect, useState } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider, useNavigate, useParams } from "@tanstack/react-router"

const state = vi.hoisted(() => ({
  pages: {} as Record<string, string[]>,
  detail: {} as Record<string, string[]>,
  differences: [] as Array<{ pageId: string; sectionId: string; layout: "fixed" | "reflowable" }>,
  flagged: true, failSave: false, mounts: 0, generating: false,
  saves: [] as string[], rerender: () => {},
}))
const interpolate = (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "")
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>, useLingui: () => ({ t: interpolate, i18n: { _: (d: { id?: string }) => d?.id ?? "" } }) }))
vi.mock("../../pipeline-i18n", () => ({ getStageLabelI18n: (stage: string) => stage }))
vi.mock("../../settings-tabs", () => ({ getSettingsTabLabel: (_stage: string, tab: string) => tab }))
vi.mock("../../components/FloatingSaveBar", () => ({ FloatingSaveBar: () => null }))
vi.mock("@/components/close-guard/CloseGuard", () => ({ useCloseIntent: () => {} }))
const summary = () => Object.entries(state.pages).map(([pageId, ids], index) => ({ pageId, pageNumber: index + 1, hasRendering: true, sectionCount: ids.length, sections: ids.map((sectionId, sectionIndex) => ({ sectionId, sectionIndex })) }))
vi.mock("@/hooks/use-pages", () => ({
  usePages: () => ({ data: summary() }),
  usePage: (_label: string, pageId: string) => ({ data: pageId ? { pageId, sectioningTree: { sections: (state.detail[pageId] ?? state.pages[pageId] ?? []).map(sectionId => ({ sectionId, nodes: [] })) }, rendering: { sections: [] }, versions: {} } : undefined }),
}))
vi.mock("@/hooks/use-publication-feedback", () => ({ usePublicationComments: () => ({ data: { comments: [] }, isPending: false }) }))
vi.mock("./components/feedback/use-comments-mode", () => ({ useCommentsMode: () => ({ open: vi.fn() }) }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ stageState: () => "done", queueRun: vi.fn(), sourceUpdateStages: state.flagged ? ["storyboard"] : [], storyboardSourceDifferences: state.differences }) }))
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
  return { StoryboardSectionDetail: ({ sectionIndex, page, onGeneratingChange, navigationArrows }: { sectionIndex: number; page: { sectioningTree: { sections: { sectionId: string }[] } }; onGeneratingChange: (g: boolean) => void; navigationArrows: React.ReactNode }) => {
    const [draft, setDraft] = useState("")
    const owner = page.sectioningTree.sections[sectionIndex]?.sectionId
    useEffect(() => { state.mounts++ }, [])
    useEffect(() => { onGeneratingChange(state.generating) })
    useFloatingSave({ id: "storyboard-editor", stage: "storyboard", dirty: draft !== "", saving: false, onSave: () => {},
      onSaveStay: async () => { if (state.failSave) throw new Error("conflict"); state.saves.push(`${owner}:${draft}`); setDraft("") },
      onDiscard: () => setDraft("") })
    return <div>{navigationArrows}<div data-testid="editor-owner">{owner}</div><textarea aria-label="draft" value={draft} onChange={event => setDraft(event.target.value)} /></div>
  } }
})
vi.mock("./components/StoryboardQuizDetail", () => ({ StoryboardQuizDetail: () => null }))
vi.mock("./components/SectioningOverview", () => ({ SectioningOverview: () => <div data-testid="overview" /> }))
vi.mock("./components/BookOutlineAudit", () => ({ BookOutlineAudit: () => null }))
vi.mock("../../components/StageRunCard", () => ({ StageRunCard: () => null }))
vi.mock("../../components/LoadingState", () => ({ LoadingState: () => <div>Loading</div> }))

const { StoryboardView } = await import("./StoryboardView")
const { FloatingSaveProvider } = await import("../../components/floating-save")
const { SettingsDirtyTabsProvider } = await import("@/hooks/use-settings-dirty-tabs")
const { UnsavedChangesGuard } = await import("../../components/UnsavedChangesGuard")
const { useHasUnsavedChanges } = await import("../../components/floating-save")

// Same wiring as the book layout's sidebar: a same-page section choice calls the
// section-nav context's setSectionIndex directly (after StageSidebar's confirm).
function Sidebar({ setSectionIndex }: { setSectionIndex: (index: number) => void }) {
  const dirty = useHasUnsavedChanges()
  return <nav>{[0, 1, 2].map(index => <button key={index} type="button" onClick={() => { if (!dirty || window.confirm("leave")) setSectionIndex(index) }}>{`sidebar section ${index + 1}`}</button>)}</nav>
}

function Layout() {
  const [sectionIndex, setSectionIndex] = useState(0)
  const [skipNextResetRef] = useState(() => ({ current: false }))
  // The book layout's reset of the section on a page change (books.$label.tsx).
  const { pageId } = useParams({ strict: false }) as { pageId?: string }
  const [prevPage] = useState(() => ({ current: pageId }))
  useEffect(() => {
    if (prevPage.current === pageId) return
    if (!skipNextResetRef.current) setSectionIndex(0)
    skipNextResetRef.current = false
    prevPage.current = pageId
  }, [pageId, prevPage, skipNextResetRef])
  const [tick, setTick] = useState(0)
  state.rerender = () => setTick(value => value + 1)
  const Ctx = nav.ctx!
  return <Ctx.Provider value={{ sectionIndex, setSectionIndex, skipNextResetRef, tick } as never}><FloatingSaveProvider><SettingsDirtyTabsProvider>
    <UnsavedChangesGuard /><Sidebar setSectionIndex={setSectionIndex} /><Outlet />
  </SettingsDirtyTabsProvider></FloatingSaveProvider></Ctx.Provider>
}
function Page() {
  const { pageId } = useParams({ strict: false }) as { pageId: string }
  const navigate = useNavigate()
  return <StoryboardView bookLabel="book" selectedPageId={pageId} onSelectPage={id => { if (id) void navigate({ to: "/books/$label/$step/$pageId", params: { label: "book", step: "storyboard", pageId: id } }) }} />
}
function mount(path = "/books/book/storyboard/pg001") {
  const root = createRootRoute({ component: Layout })
  const pageRoute = createRoute({ getParentRoute: () => root, path: "/books/$label/$step/$pageId", component: Page,
    validateSearch: (search: Record<string, unknown>): { sectionId?: string; section?: number } => ({
      ...(typeof search.sectionId === "string" && { sectionId: search.sectionId }), ...(typeof search.section === "number" && { section: search.section }) }) })
  const router = createRouter({ routeTree: root.addChildren([pageRoute]), history: createMemoryHistory({ initialEntries: [path] }) })
  render(<RouterProvider router={router} />)
  return router
}
const notice = () => within(screen.getByRole("list", { name: "Sections with changed source" }))
const owner = () => screen.getByTestId("editor-owner").textContent
const draft = () => screen.getByLabelText("draft") as HTMLTextAreaElement
const location = (router: ReturnType<typeof mount>) => ({ path: router.state.location.pathname, sectionId: (router.state.location.search as { sectionId?: string }).sectionId, section: (router.state.location.search as { section?: number }).section })
// The guard disables Save & leave while a save is pending; once it is enabled
// again the failed save has settled and the dialog has had its chance to close.
const saveSettled = () => waitFor(() => expect((screen.getByRole("button", { name: "Save & leave" }) as HTMLButtonElement).disabled).toBe(false))
const type = (text: string) => fireEvent.change(draft(), { target: { value: text } })

afterEach(cleanup)
beforeEach(() => {
  // Summary order differs from ID suffixes: links must use identity, not position.
  // pg003_fixed is also a semantic row: a fixed owner must not be linked to it.
  state.pages = { pg001: ["pg001_sec002", "pg001_sec001", "pg001_sec003"], pg002: ["pg002_sec001", "pg002_sec002"], pg003: ["dup", "dup", "pg003_fixed"] }
  state.detail = {}
  state.differences = [
    { pageId: "pg001", sectionId: "pg001_sec001", layout: "reflowable" },
    { pageId: "pg002", sectionId: "pg002_sec002", layout: "reflowable" },
    { pageId: "pg003", sectionId: "dup", layout: "reflowable" },
    { pageId: "pg003", sectionId: "pg003_fixed", layout: "fixed" },
    { pageId: "pg004", sectionId: "pg004_gone", layout: "reflowable" },
  ]
  Object.assign(state, { flagged: true, failSave: false, mounts: 0, generating: false, saves: [] })
  vi.spyOn(window, "confirm").mockReturnValue(false); vi.mocked(window.confirm).mockClear()
})

it("groups exact owners by page and links only uniquely resolved reflowable owners", async () => {
  mount()
  await waitFor(() => expect(owner()).toBe("pg001_sec002"))
  const links = notice().getAllByRole("link")
  expect(links.map(link => [link.textContent, link.getAttribute("aria-label"), link.getAttribute("href")])).toEqual([
    ["Section 2", "Page 1, section 2", "/books/book/storyboard/pg001?sectionId=pg001_sec001"],
    ["Section 2", "Page 2, section 2", "/books/book/storyboard/pg002?sectionId=pg002_sec002"],
  ])
  const live = screen.getByText("Affected sections: 5").closest("[role='status']") as HTMLElement
  expect([live.textContent?.startsWith("Source content changed"), within(live).queryAllByRole("link").length]).toEqual([true, 0])
  for (const text of ["dup (appears more than once, not linked)", "pg003_fixed (fixed layout, not linked)", "pg004_gone (not available in the current pages)"]) expect(notice().getByText(text)).toBeTruthy()
  expect(notice().getByText("pg004:")).toBeTruthy() // no page summary: named by identity, no destination
})

it("clean same-page and cross-page links open the exact owner without remounting the editor", async () => {
  const router = mount()
  await waitFor(() => expect(owner()).toBe("pg001_sec002"))
  fireEvent.click(notice().getAllByRole("link")[0])
  await waitFor(() => expect(owner()).toBe("pg001_sec001"))
  // The open owner is shown as current text, not as a second action.
  expect(notice().getByText("Section 2 (open)").getAttribute("aria-current")).toBe("location")
  expect(notice().getAllByRole("link")).toHaveLength(1)
  expect(state.mounts).toBe(1)
  expect(location(router)).toEqual({ path: "/books/book/storyboard/pg001", sectionId: "pg001_sec001" })
  // In-page navigation drops the stale owner from the URL; its link reopens it.
  fireEvent.keyDown(window, { key: "ArrowRight" })
  await waitFor(() => expect(owner()).toBe("pg001_sec003"))
  fireEvent.click(notice().getByRole("link", { name: "Page 1, section 2" }))
  await waitFor(() => expect(owner()).toBe("pg001_sec001"))
  fireEvent.click(notice().getAllByRole("link")[0])
  await waitFor(() => expect(location(router)).toEqual({ path: "/books/book/storyboard/pg002", sectionId: "pg002_sec002" }))
  await waitFor(() => expect(owner()).toBe("pg002_sec002"))
})

it("dirty same-page link: Stay keeps URL, owner and draft, and nothing navigates later", async () => {
  const router = mount()
  await waitFor(() => expect(owner()).toBe("pg001_sec002"))
  type("my draft")
  fireEvent.click(notice().getAllByRole("link")[0])
  fireEvent.click(await screen.findByRole("button", { name: "Stay" }))
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
  expect(location(router)).toEqual({ path: "/books/book/storyboard/pg001", sectionId: undefined })
  expect([owner(), draft().value]).toEqual(["pg001_sec002", "my draft"])
  type("") // the draft becomes clean: a cancelled link must not run now
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
  expect(owner()).toBe("pg001_sec002")
  expect(state.mounts).toBe(1)
})

it("dirty same-page link: a failed Save stays put; a successful Save opens exactly the requested owner", async () => {
  const router = mount()
  await waitFor(() => expect(owner()).toBe("pg001_sec002"))
  type("keep me")
  state.failSave = true
  fireEvent.click(notice().getAllByRole("link")[0])
  fireEvent.click(await screen.findByRole("button", { name: "Save & leave" }))
  await saveSettled()
  expect(screen.getByRole("alertdialog")).toBeTruthy()
  expect(location(router).sectionId).toBeUndefined()
  expect([owner(), draft().value]).toEqual(["pg001_sec002", "keep me"])
  state.failSave = false
  fireEvent.click(screen.getByRole("button", { name: "Save & leave" }))
  await waitFor(() => expect(owner()).toBe("pg001_sec001"))
  expect(state.saves).toEqual(["pg001_sec002:keep me"]) // saved against its own owner
  expect(location(router).sectionId).toBe("pg001_sec001")
  expect(draft().value).toBe("")
})

it("dirty same-page link: Discard clears the draft in place and opens the owner", async () => {
  mount()
  await waitFor(() => expect(owner()).toBe("pg001_sec002"))
  type("throw away")
  fireEvent.click(notice().getAllByRole("link")[0])
  fireEvent.click(await screen.findByRole("button", { name: "Discard & leave" }))
  await waitFor(() => expect(owner()).toBe("pg001_sec001"))
  expect(draft().value).toBe("")
  expect(state.saves).toEqual([])
})

it("dirty cross-page link is blocked by the existing guard; Stay retains the draft", async () => {
  const router = mount()
  await waitFor(() => expect(owner()).toBe("pg001_sec002"))
  type("cross")
  fireEvent.click(notice().getAllByRole("link")[1])
  fireEvent.click(await screen.findByRole("button", { name: "Stay" }))
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
  expect(location(router).path).toBe("/books/book/storyboard/pg001")
  expect([owner(), draft().value]).toEqual(["pg001_sec002", "cross"])
})

it("notice appearance, removal and owner refreshes keep the editor and its draft mounted", async () => {
  mount()
  await waitFor(() => expect(owner()).toBe("pg001_sec002"))
  type("retained")
  state.flagged = false
  act(() => state.rerender())
  expect(screen.queryByRole("list", { name: "Sections with changed source" })).toBeNull()
  state.flagged = true; state.differences = state.differences.slice(0, 1)
  act(() => state.rerender())
  expect(notice().getAllByRole("link")).toHaveLength(1)
  expect([owner(), draft().value, state.mounts]).toEqual(["pg001_sec002", "retained", 1])
})

it("a target retired from current detail is reported, not substituted", async () => {
  state.detail = { pg002: ["pg002_sec001", "pg002_sec003"] }
  mount()
  await waitFor(() => expect(owner()).toBe("pg001_sec002"))
  fireEvent.click(notice().getAllByRole("link")[1])
  expect(await screen.findByText("This section is unavailable in the current book.")).toBeTruthy()
  expect(screen.queryByTestId("editor-owner")).toBeNull()
})

it("an AI image in progress keeps the editor unless the user confirms", async () => {
  state.generating = true
  const router = mount()
  await waitFor(() => expect(owner()).toBe("pg001_sec002"))
  fireEvent.click(notice().getAllByRole("link")[0])
  expect(window.confirm).toHaveBeenCalledWith("An AI image is being generated. Cancel it and navigate?")
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
  expect([owner(), location(router).sectionId]).toEqual(["pg001_sec002", undefined])
})

// Follow owner A (URL names A), move in-page to B, edit B, then click A again.
// The link must reach the real guard, not a confirm-only fallback.
const moves = {
  arrow: () => fireEvent.keyDown(window, { key: "ArrowRight" }),
  sidebar: () => fireEvent.click(screen.getByRole("button", { name: "sidebar section 3" })),
}
let move = moves.arrow
async function followThenMove() {
  const router = mount()
  await waitFor(() => expect(owner()).toBe("pg001_sec002"))
  fireEvent.click(notice().getByRole("link", { name: "Page 1, section 2" }))
  await waitFor(() => expect(owner()).toBe("pg001_sec001"))
  move()
  await waitFor(() => expect(owner()).toBe("pg001_sec003"))
  await waitFor(() => expect(location(router).sectionId).toBeUndefined())
  return router
}
async function staleUrlDraft(text: string) {
  const router = await followThenMove()
  type(text)
  fireEvent.click(notice().getByRole("link", { name: "Page 1, section 2" }))
  return router
}
describe.each(Object.keys(moves) as (keyof typeof moves)[])("after an in-page %s move", (name) => {
beforeEach(() => { move = moves[name] })
it("clean: the stale owner leaves the URL and its link opens it again", async () => {
  const router = await followThenMove()
  fireEvent.click(notice().getByRole("link", { name: "Page 1, section 2" }))
  await waitFor(() => expect(owner()).toBe("pg001_sec001"))
  expect(location(router).sectionId).toBe("pg001_sec001")
})
it("stale URL: Stay keeps owner B and its draft, and nothing navigates later", async () => {
  const router = await staleUrlDraft("b draft")
  fireEvent.click(await screen.findByRole("button", { name: "Stay" }))
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
  expect(window.confirm).not.toHaveBeenCalled()
  expect([owner(), draft().value, location(router).sectionId]).toEqual(["pg001_sec003", "b draft", undefined])
  type("")
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
  expect(owner()).toBe("pg001_sec003")
})
it("stale URL: a failed Save stays on B; a successful Save saves B and opens A", async () => {
  const router = await staleUrlDraft("b draft")
  state.failSave = true
  fireEvent.click(await screen.findByRole("button", { name: "Save & leave" }))
  await saveSettled()
  expect([owner(), draft().value, location(router).sectionId]).toEqual(["pg001_sec003", "b draft", undefined])
  state.failSave = false
  fireEvent.click(screen.getByRole("button", { name: "Save & leave" }))
  await waitFor(() => expect(owner()).toBe("pg001_sec001"))
  expect(state.saves).toEqual(["pg001_sec003:b draft"])
  expect(location(router).sectionId).toBe("pg001_sec001")
})
it("stale URL: Discard clears B's draft and opens A", async () => {
  await staleUrlDraft("b draft")
  fireEvent.click(await screen.findByRole("button", { name: "Discard & leave" }))
  await waitFor(() => expect(owner()).toBe("pg001_sec001"))
  expect([draft().value, state.saves]).toEqual(["", []])
  expect(window.confirm).not.toHaveBeenCalled()
})
})

// An arrow key handled at the commit that shows a link's owner, before React's
// passive effects flush, must move from that owner (CI saw it lost, #1206).
it("an arrow pressed at a link arrival's commit moves from the arrived owner", async () => {
  const router = mount()
  await waitFor(() => expect(owner()).toBe("pg001_sec002"))
  let pressed = false
  const observer = new MutationObserver(() => {
    if (pressed || screen.queryByTestId("editor-owner")?.textContent !== "pg001_sec001") return
    pressed = true; observer.disconnect(); fireEvent.keyDown(window, { key: "ArrowRight" })
  })
  observer.observe(document.body, { childList: true, characterData: true, subtree: true })
  fireEvent.click(notice().getByRole("link", { name: "Page 1, section 2" }))
  await waitFor(() => expect(pressed).toBe(true))
  await waitFor(() => expect([owner(), location(router).sectionId]).toEqual(["pg001_sec003", undefined]))
})

it("a stale legacy section ordinal leaves the URL with the stale owner", async () => {
  const router = mount("/books/book/storyboard/pg001?sectionId=pg001_sec001&section=1")
  await waitFor(() => expect(owner()).toBe("pg001_sec001"))
  expect(location(router).section).toBe(1) // not cleared while the link applies
  fireEvent.click(screen.getByRole("button", { name: "sidebar section 3" }))
  await waitFor(() => expect([location(router).sectionId, location(router).section]).toEqual([undefined, undefined]))
  expect(owner()).toBe("pg001_sec003")
})
it("overview: owner links leave the overview for the exact owner, with no open marker there", async () => {
  const router = mount("/books/book/storyboard/pg001?sectionId=pg001_sec001")
  await waitFor(() => expect(owner()).toBe("pg001_sec001"))
  const enterOverview = () => fireEvent.click(screen.getByRole("button", { name: "Overview" }))
  enterOverview()
  await screen.findByTestId("overview")
  expect(notice().queryByText(/\(open\)/)).toBeNull()
  fireEvent.click(notice().getByRole("link", { name: "Page 1, section 2" })) // same URL as now
  await waitFor(() => expect(owner()).toBe("pg001_sec001"))
  expect(screen.queryByTestId("overview")).toBeNull()
  expect(location(router).sectionId).toBe("pg001_sec001")
  enterOverview()
  await screen.findByTestId("overview")
  fireEvent.click(notice().getByRole("link", { name: "Page 2, section 2" }))
  await waitFor(() => expect(owner()).toBe("pg002_sec002"))
  expect(screen.queryByTestId("overview")).toBeNull()
  expect(location(router)).toMatchObject({ path: "/books/book/storyboard/pg002", sectionId: "pg002_sec002" })
})
