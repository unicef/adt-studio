// @vitest-environment jsdom
import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Plural: ({ value, one, other }: { value: number; one: string; other: string }) => (
    <>{(value === 1 ? one : other).replace("#", String(value))}</>
  ),
}))

import { EditedLayoutChoice } from "./EditedLayoutChoice"

afterEach(cleanup)

const pages = [
  { sectionId: "pg013_sec001", href: "pg013_sec001.html" },
  { sectionId: "pg015_sec001", href: "pg015_sec001.html" },
]

describe("EditedLayoutChoice (SPEC-0032 D1)", () => {
  it("AC-7: offers nothing when no page layout was edited outside Studio", () => {
    const { container } = render(<EditedLayoutChoice pages={[]} checked={false} onCheckedChange={() => {}} />)
    expect(container.innerHTML).toBe("")
  })

  it("AC-7: offers the choice off by default, with the count and the pages", () => {
    render(<EditedLayoutChoice pages={pages} checked={false} onCheckedChange={() => {}} />)
    const toggle = screen.getByRole("switch", { name: /Keep page layouts edited outside Studio \(2 pages\)/ })
    expect(toggle.getAttribute("aria-checked")).toBe("false")
    expect(screen.getByText("pg013_sec001")).toBeTruthy()
    expect(screen.getByText("pg015_sec001")).toBeTruthy()
  })

  it("AC-7: turning it on reports the choice", () => {
    const onCheckedChange = vi.fn()
    render(<EditedLayoutChoice pages={pages.slice(0, 1)} checked={false} onCheckedChange={onCheckedChange} />)
    fireEvent.click(screen.getByRole("switch", { name: /Keep the page layout edited outside Studio \(1 page\)/ }))
    expect(onCheckedChange).toHaveBeenCalledWith(true)
  })
})
