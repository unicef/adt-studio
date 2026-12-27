// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { setAssistantPrefs } from "@/hooks/use-assistant-prefs"
import { settlePick, useJustPicked, type Pick } from "./useJustPicked"

describe("the pick a reaction plays for", () => {
  it("AC-3: drops the pick once the saved assistant changes elsewhere, so coming back never replays the cheer", () => {
    const pick: Pick = { id: "emo", n: 1 }
    expect(settlePick(pick, "emo")).toBe(pick)
    expect(settlePick(null, "emo")).toBeNull()
    // Another window switches to Classic, then back to Emo: nothing reacts.
    const afterClassic = settlePick(pick, "classic")
    expect(afterClassic).toBeNull()
    expect(settlePick(afterClassic, "emo")).toBeNull()
  })
})

afterEach(() => act(() => setAssistantPrefs({ assistant: "classic" })))

describe("useJustPicked", () => {
  it("AC-3: keeps the pick count when the pick is dropped, so a change made elsewhere replays nothing", () => {
    const { result } = renderHook(() => useJustPicked())
    expect(result.current.made).toBe(0)
    let n = 0
    act(() => {
      n = result.current.choose("pirate")
    })
    expect(n).toBe(1)
    expect(result.current.pick).toEqual({ id: "pirate", n: 1 })
    expect(result.current.made).toBe(1)
    // Another window switches to Emo: the pick is dropped, but the count (the replay key) stays.
    act(() => setAssistantPrefs({ assistant: "emo" }))
    expect(result.current.pick).toBeNull()
    expect(result.current.made).toBe(1)
    act(() => result.current.choose("rocker"))
    expect(result.current.made).toBe(2)
  })
})
