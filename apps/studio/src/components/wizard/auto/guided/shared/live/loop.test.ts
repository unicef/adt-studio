// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Face } from "./face"
import { startBlinking } from "./loop"

const fakeFace = () => {
  const blink = vi.fn()
  return { face: { blink, tick: () => false } as unknown as Face, blink }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(Math, "random").mockReturnValue(0.5)
  vi.stubGlobal("requestAnimationFrame", () => 1)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("startBlinking", () => {
  it("blinks every few seconds until stopped", () => {
    const { face, blink } = fakeFace()
    const stop = startBlinking(face)
    vi.advanceTimersByTime(6000)
    expect(blink).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(12000)
    expect(blink.mock.calls.length).toBeGreaterThanOrEqual(3)
    stop()
    const calls = blink.mock.calls.length
    vi.advanceTimersByTime(20000)
    expect(blink).toHaveBeenCalledTimes(calls)
  })

  it("in a group only the newest face blinks, on one timer, until it leaves", () => {
    const older = fakeFace()
    const newer = fakeFace()
    const stopOlder = startBlinking(older.face, undefined, "chat")
    const stopNewer = startBlinking(newer.face, undefined, "chat")
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(20000)
    expect(older.blink).not.toHaveBeenCalled()
    expect(newer.blink).toHaveBeenCalled()
    stopNewer()
    vi.advanceTimersByTime(6000)
    expect(older.blink).toHaveBeenCalled()
    stopOlder()
    expect(vi.getTimerCount()).toBe(0)
  })

  it("skips scheduled blinks while hidden or under reduced motion", () => {
    const { face, blink } = fakeFace()
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true)
    const media = vi.fn().mockReturnValue({ matches: false })
    vi.stubGlobal("matchMedia", media)
    const stop = startBlinking(face)
    vi.advanceTimersByTime(6000)
    expect(blink).not.toHaveBeenCalled()

    hidden.mockReturnValue(false)
    media.mockReturnValue({ matches: true })
    vi.advanceTimersByTime(6000)
    expect(blink).not.toHaveBeenCalled()

    media.mockReturnValue({ matches: false })
    vi.advanceTimersByTime(6000)
    expect(blink).toHaveBeenCalled()
    stop()
  })

  it("skips a blink while `when` says no", () => {
    const { face, blink } = fakeFace()
    let talking = true
    const stop = startBlinking(face, () => !talking)
    vi.advanceTimersByTime(6000)
    expect(blink).not.toHaveBeenCalled()
    talking = false
    vi.advanceTimersByTime(6000)
    expect(blink).toHaveBeenCalled()
    stop()
  })
})
