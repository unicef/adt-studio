// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getDefaultStore } from "jotai"
import { translationsAtom } from "@/features/language/state/language.atoms"
import { DockPanel } from "./DockPanel"

vi.mock("@/shared/hooks/use-is-mobile", () => ({ useIsMobile: () => true }))

afterEach(() => {
  cleanup()
  getDefaultStore().set(translationsAtom, {})
})

it("names the mobile panel's Close button from the book's catalog, and the button closes the panel", async () => {
  getDefaultStore().set(translationsAtom, { "shortcut-close-label": "Fermer le panneau" })
  const onClose = vi.fn()
  render(<DockPanel open onClose={onClose}><input aria-label="Search" /></DockPanel>)
  fireEvent.click(await screen.findByRole("button", { name: "Fermer le panneau" }))
  expect(onClose).toHaveBeenCalledTimes(1)
})
