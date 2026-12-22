// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest"
import { act, cleanup, renderHook } from "@testing-library/react"
import { getDefaultStore } from "jotai"
import { previewThemeAtom, themeAtom } from "@/shared/state/ui.atoms"
import { useThemeSync } from "./useThemeSync"

const store = getDefaultStore()

afterEach(() => {
  cleanup()
  store.set(previewThemeAtom, null)
  document.body.innerHTML = ""
})

it("the Studio preview shows the colour mode being designed without changing the reader's own theme", () => {
  document.body.innerHTML = '<div id="interface-container"></div><div id="nav-container"></div>'
  store.set(themeAtom, "dark")
  renderHook(() => useThemeSync())
  const chrome = document.getElementById("interface-container")!
  expect(chrome.classList.contains("dark")).toBe(true)

  act(() => store.set(previewThemeAtom, "light"))
  expect(chrome.classList.contains("dark")).toBe(false)
  expect(store.get(themeAtom)).toBe("dark")

  act(() => store.set(previewThemeAtom, null))
  expect(chrome.classList.contains("dark")).toBe(true)
})
