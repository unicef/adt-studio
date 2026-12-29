// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import {
  reconstructHtmlWithEdit,
  removeElementFromSourceHtml,
  serializeContentWrapper,
  usesViewportHeight,
} from "./iframe-html"
import { unsupportedFixedEdits } from "./fixed-layout-segments"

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

// #1206: a fixed-layout paragraph carries its styled runs twice — as the
// rendered children and as `data-segments` (one entry per run), from which EPUB
// packaging, read-aloud and ADT round-trip import rebuild the text. An inline
// edit of text and line breaks is mapped back onto the paragraph's own segment
// style maps; formatting no map describes is kept in the draft and reported.
describe("reconstructHtmlWithEdit on fixed-layout runs", () => {
  const attr = (v: unknown) => JSON.stringify(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;")
  const A = { color: "#c00", "font-size": "20px" }
  const B = { "font-size": "20px", "font-family": "Chokle" }
  const SEGMENTS = [{ text: "Hello ", style: A }, { text: "world", style: B }, { text: "!" }]
  // What the renderer writes: one span per styled run (font-family gets the
  // bundled fallback in the inline style only), bare text for an unstyled run.
  const SPAN_A = `<span style="color:#c00;font-size:20px">`
  const SPAN_B = `<span style="font-size:20px;font-family:Chokle,Merriweather,serif">`
  const RUNS = `${SPAN_A}Hello </span>${SPAN_B}world</span>!`
  const P1 = `<p data-id="pg001_p001" data-segments="${attr(SEGMENTS)}" data-adt-fit="1" style="position:absolute;top:60px;left:40px;line-height:20px;width:300px;height:24px">${RUNS}</p>`
  const P2 = `<p data-id="pg001_p002" data-segments="${attr([{ text: "Untouched", style: { "font-size": "18px" } }])}" style="position:absolute;top:140px;left:40px;line-height:24px"><span style="font-size:18px">Untouched</span></p>`
  const SOURCE = `<div id="content" data-section-id="pg001_sec001" data-fl-reference-width="600" style="position:relative;width:600px;height:800px">${P1}${P2}</div>`
  const paragraph = (html: string, id: string) =>
    new DOMParser().parseFromString(html, "text/html").querySelector(`[data-id="${id}"]`)!
  const segmentsOf = (html: string, id = "pg001_p001") => JSON.parse(paragraph(html, id).getAttribute("data-segments")!)
  const sourceP1 = paragraph(SOURCE, "pg001_p001")
  const edit = (edited: string, id = "pg001_p001", source = SOURCE) => reconstructHtmlWithEdit(source, id, edited)!

  const keepsPlacement = (out: string) => {
    for (const name of ["data-id", "data-adt-fit", "style"]) {
      expect(paragraph(out, "pg001_p001").getAttribute(name)).toBe(sourceP1.getAttribute(name))
    }
    expect(paragraph(out, "pg001_p002").outerHTML).toBe(paragraph(SOURCE, "pg001_p002").outerHTML)
    expect(out).toContain('data-fl-reference-width="600"')
  }

  it("carries edited run text into its own segment, keeping every original style map and the geometry", () => {
    const out = edit(RUNS.replace(">world<", ">there &amp; back<"))
    expect(segmentsOf(out)).toEqual([SEGMENTS[0], { text: "there & back", style: B }, SEGMENTS[2]])
    expect(paragraph(out, "pg001_p001").innerHTML).toBe(`${SPAN_A}Hello </span>${SPAN_B}there &amp; back</span>!`)
    expect(unsupportedFixedEdits(out, SOURCE)).toEqual([])
    keepsPlacement(out)
  })

  it("stores a line break (Shift+Enter) as a newline in its run's segment and as <br> in the HTML", () => {
    const out = edit(`${SPAN_A}Hello </span>${SPAN_B}wor<br>ld</span>!`)
    expect(segmentsOf(out)).toEqual([SEGMENTS[0], { text: "wor\nld", style: B }, SEGMENTS[2]])
    expect(paragraph(out, "pg001_p001").innerHTML).toBe(`${SPAN_A}Hello </span>${SPAN_B}wor<br>ld</span>!`)
    // A break typed outside any run belongs to the unstyled text around it.
    const trailing = edit(`${RUNS}<br>and more`)
    expect(segmentsOf(trailing)).toEqual([SEGMENTS[0], SEGMENTS[1], { text: "!\nand more" }])
    expect(unsupportedFixedEdits(trailing, SOURCE)).toEqual([])
    // WebKit opens the new line as a <div> holding a copy of the run (seen in a
    // real Shift+Enter); it is the same break, written back as <br> in that run.
    const webkit = edit(`${SPAN_A}Hello </span>${SPAN_B}wor</span><div>${SPAN_B}ld!</span></div>`)
    expect(segmentsOf(webkit)).toEqual([SEGMENTS[0], { text: "wor\nld!", style: B }])
    expect(paragraph(webkit, "pg001_p001").innerHTML).toBe(`${SPAN_A}Hello </span>${SPAN_B}wor<br>ld!</span>`)
    // Text after a closed <div> line renders on a line of its own, and is stored so.
    const after = edit(`${SPAN_A}Hello </span>${SPAN_B}wor</span><div>${SPAN_B}ld</span></div>!`)
    expect(segmentsOf(after)).toEqual([SEGMENTS[0], { text: "wor\nld\n", style: B }, { text: "!" }])
    // An empty line is a <div><br></div>; text after a closed line starts a new one.
    const blank = edit(`${RUNS}<div><br></div><div>end</div>`)
    expect(segmentsOf(blank)).toEqual([SEGMENTS[0], SEGMENTS[1], { text: "!\n\nend" }])
    for (const out of [webkit, after, blank]) {
      expect(unsupportedFixedEdits(out, SOURCE)).toEqual([])
      keepsPlacement(out)
    }
    // A <div> carrying anything but a known style, or any other pasted block,
    // is unsupported; it is kept in the draft even though parsing the draft
    // later splits the block out after the paragraph.
    for (const block of [`<div class="x">more</div>`, `<h2>more</h2>`, `<p>more</p>`, `<ul><li>more</li></ul>`, `${SPAN_B}<div style="color:#00c">more</div></span>`]) {
      const out = edit(`${RUNS}${block}`)
      expect(out).toContain("more")
      expect(unsupportedFixedEdits(out, SOURCE)).toEqual(["pg001_p001"])
    }
  })

  it("follows runs the author deleted or added, without inventing a style", () => {
    // Deleting the whole first run removes its segment.
    const deleted = edit(`${SPAN_B}world</span>!`)
    expect(segmentsOf(deleted)).toEqual([SEGMENTS[1], SEGMENTS[2]])
    // A pasted copy of an existing run is a new segment with that run's original style map.
    const added = edit(`${SPAN_A}Hello </span>${SPAN_B}big </span>${SPAN_B}world</span>!`)
    expect(segmentsOf(added)).toEqual([SEGMENTS[0], { text: "big ", style: B }, SEGMENTS[1], SEGMENTS[2]])
    // Text left outside every run is an unstyled segment, as it renders.
    const bare = edit(`Hello ${SPAN_B}world</span>!`)
    expect(segmentsOf(bare)).toEqual([{ text: "Hello " }, SEGMENTS[1], SEGMENTS[2]])
    // Deleting everything leaves no segments and no content.
    const empty = edit("")
    expect(segmentsOf(empty)).toEqual([])
    expect(paragraph(empty, "pg001_p001").innerHTML).toBe("")
    for (const out of [deleted, added, bare, empty]) {
      expect(unsupportedFixedEdits(out, SOURCE)).toEqual([])
      keepsPlacement(out)
    }
  })

  it("maps the browser's re-serialized and nested spans back to the original style maps", () => {
    // contentEditable rewrites inline styles (spacing, rgb colours) and nests
    // spans when runs are merged; the stored HTML is written back in the
    // renderer's own form.
    const out = edit(
      `<span style="color: rgb(204, 0, 0); font-size: 20px;">Hi </span>${SPAN_B}wo<span style="font-size: 20px;">rl</span>d<span>!</span></span>`,
    )
    expect(segmentsOf(out)).toEqual([{ text: "Hi ", style: A }, { text: "world!", style: B }])
    expect(paragraph(out, "pg001_p001").innerHTML).toBe(`${SPAN_A}Hi </span>${SPAN_B}world!</span>`)
    expect(unsupportedFixedEdits(out, SOURCE)).toEqual([])
    // Chromium carries a deleted run's colour into the text typed in its place
    // as <font color> inside the next run (seen in a real Backspace + type);
    // colour plus that run's size is still the deleted run's original map.
    const RED = { "font-size": "18px", color: "#c00000" }
    const PLAIN = { "font-size": "18px" }
    const warning = `<div id="content"><p data-id="pg001_p004" data-segments="${attr([{ text: "Warning: ", style: RED }, { text: "stay", style: PLAIN }])}" style="position:absolute;top:0"><span style="font-size:18px;color:#c00000">Warning: </span><span style="font-size:18px">stay</span></p></div>`
    const carried = reconstructHtmlWithEdit(warning, "pg001_p004", `<span style="font-size:18px"><font color="#c00000">Please&nbsp;</font>stay</span>`)!
    expect(segmentsOf(carried, "pg001_p004")).toEqual([{ text: "Please\u00a0", style: RED }, { text: "stay", style: PLAIN }])
    expect(paragraph(carried, "pg001_p004").innerHTML).toBe(`<span style="font-size:18px;color:#c00000">Please&nbsp;</span><span style="font-size:18px">stay</span>`)
    expect(unsupportedFixedEdits(carried, warning)).toEqual([])
    // WebKit wraps the same carried text in a caret-color span (seen in a real
    // Backspace + type); the caret colour is not text formatting.
    const webkitCarried = reconstructHtmlWithEdit(warning, "pg001_p004", `<span style="font-size:18px"><font color="#c00000"><span style="caret-color: rgb(192, 0, 0);">Please&nbsp;</span></font>stay</span>`)!
    expect(paragraph(webkitCarried, "pg001_p004").innerHTML).toBe(paragraph(carried, "pg001_p004").innerHTML)
    expect(segmentsOf(webkitCarried, "pg001_p004")).toEqual(segmentsOf(carried, "pg001_p004"))
  })

  it("keeps new or nested formatting in the draft, reports it, and never rewrites the segments from it", () => {
    for (const edited of [
      RUNS.replace(">world<", "><b>world</b><"), // bold added inside a run
      RUNS.replace("color:#c00;font-size:20px", "color:#00c;font-size:20px"), // a style no segment has
      RUNS.replace(SPAN_A, `<span class="note" style="color:#c00;font-size:20px">`), // extra markup on a run
      `${RUNS}<i>new</i>`, // a new formatted node
      RUNS.replace(">world<", '><font color="#00c">world</font><'), // a carried colour no segment has
      RUNS.replace(">world<", '><font size="5">world</font><'), // a font size the maps cannot describe
    ]) {
      const out = edit(edited)
      const p = paragraph(out, "pg001_p001")
      // The author's draft is retained exactly as typed…
      expect(p.innerHTML).toBe(new DOMParser().parseFromString(`<p>${edited}</p>`, "text/html").querySelector("p")!.innerHTML)
      // …its segments are not rewritten from formatting they cannot describe…
      expect(p.getAttribute("data-segments")).toBe(sourceP1.getAttribute("data-segments"))
      // …and the paragraph is reported, so the draft cannot be saved as it is.
      expect(unsupportedFixedEdits(out, SOURCE)).toEqual(["pg001_p001"])
      keepsPlacement(out)
    }
  })

  it("accepts the draft again once the author removes the unsupported formatting", () => {
    const flagged = edit(RUNS.replace(">world<", "><b>world</b><"))
    expect(unsupportedFixedEdits(flagged, SOURCE)).toEqual(["pg001_p001"])
    // The next edit starts from the retained draft; un-bolding maps onto the original segment maps.
    const fixed = edit(`${SPAN_A}Hello </span>${SPAN_B}world, again</span>!`, "pg001_p001", flagged)
    expect(segmentsOf(fixed)).toEqual([SEGMENTS[0], { text: "world, again", style: B }, SEGMENTS[2]])
    expect(unsupportedFixedEdits(fixed, SOURCE)).toEqual([])
  })

  it("leaves an unchanged paragraph byte-identical and reports nothing for untouched paragraphs", () => {
    const unchanged = edit(`<span style="color: rgb(204, 0, 0); font-size: 20px;">Hello </span>${SPAN_B}world</span>!`)
    expect(paragraph(unchanged, "pg001_p001").outerHTML).toBe(sourceP1.outerHTML)
    expect(unsupportedFixedEdits(SOURCE, SOURCE)).toEqual([])
    const single = edit(`<span style="font-size:18px">Edited now</span>`, "pg001_p002")
    expect(segmentsOf(single, "pg001_p002")).toEqual([{ text: "Edited now", style: { "font-size": "18px" } }])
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
