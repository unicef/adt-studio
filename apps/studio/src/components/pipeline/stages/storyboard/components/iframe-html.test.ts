// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import {
  reconstructHtmlWithEdit,
  removeEmptyComponentHosts,
  removeElementFromSourceHtml,
  sanitizePreviewHtml,
  serializeContentWrapper,
  usesViewportHeight,
} from "./iframe-html"

// jsdom does not implement CSS.escape, which reconstructHtmlWithEdit relies on
// (present in real browsers / Electron). The fixtures use plain-identifier
// data-ids, so a faithful escape is enough to exercise the code path.
type WithCSS = { CSS?: { escape: (s: string) => string } }
if (typeof (globalThis as WithCSS).CSS === "undefined") {
  ;(globalThis as WithCSS).CSS = {
    escape: (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`),
  }
}

function wrapperFrom(html: string): Element {
  const doc = new DOMParser().parseFromString(html, "text/html")
  const el = doc.getElementById("content")
  if (!el) throw new Error("no #content in fixture")
  return el
}

// A trimmed-down version of what the fixed-layout renderer emits: a `#content`
// wrapper carrying `data-fl-reference-width` + inline pixel dimensions (but no
// `class`), with `[data-adt-fit]` paragraphs inside.
const FIXED_LAYOUT = `<div id="content" data-fl-reference-width="1440" style="position:relative;width:1440px;height:720px;margin:0 auto;overflow:hidden">
  <img data-id="im004" src="/x" style="position:absolute;top:0;left:0;width:720px;height:720px">
  <p data-id="p000" data-adt-fit="1" style="position:absolute;top:38px;left:172px"><span style="font-size:30.24px">Ishte garë</span></p>
</div>`

const COMPONENT_HOST = `<adt-c-callout data-adt-component="callout" data-adt-variant="tip" class="block my-6"><div data-part="frame" class="rounded border"><h3 data-id="t1" class="adt-h3">Hi</h3><p data-id="t2">Body</p></div></adt-c-callout>`
const COMPONENT_SECTION = `<section data-section-id="s1">${COMPONENT_HOST}</section>`

describe("removeEmptyComponentHosts", () => {
  const cleaned = (html: string) => {
    const doc = new DOMParser().parseFromString(html, "text/html")
    removeEmptyComponentHosts(doc)
    return doc.body.innerHTML
  }

  it("AC-9: removes hosts left without content, including nested ones", () => {
    const empty = `<adt-c-callout class="block"><div data-part="frame" class="border"><hr aria-hidden="true"></div></adt-c-callout>`
    expect(cleaned(`<section>${empty}<p data-id="t9">Kept</p></section>`)).toBe(`<section><p data-id="t9">Kept</p></section>`)
    expect(cleaned(`<section><adt-c-two-col>${empty}</adt-c-two-col></section>`)).toBe("<section></section>")
  })

  it("AC-9: keeps hosts that still hold text or images, and other empty elements", () => {
    const kept = `<section>${COMPONENT_HOST}<adt-c-figure><img src="a.png"></adt-c-figure><div class="spacer"></div></section>`
    expect(cleaned(kept)).toBe(kept)
  })

  it("AC-9: deleting the wrapper around a component's whole content also removes the component", () => {
    const source = `<div id="content" class="container"><section data-section-id="s1">${COMPONENT_HOST}<p data-id="t9">Kept</p></section></div>`
    const live = wrapperFrom(source)
    const result = removeElementFromSourceHtml(source, live, live.querySelector("[data-part]")!)
    expect(result?.html).toBe(`<div id="content" class="container"><section data-section-id="s1"><p data-id="t9">Kept</p></section></div>`)
    expect(result?.removedDataIds).toEqual(["t1", "t2"])
  })
})

describe("sanitizePreviewHtml", () => {
  it("keeps an expanded book component host with its attributes and descendants", () => {
    expect(sanitizePreviewHtml(COMPONENT_SECTION)).toBe(COMPONENT_SECTION)
  })

  it("keeps a nested component host", () => {
    const nested = `<section data-section-id="s1"><adt-c-two-col class="grid"><div data-part="left"><adt-c-callout data-adt-component="callout" class="block"><p data-id="t1">Hi</p></adt-c-callout></div></adt-c-two-col></section>`
    expect(sanitizePreviewHtml(nested)).toBe(nested)
  })

  it("still removes scripts, event handlers, contenteditable and unrelated custom elements", () => {
    const out = sanitizePreviewHtml(
      `<section data-section-id="s1"><adt-c-callout class="block" onclick="steal()" contenteditable="true"><p data-id="t1">Hi</p></adt-c-callout><x-evil class="block"><p data-id="t2">Kept child</p></x-evil><adt-c-Bad_Name><p data-id="t3">Other child</p></adt-c-Bad_Name><script>steal()</script></section>`
    )
    const doc = new DOMParser().parseFromString(out, "text/html")
    expect(doc.querySelector("adt-c-callout")?.getAttribute("class")).toBe("block")
    expect(doc.querySelector("adt-c-callout")?.hasAttribute("onclick")).toBe(false)
    expect(doc.querySelector("adt-c-callout")?.hasAttribute("contenteditable")).toBe(false)
    expect(doc.querySelector("x-evil")).toBeNull()
    expect(doc.querySelector("adt-c-bad_name")).toBeNull()
    expect(doc.querySelector("script")).toBeNull()
    expect(out).not.toContain("steal()")
    expect(Array.from(doc.querySelectorAll("[data-id]"), (el) => el.getAttribute("data-id"))).toEqual(["t1", "t2", "t3"])
  })

  it("does not accept a component tag name as a customized built-in element", () => {
    const out = sanitizePreviewHtml(`<div is="adt-c-callout" data-id="t1">Hi</div>`)
    expect(out).not.toContain("adt-c-callout")
    expect(out).toContain('data-id="t1"')
  })

  it("keeps the host through a text edit and removes it with its whole content", () => {
    const sanitized = sanitizePreviewHtml(COMPONENT_SECTION)
    const edited = reconstructHtmlWithEdit(sanitized, "t1", "Edited")
    expect(edited).toBe(COMPONENT_SECTION.replace(">Hi<", ">Edited<"))

    const source = `<div id="content" class="container"><section data-section-id="s1"><div class="intro"><p data-id="t0">Intro</p></div>${COMPONENT_HOST}</section></div>`
    const live = wrapperFrom(sanitizePreviewHtml(source))
    const frame = live.querySelector('[data-part="frame"]')
    if (!frame) throw new Error("no component frame in fixture")
    frame.setAttribute("data-id", "_el1")
    const removed = removeElementFromSourceHtml(source, live, frame)
    expect(removed?.removedDataIds).toEqual(["t1", "t2"])
    expect(removed?.html).not.toContain("adt-c-callout")
    expect(removed?.html).toContain('data-id="t0"')
  })
})

describe("serializeContentWrapper", () => {
  it("preserves a fixed-layout #content wrapper (no class) and re-adds the auto-fit script", () => {
    const html = serializeContentWrapper(wrapperFrom(FIXED_LAYOUT))
    // The outer container must survive — id, the reference width, and the
    // pixel dimensions are all required for correct scaling/positioning.
    expect(html).toContain('id="content"')
    expect(html).toContain('data-fl-reference-width="1440"')
    expect(html).toContain("width:1440px")
    expect(html).toContain('data-id="p000"')
    // The DOMPurify-stripped auto-fit <script> is restored inside the wrapper.
    expect(html).toContain('<script src="./assets/auto-fit.js"></script>')
    expect(html.match(/auto-fit\.js/g)?.length).toBe(1)
  })

  it("does not mutate the live wrapper when re-adding the script", () => {
    const wrapper = wrapperFrom(FIXED_LAYOUT)
    serializeContentWrapper(wrapper)
    // The script was appended to a detached clone, not the source node.
    expect(wrapper.querySelector('script[src*="auto-fit.js"]')).toBeNull()
  })

  it("does not duplicate the auto-fit script when one is already present", () => {
    const withScript = FIXED_LAYOUT.replace(
      "</div>",
      `<script src="./assets/auto-fit.js"></script></div>`
    )
    const html = serializeContentWrapper(wrapperFrom(withScript))
    expect(html.match(/auto-fit\.js/g)?.length).toBe(1)
  })

  it("preserves an images-only fixed-layout wrapper without adding a script", () => {
    const imagesOnly = `<div id="content" style="position:relative;width:800px;height:600px">
  <img data-id="im000" src="/x" style="position:absolute;top:0;left:0">
</div>`
    const html = serializeContentWrapper(wrapperFrom(imagesOnly))
    expect(html).toContain('id="content"')
    expect(html).toContain("width:800px")
    expect(html).not.toContain("auto-fit.js")
  })

  it("preserves a reflowable #content wrapper carrying a class (no script)", () => {
    const reflowable = `<div id="content" class="opacity-0"><section data-id="s1"><p data-id="p0">Hi</p></section></div>`
    const html = serializeContentWrapper(wrapperFrom(reflowable))
    expect(html).toContain('id="content"')
    expect(html).toContain('class="opacity-0"')
    expect(html).not.toContain("auto-fit.js")
  })

  it("drops a bare synthetic wrapper (only an id) and returns its inner content", () => {
    const bare = `<div id="content"><section data-id="s1"><p data-id="p0">Hi</p></section></div>`
    const html = serializeContentWrapper(wrapperFrom(bare))
    expect(html).not.toContain('id="content"')
    expect(html.trim()).toBe(`<section data-id="s1"><p data-id="p0">Hi</p></section>`)
  })
})

describe("reconstructHtmlWithEdit", () => {
  it("applies the edit and keeps the fixed-layout wrapper + auto-fit script", () => {
    const out = reconstructHtmlWithEdit(
      FIXED_LAYOUT,
      "p000",
      `<span style="font-size:30.24px">edited text</span>`
    )
    expect(out).not.toBeNull()
    expect(out).toContain('id="content"')
    expect(out).toContain('data-fl-reference-width="1440"')
    expect(out).toContain("edited text")
    expect(out).toContain('<script src="./assets/auto-fit.js"></script>')
  })

  it("returns the inner content for reflowable HTML without leaking the __root wrapper", () => {
    const out = reconstructHtmlWithEdit(
      `<section data-id="s1"><p data-id="p0">Hi</p></section>`,
      "p0",
      `Bye`
    )
    expect(out).not.toBeNull()
    expect(out).not.toContain("__root")
    expect(out).toContain("Bye")
    expect(out).toContain('data-id="s1"')
  })

  it("returns null when the data-id is not found", () => {
    expect(reconstructHtmlWithEdit(FIXED_LAYOUT, "missing", "x")).toBeNull()
  })
})

describe("usesViewportHeight", () => {
  it.each([
    `<section class="min-h-screen"></section>`,
    `<section class="md:h-screen"></section>`,
    `<section class="lg:max-h-dvh"></section>`,
    `<section class="min-h-[calc(100dvh-100px)]"></section>`,
    `<section class="min-h-[var(--page-height)]"></section>`,
    `<section style="min-height: 80svh"></section>`,
    `<img style="max-height: var(--page-height, 100vh)">`,
  ])("detects viewport-dependent layout in attributes", (html) => {
    expect(usesViewportHeight(html)).toBe(true)
  })

  it("ignores viewport utility names in visible prose", () => {
    expect(usesViewportHeight(`<p>Use min-h-screen to fill the viewport.</p>`)).toBe(false)
  })

  it("ignores fixed-height layout", () => {
    expect(usesViewportHeight(`<section class="min-h-[520px] h-96"></section>`)).toBe(false)
  })
})

describe("removeElementFromSourceHtml", () => {
  it("removes the matching source wrapper while preserving scripts and LaTeX", () => {
    const source = `<div id="content" class="container"><section>
  <div class="keep"><p data-id="keep">The area is $\\pi r^2$</p></div>
  <script>window.adtRegisterCustomActivity(section, { validate: () => true })</script>
  <div class="bg-orange-100"><span data-id="remove">Remove me</span></div>
</section></div>`
    const live = wrapperFrom(`<div id="content" class="container"><section>
  <div class="keep"><p data-id="keep">The area is <math><mi>π</mi></math></p></div>
  <div class="bg-orange-100" data-id="_el1"><span data-id="remove">Remove me</span></div>
</section></div>`)
    const target = live.querySelector('[data-id="_el1"]')
    if (!target) throw new Error("no transient target in fixture")

    const result = removeElementFromSourceHtml(source, live, target)

    expect(result).not.toBeNull()
    expect(result?.removedDataIds).toEqual(["remove"])
    expect(result?.html).not.toContain("Remove me")
    expect(result?.html).toContain("$\\pi r^2$")
    expect(result?.html).not.toContain("<math")
    expect(result?.html).toContain("window.adtRegisterCustomActivity")
  })

  it("refuses to remove when the live subtree cannot be matched to the source", () => {
    const source = `<div id="content" class="container"><div><span data-id="source">Source</span></div></div>`
    const live = wrapperFrom(`<div id="content" class="container"><div data-id="_el1"><span data-id="other">Other</span></div></div>`)
    const target = live.querySelector('[data-id="_el1"]')
    if (!target) throw new Error("no transient target in fixture")

    expect(removeElementFromSourceHtml(source, live, target)).toBeNull()
  })
})
