// @vitest-environment jsdom
import React, { useEffect } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useAppForm, defaultWizardValues, useWizardForm } from "../../../../core/wizardForm"
import { PagesScreen } from "./PagesScreen"

const text = vi.hoisted(() => (s: TemplateStringsArray | string, ...v: unknown[]) => (typeof s === "string" ? s : s.reduce((out, part, i) => out + part + (i < v.length ? String(v[i]) : ""), "")))
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: text, i18n: { _: () => "", locale: "en" } }),
  // The screen's heading and counts as plain text: <Trans>Pages {start}–{end}</Trans> renders its children.
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Plural: ({ value, other }: { value: number; other: string }) => <>{other.replace("#", String(value))}</>,
}))
vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray) => ({ id: s.join("") }), t: text, plural: () => "" }))
vi.mock("../../../../core/pdf/usePageThumb", () => ({ usePageThumb: () => null }))
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver

afterEach(cleanup)

/** The Pages screen in the wizard form, starting on the big-book sample (pages 2–11 of 120). */
function Harness() {
  const form = useAppForm({ defaultValues: { ...defaultWizardValues, scope: "range" as const, startPage: "2", endPage: "11" } })
  return (
    <form.AppForm>
      <PagesScreen pageCount={120} />
      <button type="button">Next</button>
      <FormValues />
    </form.AppForm>
  )
}
function FormValues() {
  const form = useWizardForm()
  const [v, setV] = React.useState("")
  useEffect(() => {
    const sub = form.store.subscribe(() => setV(`${form.state.values.startPage}-${form.state.values.endPage}`))
    return () => (typeof sub === "function" ? sub() : sub.unsubscribe())
  }, [form])
  return <output data-testid="form">{v}</output>
}

describe("PagesScreen", () => {
  it("shows the range the book gets while From is typed past To, and saves that same range", () => {
    render(<Harness />)
    const from = screen.getByLabelText("From page") as HTMLInputElement
    const to = screen.getByLabelText("To page") as HTMLInputElement
    fireEvent.focus(from)
    fireEvent.change(from, { target: { value: "40" } })
    // The fields keep what was typed; the heading already shows the ordered range.
    expect(from.value).toBe("40")
    expect(to.value).toBe("11")
    expect(screen.getByText(/Pages 11/).textContent).toContain("Pages 11–40")
    // Leaving the range puts the form in the same order the screen showed.
    fireEvent.blur(from, { relatedTarget: screen.getByText("Next") })
    expect(screen.getByTestId("form").textContent).toBe("11-40")
    expect(screen.getByText(/Pages 11/).textContent).toContain("Pages 11–40")
  })
})
