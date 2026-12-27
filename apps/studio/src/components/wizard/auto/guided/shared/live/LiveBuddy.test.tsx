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
  it("AC-8: skips a scheduled blink too late to finish before the picker settles", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.7) // first timer at 4,910 ms
    const blink = vi.spyOn(Face.prototype, "blink")
    render(<LiveBuddy id="classic" size={170} motionUntil={performance.now() + 5000} />)
    act(() => void vi.advanceTimersByTime(5000))
    expect(blink).not.toHaveBeenCalled()
  })

  it("AC-8: the last allowed double blink has finished by five seconds", () => {
    vi.spyOn(Math, "random").mockReturnValue(0)
    const tick = vi.spyOn(Face.prototype, "tick")
    const blink = vi.spyOn(Face.prototype, "blink")
    const motionUntil = performance.now() + 5000
    const view = render(<LiveBuddy id="classic" size={170} phase="talk" motionUntil={motionUntil} />)
    act(() => void vi.advanceTimersByTime(4050))
    view.rerender(<LiveBuddy id="classic" size={170} motionUntil={motionUntil} />)
    act(() => void vi.advanceTimersByTime(950))
    expect(blink).toHaveBeenCalledTimes(1)
    expect(blink.mock.calls[0][0]).toBe(motionUntil - 500)
    expect(tick.mock.calls.at(-1)?.[1]).toBeGreaterThanOrEqual(motionUntil - 20)
    expect(tick.mock.results.at(-1)?.value).toBe(false)
  })

  it("AC-8: skips a late post-greeting blink", () => {
    const blink = vi.spyOn(Face.prototype, "blink")
    const motionUntil = performance.now() + 5000
    const view = render(<LiveBuddy id="classic" size={170} phase="talk" motionUntil={motionUntil} />)
    act(() => void vi.advanceTimersByTime(4400))
    view.rerender(<LiveBuddy id="classic" size={170} motionUntil={motionUntil} />)
    act(() => void vi.advanceTimersByTime(600))
    expect(blink).not.toHaveBeenCalled()
  })

  it("AC-8: only blinks after talking, never on idle mount or while still", () => {
    const blink = vi.spyOn(Face.prototype, "blink")
    const { rerender } = render(<LiveBuddy id="classic" size={170} motionUntil={5000} />)
    act(() => void vi.advanceTimersByTime(500))
    expect(blink).not.toHaveBeenCalled()
    rerender(<LiveBuddy id="classic" size={170} phase="talk" motionUntil={5000} />)
    rerender(<LiveBuddy id="classic" size={170} motionUntil={5000} />)
    rerender(<LiveBuddy id="classic" size={170} motionUntil={0} />)
    act(() => void vi.advanceTimersByTime(500))
    expect(blink).not.toHaveBeenCalled()
    rerender(<LiveBuddy id="classic" size={170} phase="talk" motionUntil={5000} />)
    rerender(<LiveBuddy id="classic" size={170} motionUntil={5000} />)
    act(() => void vi.advanceTimersByTime(500))
    expect(blink).toHaveBeenCalledTimes(1)
  })

  it("AC-8: checks visibility and reduced motion when the blink is due", () => {
    const blink = vi.spyOn(Face.prototype, "blink")
    const { rerender } = render(<LiveBuddy id="classic" size={170} phase="talk" motionUntil={5000} />)
    rerender(<LiveBuddy id="classic" size={170} motionUntil={5000} />)
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true)
    act(() => void vi.advanceTimersByTime(500))
    hidden.mockReturnValue(false)
    rerender(<LiveBuddy id="classic" size={170} phase="talk" motionUntil={5000} />)
    rerender(<LiveBuddy id="classic" size={170} motionUntil={5000} />)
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
  it("AC-5: greets on mount", () => {
    const { result } = greet("classic", 0)
    expect(result.current.phase).toBe("arrive")
    expect(result.current.text).toBe(WIZARD)
    finish()
    expect(result.current.phase).toBe("idle")
    expect(result.current.shown).toBe(result.current.words.length)
  })

  it("AC-5: a new pick after a poke says the new character's own greeting, not the giggle", () => {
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

  it("AC-5: a new pick plays its greeting", () => {
    const { result, rerender } = greet("classic", 0)
    finish()
    rerender({ id: "pirate", replay: 1 })
    expect(result.current.phase).toBe("arrive")
    expect(result.current.shown).toBe(0)
  })

  it("AC-3: a change made elsewhere (same replay key) swaps the words quietly, even after a poke", () => {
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
