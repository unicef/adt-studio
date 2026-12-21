// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Face } from "./face"
import { onWizardActivation, registerIdleFace, restartIdleBlink, startBlinking } from "./loop"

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
  it("AC-8: blinks every few seconds until stopped", () => {
    const { face, blink } = fakeFace()
    const stop = startBlinking(face, () => true)
    vi.advanceTimersByTime(6000)
    expect(blink).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(12000)
    expect(blink.mock.calls.length).toBeGreaterThanOrEqual(3)
    stop()
    const calls = blink.mock.calls.length
    vi.advanceTimersByTime(20000)
    expect(blink).toHaveBeenCalledTimes(calls)
  })
})

describe("Add Book idle motion", () => {
  it("AC-9: settles within five seconds and only restarts for a new message or control activation", () => {
    const { face, blink } = fakeFace()
    const stop = registerIdleFace(face)
    vi.advanceTimersByTime(5000)
    expect(blink).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    onWizardActivation({ target: document.createElement("input") })
    vi.advanceTimersByTime(30000)
    expect(blink).toHaveBeenCalledTimes(1)
    restartIdleBlink(face)
    vi.advanceTimersByTime(5000)
    expect(blink).toHaveBeenCalledTimes(2)
    const button = document.createElement("button")
    onWizardActivation({ target: button })
    vi.advanceTimersByTime(2000)
    onWizardActivation({ target: button })
    vi.advanceTimersByTime(12000)
    expect(blink).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
    stop()
  })

  it("AC-9: drops a delayed callback that would blink past the deadline", () => {
    const { face, blink } = fakeFace()
    const stop = registerIdleFace(face)
    vi.spyOn(performance, "now").mockReturnValue(performance.now() + 4600)
    vi.advanceTimersByTime(6000)
    expect(blink).not.toHaveBeenCalled()
    stop()
  })

  it("AC-9: in a group only the newest face blinks, on one timer, until it leaves", () => {
    const group = Symbol()
    const older = fakeFace()
    const newer = fakeFace()
    const stopOlder = registerIdleFace(older.face, group)
    const stopNewer = registerIdleFace(newer.face, group)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(20000)
    expect(older.blink).not.toHaveBeenCalled()
    expect(newer.blink).toHaveBeenCalled()
    stopNewer()
    restartIdleBlink(older.face)
    vi.advanceTimersByTime(6000)
    expect(older.blink).toHaveBeenCalled()
    stopOlder()
    expect(vi.getTimerCount()).toBe(0)
  })

  it("AC-9: skips scheduled blinks while hidden or under reduced motion", () => {
    const { face, blink } = fakeFace()
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true)
    const media = vi.fn().mockReturnValue({ matches: false })
    vi.stubGlobal("matchMedia", media)
    const stop = registerIdleFace(face)
    vi.advanceTimersByTime(6000)
    expect(blink).not.toHaveBeenCalled()

    hidden.mockReturnValue(false)
    restartIdleBlink(face)
    media.mockReturnValue({ matches: true })
    vi.advanceTimersByTime(6000)
    expect(blink).not.toHaveBeenCalled()

    restartIdleBlink(face)
    media.mockReturnValue({ matches: false })
    vi.advanceTimersByTime(6000)
    expect(blink).toHaveBeenCalled()
    stop()
  })
})

describe("picker motion", () => {
  it("AC-8: skips a blink while `when` says no", () => {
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
