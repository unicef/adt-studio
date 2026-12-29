// @vitest-environment jsdom
// #1206 F1: the Storyboard mount of the overview lists a fixed-layout page's
// positioned render owner (preview by owner ID, structural actions disabled
// with a reason, no semantic tree editing); the Sectioning mount stays semantic.
import React from "react"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, expect, it, vi } from "vitest"
import type { PageDetail, PageSummaryItem } from "@/api/client"

const calls = vi.hoisted(() => ({ page: vi.fn(), dropdowns: [] as Array<{ sectionIndex: number; disabled: boolean; disabledReason?: string }> }))
vi.mock("@/components/ui/sonner", () => ({ toast: { error: vi.fn(), info: vi.fn() } }))
vi.mock("@/api/client", () => ({ BASE_URL: "/api", api: { getPage: calls.page, getActiveConfig: async () => ({}) } }))
vi.mock("@lingui/react/macro", () => ({ Plural: ({ value, one, other }: { value: number; one: string; other: string }) => <>{(value === 1 ? one : other).replace("#", String(value))}</>, Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>, useLingui: () => ({ t: (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, x, i) => a + x + (v[i] ?? ""), "") }) }))
vi.mock("@/hooks/use-api-key", () => ({ useApiKey: () => ({}), useBookStructuredTextAvailability: () => true }))
vi.mock("@/hooks/use-book-run", () => ({ useBookRun: () => ({ stageState: () => "done" }) }))
vi.mock("@/hooks/use-page-mutations", () => ({ invalidateStoryboardDependents: vi.fn() }))
vi.mock("./SectionActionsDropdown", () => ({ SectionActionsDropdown: (p: { sectionIndex: number; disabled: boolean; disabledReason?: string }) => {
  calls.dropdowns.push({ sectionIndex: p.sectionIndex, disabled: p.disabled, disabledReason: p.disabledReason })
  return <span data-testid="actions" data-disabled={String(p.disabled)}>{p.disabledReason}</span>
} }))
vi.mock("./FixedLayoutSectioningNote", () => ({ FixedLayoutSectioningNote: ({ pageId }: { pageId: string }) => <p data-testid="sectioning-note">{`edit ${pageId} in Sectioning`}</p> }))
vi.mock("@/components/section-tree-editor/SectionTreeEditor", () => ({ SectionTreeEditor: ({ section }: { section: { sectionId: string } }) => <div data-testid="tree-editor">{section.sectionId}</div> }))
vi.mock("./ImageCropDialog", () => ({ ImageCropDialog: () => null, pageBoundsToCropRect: vi.fn() }))
vi.mock("./AiImageDialog", () => ({ AiImageDialog: () => null }))
import { SectioningOverview } from "./SectioningOverview"

afterEach(() => { cleanup(); vi.resetAllMocks(); calls.dropdowns = [] })

const semanticSection = (sectionId: string, text: string) => ({ sectionId, sectionType: "text_only", isPruned: false, pageNumber: 1, backgroundColor: "white", textColor: "black",
  nodes: [{ nodeId: `${sectionId}_tx`, role: "text", text, isPruned: false }] })
function detail(renderTree: PageDetail["renderTree"]): PageDetail {
  return {
    pageId: "pg001", pageNumber: 1, versions: { sectioning: 2, rendering: 1 },
    // Semantic order is the reverse of the positioned text; neither ID is pg001_sec001.
    sectioningTree: { reasoning: "semantic reasoning", sections: [semanticSection("pg001_sec003", "Mountains are tall."), semanticSection("pg001_sec002", "Rivers carry water.")] },
    renderTree,
    rendering: { sections: [{ sectionId: "pg001_sec001", sectionIndex: 0, sectionType: "fixed-layout-page", reasoning: "positioned page reasoning", html: "<p>page</p>" }] },
  } as PageDetail
}
const positioned: PageDetail["renderTree"] = { status: "positioned", version: 1, sections: [{ sectionId: "pg001_sec001", sectionType: "fixed-layout-page", isPruned: false, pageNumber: 1,
  backgroundColor: "white", textColor: "black", nodes: [{ nodeId: "pg001_p001", role: "text", text: "Rivers carry water.", isPruned: false }, { nodeId: "pg001_p002", role: "text", text: "Mountains are tall.", isPruned: false }] }] }

async function mount(surface: "storyboard" | "sectioning" | undefined, renderTree: PageDetail["renderTree"] = positioned) {
  calls.page.mockResolvedValue(detail(renderTree))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const summary = [{ pageId: "pg001", pageNumber: 1, sectionCount: 2, renderOwners: renderTree ? { status: renderTree.status, version: 1, sections: [] } : null }] as unknown as PageSummaryItem[]
  render(<QueryClientProvider client={client}><SectioningOverview bookLabel="book" pages={summary} {...(surface ? { surface } : {})} /></QueryClientProvider>)
  await screen.findAllByText("pg001", { selector: "span" })
  return client
}
const sectionIds = () => screen.getAllByRole("button").map(button => button.getAttribute("title")).filter(title => title?.startsWith("pg001_sec"))

it("Storyboard lists the positioned owner with its preview, reasoning and disabled structural actions", async () => {
  const client = await mount("storyboard")
  try {
    expect(sectionIds()).toEqual(["pg001_sec001"])
    expect(screen.getByText("fixed layout")).toBeTruthy()
    const actions = screen.getByTestId("actions")
    expect(actions.dataset.disabled).toBe("true")
    expect(actions.textContent).toContain("Edit its sections in Sectioning")
    // Semantic reasoning belongs to Sectioning, not to the positioned page.
    expect(screen.queryByText("semantic reasoning")).toBeNull()
    fireEvent.click(screen.getByText("pg001_sec001").closest("tr")!)
    const iframe = screen.getByTitle("Section preview") as HTMLIFrameElement
    expect(iframe.getAttribute("src")).toBe("/api/books/book/adt-preview/pg001_sec001.html?embed=1&v=1")
    expect(screen.getByText("positioned page reasoning")).toBeTruthy()
    expect(screen.getByTestId("sectioning-note").textContent).toBe("edit pg001 in Sectioning")
    expect(screen.queryByTestId("tree-editor")).toBeNull()
  } finally { client.clear() }
})

it("Sectioning keeps the semantic rows, actions and tree editor on the same page", async () => {
  const client = await mount(undefined)
  try {
    expect(sectionIds()).toEqual(["pg001_sec003", "pg001_sec002"])
    expect(calls.dropdowns.every(entry => !entry.disabled && entry.disabledReason === undefined)).toBe(true)
    expect(screen.queryByText("fixed layout")).toBeNull()
    fireEvent.click(screen.getByText("pg001_sec003").closest("tr")!)
    expect(screen.getByTestId("tree-editor").textContent).toBe("pg001_sec003")
    expect(screen.queryByTestId("sectioning-note")).toBeNull()
    // The existing semantic preview contract is unchanged.
    expect((screen.getByTitle("Section preview") as HTMLIFrameElement).getAttribute("src")).toContain("/adt-preview/pg001_sec003.html")
  } finally { client.clear() }
})

it("Storyboard shows an unreadable positioned page as such, with no semantic rows in its place", async () => {
  const client = await mount("storyboard", { status: "unreadable", version: 3 })
  try {
    expect(sectionIds()).toEqual([])
    expect(within(screen.getByRole("status")).getByText(/fixed layout could not be read/)).toBeTruthy()
  } finally { client.clear() }
})
