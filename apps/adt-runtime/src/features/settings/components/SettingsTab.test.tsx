// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { getDefaultStore } from "jotai"
import { appConfigAtom, type AppConfig } from "@/shared/state/config.atoms"
import { SettingsTab } from "./SettingsTab"

vi.mock("@/shared/hooks/use-is-mobile", () => ({ useIsMobile: () => true }))
vi.mock("@/features/settings/components/ReviewingSection", () => ({ ReviewingSection: () => null }))

const LOCKED: AppConfig = {
  languages: { available: ["en"], default: "en" },
  features: { showAutoHideButton: false },
  lockedSettings: ["dockLayout", "theme", "iconSize", "reduceMotion"],
}

afterEach(() => {
  cleanup()
  getDefaultStore().set(appConfigAtom, { languages: { available: ["en"], default: "en" }, features: {} })
})

describe("the Accessibility section", () => {
  it("AC-15: the text-size row keeps the Accessibility section visible", () => {
    getDefaultStore().set(appConfigAtom, LOCKED)
    render(<SettingsTab />)
    expect(screen.getByRole("heading", { name: "Accessibility" })).toBeTruthy()
    expect(screen.getByRole("radiogroup", { name: "Text size" })).toBeTruthy()
    // Alone: the four locked rows are not offered.
    expect(screen.queryByText("Theme")).toBeNull()
    expect(screen.queryByText("Icon size")).toBeNull()
    expect(screen.queryByText("Reduce motion")).toBeNull()
  })

  it("AC-13: a fixed-layout book has no text-size row, and no empty section", () => {
    getDefaultStore().set(appConfigAtom, { ...LOCKED, fixedLayout: true })
    render(<SettingsTab />)
    expect(screen.queryByRole("radiogroup")).toBeNull()
    expect(screen.queryByRole("heading", { name: "Accessibility" })).toBeNull()
  })

  it("puts the text-size row first", () => {
    getDefaultStore().set(appConfigAtom, { ...LOCKED, lockedSettings: [] })
    render(<SettingsTab />)
    const section = screen.getByRole("heading", { name: "Accessibility" }).closest("section") as HTMLElement
    const labels = Array.from(section.querySelectorAll("[role=radiogroup], [role=group]"), (el) => el.getAttribute("aria-labelledby"))
    expect(document.getElementById(labels[0] as string)?.textContent).toBe("Text size")
  })
})
