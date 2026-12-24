// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest"
import { showNearest } from "./showNearest"

afterEach(() => document.body.replaceChildren())

/** A 100 px list, scrolled by 50, with a 20 px row at `at` px of its screen. */
function row(at: number) {
  document.body.innerHTML = '<div style="overflow-y: auto; scroll-padding-bottom: 10px"><p>row</p></div>'
  const list = document.body.firstElementChild as HTMLElement
  const item = list.firstElementChild as HTMLElement
  Object.defineProperties(list, { scrollHeight: { value: 400 }, clientHeight: { value: 100 } })
  list.getBoundingClientRect = () => ({ top: 0, bottom: 100, height: 100 }) as DOMRect
  item.getBoundingClientRect = () => ({ top: at, bottom: at + 20, height: 20 }) as DOMRect
  list.scrollTop = 50
  showNearest(item)
  return list.scrollTop
}

it("scrolls the list only as far as the row needs, above its scroll padding", () => {
  expect(row(-30)).toBe(20)
  expect(row(40)).toBe(50)
  expect(row(95)).toBe(75)
})

it("does nothing without a row or a list that scrolls", () => {
  expect(() => showNearest(null)).not.toThrow()
  expect(() => showNearest(document.body)).not.toThrow()
})
