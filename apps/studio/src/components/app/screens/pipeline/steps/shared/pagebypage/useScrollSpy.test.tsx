// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { FLASH_MS, useScrollSpy } from "./useScrollSpy"

let scroller: HTMLDivElement
beforeEach(() => {
  vi.useFakeTimers()
  globalThis.CSS ??= { escape: (value: string) => value } as unknown as typeof CSS
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  scroller = document.createElement("div")
  scroller.scrollTo = vi.fn() as unknown as HTMLElement["scrollTo"]
  scroller.innerHTML = `<article data-page-anchor="qz001"></article><article data-page-anchor="qz002"></article>`
  document.body.append(scroller)
})
afterEach(() => {
  scroller.remove()
  vi.useRealTimers()
})

const anchor = (key: string) => scroller.querySelector(`[data-page-anchor="${key}"]`)!

describe("useScrollSpy flash (Quizzes B2, board card 11)", () => {
  it("flashes the item a page-list click scrolled to, once the scroll arrives, then clears it", () => {
    const { result } = renderHook(() => useScrollSpy({ current: scroller }, ["qz001", "qz002"], { flash: true }))
    act(() => result.current.go("qz002"))
    act(() => {
      scroller.dispatchEvent(new Event("scrollend"))
    })
    expect(anchor("qz002").hasAttribute("data-flash")).toBe(true)
    expect(anchor("qz001").hasAttribute("data-flash")).toBe(false)
    act(() => vi.advanceTimersByTime(FLASH_MS))
    expect(anchor("qz002").hasAttribute("data-flash")).toBe(false)
  })

  it("does not flash on the other page-by-page steps", () => {
    const { result } = renderHook(() => useScrollSpy({ current: scroller }, ["qz001", "qz002"]))
    act(() => result.current.go("qz002"))
    act(() => {
      scroller.dispatchEvent(new Event("scrollend"))
      vi.advanceTimersByTime(800)
    })
    expect(anchor("qz002").hasAttribute("data-flash")).toBe(false)
  })
})
