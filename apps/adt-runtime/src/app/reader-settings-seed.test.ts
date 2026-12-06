// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { getDefaultStore } from "jotai"
import { applyConfiguredSettings, subscribePreviewSettings } from "./lifecycle"
import type { AppConfig } from "@/shared/state/config.atoms"
import { embedModeAtom, uppercaseAtom } from "@/shared/state/ui.atoms"
import { UPPERCASE_ATTRIBUTE } from "@/features/settings/lib/uppercase"

const store = getDefaultStore()
const root = document.documentElement
const base: AppConfig = { languages: { available: ["en"], default: "en" }, features: {} }

afterEach(() => {
  store.set(uppercaseAtom, false)
  store.set(embedModeAtom, false)
  localStorage.clear()
  root.removeAttribute(UPPERCASE_ATTRIBUTE)
})

describe("uppercase default and lock at boot", () => {
  it("AC-7: an unlocked default seeds uppercase only when nothing is stored", () => {
    applyConfiguredSettings({ ...base, defaultSettings: { uppercase: true } })
    expect(store.get(uppercaseAtom)).toBe(true)

    store.set(uppercaseAtom, false) // the reader's own choice, now stored
    applyConfiguredSettings({ ...base, defaultSettings: { uppercase: true } })
    expect(store.get(uppercaseAtom)).toBe(false)
  })

  it("AC-7: a lock applies the configured value on every boot", () => {
    store.set(uppercaseAtom, false)
    applyConfiguredSettings({ ...base, defaultSettings: { uppercase: true }, lockedSettings: ["uppercase"] })
    expect(store.get(uppercaseAtom)).toBe(true)
  })

  it("AC-7: a lock with no value turns a stored uppercase off", () => {
    store.set(uppercaseAtom, true)
    applyConfiguredSettings({ ...base, lockedSettings: ["uppercase"] })
    expect(store.get(uppercaseAtom)).toBe(false)
    expect(root.hasAttribute(UPPERCASE_ATTRIBUTE)).toBe(false)
  })

  it("AC-1: sets the attribute before the page is revealed", () => {
    applyConfiguredSettings({ ...base, defaultSettings: { uppercase: true } })
    expect(root.hasAttribute(UPPERCASE_ATTRIBUTE)).toBe(true)
  })

  it("AC-8: never sets the attribute in a fixed-layout book, even when locked on", () => {
    applyConfiguredSettings({
      ...base,
      fixedLayout: true,
      defaultSettings: { uppercase: true },
      lockedSettings: ["uppercase"],
    })
    expect(root.hasAttribute(UPPERCASE_ATTRIBUTE)).toBe(false)
  })

  it("AC-9: never sets the attribute in embed mode", () => {
    store.set(embedModeAtom, true)
    applyConfiguredSettings({ ...base, defaultSettings: { uppercase: true }, lockedSettings: ["uppercase"] })
    expect(root.hasAttribute(UPPERCASE_ATTRIBUTE)).toBe(false)
  })
})

describe("Studio preview report", () => {
  it("AC-11: the preview reports uppercase, initially and after a change", () => {
    const realParent = Object.getOwnPropertyDescriptor(window, "parent")
    const postMessage = vi.fn()
    window.history.replaceState({}, "", "/api/books/book-a/adt-preview/index.html")
    Object.defineProperty(window, "parent", { value: { postMessage }, configurable: true })
    try {
      const stop = subscribePreviewSettings()
      expect(postMessage.mock.calls.at(-1)?.[0].settings.uppercase).toBe(false)
      store.set(uppercaseAtom, true)
      expect(postMessage.mock.calls.at(-1)?.[0].settings.uppercase).toBe(true)
      stop()
    } finally {
      if (realParent) Object.defineProperty(window, "parent", realParent)
      window.history.replaceState({}, "", "/")
    }
  })
})
