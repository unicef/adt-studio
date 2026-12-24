// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { PipelinePage } from "../../shared/usePipelineState"
import { matchedScroll } from "./scrollSync"

const editing = vi.hoisted(() => ({ selection: null as unknown }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("../editing/CanvasEditing", () => ({ useCanvasEditing: () => editing }))
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })

const { CompareCanvas } = await import("./CompareCanvas")
const { CompareToggle } = await import("./CompareToggle")
const page = { pageId: "pg008009", pageNumber: 8, pageWidth: 1200, pageHeight: 800, sections: [] } as unknown as PipelinePage

function view(on: boolean, onClose = vi.fn(), extra?: ReactNode) {
  return (
    <>
      <CompareToggle built on={on} onChange={vi.fn()} />
      <CompareCanvas label="book" page={page} viewport="desktop" zoom={1} onZoomChange={vi.fn()} on={on} onClose={onClose}>
        <div data-testid="built" />
        {extra}
      </CompareCanvas>
    </>
  )
}

describe("Compare with PDF", () => {
  beforeEach(() => {
    editing.selection = null
  })
  afterEach(cleanup)

  it("puts the page's PDF beside the built page without building the page's frame again", () => {
    const { rerender } = render(view(false))
    const built = screen.getByTestId("built")
    expect(screen.queryByText("Source PDF")).toBeNull()
    rerender(view(true))
    expect(screen.getByRole("heading", { name: /Source PDF.*pages 8–9/ })).toBeTruthy()
    expect(screen.getByRole("heading", { name: /Built page.*Desktop/ })).toBeTruthy()
    expect(screen.getByTestId("built")).toBe(built)
    expect(screen.getByRole("button", { name: "Compare with PDF" }).getAttribute("aria-pressed")).toBe("true")
  })

  it("Escape closes it, after the selected element and not from a text field", () => {
    const onClose = vi.fn()
    const { rerender } = render(view(true, onClose, <input aria-label="field" />))
    fireEvent.keyDown(screen.getByLabelText("field"), { key: "Escape" })
    expect(onClose).not.toHaveBeenCalled()
    editing.selection = { sectionIndex: 0, dataId: "x" }
    rerender(view(true, onClose))
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(onClose).not.toHaveBeenCalled()
    editing.selection = null
    rerender(view(true, onClose))
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe("the Compare with PDF button when it can't be used", () => {
  afterEach(cleanup)
  it.each([
    ["the book has no PDF", { built: true, hasPdf: false }, "This book has no PDF to compare with"],
    ["the page isn't built", { built: false }, "Available once this page is built"],
  ])("stays reachable and says why: %s", async (_name, props, reason) => {
    const onChange = vi.fn()
    render(<TooltipProvider><CompareToggle on={false} onChange={onChange} {...props} /></TooltipProvider>)
    const button = screen.getByRole("button", { name: "Compare with PDF" })
    expect(button.getAttribute("aria-disabled")).toBe("true")
    fireEvent.click(button)
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.focus(button)
    expect((await screen.findByRole("tooltip")).textContent).toContain(reason)
  })
})

describe("matchedScroll", () => {
  const box = (scrollTop: number, scrollHeight: number) => ({ scrollTop, scrollHeight, clientHeight: 500, scrollLeft: 0, scrollWidth: 400, clientWidth: 400 })
  it("scrolls the other page to the same share of its height", () => {
    expect(matchedScroll(box(250, 1000), box(0, 2500))).toEqual({ top: 1000, left: 0 })
    expect(matchedScroll(box(500, 1000), box(0, 2500)).top).toBe(2000)
  })
  it("leaves a page that fits where it is", () => {
    expect(matchedScroll(box(250, 1000), box(0, 500)).top).toBe(0)
  })
})
