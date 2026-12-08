// @vitest-environment jsdom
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

  it("turns the old serious-mode switch into the calm light", async () => {
    expect((await load({ serious: true })).getAssistantPrefs()).toEqual({ assistant: "orb" })
    expect((await load({ serious: false })).getAssistantPrefs()).toEqual({ assistant: "wizard" })
  })

  it("ignores an unknown assistant", async () => {
    expect((await load({ assistant: "dragon" })).getAssistantPrefs()).toEqual({ assistant: "wizard" })
  })

  it("saves a new pick", async () => {
    const prefs = await load(undefined)
    prefs.setAssistantPrefs({ assistant: "pirate" })
    expect(JSON.parse(localStorage.getItem("adt.assistant") ?? "{}")).toEqual({ assistant: "pirate" })
  })
})
