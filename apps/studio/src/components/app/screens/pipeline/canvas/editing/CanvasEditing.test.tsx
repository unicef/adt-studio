// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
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
  Trans: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock("../tools/StoryboardToolsContext", () => ({ useStoryboardTools: () => null }))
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
const openPage = vi.fn()
vi.mock("@/api/client", async (original) => ({
  ...(await original<typeof import("@/api/client")>()),
  api: { saveStoryboard, reRenderPage },
}))

import { ApiError } from "@/api/client"
import type { BookPreviewFrameHandle } from "@/components/pipeline/stages/storyboard/components/BookPreviewFrame"
import { CanvasEditingProvider, useCanvasEditing } from "./CanvasEditing"
import { CanvasSaveBar } from "./CanvasSaveBar"
import { useSelectedElementStyle } from "./useSelectedElementStyle"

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
let element: ReturnType<typeof useSelectedElementStyle>

function Probe() {
  editing = useCanvasEditing()
  element = useSelectedElementStyle()
  return null
}

function mount(lockReason: string | null = null) {
  const client = new QueryClient()
  for (const page of Object.values(pages)) client.setQueryData(["books", "raven", "pages", page.pageId], page)
  const tree = (pageId: string | null, reason = lockReason) => (
    <QueryClientProvider client={client}>
      <CanvasEditingProvider label="raven" pageId={pageId} enabled={!!pageId} lockReason={reason} onOpenPage={openPage}>
        <Probe />
        <CanvasSaveBar />
      </CanvasEditingProvider>
    </QueryClientProvider>
  )
  const view = render(tree("pg1"))
  return { client, open: (pageId: string | null) => view.rerender(tree(pageId)), lock: (reason: string | null) => view.rerender(tree("pg1", reason)) }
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


describe("a page drawn from the PDF (fixed layout)", () => {
  const segments = (text: string) => JSON.stringify([{ text }]).replace(/"/g, "&quot;")
  const fixedHtml = (text: string, inner = text) => `<div id="content"><p data-id="pg1_t0a" data-segments="${segments(text)}">${inner}</p></div>`
  beforeEach(() => {
    const page = pageOf("pg1", 1)
    page.rendering.sections = [{ sectionIndex: 0, sectionType: "fixed-layout-page", reasoning: "", html: fixedHtml("First 0") }]
    pages.pg1 = { ...page, renderTree: { status: "positioned", version: 1, sections: [] } } as never
  })

  it("saves the typed text on the page only: Sectioning's text with the same id stays", async () => {
    mount()
    act(() => editing.recordEdit(0, fixedHtml("Typed")))
    await act(() => editing.save())
    expect(saveStoryboard).toHaveBeenCalledTimes(1)
    const body = saveStoryboard.mock.calls[0][2]
    expect(body).not.toHaveProperty("sectioning")
    expect(body.rendering.sections[0].html).toContain("Typed")
  })

  it("has no sections to hide or change", () => {
    mount()
    expect(editing.sectionTree).toBeNull()
    act(() => {
      editing.togglePruned(0)
      editing.hideLeaves(0, new Set(["pg1_t0a"]), true)
      editing.setSectionType(0, "boxed_text")
      editing.updateSectioning((tree) => ({ ...tree }))
    })
    expect(editing.dirty).toBe(false)
  })

  it("keeps formatting it can't store out of the book, and says so", async () => {
    mount()
    act(() => editing.recordEdit(0, fixedHtml("First 0", "First <b>0</b>")))
    await act(() => editing.save())
    expect(saveStoryboard).not.toHaveBeenCalled()
    expect(toastError.mock.calls[0][0]).toContain("can only save text and line-break edits")
    expect(editing.dirty).toBe(true)
  })
})

describe("deleting an element from the page", () => {
  /** The frame's answer to a delete: the HTML without the element, and every id that went with it. */
  function pick(dataId: string, removed: { html: string; removedDataIds: string[] }) {
    const handle = { getElementClasses: () => [], getComputedTypographyStyles: () => null, resetContent: () => {}, removeElement: () => removed } as unknown as BookPreviewFrameHandle
    act(() => {
      editing.registerFrame(0, handle)
      editing.select({ sectionIndex: 0, dataId })
    })
    act(() => element.remove(dataId))
  }

  it("takes it out of the page's sections, so a rebuild doesn't bring it back", async () => {
    mount()
    pick("pg1_t0a", { html: html(["pg1_t0b", "Second 0"]), removedDataIds: ["pg1_t0a"] })
    await act(() => editing.save())
    const body = saveStoryboard.mock.calls[0][2]
    expect(texts(body)).toEqual([["Second 0"], ["First 1", "Second 1"]])
    expect(body.rendering.sections[0].html).not.toContain("pg1_t0a")
    expect(body.renderingInSync).toBe(true)
    expect(reRenderPage).not.toHaveBeenCalled()
  })

  it("takes out everything inside a container the page made up", async () => {
    mount()
    pick("_el3", { html: '<div id="content"></div>', removedDataIds: ["pg1_t0a", "pg1_t0b"] })
    await act(() => editing.save())
    expect(texts(saveStoryboard.mock.calls[0][2])?.[0]).toEqual([])
  })

  it("takes out every copy of a picture the section shows twice", async () => {
    mount()
    pick("pg1_t0a", { html: html(["pg1_t0b", "Second 0"], ["pg1_t0a", "First 0"]), removedDataIds: ["pg1_t0a"] })
    expect(editing.sectionHtml(0)).not.toContain("pg1_t0a")
    expect(editing.sectionHtml(0)).toContain("Second 0")
  })

  it("stays out when a section is hidden and shown again before the save", async () => {
    mount()
    pick("pg1_t0a", { html: html(["pg1_t0b", "Second 0"]), removedDataIds: ["pg1_t0a"] })
    act(() => editing.togglePruned(1))
    act(() => editing.togglePruned(1))
    await act(() => editing.save())
    expect(texts(saveStoryboard.mock.calls[0][2])?.[0]).toEqual(["Second 0"])
  })

  it("comes back in both with Discard", () => {
    mount()
    pick("pg1_t0a", { html: html(["pg1_t0b", "Second 0"]), removedDataIds: ["pg1_t0a"] })
    act(() => editing.discard())
    expect(editing.dirty).toBe(false)
    expect(editing.pendingSectioning).toBeNull()
  })
})

describe("a page that couldn't be saved when it was left", () => {
  const typed = html(["pg1_t0a", "Typed"], ["pg1_t0b", "Second 0"])
  async function leaveAndFail() {
    saveStoryboard.mockRejectedValueOnce(new Error("raw server text"))
    const view = mount()
    act(() => editing.recordEdit(0, typed))
    view.open("pg2")
    await waitFor(() => expect(editing.keptPages).toHaveLength(1))
    return view
  }

  it("tells the person on the page they went to, without the server's words, and offers the way back", async () => {
    await leaveAndFail()
    expect(screen.getByRole("alert").textContent).toBe("Page 1 has changes that couldn't be saved")
    expect(document.body.textContent).not.toContain("raw server text")
    fireEvent.click(screen.getByRole("button", { name: "Open page 1" }))
    expect(openPage).toHaveBeenCalledWith("pg1")
  })

  it("keeps the changes: they are on the page again when it is opened", async () => {
    const view = await leaveAndFail()
    expect(editing.dirty).toBe(false)
    expect(editing.keptPages).toEqual([{ pageId: "pg1", pageNumber: 1 }])
    view.open("pg1")
    expect(editing.dirty).toBe(true)
    expect(editing.sourceOverride(0)).toBe(typed)
    await act(() => editing.save())
    expect(texts(saveStoryboard.mock.calls[1][2])?.[0]).toEqual(["Typed", "Second 0"])
    expect(editing.keptPages).toEqual([])
    expect(editing.unsaved).toBe(false)
  })

  it("counts as unsaved while another page is open, and saves with everything else", async () => {
    await leaveAndFail()
    expect(editing.unsaved).toBe(true)
    act(() => editing.recordEdit(0, html(["pg2_t0a", "Other"], ["pg2_t0b", "Second 0"])))
    await act(() => editing.saveAll())
    expect(saveStoryboard.mock.calls.slice(1).map((call) => call[1]).sort()).toEqual(["pg1", "pg2"])
    expect(editing.unsaved).toBe(false)
  })

  it("rejects when a save fails again, and still has the changes", async () => {
    await leaveAndFail()
    saveStoryboard.mockRejectedValueOnce(new Error("still down"))
    await act(() => expect(editing.saveAll()).rejects.toThrow())
    expect(editing.unsaved).toBe(true)
  })

  it("is let go with Discard all", async () => {
    const view = await leaveAndFail()
    act(() => editing.discardAll())
    expect(editing.unsaved).toBe(false)
    view.open("pg1")
    expect(editing.dirty).toBe(false)
  })
})

describe("the end of a save", () => {
  it("doesn't wait for the small pictures of the other pages", async () => {
    const { client } = mount()
    vi.spyOn(client, "invalidateQueries").mockImplementation((filters) => (filters?.queryKey?.length === 3 ? new Promise(() => {}) : Promise.resolve()))
    act(() => editing.recordEdit(0, html(["pg1_t0a", "Typed"], ["pg1_t0b", "Second 0"])))
    await act(() => editing.save())
    expect(editing.dirty).toBe(false)
    expect(editing.saving).toBe(false)
  })
})

describe("leaving a page while it is being saved", () => {
  it("doesn't save it twice", async () => {
    let finish = (_: unknown) => {}
    saveStoryboard.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const view = mount()
    act(() => editing.recordEdit(0, html(["pg1_t0a", "Typed"], ["pg1_t0b", "Second 0"])))
    act(() => void editing.save())
    view.open("pg2")
    await act(async () => finish({ sectioningVersion: 4, renderingVersion: 4 }))
    expect(saveStoryboard).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(editing.unsaved).toBe(false))
  })
})

describe("while a build or AI work writes the page", () => {
  const typed = html(["pg1_t0a", "Typed"], ["pg1_t0b", "Second 0"])

  it("takes no change and lets go of the selection", () => {
    const { lock } = mount()
    act(() => editing.select({ sectionIndex: 0, dataId: "pg1_t0a", tagName: "p" }))
    lock("Wait")
    expect(editing.lockReason).toBe("Wait")
    expect(editing.selection).toBeNull()
    act(() => editing.select({ sectionIndex: 0, dataId: "pg1_t0a", tagName: "p" }))
    act(() => editing.recordEdit(0, typed))
    act(() => editing.togglePruned(0))
    expect(editing.selection).toBeNull()
    expect(editing.dirty).toBe(false)
  })

  it("keeps the changes made before it, and says why they can't be saved yet", () => {
    const { lock } = mount()
    act(() => editing.recordEdit(0, typed))
    lock("Wait")
    expect(editing.draftHtml(0)).toBe(typed)
    const save = screen.getByRole("button", { name: /Save/ }) as HTMLButtonElement
    expect(save.disabled || save.getAttribute("aria-disabled") === "true").toBe(true)
    lock(null)
    act(() => editing.recordEdit(0, typed))
    expect(editing.dirty).toBe(true)
  })

  it("puts no version back over changes, and holds the page while it does", () => {
    mount()
    act(() => editing.recordEdit(0, typed))
    expect(editing.holdForRestore(true)).toBe(false)
    act(() => editing.discard())
    act(() => void expect(editing.holdForRestore(true)).toBe(true))
    expect(editing.locked).toBe(true)
    act(() => void editing.holdForRestore(false))
    expect(editing.locked).toBe(false)
  })
})

it("knows a fixed-layout section, where the style controls do nothing", () => {
  pages.pg1.rendering.sections[1].sectionType = "fixed-layout-page"
  mount()
  expect([0, 1].map((index) => editing.fixedLayout(index))).toEqual([false, true])
  act(() => editing.select({ sectionIndex: 1, dataId: "pg1_t1a", tagName: "p" }))
  expect(element.fixedLayout).toBe(true)
})

describe("hiding a piece of the page", () => {
  const hide = (hidden: boolean) => act(() => editing.hideLeaves(0, new Set(["pg1_t0a"]), hidden))

  it("takes it out of the page too when it is saved, with the versions level", async () => {
    mount()
    hide(true)
    await act(() => editing.save())
    const body = saveStoryboard.mock.calls[0][2]
    expect(body.sectioning.sections[0].nodes.map((node: { isPruned: boolean }) => node.isPruned)).toEqual([true, false])
    expect(body.rendering.sections[0].html).not.toContain("First 0")
    expect(body.rendering.sections[0].html).toContain("Second 0")
    expect(body.rendering.sections[1].html).toContain("First 1")
    expect(body.renderingInSync).toBe(true)
  })

  it("is no change when it is shown again", () => {
    mount()
    hide(true)
    expect(editing.dirty).toBe(true)
    hide(false)
    expect(editing.dirty).toBe(false)
  })
})

describe("an activity's questions and answers", () => {
  if (typeof CSS === "undefined") Object.assign(globalThis, { CSS: { escape: (value: string) => value } })

  const activity = (extra: string) => {
    const page = pageOf("pg1", 1)
    page.sectioningTree.sections[0].sectionType = "activity_multiple_choice"
    Object.assign(page.rendering.sections[0], { activityAnswers: { "item-1": true, "item-2": false } })
    page.rendering.sections[0].html += extra
    pages = { ...pages, pg1: page }
    saveStoryboard.mockResolvedValue({ sectioningVersion: 4, renderingVersion: 4 })
    mount()
  }
  const sent = () => saveStoryboard.mock.calls.at(-1)![2]

  it("saves the answers with the page's texts, in one request", async () => {
    activity("")
    act(() => editing.editActivityAnswers(0, { "item-1": false, "item-2": true }))
    act(() => editing.editActivityText(0, "pg1_t0a", "New question"))
    expect(editing.dirty).toBe(true)
    expect(editing.activityAnswers(0)).toEqual({ "item-1": false, "item-2": true })
    await act(() => editing.save())
    expect(saveStoryboard).toHaveBeenCalledTimes(1)
    const section = sent().rendering.sections[0]
    expect(section.activityAnswers).toEqual({ "item-1": false, "item-2": true })
    expect(section.html).toContain("New question")
  })

  it("changes a text that holds parts of the activity only in its section, and puts all back with Discard", () => {
    activity('<p data-id="pg1_t0b2"><input></p>')
    pages.pg1.rendering.sections[0].html = '<p data-id="pg1_t0a">First <input></p>'
    act(() => editing.editActivityText(0, "pg1_t0a", "Changed"))
    expect(editing.draftHtml(0)).toBeUndefined()
    expect(JSON.stringify(editing.sectionTree)).toContain("Changed")
    act(() => editing.editActivityAnswers(0, { "item-2": true }))
    act(() => editing.discard())
    expect(editing.dirty).toBe(false)
    expect(editing.activityAnswers(0)).toEqual({ "item-1": true, "item-2": false })
  })
})

it("knows when someone else saved the page after a change began: Save waits, and Discard lets go", () => {
  const { lock } = mount()
  act(() => editing.recordEdit(0, html(["pg1_t0a", "Typed"], ["pg1_t0b", "Second 0"])))
  expect(editing.outrun).toBe(false)
  pages.pg1 = { ...pages.pg1, versions: { sectioning: 3, rendering: 4 } }
  lock(null)
  expect(editing.outrun).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true)
  act(() => editing.discard())
  expect(editing.outrun).toBe(false)
  act(() => editing.recordEdit(0, html(["pg1_t0a", "Again"], ["pg1_t0b", "Second 0"])))
  expect(editing.outrun).toBe(false)
})

it("a hidden section can still be saved when only the page's drawing is newer, and not when its sections are", () => {
  const { lock } = mount()
  act(() => editing.togglePruned(1))
  pages.pg1 = { ...pages.pg1, versions: { sectioning: 3, rendering: 4 } }
  lock(null)
  expect(editing.outrun).toBe(false)
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false)
  pages.pg1 = { ...pages.pg1, versions: { sectioning: 4, rendering: 4 } }
  lock(null)
  expect(editing.outrun).toBe(true)
})

it("a refused save says nothing twice: no message when the newer version already has its notice, a message for another reason", async () => {
  const { client } = mount()
  const refused = new ApiError("Refresh first", 409)
  saveStoryboard.mockRejectedValue(refused)
  act(() => editing.recordEdit(0, html(["pg1_t0a", "Typed"], ["pg1_t0b", "Second 0"])))
  await act(() => editing.save())
  expect(toastError).toHaveBeenCalledTimes(1)
  client.setQueryData(["books", "raven", "pages", "pg1"], { ...pages.pg1, versions: { sectioning: 3, rendering: 4 } })
  await act(() => editing.save())
  expect(toastError).toHaveBeenCalledTimes(1)
})

it("builds only the section put back in the book, without replacing anything made by hand", async () => {
  pages.pg1.sectioningTree.sections[1].isPruned = true
  pages.pg1.rendering.sections.pop()
  mount()
  act(() => editing.updateSectioning((tree) => ({ ...tree, sections: tree.sections.map((section) => ({ ...section, isPruned: false })) })))
  await act(async () => void editing.save())
  await waitFor(() => expect(reRenderPage).toHaveBeenCalledTimes(1))
  expect(reRenderPage.mock.calls[0].slice(0, 2)).toEqual(["raven", "pg1"])
  expect(reRenderPage.mock.calls[0].slice(3)).toEqual([1, undefined, { origin: { kind: "unprune", scope: "section" }, targetSectionId: "pg1_sec002" }])
})
