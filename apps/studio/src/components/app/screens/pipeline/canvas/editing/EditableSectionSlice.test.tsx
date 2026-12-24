// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: parts }, ...values) }),
  Trans: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock("@/components/ui/sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/hooks/use-api-key", () => ({
  useApiKey: () => ({ apiKey: "" }),
  useBookStructuredTextAvailability: () => true,
}))
vi.mock("@/hooks/use-book-fonts", () => ({ useBookFonts: () => ({ data: undefined }) }))
vi.mock("@/hooks/use-page-mutations", () => ({ invalidateStoryboardDependents: vi.fn() }))
vi.mock("@/hooks/use-pages", () => ({
  pageQueryOptions: (label: string, pageId: string) => ({ queryKey: ["books", label, "pages", pageId] }),
  usePage: () => ({ data: page }),
}))

import type { PageSummarySection } from "@/api/client"
import { CanvasEditingProvider, useCanvasEditing } from "./CanvasEditing"
import { EditableSectionSlice } from "./EditableSectionSlice"

const SAVED = '<div id="content" class="container"><p data-id="a">One</p><p data-id="b">Two</p></div>'
const page = {
  pageId: "pg1",
  pageNumber: 1,
  versions: { sectioning: 1, rendering: 1 },
  sectioningTree: null,
  rendering: { sections: [{ sectionIndex: 0, sectionType: "content", reasoning: "", html: SAVED }] },
}
const section = { sectionIndex: 0, sectionId: "s1", sectionType: "content", isPruned: false } as PageSummarySection

let editing: ReturnType<typeof useCanvasEditing>
function Probe() {
  editing = useCanvasEditing()
  return null
}

function mount() {
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <CanvasEditingProvider label="raven" pageId="pg1" enabled>
        <Probe />
        <EditableSectionSlice label="raven" pageId="pg1" pageNumber={1} section={section} viewport="desktop" />
      </CanvasEditingProvider>
    </QueryClientProvider>,
  )
  const source = view.container.querySelector("iframe")!.contentWindow
  /** What the page in the frame sends: the finished text, or with `type` the text on its way or given up. */
  return (dataId: string, text: string, type = "text-changed") =>
    act(() => void window.dispatchEvent(new MessageEvent("message", { source, data: { type, dataId, newText: text, editedInnerHtml: text } })))
}

beforeAll(() => {
  const css = globalThis as { CSS?: { escape: (value: string) => string } }
  css.CSS ??= { escape: (value) => value }
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})
beforeEach(() => void vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: false }))))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("editing a section on the canvas", () => {
  it("keeps the first text when a second one is typed", () => {
    const type = mount()
    type("a", "First edit")
    type("b", "Second edit")
    expect(editing.sectionHtml(0)).toContain("First edit")
    expect(editing.sectionHtml(0)).toContain("Second edit")
  })

  it("keeps a style changed before the text was typed", () => {
    const type = mount()
    act(() => editing.recordEdit(0, SAVED.replace('data-id="a"', 'data-id="a" class="text-xl"')))
    type("a", "Typed")
    expect(editing.sectionHtml(0)).toMatch(/class="text-xl"[^>]*>Typed/)
  })

  it("knows about text that is still being typed", () => {
    const type = mount()
    type("a", "Half a sent", "text-input")
    expect(editing.dirty).toBe(true)
    expect(editing.sectionHtml(0)).toContain("Half a sent")
  })

  it("forgets the typing when the edit is cancelled, and only that", () => {
    const type = mount()
    type("a", "Typ", "text-input")
    type("a", "", "text-cancelled")
    expect(editing.dirty).toBe(false)
    type("a", "First edit")
    type("b", "Typ", "text-input")
    type("b", "Typing", "text-input")
    type("b", "", "text-cancelled")
    expect(editing.sectionHtml(0)).toContain("First edit")
    expect(editing.sectionHtml(0)).toContain(">Two<")
  })
})
