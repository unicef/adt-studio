// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AssistantId } from "@/hooks/use-assistant-prefs"

// The macros aren't compiled under vitest: a message is its own text.
vi.mock("@lingui/core/macro", () => ({ msg: (s: TemplateStringsArray) => ({ id: s.join("") }) }))
const i18n = { _: (d: { id: string }) => d.id }
vi.mock("@lingui/react", () => ({ useLingui: () => ({ i18n }) }))
const { LiveBuddy, useGreeting } = await import("./LiveBuddy")

const { Face } = await import("./face")

describe("settling blink", () => {
  it("only blinks after talking, never on idle mount or while still", () => {
    const blink = vi.spyOn(Face.prototype, "blink")
    const { rerender } = render(<LiveBuddy id="classic" size={170} />)
    act(() => void vi.advanceTimersByTime(500))
    expect(blink).not.toHaveBeenCalled()
    rerender(<LiveBuddy id="classic" size={170} phase="talk" />)
    rerender(<LiveBuddy id="classic" size={170} />)
    rerender(<LiveBuddy id="classic" size={170} still />)
    act(() => void vi.advanceTimersByTime(500))
    expect(blink).not.toHaveBeenCalled()
    rerender(<LiveBuddy id="classic" size={170} phase="talk" />)
    rerender(<LiveBuddy id="classic" size={170} />)
    act(() => void vi.advanceTimersByTime(500))
    expect(blink).toHaveBeenCalledTimes(1)
  })

  it("checks visibility and reduced motion when the blink is due", () => {
    const blink = vi.spyOn(Face.prototype, "blink")
    const { rerender } = render(<LiveBuddy id="classic" size={170} phase="talk" />)
    rerender(<LiveBuddy id="classic" size={170} />)
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true)
    act(() => void vi.advanceTimersByTime(500))
    hidden.mockReturnValue(false)
    rerender(<LiveBuddy id="classic" size={170} phase="talk" />)
    rerender(<LiveBuddy id="classic" size={170} />)
    vi.stubGlobal("matchMedia", () => ({ matches: true }))
    act(() => void vi.advanceTimersByTime(500))
    expect(blink).not.toHaveBeenCalled()
  })
})

const WIZARD = "Hi! I'm ADT. Drop a PDF and I'll read it with you."
const PIRATE = "Ahoy! ADT at yer service. Got a PDF? Let's find the treasure."

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const greet = (id: AssistantId, replay: number) => renderHook((p: { id: AssistantId; replay: number }) => useGreeting(p.id, p.replay), { initialProps: { id, replay } })
const finish = () => act(() => void vi.runAllTimers())

describe("useGreeting", () => {
  it("greets on mount", () => {
    const { result } = greet("classic", 0)
    expect(result.current.phase).toBe("arrive")
    expect(result.current.text).toBe(WIZARD)
    finish()
    expect(result.current.phase).toBe("idle")
    expect(result.current.shown).toBe(result.current.words.length)
  })

  it("a new pick after a poke says the new character's own greeting, not the giggle", () => {
    const { result, rerender } = greet("classic", 0)
    finish()
    act(() => result.current.poke())
    expect(result.current.phase).toBe("poke")
    expect(result.current.text).toBe("Hehe, that tickles!")
    finish()
    rerender({ id: "pirate", replay: 1 })
    expect(result.current.phase).toBe("arrive")
    expect(result.current.text).toBe(PIRATE)
  })

  it("a new pick plays its greeting", () => {
    const { result, rerender } = greet("classic", 0)
    finish()
    rerender({ id: "pirate", replay: 1 })
    expect(result.current.phase).toBe("arrive")
    expect(result.current.shown).toBe(0)
  })

  it("a change made elsewhere (same replay key) swaps the words quietly, even after a poke", () => {
    const { result, rerender } = greet("classic", 0)
    finish()
    act(() => result.current.poke())
    finish()
    rerender({ id: "pirate", replay: 0 })
    expect(result.current.phase).toBe("idle")
    expect(result.current.text).toBe(PIRATE)
    expect(result.current.shown).toBe(result.current.words.length)
  })
})
