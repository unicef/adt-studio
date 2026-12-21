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

  it("AC-3: defaults to Classic", async () => {
    expect((await load(undefined)).getAssistantPrefs()).toEqual({ assistant: "classic" })
  })

  it("AC-3: keeps a saved pick", async () => {
    expect((await load({ assistant: "emo" })).getAssistantPrefs()).toEqual({ assistant: "emo" })
  })

  it("AC-3: keeps a Sensei pick", async () => {
    expect((await load({ assistant: "sensei" })).getAssistantPrefs()).toEqual({ assistant: "sensei" })
  })

  it("AC-3: moves ids saved before the rename to the matching names", async () => {
    expect((await load({ assistant: "wizard" })).getAssistantPrefs()).toEqual({ assistant: "classic" })
    expect((await load({ assistant: "nerdy" })).getAssistantPrefs()).toEqual({ assistant: "scientist" })
    expect((await load({ assistant: "karateka" })).getAssistantPrefs()).toEqual({ assistant: "sensei" })
    expect((await load({ assistant: "player" })).getAssistantPrefs()).toEqual({ assistant: "hooper" })
  })

  it("AC-3: does not treat built-in object names as old ids", async () => {
    expect((await load({ assistant: "toString" })).getAssistantPrefs()).toEqual({ assistant: "classic" })
  })

  it("AC-3: moves the retired calm light, the retired skater and the old serious-mode switch to Classic", async () => {
    expect((await load({ assistant: "orb" })).getAssistantPrefs()).toEqual({ assistant: "classic" })
    expect((await load({ assistant: "skater" })).getAssistantPrefs()).toEqual({ assistant: "classic" })
    expect((await load({ serious: true })).getAssistantPrefs()).toEqual({ assistant: "classic" })
    expect((await load({ serious: false })).getAssistantPrefs()).toEqual({ assistant: "classic" })
  })

  it("AC-3: ignores an unknown assistant", async () => {
    expect((await load({ assistant: "dragon" })).getAssistantPrefs()).toEqual({ assistant: "classic" })
  })

  it("AC-3: ignores a saved value that isn't JSON", async () => {
    localStorage.setItem("adt.assistant", "not json")
    vi.resetModules()
    const prefs = await import("./use-assistant-prefs")
    expect(prefs.getAssistantPrefs()).toEqual({ assistant: "classic" })
  })

  it("AC-3: follows a pick made in another window, and a clear there", async () => {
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
    expect(result.current).toEqual({ assistant: "classic" })
  })

  it("AC-3: saves a new pick", async () => {
    const prefs = await load(undefined)
    prefs.setAssistantPrefs({ assistant: "pirate" })
    expect(JSON.parse(localStorage.getItem("adt.assistant") ?? "{}")).toEqual({ assistant: "pirate" })
  })
})
