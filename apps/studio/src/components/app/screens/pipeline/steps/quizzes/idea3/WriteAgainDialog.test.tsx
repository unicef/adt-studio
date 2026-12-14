// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { WriteAgainDialog } from "./WriteAgainDialog"

const interpolate = (strings: TemplateStringsArray, ...values: unknown[]) =>
  strings.reduce((out, part, i) => out + part + (i < values.length ? String(values[i]) : ""), "")
vi.mock("@lingui/react/macro", () => ({ Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>, useLingui: () => ({ t: interpolate }) }))
vi.mock("@lingui/core/macro", () => ({
  plural: (n: number, forms: { one: string; other: string }) => (n === 1 ? forms.one : forms.other).replace("#", String(n)),
}))

afterEach(cleanup)

describe("WriteAgainDialog", () => {
  it("keeps the hand-edited quizzes, as a re-run does since develop (only AI quizzes are written again)", () => {
    render(<WriteAgainDialog open onOpenChange={() => {}} count={4} kept={2} every={3} onConfirm={() => {}} />)
    expect(screen.getByText("Kept · 2 quizzes")).toBeTruthy()
    expect(screen.getByText("Written again · 4 quizzes")).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/edited are written again too/)
  })

  it("names no count when every quiz is kept (old protected quizzes only)", () => {
    render(<WriteAgainDialog open onOpenChange={() => {}} count={0} kept={4} every={3} onConfirm={() => {}} />)
    expect(screen.getByText("Kept · 4 quizzes")).toBeTruthy()
    expect(screen.queryByText(/^Written again ·/)).toBeNull()
    expect(screen.getByRole("button", { name: "Write again" })).toBeTruthy()
  })

  it("shows no Kept box when no quiz was edited", () => {
    render(<WriteAgainDialog open onOpenChange={() => {}} count={6} kept={0} every={3} onConfirm={() => {}} />)
    expect(screen.queryByText(/^Kept ·/)).toBeNull()
    expect(screen.getByText("Written again · 6 quizzes")).toBeTruthy()
  })
})
