// @vitest-environment jsdom
import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLingui: () => ({
    t(strings: TemplateStringsArray, ...values: unknown[]) {
      return strings.reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "")
    },
  }),
}))

const { FindingPageLinks } = await import("./FindingPageLinks")
const { SeverityLabel } = await import("./SeverityLabel")
const { SummaryCard } = await import("./SummaryCard")

afterEach(cleanup)

describe("shared validation components", () => {
  it("SeverityLabel names the accessibility severities and the source assessment's", () => {
    const text = (severity: Parameters<typeof SeverityLabel>[0]["severity"]) => {
      const { container } = render(<SeverityLabel severity={severity} />)
      return container.textContent
    }
    expect(["critical", "serious", "moderate", "minor", "unknown"].map((severity) => text(severity as never)))
      .toEqual(["Critical", "Serious", "Moderate", "Minor", "Unknown"])
    expect(text("warning")).toBe("Warning")
    expect(text("info")).toBe("Info")
  })

  it("SummaryCard is a button only when it can be clicked", () => {
    const onClick = vi.fn()
    render(<SummaryCard label="Warnings" value={3} tone="warning" onClick={onClick} />)
    fireEvent.click(screen.getByRole("button", { name: /Warnings\s*3/ }))
    expect(onClick).toHaveBeenCalledTimes(1)
    cleanup()

    render(<SummaryCard label="Pages" value="12/40" />)
    expect(screen.queryByRole("button")).toBeNull()
    expect(screen.getByText("12/40")).toBeTruthy()
  })

  it("FindingPageLinks shows six pages, then all of them, and opens the page that was clicked", () => {
    const onOpenPage = vi.fn()
    const pages = Array.from({ length: 8 }, (_, index) => ({ key: `pg00${index + 1}`, label: `Page ${index + 1}`, href: `pg00${index + 1}`, count: index === 0 ? 3 : 1 }))
    render(<FindingPageLinks pages={pages} onOpenPage={onOpenPage} />)

    expect(screen.getAllByRole("button", { name: /^Page \d/ })).toHaveLength(6)
    // A count above one is shown beside the page.
    expect(screen.getByRole("button", { name: /^Page 1\s*\(3\)$/ })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Page 2" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Show all 8" }))
    expect(screen.getAllByRole("button", { name: /^Page \d/ })).toHaveLength(8)
    fireEvent.click(screen.getByRole("button", { name: "Page 8" }))
    expect(onOpenPage).toHaveBeenCalledWith("pg008")

    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }))
    expect(screen.getAllByRole("button", { name: /^Page \d/ })).toHaveLength(6)
  })

  it("FindingPageLinks without a count shows the label alone", () => {
    render(<FindingPageLinks pages={[{ key: "pg004", label: "Page 4", href: "pg004" }]} onOpenPage={() => {}} />)
    expect(screen.getByRole("button", { name: "Page 4" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Show/ })).toBeNull()
  })
})
