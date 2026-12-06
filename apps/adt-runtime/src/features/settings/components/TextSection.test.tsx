// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getDefaultStore } from "jotai"
import { appConfigAtom, type AppConfig } from "@/shared/state/config.atoms"
import { uppercaseAtom } from "@/shared/state/ui.atoms"
import { trackToggleEvent } from "@/shared/lib/analytics"
import { TextSection } from "./TextSection"

vi.mock("@/shared/lib/analytics", () => ({ trackToggleEvent: vi.fn() }))

const store = getDefaultStore()
const baseConfig: AppConfig = { languages: { available: ["en"], default: "en" }, features: {} }

afterEach(() => {
  cleanup()
  store.set(appConfigAtom, baseConfig)
  store.set(uppercaseAtom, false)
  vi.clearAllMocks()
  localStorage.clear()
})

describe("TextSection", () => {
  it("AC-6: the uppercase switch has a name, description and state, and is tracked", () => {
    store.set(appConfigAtom, baseConfig)
    render(<TextSection />)
    expect(screen.getByText("Text")).toBeTruthy()
    // Named like the other switch rows: the label, then its description
    // (jsdom joins the two spans without the space Chromium puts between them).
    const name = /^Uppercase\s*Show all text in capital letters\.$/
    const toggle = screen.getByRole("switch", { name })
    expect(toggle.getAttribute("aria-checked")).toBe("false")
    fireEvent.click(toggle)
    expect(store.get(uppercaseAtom)).toBe(true)
    expect(screen.getByRole("switch", { name }).getAttribute("aria-checked")).toBe("true")
    expect(trackToggleEvent).toHaveBeenCalledWith("Uppercase", true)
  })

  it("AC-7: a locked setting hides the row, and the section with no row", () => {
    store.set(appConfigAtom, { ...baseConfig, lockedSettings: ["uppercase"] })
    const { container } = render(<TextSection />)
    expect(screen.queryByRole("switch")).toBeNull()
    expect(container.textContent).toBe("")
  })

  it("AC-8: a fixed-layout book shows no uppercase row", () => {
    store.set(appConfigAtom, { ...baseConfig, fixedLayout: true })
    const { container } = render(<TextSection />)
    expect(screen.queryByRole("switch")).toBeNull()
    expect(container.textContent).toBe("")
  })
})
