import { JSDOM } from "jsdom"
import { describe, expect, it } from "vitest"
import { INTERACTIVE_SCRIPT, INTERACTIVE_STYLES } from "./iframe-interactive"

describe("storyboard interaction styles", () => {
  it("do not override image positioning or stacking", () => {
    expect(INTERACTIVE_STYLES).not.toMatch(/img\[data-id\][^}]*position:/)
    expect(INTERACTIVE_STYLES).not.toMatch(/img\[data-id\][^}]*z-index:/)
  })
})

describe("storyboard word-bank interaction", () => {
  function documentWithWordBank() {
    return new JSDOM(`<!doctype html><html><body data-editable="false" data-link-mode="false">
      <button type="button" draggable="true" data-word-bank-chip="I" aria-pressed="false">I</button>
      <button type="button" draggable="true" data-word-bank-chip="we" aria-pressed="false">we</button>
      <input data-word-bank-target="true" aria-label="Conversation blank 1">
      <input data-word-bank-target="true" aria-label="Conversation blank 2">
      <p data-word-bank-status role="status" aria-live="polite"></p>
      ${INTERACTIVE_SCRIPT}
    </body></html>`, { runScripts: "dangerously" }).window.document
  }

  it("supports chip selection followed by keyboard placement", () => {
    const document = documentWithWordBank()
    const chip = document.querySelector<HTMLButtonElement>('[data-word-bank-chip="I"]')!
    const target = document.querySelector<HTMLInputElement>('[data-word-bank-target]')!

    chip.click()
    expect(chip.getAttribute("aria-pressed")).toBe("true")
    target.dispatchEvent(new document.defaultView!.KeyboardEvent("keydown", { key: "Enter", bubbles: true }))

    expect(target.value).toBe("I")
    expect(document.querySelector("[data-word-bank-status]")?.textContent).toContain("placed in Conversation blank 1")
  })

  it("supports pointer drag-and-drop placement", () => {
    const document = documentWithWordBank()
    const chip = document.querySelector<HTMLElement>('[data-word-bank-chip="we"]')!
    const target = document.querySelectorAll<HTMLInputElement>('[data-word-bank-target]')[1]
    const transfer = {
      value: "",
      setData: (_type: string, value: string) => { transfer.value = value },
      getData: () => transfer.value,
    }
    const drag = new document.defaultView!.Event("dragstart", { bubbles: true })
    Object.defineProperty(drag, "dataTransfer", { value: transfer })
    chip.dispatchEvent(drag)
    const drop = new document.defaultView!.Event("drop", { bubbles: true, cancelable: true })
    Object.defineProperty(drop, "dataTransfer", { value: transfer })
    target.dispatchEvent(drop)

    expect(target.value).toBe("we")
    expect(drop.defaultPrevented).toBe(true)
  })
})

describe("storyboard text editing", () => {
  function editor() {
    const { window } = new JSDOM(`<!doctype html><html><body data-editable="true">
      <p data-id="a">One</p><p data-id="b">Two</p>
      ${INTERACTIVE_SCRIPT}
    </body></html>`, { runScripts: "dangerously" })
    const sent: Array<{ type: string; dataId?: string; editedInnerHtml?: string }> = []
    // The page is its own parent here.
    window.postMessage = ((message: (typeof sent)[number]) => void sent.push(message)) as typeof window.postMessage
    const element = window.document.querySelector<HTMLElement>('[data-id="a"]')!
    element.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true, cancelable: true }))
    return {
      sent,
      type: (text: string) => {
        element.textContent = text
        element.dispatchEvent(new window.Event("input", { bubbles: true }))
      },
      press: (key: string) => element.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })),
    }
  }

  it("reports the text while it is typed, before the edit ends", () => {
    const { sent, type } = editor()
    type("One m")
    expect(sent.at(-1)).toMatchObject({ type: "text-input", dataId: "a", editedInnerHtml: "One m" })
  })

  it("says so when the edit is given up, or ends with the text it had", () => {
    const first = editor()
    first.type("One m")
    first.press("Escape")
    expect(first.sent.at(-1)).toMatchObject({ type: "text-cancelled", dataId: "a" })
    const second = editor()
    second.type("One m")
    second.type("One")
    second.press("Enter")
    expect(second.sent.at(-1)).toMatchObject({ type: "text-cancelled", dataId: "a" })
  })
})
