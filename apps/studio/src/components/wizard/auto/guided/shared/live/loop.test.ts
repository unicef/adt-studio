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
  vi.stubGlobal("requestAnimationFrame", () => 1)
})
afterEach(() => {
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
