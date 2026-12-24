// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { saveStoryboard, reRenderPage, toastError, toastSuccess } = vi.hoisted(() => ({
  saveStoryboard: vi.fn(),
  reRenderPage: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: parts }, ...values) }),
}))
vi.mock("@/components/ui/sonner", () => ({ toast: { error: toastError, success: toastSuccess } }))
vi.mock("@/hooks/use-api-key", () => ({
  useApiKey: () => ({ apiKey: "" }),
  useBookStructuredTextAvailability: () => true,
}))
vi.mock("@/hooks/use-page-mutations", () => ({ invalidateStoryboardDependents: vi.fn() }))
vi.mock("@/hooks/use-pages", () => ({
  pageQueryOptions: (label: string, pageId: string) => ({ queryKey: ["books", label, "pages", pageId] }),
  usePage: (_label: string, pageId: string) => ({ data: pages[pageId] }),
}))
vi.mock("@/api/client", async (original) => ({
  ...(await original<typeof import("@/api/client")>()),
  api: { saveStoryboard, reRenderPage },
}))

import { CanvasEditingProvider, useCanvasEditing } from "./CanvasEditing"

const leaf = (nodeId: string, text: string) => ({ nodeId, role: "paragraph", text, isPruned: false })
const html = (...texts: Array<[string, string]>) => `<div id="content">${texts.map(([id, text]) => `<p data-id="${id}">${text}</p>`).join("")}</div>`

function pageOf(pageId: string, pageNumber: number) {
  const section = (index: number) => ({
    sectionId: `${pageId}_sec00${index + 1}`,
    sectionType: "content",
    nodes: [leaf(`${pageId}_t${index}a`, `First ${index}`), leaf(`${pageId}_t${index}b`, `Second ${index}`)],
    backgroundColor: "",
    textColor: "",
    pageNumber,
    isPruned: false,
  })
  return {
    pageId,
    pageNumber,
    versions: { sectioning: 3, rendering: 3 },
    sectioningTree: { reasoning: "", sections: [section(0), section(1)] },
    rendering: {
      sections: [0, 1].map((index) => ({
        sectionIndex: index,
        sectionType: "content",
        reasoning: "",
        html: html([`${pageId}_t${index}a`, `First ${index}`], [`${pageId}_t${index}b`, `Second ${index}`]),
      })),
    },
  }
}

let pages: Record<string, ReturnType<typeof pageOf>> = {}
let editing: ReturnType<typeof useCanvasEditing>

function Probe() {
  editing = useCanvasEditing()
  return null
}

function mount() {
  const client = new QueryClient()
  for (const page of Object.values(pages)) client.setQueryData(["books", "raven", "pages", page.pageId], page)
  const tree = (pageId: string | null) => (
    <QueryClientProvider client={client}>
      <CanvasEditingProvider label="raven" pageId={pageId} enabled={!!pageId}>
        <Probe />
      </CanvasEditingProvider>
    </QueryClientProvider>
  )
  const view = render(tree("pg1"))
  return { open: (pageId: string | null) => view.rerender(tree(pageId)) }
}

const texts = (call: { sectioning?: { sections: Array<{ nodes: Array<{ nodeId: string; text?: string }> }> } }) =>
  call.sectioning?.sections.map((section) => section.nodes.map((node) => node.text))

beforeEach(() => {
  pages = { pg1: pageOf("pg1", 1), pg2: pageOf("pg2", 2) }
  saveStoryboard.mockResolvedValue({ sectioningVersion: 4, renderingVersion: 4, sectioning: null, rendering: null })
  reRenderPage.mockResolvedValue({})
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("saving text typed on the page", () => {
  it("writes the text into the page's sections, in the same request", async () => {
    mount()
    act(() => editing.recordEdit(0, html(["pg1_t0a", "Typed"], ["pg1_t0b", "Second 0"])))
    await act(() => editing.save())
    const body = saveStoryboard.mock.calls[0][2]
    expect(texts(body)).toEqual([["Typed", "Second 0"], ["First 1", "Second 1"]])
    expect(body.rendering.sections[0].html).toContain("Typed")
    expect(body).toMatchObject({ baseVersion: 3, renderingBaseVersion: 3 })
  })

  it("covers every section that was edited", async () => {
    mount()
    act(() => editing.recordEdit(0, html(["pg1_t0a", "One"], ["pg1_t0b", "Second 0"])))
    act(() => editing.recordEdit(1, html(["pg1_t1a", "First 1"], ["pg1_t1b", "Two"])))
    await act(() => editing.save())
    expect(texts(saveStoryboard.mock.calls[0][2])).toEqual([["One", "Second 0"], ["First 1", "Two"]])
  })

  it("leaves the page up to date and builds nothing", async () => {
    mount()
    act(() => editing.recordEdit(0, html(["pg1_t0a", "Typed"], ["pg1_t0b", "Second 0"])))
    await act(() => editing.save())
    expect(saveStoryboard).toHaveBeenCalledTimes(1)
    expect(saveStoryboard.mock.calls[0][2].renderingInSync).toBe(true)
    expect(reRenderPage).not.toHaveBeenCalled()
  })

  it("sends no sections for a change of style", async () => {
    mount()
    act(() => editing.recordEdit(0, html(["pg1_t0a", "First 0"], ["pg1_t0b", "Second 0"]).replace("<p ", '<p class="text-xl" ')))
    await act(() => editing.save())
    expect(saveStoryboard.mock.calls[0][2]).not.toHaveProperty("sectioning")
  })

  it("keeps the text when a section was hidden in the same save", async () => {
    mount()
    act(() => editing.recordEdit(0, html(["pg1_t0a", "Typed"], ["pg1_t0b", "Second 0"])))
    act(() => editing.togglePruned(1))
    await act(() => editing.save())
    const body = saveStoryboard.mock.calls[0][2]
    expect(texts(body)?.[0]).toEqual(["Typed", "Second 0"])
    expect(body.sectioning.sections[1].isPruned).toBe(true)
  })

  it("writes the text of the page being left when another page opens", async () => {
    const view = mount()
    act(() => editing.recordEdit(0, html(["pg1_t0a", "Typed"], ["pg1_t0b", "Second 0"])))
    view.open("pg2")
    await waitFor(() => expect(saveStoryboard).toHaveBeenCalled())
    expect(saveStoryboard.mock.calls[0][1]).toBe("pg1")
    expect(texts(saveStoryboard.mock.calls[0][2])?.[0]).toEqual(["Typed", "Second 0"])
  })
})

