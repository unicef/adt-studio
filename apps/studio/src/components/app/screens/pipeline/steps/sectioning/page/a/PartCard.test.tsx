// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"

const say = (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "")
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ i18n: { locale: "en" }, t: say }), Trans: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)) }))
vi.mock("../PartKindMenu", () => ({ PartKindMenu: ({ children }: { children: ReactNode }) => <>{children}</> }))

const { i18n } = await import("@lingui/core")
i18n.loadAndActivate({ locale: "en", messages: {} })
const { PartCard } = await import("./PartCard")
const { TREE_DRAG_TYPE } = await import("@/components/section-tree-editor/SectionTreeEditor")

const block = (index: number, picture = false) => ({ index, nodeId: `n${index}`, kind: picture ? "picture" : "text", first: picture ? "" : `line ${index}`, text: "", lines: picture ? 0 : 1, pictures: picture ? ["im1"] : [], isPruned: false, titled: false })
const data = { lock: null, prunedKinds: new Set(), disabledKinds: new Set(), actions: {} } as never
const props = (over: object) =>
  ({
    label: "raven", data, open: false, focused: false, active: false, fresh: false, suggest: null, focusSeam: null, lines: 1, fold: false, kindOpen: false, menu: [],
    onFocus: vi.fn(), onHover: vi.fn(), onKindOpen: vi.fn(), onSplit: vi.fn(), partCount: 3, onMoveBlock: vi.fn(), onDragBlock: vi.fn(), dropEdge: null, onDropBlock: vi.fn(),
    part: { index: 1, section: { sectionId: "s2", sectionType: "text_only", isPruned: false }, blocks: [block(0), block(1)], lines: 2, pictures: 0, pictureIds: [], first: "line 0", bookPage: 2, seam: null },
    ...over,
  }) as unknown as Parameters<typeof PartCard>[0]
const transfer = () => {
  const values = new Map<string, string>()
  return { setData: (type: string, value: string) => void values.set(type, value), getData: (type: string) => values.get(type) ?? "", get types() { return [...values.keys()] }, effectAllowed: "", dropEffect: "" }
}

afterEach(cleanup)

it("a collapsed part with only a picture says so", () => {
  const { container } = render(<PartCard {...props({ part: { ...props({}).part, blocks: [block(0, true)], lines: 0, pictures: 1, pictureIds: ["im1"], first: "" } })} />)
  expect(container.querySelector("button.flex.h-\\[30px\\]")?.textContent).toBe("1 picture")
})

it("moves a block to the part before or after from its row's menu", async () => {
  const onMoveBlock = vi.fn()
  render(<PartCard {...props({ open: true, onMoveBlock })} />)
  fireEvent.click(screen.getByRole("button", { name: "Move block 2" }))
  expect(await screen.findByRole("button", { name: "Move to part before" })).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Move to part after" }))
  expect(onMoveBlock).toHaveBeenCalledWith(1, "n1", 2)
})

it("only offers the parts there are, and nothing on a page with one part", () => {
  const { container, rerender } = render(<PartCard {...props({ open: true, part: { ...props({}).part, index: 0 } })} />)
  fireEvent.click(screen.getByRole("button", { name: "Move block 1" }))
  expect(screen.queryByRole("button", { name: "Move to part before" })).toBeNull()
  rerender(<PartCard {...props({ open: true, partCount: 1 })} />)
  expect([container.querySelectorAll("[data-block-menu]").length, container.querySelectorAll("[draggable=true]").length]).toEqual([0, 0])
})

it("drags a block, and takes one dropped from another part", () => {
  vi.useFakeTimers()
  const onDragBlock = vi.fn()
  const onDropBlock = vi.fn()
  const dataTransfer = transfer()
  const { container, rerender } = render(<PartCard {...props({ open: true, onDragBlock })} />)
  fireEvent.dragStart(container.querySelector('[data-block="1"]')!, { dataTransfer })
  vi.runAllTimers()
  vi.useRealTimers()
  expect([dataTransfer.getData(TREE_DRAG_TYPE), onDragBlock.mock.calls]).toEqual(["n1", [["n1"]]])
  // Its own part takes nothing; another part shows where it lands.
  const card = () => container.querySelector("article")!
  fireEvent.drop(card(), { dataTransfer })
  rerender(<PartCard {...props({ dropEdge: "top", onDropBlock })} />)
  fireEvent.dragOver(card(), { dataTransfer })
  expect(card().getAttribute("data-drop")).toBe("top")
  fireEvent.drop(card(), { dataTransfer })
  expect([onDropBlock.mock.calls.length, card().getAttribute("data-drop")]).toEqual([1, null])
})

it("says an emptied part makes no page, instead of counting its blocks", () => {
  const { container } = render(<PartCard {...props({ part: { ...props({}).part, blocks: [], lines: 0, first: "", bookPage: null } })} />)
  expect(screen.getByText("Empty: it makes no page in the book")).toBeTruthy()
  expect(container.textContent).not.toMatch(/0 blocks|Not in the book/)
})
