// @vitest-environment jsdom
// #1206: a human click on a fixed-layout paragraph lands on its styled run
// (`<p data-id data-segments><span style>…</span></p>`). This runs the real
// iframe interaction script against the positioned HTML the fixed renderer
// publishes, then feeds its `text-changed` message into the same
// reconstruction the parent uses before saving.
import { JSDOM } from "jsdom"
import { describe, expect, it } from "vitest"
import { INTERACTIVE_SCRIPT } from "./iframe-interactive"
import { reconstructHtmlWithEdit } from "./iframe-html"
import { unsupportedFixedEdits } from "./fixed-layout-segments"

// jsdom has no CSS.escape (real browsers do); the fixture IDs are plain identifiers.
type WithCSS = { CSS?: { escape: (s: string) => string } }
if (typeof (globalThis as WithCSS).CSS === "undefined") {
  ;(globalThis as WithCSS).CSS = { escape: (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`) }
}

const segments = (text: string, size: string) => JSON.stringify([{ text, style: { "font-size": size } }]).replace(/"/g, "&quot;")
const para = (id: string, top: number, size: string, text: string) =>
  `<p data-id="${id}" data-segments="${segments(text, size)}" style="position:absolute;top:${top}px;left:40px;line-height:24px"><span style="font-size:${size}">${text}</span></p>`
// The stored source of one positioned owner, as the fixed renderer writes it.
const SOURCE = `<div id="content" data-section-id="pg001_sec001" data-fl-reference-width="600" style="position:relative;width:600px;height:800px;margin:0 auto;overflow:hidden">
  ${para("pg001_p001", 60, "32px", "Rivers of the North")}
  ${para("pg001_p002", 140, "18px", "Rivers carry water to the sea.")}
  ${para("pg001_p003", 420, "18px", "Mountains are tall and cold.")}
</div>`

type Message = { type: string; dataId?: string; newText?: string; editedInnerHtml?: string }

// BookPreviewFrame injects window.__origTexts: each data-id's source innerHTML,
// which the script swaps in when editing starts (LaTeX for displayed MathML).
function origTexts(html: string) {
  const map: Record<string, string> = {}
  new JSDOM(`<div>${html}</div>`).window.document.querySelectorAll("[data-id]").forEach((el: Element) => { map[el.getAttribute("data-id")!] = el.innerHTML })
  return `<script>window.__origTexts=${JSON.stringify(map)};</script>`
}

function preview() {
  const dom = new JSDOM(`<!doctype html><html><body data-editable="true" data-link-mode="false">${SOURCE}${origTexts(SOURCE)}${INTERACTIVE_SCRIPT}</body></html>`, { runScripts: "dangerously" })
  const win = dom.window
  const messages: Message[] = []
  win.parent.postMessage = ((data: Message) => { messages.push(data) }) as typeof win.postMessage
  // A real click is mousedown, mouseup, click on the innermost element under the pointer.
  const humanClick = (el: Element) => {
    for (const type of ["mousedown", "mouseup", "click"]) el.dispatchEvent(new win.MouseEvent(type, { bubbles: true, cancelable: true }))
  }
  return { doc: win.document, win, messages, humanClick }
}

describe("#1206 fixed-layout inline text edit", () => {
  it("editing a positioned paragraph through its styled run reaches the stored source by its persistent ID", () => {
    const { doc, win, messages, humanClick } = preview()
    const run = doc.querySelector('[data-id="pg001_p002"] > span')!
    humanClick(run)
    // An author who sees no caret clicks again (a double click).
    if (!doc.querySelector("[data-adt-editing]")) humanClick(run)
    const editing = doc.querySelector("[data-adt-editing]")!
    expect(editing).not.toBeNull()
    // The run under the pointer stays in the document: replacing it while the
    // mousedown is in flight sends the browser's focus (and the typing) to <body>.
    expect(run.isConnected).toBe(true)
    // Typing inside the styled run (whichever element is being edited): contentEditable keeps the span.
    const typed = editing.matches("span") ? editing : editing.querySelector("span")!
    typed.textContent = "Rivers carry water to the ocean."
    editing.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true }))

    const changed = messages.filter((m) => m.type === "text-changed")
    expect(changed).toHaveLength(1)
    expect(changed[0].dataId).toBe("pg001_p002")
    expect(messages.some((m) => /^_el\d+$/.test(m.dataId ?? ""))).toBe(false)
    expect(doc.querySelector('[data-id^="_el"]')).toBeNull()

    const saved = reconstructHtmlWithEdit(SOURCE, changed[0].dataId!, changed[0].editedInnerHtml!)
    expect(saved).not.toBeNull()
    const out = new JSDOM(saved!).window.document
    const edited = out.querySelector('[data-id="pg001_p002"]')!
    // The styled run survives; only its text changed.
    expect(edited.innerHTML).toBe('<span style="font-size:18px">Rivers carry water to the ocean.</span>')
    // The positioned paragraph keeps its identity, placement and segments attribute.
    expect(edited.getAttribute("style")).toBe("position:absolute;top:140px;left:40px;line-height:24px")
    // Its segment carries the edited text (export and read-aloud rebuild from it) with the same style.
    expect(JSON.parse(edited.getAttribute("data-segments")!)).toEqual([
      { text: "Rivers carry water to the ocean.", style: { "font-size": "18px" } },
    ])
    // Untouched siblings and the fixed wrapper are byte-for-byte the source.
    const source = new JSDOM(SOURCE).window.document
    for (const id of ["pg001_p001", "pg001_p003"]) {
      expect(out.querySelector(`[data-id="${id}"]`)!.outerHTML).toBe(source.querySelector(`[data-id="${id}"]`)!.outerHTML)
    }
    expect(saved).toContain('data-fl-reference-width="600"')
    // No preview-only editing state reaches the stored source.
    expect(saved).not.toMatch(/data-adt-|contenteditable/i)
  })

  // Start editing the positioned paragraph through a human click on its run.
  const editRun = (doc: Document, humanClick: (el: Element) => void) => {
    const run = doc.querySelector('[data-id="pg001_p002"] > span')!
    humanClick(run)
    if (!doc.querySelector("[data-adt-editing]")) humanClick(run)
    const editing = doc.querySelector("[data-adt-editing]")!
    return { editing, span: (editing.matches("span") ? editing : editing.querySelector("span"))! }
  }

  it("a Shift+Enter that only adds a line break reaches the parent and is stored as a newline in the run's segment", () => {
    const { doc, win, messages, humanClick } = preview()
    const { editing, span } = editRun(doc, humanClick)
    // What the browser does on Shift+Enter inside the run: a <br> at the caret, text unchanged.
    span.innerHTML = "Rivers carry water <br>to the sea."
    editing.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    const changed = messages.filter((m) => m.type === "text-changed")
    expect(changed).toHaveLength(1)
    const saved = reconstructHtmlWithEdit(SOURCE, changed[0].dataId!, changed[0].editedInnerHtml!)!
    const edited = new JSDOM(saved).window.document.querySelector('[data-id="pg001_p002"]')!
    expect(edited.innerHTML).toBe('<span style="font-size:18px">Rivers carry water <br>to the sea.</span>')
    expect(JSON.parse(edited.getAttribute("data-segments")!)).toEqual([
      { text: "Rivers carry water \nto the sea.", style: { "font-size": "18px" } },
    ])
    expect(unsupportedFixedEdits(saved, SOURCE)).toEqual([])
  })

  it("formatting added without a text change reaches the parent, stays in the draft and is reported", () => {
    const { doc, win, messages, humanClick } = preview()
    const { editing, span } = editRun(doc, humanClick)
    // What the browser's bold command leaves in the run (synthetic: jsdom has no editing commands).
    span.innerHTML = "Rivers carry <b>water</b> to the sea."
    editing.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    const changed = messages.filter((m) => m.type === "text-changed")
    expect(changed).toHaveLength(1)
    const saved = reconstructHtmlWithEdit(SOURCE, changed[0].dataId!, changed[0].editedInnerHtml!)!
    const edited = new JSDOM(saved).window.document.querySelector('[data-id="pg001_p002"]')!
    expect(edited.innerHTML).toBe('<span style="font-size:18px">Rivers carry <b>water</b> to the sea.</span>')
    expect(JSON.parse(edited.getAttribute("data-segments")!)).toEqual([
      { text: "Rivers carry water to the sea.", style: { "font-size": "18px" } },
    ])
    expect(unsupportedFixedEdits(saved, SOURCE)).toEqual(["pg001_p002"])
  })

  it("a click on the page background starts no edit", () => {
    const { doc, messages, humanClick } = preview()
    humanClick(doc.getElementById("content")!)
    expect(doc.querySelector("[data-adt-editing]")).toBeNull()
    expect(messages.filter((m) => m.type === "text-changed")).toHaveLength(0)
  })
})
