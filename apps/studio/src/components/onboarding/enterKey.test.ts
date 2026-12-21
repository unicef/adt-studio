// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { enterAdvances } from "./enterKey"

const make = (html: string) => {
  document.body.innerHTML = html
  return document.getElementById("t")
}

describe("enterAdvances", () => {
  it("AC-2: moves on from the page itself", () => {
    expect(enterAdvances(document.body)).toBe(true)
    expect(enterAdvances(null)).toBe(true)
  })

  it("AC-2: leaves Enter to a focused button or link, so Continue moves exactly one step", () => {
    expect(enterAdvances(make(`<button id="t">Continue</button>`))).toBe(false)
    expect(enterAdvances(make(`<button><span id="t">Continue</span></button>`))).toBe(false)
    expect(enterAdvances(make(`<a href="#" id="t">Help</a>`))).toBe(false)
    expect(enterAdvances(make(`<div role="button" id="t">Go</div>`))).toBe(false)
  })

  it("AC-10: leaves Enter to fields, the personality radios included", () => {
    expect(enterAdvances(make(`<input id="t" type="radio">`))).toBe(false)
    expect(enterAdvances(make(`<textarea id="t"></textarea>`))).toBe(false)
  })

  it("AC-2: moves on from other content", () => {
    expect(enterAdvances(make(`<div><p id="t">Hello</p></div>`))).toBe(true)
  })
})
