// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

async function load(saved: unknown) {
  localStorage.clear()
  if (saved !== undefined) localStorage.setItem("adt.assistant", JSON.stringify(saved))
  vi.resetModules()
  return import("./use-assistant-prefs")
}

describe("assistant prefs", () => {
  beforeEach(() => localStorage.clear())

  it("defaults to the classic wizard", async () => {
    expect((await load(undefined)).getAssistantPrefs()).toEqual({ assistant: "wizard" })
  })

  it("keeps a saved pick", async () => {
    expect((await load({ assistant: "emo" })).getAssistantPrefs()).toEqual({ assistant: "emo" })
  })

  it("keeps a Karateka pick", async () => {
    expect((await load({ assistant: "karateka" })).getAssistantPrefs()).toEqual({ assistant: "karateka" })
  })

  it("moves the retired calm light, the retired skater and the old serious-mode switch to the classic wizard", async () => {
    expect((await load({ assistant: "orb" })).getAssistantPrefs()).toEqual({ assistant: "wizard" })
    expect((await load({ assistant: "skater" })).getAssistantPrefs()).toEqual({ assistant: "wizard" })
    expect((await load({ serious: true })).getAssistantPrefs()).toEqual({ assistant: "wizard" })
    expect((await load({ serious: false })).getAssistantPrefs()).toEqual({ assistant: "wizard" })
  })

  it("ignores an unknown assistant", async () => {
    expect((await load({ assistant: "dragon" })).getAssistantPrefs()).toEqual({ assistant: "wizard" })
  })

  it("ignores a saved value that isn't JSON", async () => {
    localStorage.setItem("adt.assistant", "not json")
    vi.resetModules()
    const prefs = await import("./use-assistant-prefs")
    expect(prefs.getAssistantPrefs()).toEqual({ assistant: "wizard" })
  })

  it("follows a pick made in another window, and a clear there", async () => {
    const prefs = await load(undefined)
    const { result } = renderHook(() => prefs.useAssistantPrefs()[0])
    localStorage.setItem("adt.assistant", JSON.stringify({ assistant: "painter" }))
    act(() => window.dispatchEvent(new StorageEvent("storage", { key: "adt.assistant" })))
    expect(result.current).toEqual({ assistant: "painter" })
    // Another app key changing is ignored.
    act(() => window.dispatchEvent(new StorageEvent("storage", { key: "adt.theme" })))
    expect(result.current).toEqual({ assistant: "painter" })
    localStorage.clear()
    act(() => window.dispatchEvent(new StorageEvent("storage", { key: null })))
    expect(result.current).toEqual({ assistant: "wizard" })
  })

  it("saves a new pick", async () => {
    const prefs = await load(undefined)
    prefs.setAssistantPrefs({ assistant: "pirate" })
    expect(JSON.parse(localStorage.getItem("adt.assistant") ?? "{}")).toEqual({ assistant: "pirate" })
  })
})
