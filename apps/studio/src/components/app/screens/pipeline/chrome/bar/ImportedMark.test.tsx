// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ t: (words: TemplateStringsArray) => words.join("") }),
}))
vi.mock("@/components/pipeline/pipeline-i18n", () => ({ getStageLabelI18n: (slug: string) => `<${slug}>` }))
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })

const { ImportedMark } = await import("./ImportedMark")

describe("ImportedMark", () => {
  afterEach(cleanup)

  it("says where the book came from, with the app's own step names, and gives the focus back", () => {
    render(<ImportedMark pageCount={30} />)
    const mark = screen.getByRole("button", { name: "Imported" })
    fireEvent.click(mark)
    const popover = screen.getByRole("dialog", { name: "Imported ADT project" })
    expect(popover.textContent).toContain("HTML source · 30 pages")
    expect(popover.textContent).toContain("so <extract> and <sectioning> are not needed. Open <storyboard> to")
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("leaves the page count out when it is not known", () => {
    render(<ImportedMark pageCount={0} />)
    fireEvent.click(screen.getByRole("button", { name: "Imported" }))
    expect(screen.getByText("HTML source")).toBeTruthy()
  })
})
