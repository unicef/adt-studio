// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { slantProperties,
  createTextScale,
  normalizeTextSize,
  TEXT_SCALE_VAR,
  TEXT_SIZE_ATTR,
  type TextScale,
  type TextScaleMetrics,
} from "./text-scale"

/**
 * The test DOM does not lay out, so the pass gets each element's rendered
 * values from this stand-in for the browser. Font sizes behave as a browser's
 * would: an element carrying the pass's declaration is drawn at that
 * declaration's value for the current scale, any other at its own size.
 */
type Box = { left: number; right: number; height: number }

interface Fake {
  metrics: TextScaleMetrics
  /** Computed values per element; `font-size` here is the size at 100 %. */
  css(el: Element, values: Record<string, string>): void
  viewport: number
  /** The page's width, as a function of the scale it is drawn at. */
  pageWidth: (scale: number) => number
  /** A box, or a box as a function of the scale it is drawn at. */
  boxes: Map<Element, Box | ((scale: number) => Box)>
  /** `[scrollHeight, clientHeight]` as a function of the scale. */
  heights: Map<Element, (scale: number) => [number, number]>
}

const DEFAULTS: Record<string, string> = {
  "font-size": "16px", "line-height": "normal", display: "block", "min-width": "auto",
  "max-width": "none", "white-space": "normal", position: "static", clip: "auto",
  "clip-path": "none", "flex-shrink": "1", "margin-left": "0px", "margin-right": "0px",
  "overflow-y": "visible", transform: "none", rotate: "none", scale: "none",
  "writing-mode": "horizontal-tb", "flex-direction": "row",
}

function fake(): Fake {
  const table = new Map<Element, Record<string, string>>()
  const scale = () => Number(document.documentElement.style.getPropertyValue(TEXT_SCALE_VAR) || "1")
  const state: Fake = {
    viewport: 1366,
    pageWidth: () => 1366,
    boxes: new Map(),
    heights: new Map(),
    css: (el, values) => table.set(el, { ...table.get(el), ...values }),
    metrics: {
      style: (el) => (property) => {
        const own = table.get(el)?.[property] ?? DEFAULTS[property] ?? ""
        const inline = (el as HTMLElement).style.getPropertyValue(property)
        if (!inline) return own
        if (property !== "font-size") return inline
        const written = inline.match(/^min\(calc\(([\d.]+)px \* var\(--adt-text-scale\)\), ([\d.]+)px\)$/)
        return written ? `${Math.min(Number(written[1]) * scale(), Number(written[2]))}px` : inline
      },
      viewportWidth: () => state.viewport,
      pageWidth: () => state.pageWidth(scale()),
      box: (el) => {
        const box = state.boxes.get(el)
        return typeof box === "function" ? box(scale()) : box ?? { left: 0, right: 100, height: 20 }
      },
      scrollHeight: (el) => state.heights.get(el)?.(scale())[0] ?? 20,
      clientHeight: (el) => state.heights.get(el)?.(scale())[1] ?? 20,
    },
  }
  return state
}

const $ = (selector: string) => document.querySelector(selector) as HTMLElement
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

let scale: TextScale | null = null
function start(html: string, setup: (f: Fake) => void = () => {}): { f: Fake; scale: TextScale } {
  document.body.innerHTML = html
  const f = fake()
  setup(f)
  scale = createTextScale(document, f.metrics)
  return { f, scale }
}

afterEach(() => {
  scale?.apply(100)
  scale = null
  document.body.innerHTML = ""
  document.body.removeAttribute("style")
  vi.restoreAllMocks()
})

describe("the pass", () => {
  it("AC-1: writes each element's scaled size, limited by the cap", () => {
    const { scale } = start(
      `<p id="p">text</p><h1 id="big">title</h1><h1 id="huge">cover</h1>
       <svg id="svg"><text id="in-svg">label</text></svg><img id="img"><video id="video"></video>
       <span data-text-scale-skip><b id="glyph">A</b></span>`,
      (f) => {
        f.css($("#big"), { "font-size": "40px" })
        f.css($("#huge"), { "font-size": "90px" })
      },
    )
    const written = vi.spyOn(CSSStyleDeclaration.prototype, "setProperty")
    scale.apply(200)

    expect($("#p").style.getPropertyValue("font-size")).toBe("min(calc(16px * var(--adt-text-scale)), 72px)")
    // Every write on an element is !important, so no rule of the page wins over it.
    // (Asked of the calls: the test DOM drops the priority of a value that holds a variable.)
    const elementStyles = new Set(Array.from(document.body.querySelectorAll<HTMLElement>("*"), (el) => el.style).concat(document.body.style))
    const onElements = written.mock.calls.filter((_, call) => elementStyles.has(written.mock.contexts[call] as CSSStyleDeclaration))
    expect(onElements.length).toBeGreaterThan(0)
    expect(onElements.every(([, , priority]) => priority === "important")).toBe(true)
    // 40 px at 200 % would be 80 px: held at the cap.
    expect($("#big").style.getPropertyValue("font-size")).toBe("min(calc(40px * var(--adt-text-scale)), 72px)")
    // Already above the cap: it keeps its size.
    expect($("#huge").style.getPropertyValue("font-size")).toBe("min(calc(90px * var(--adt-text-scale)), 90px)")
    for (const id of ["svg", "in-svg", "img", "video", "glyph"]) {
      expect(document.getElementById(id)?.getAttribute("style"), id).toBeNull()
    }
    expect(document.body.style.getPropertyValue("font-size")).not.toBe("")
    // The root font size is never changed.
    expect(document.documentElement.style.getPropertyValue("font-size")).toBe("")
  })

  it("AC-1: the cap is 48 px on a viewport under 640 px", () => {
    const { scale } = start(`<h1 id="big">title</h1>`, (f) => {
      f.viewport = 390
      f.css($("#big"), { "font-size": "40px" })
    })
    scale.apply(200)
    expect($("#big").style.getPropertyValue("font-size")).toBe("min(calc(40px * var(--adt-text-scale)), 48px)")
  })

  it("AC-2: keeps the line height in proportion", () => {
    const { scale } = start(`<p id="set">a</p><p id="normal">b</p>`, (f) => {
      f.css($("#set"), { "font-size": "20px", "line-height": "31px" })
    })
    scale.apply(150)
    expect($("#set").style.getPropertyValue("line-height")).toBe("1.55")
    expect($("#normal").style.getPropertyValue("line-height")).toBe("")
  })

  it("AC-3: a child of a capped heading reaches its own size", () => {
    const { f, scale } = start(`<h1 id="h">Title <small id="half">sub</small><em id="same">x</em></h1>`, (f) => {
      f.viewport = 390
      f.css($("#h"), { "font-size": "40px" })
      // Sized at 50 % of its parent, and one that inherits: what the browser reports at 100 %.
      f.css($("#half"), { "font-size": "20px" })
      f.css($("#same"), { "font-size": "40px" })
    })
    scale.apply(200)
    const drawn = (id: string) => f.metrics.style($(id))("font-size")
    expect(drawn("#h")).toBe("48px")
    expect(drawn("#half")).toBe("40px")
    expect(drawn("#same")).toBe("48px")
  })

  it("AC-4: 100 % undoes the pass and restores inline sizes", () => {
    const { scale } = start(
      `<div id="content"><p id="own" style="font-size: 18px; color: red;">a</p><p id="plain">b</p>
       <div id="row"><span id="item">c and d</span></div></div>`,
      (f) => {
        f.css($("#own"), { "font-size": "18px" })
        f.css($("#row"), { display: "flex" })
      },
    )
    const before = document.documentElement.outerHTML
    scale.apply(200)
    expect($("#own").style.getPropertyValue("font-size")).toContain("18px * var(")
    expect($("#item").style.getPropertyValue("min-width")).toBe("0")
    expect(document.querySelectorAll("style[data-adt-text-scale]")).toHaveLength(1)

    scale.apply(100)
    expect(document.documentElement.outerHTML).toBe(before)
    expect($("#own").style.getPropertyValue("font-size")).toBe("18px")
    expect($("#plain").hasAttribute("style")).toBe(false)
  })

  it("AC-4: running the pass twice gives the same result as running it once", () => {
    const { scale } = start(`<div id="content"><p id="p" style="font-size: 18px">a</p></div>`, (f) => {
      f.css($("#p"), { "font-size": "18px" })
    })
    scale.apply(175)
    const once = document.documentElement.outerHTML
    scale.refresh()
    expect(document.documentElement.outerHTML).toBe(once)
    scale.apply(100)
    expect($("#p").style.getPropertyValue("font-size")).toBe("18px")
  })

  it("AC-5: a change between sizes writes only the variable", () => {
    const { scale } = start(`<div id="content"><p id="p">a</p></div>`)
    scale.apply(125)
    const body = document.body.innerHTML
    scale.apply(175)
    expect(document.body.innerHTML).toBe(body)
    expect(document.documentElement.getAttribute(TEXT_SIZE_ATTR)).toBe("175")
    expect(document.documentElement.style.getPropertyValue(TEXT_SCALE_VAR)).toBe("1.75")
  })

  it("AC-6: new, changed and resized elements are measured at 100 %", async () => {
    const { f, scale } = start(`<div id="content"><p id="p">a</p></div>`)
    scale.apply(200)

    // Added later: activity feedback, an opened panel.
    const added = document.createElement("div")
    added.innerHTML = `<span id="late">feedback</span>`
    f.css(added, { "font-size": "20px" })
    $("#content").append(added)
    f.css($("#late"), { "font-size": "20px" })
    await tick()
    expect($("#late").style.getPropertyValue("font-size")).toBe("min(calc(20px * var(--adt-text-scale)), 72px)")

    // A class that changes the size: measured at the new 100 % size, once per frame.
    f.css($("#p"), { "font-size": "24px" })
    $("#p").className = "text-2xl"
    await tick()
    await frame()
    expect($("#p").style.getPropertyValue("font-size")).toBe("min(calc(24px * var(--adt-text-scale)), 72px)")

    // A script that sets its own inline size replaces ours; the new one is the 100 % size.
    f.css($("#p"), { "font-size": "30px" })
    $("#p").style.fontSize = "30px"
    await tick()
    await frame()
    expect($("#p").style.getPropertyValue("font-size")).toBe("min(calc(30px * var(--adt-text-scale)), 72px)")
    scale.apply(100)
    expect($("#p").style.getPropertyValue("font-size")).toBe("30px")
  })

  it("AC-6: an element added later inherits an absolute line height as it does at 100 %", async () => {
    const { f, scale } = start(
      `<div id="content"><div id="parent" style="line-height: 30px"><span id="first">a</span></div></div>`,
      (f) => {
        f.css($("#parent"), { "font-size": "20px" })
        f.css($("#first"), { "font-size": "10px", "line-height": "30px" })
      },
    )
    // A browser: a child inherits a line height in px as that length, and a
    // unitless one as that ratio of its own size.
    const style = f.metrics.style
    f.metrics.style = (el) => (property) => {
      if (el.id !== "late" || property !== "line-height") return style(el)(property)
      const inherited = $("#parent").style.getPropertyValue("line-height")
      return inherited.endsWith("px") ? inherited : `${Number(inherited) * 10}px`
    }
    scale.apply(200)
    expect($("#parent").style.getPropertyValue("line-height")).toBe("1.5")
    expect($("#first").style.getPropertyValue("line-height")).toBe("3")

    const late = document.createElement("span")
    late.id = "late"
    f.css(late, { "font-size": "10px" })
    $("#parent").append(late)
    await tick()
    // The same as the child that was there from the start, not 1.5.
    expect(late.style.getPropertyValue("line-height")).toBe("3")
    expect($("#parent").style.getPropertyValue("line-height")).toBe("1.5")
    expect($("#parent").style.getPropertyPriority("line-height")).toBe("important")

    scale.apply(100)
    expect($("#parent").getAttribute("style")).toBe("line-height: 30px;")
    expect(late.hasAttribute("style")).toBe(false)
  })

  it("AC-6: a narrower viewport is measured again, with its own cap", async () => {
    vi.useFakeTimers()
    try {
      const { f, scale } = start(`<h1 id="h">a</h1>`, (f) => f.css($("#h"), { "font-size": "40px" }))
      scale.apply(200)
      f.viewport = 390
      f.css($("#h"), { "font-size": "30px" })
      window.dispatchEvent(new Event("resize"))
      vi.advanceTimersByTime(200)
      expect($("#h").style.getPropertyValue("font-size")).toBe("min(calc(30px * var(--adt-text-scale)), 48px)")
    } finally {
      vi.useRealTimers()
    }
  })

  it("AC-6: the page is measured again when a web font has loaded, and only then", () => {
    // WebKit reports `loadingdone` after every layout, so the event alone is not news.
    const faces: Array<{ family: string; weight: string; style: string; status: string }> = [
      { family: "Body", weight: "400", style: "normal", status: "loading" },
    ]
    const fonts = Object.assign(new EventTarget(), { forEach: (visit: (face: (typeof faces)[number]) => void) => faces.forEach(visit) })
    Object.defineProperty(document, "fonts", { value: fonts, configurable: true })
    try {
      // With the fallback font the page is wider than at 100 % above 175 %; with its own font it fits.
      let loaded = false
      let reads = 0
      const { scale } = start(`<div id="content"><p>a</p></div>`, (f) => {
        f.pageWidth = (s) => {
          reads += 1
          return !loaded && s > 1.75 ? 1500 : 1366
        }
      })
      scale.apply(200)
      expect(scale.usedSize).toBe(175)

      // The event without a newly loaded font starts nothing.
      reads = 0
      fonts.dispatchEvent(new Event("loadingdone"))
      expect(reads).toBe(0)

      loaded = true
      faces[0].status = "loaded"
      fonts.dispatchEvent(new Event("loadingdone"))
      expect(scale.usedSize).toBe(200)

      // The same font reported again starts nothing: the pass would otherwise never end.
      reads = 0
      fonts.dispatchEvent(new Event("loadingdone"))
      expect(reads).toBe(0)

      // Nothing listens once the page is back at 100 %.
      scale.apply(100)
      faces.push({ family: "Body", weight: "700", style: "normal", status: "loaded" })
      fonts.dispatchEvent(new Event("loadingdone"))
      expect(reads).toBe(0)
      expect(document.documentElement.hasAttribute(TEXT_SIZE_ATTR)).toBe(false)
    } finally {
      delete (document as unknown as { fonts?: unknown }).fonts
    }
  })

  it("AC-6: a second font face with the descriptors of a measured one is a new font", () => {
    // Two faces can share family, weight, style and range and still be different fonts.
    const faces = [{ family: "Body", weight: "400", style: "normal", status: "loaded" }]
    const fonts = Object.assign(new EventTarget(), { forEach: (visit: (face: (typeof faces)[number]) => void) => faces.forEach(visit) })
    Object.defineProperty(document, "fonts", { value: fonts, configurable: true })
    try {
      let reads = 0
      const { scale } = start(`<div id="content"><p>a</p></div>`, (f) => {
        f.pageWidth = () => {
          reads += 1
          return 1366
        }
      })
      scale.apply(200)

      reads = 0
      faces.push({ family: "Body", weight: "400", style: "normal", status: "loaded" })
      fonts.dispatchEvent(new Event("loadingdone"))
      expect(reads).toBeGreaterThan(0)

      // Both reported again: nothing new.
      reads = 0
      fonts.dispatchEvent(new Event("loadingdone"))
      expect(reads).toBe(0)

      // WebKit takes one off its list for a moment and puts it back: not an arrival.
      const [taken] = faces.splice(1, 1)
      fonts.dispatchEvent(new Event("loadingdone"))
      faces.push(taken)
      fonts.dispatchEvent(new Event("loadingdone"))
      expect(reads).toBe(0)
    } finally {
      delete (document as unknown as { fonts?: unknown }).fonts
    }
  })

  it("AC-6: a font already measured by another pass of the whole page starts none when it is reported", () => {
    const faces = [{ family: "Body", weight: "400", style: "normal", status: "loading" }]
    const fonts = Object.assign(new EventTarget(), { forEach: (visit: (face: (typeof faces)[number]) => void) => faces.forEach(visit) })
    Object.defineProperty(document, "fonts", { value: fonts, configurable: true })
    try {
      let reads = 0
      const { scale } = start(`<div id="content"><p>a</p></div>`, (f) => {
        f.pageWidth = () => {
          reads += 1
          return 1366
        }
      })
      scale.apply(200)

      // The font arrives, and a page turn measures the page with it before the browser reports it.
      faces[0].status = "loaded"
      scale.refresh()
      reads = 0
      fonts.dispatchEvent(new Event("loadingdone"))
      expect(reads).toBe(0)

      // WebKit takes a loaded font off its list for a moment and puts it back: neither is an arrival.
      faces[0].status = "loading"
      fonts.dispatchEvent(new Event("loadingdone"))
      faces[0].status = "loaded"
      fonts.dispatchEvent(new Event("loadingdone"))
      expect(reads).toBe(0)

      // The same after a narrower viewport was measured.
      faces.push({ family: "Body", weight: "700", style: "normal", status: "loaded" })
      scale.refresh()
      reads = 0
      fonts.dispatchEvent(new Event("loadingdone"))
      expect(reads).toBe(0)
    } finally {
      delete (document as unknown as { fonts?: unknown }).fonts
    }
  })

  it("AC-6: the pass's own writes do not start another pass", async () => {
    const { f, scale } = start(`<div id="content"><p id="p">a</p></div>`)
    const read = vi.spyOn(f.metrics, "style")
    scale.apply(200)
    const reads = read.mock.calls.length
    await tick()
    await frame()
    await tick()
    expect(read.mock.calls.length).toBe(reads)
  })

  it("AC-7: a change of size dispatches one resize, which does not start another pass", () => {
    vi.useFakeTimers()
    try {
      const { f, scale } = start(`<p>a</p>`)
      const heard = vi.fn()
      window.addEventListener("resize", heard)
      scale.apply(150)
      expect(heard).toHaveBeenCalledTimes(1)
      const read = vi.spyOn(f.metrics, "style")
      scale.apply(200)
      expect(heard).toHaveBeenCalledTimes(2)
      const reads = read.mock.calls.length
      vi.advanceTimersByTime(500)
      expect(read.mock.calls.length).toBe(reads)
      window.removeEventListener("resize", heard)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("the fit step", () => {
  it("AC-8: lets content boxes shrink to their container", () => {
    const { scale } = start(
      `<div id="content">
         <div id="row"><span id="item">some text</span><span id="fixed">some text</span><span id="pinned">label</span><span id="empty"></span></div>
         <input id="field"><input id="check" type="checkbox"><select id="select"></select><table id="table"></table>
         <span id="chip">chip</span><p id="oneline">one line</p><span id="sr">for screen readers</span>
         <div id="wide">w</div>
       </div>
       <div id="outside-row"><span id="outside">dock</span></div>`,
      (f) => {
        f.css($("#row"), { display: "flex" })
        f.css($("#outside-row"), { display: "flex" })
        f.css($("#fixed"), { "min-width": "320px", "max-width": "600px", "margin-left": "8px", "margin-right": "8px" })
        f.css($("#pinned"), { "flex-shrink": "0" })
        f.css($("#empty"), { "flex-shrink": "0" })
        f.css($("#chip"), { display: "inline-block" })
        f.css($("#oneline"), { "white-space": "nowrap" })
        f.css($("#sr"), { "white-space": "nowrap", position: "absolute", clip: "rect(0px, 0px, 0px, 0px)" })
        f.css($("#wide"), { "min-width": "500px" })
        f.css($("#outside"), { "white-space": "nowrap", "flex-shrink": "0" })
      },
    )
    scale.apply(150)
    const written = (id: string, property: string) => $(id).style.getPropertyValue(property)

    expect(written("#item", "min-width")).toBe("0")
    expect(written("#item", "max-width")).toBe("100%")
    expect(written("#fixed", "min-width")).toBe("min(320px, 100%)")
    expect(written("#fixed", "max-width")).toBe("min(600px, calc(100% - 16px))")
    expect(written("#wide", "min-width")).toBe("min(500px, 100%)")
    expect(written("#pinned", "flex-shrink")).toBe("1")
    expect(written("#empty", "flex-shrink")).toBe("")
    for (const id of ["#field", "#select", "#table", "#chip"]) expect(written(id, "max-width"), id).toBe("100%")
    expect(written("#check", "max-width")).toBe("")
    expect(written("#oneline", "white-space")).toBe("normal")
    expect(written("#sr", "white-space")).toBe("")
    // The reader's own interface is fitted by hand.
    for (const property of ["min-width", "max-width", "white-space", "flex-shrink"]) {
      expect(written("#outside", property), property).toBe("")
    }
    expect(written("#outside", "font-size")).not.toBe("")
  })

  it("AC-8: leaves a row item with nothing to wrap at its own width", () => {
    // A list marker, an option's number or a label written downward has no width to give. Made
    // shrinkable, it loses width in the same proportion as the long text beside it and its glyph is
    // drawn over that text.
    const { scale } = start(
      `<div id="content">
         <div id="row"><span id="marker">✱</span><span id="number"><b>2.</b></span><span id="pinned">10.a)</span><span id="word">internacionalización</span><span id="down">plural</span><span id="text">a long sentence</span></div>
       </div>`,
      (f) => {
        f.css($("#row"), { display: "flex" })
        f.css($("#number"), { "flex-shrink": "0" })
        f.css($("#pinned"), { "flex-shrink": "0" })
        f.css($("#down"), { "writing-mode": "vertical-rl", "flex-shrink": "0" })
      },
    )
    scale.apply(200)
    const written = (id: string, property: string) => $(id).style.getPropertyValue(property)

    for (const id of ["#marker", "#number", "#down"]) {
      expect(written(id, "min-width"), id).toBe("")
      expect(written(id, "flex-shrink"), id).toBe("")
      expect(written(id, "max-width"), id).toBe("100%")
    }
    // Longer than a marker, or with a place to wrap: it may shrink as before.
    expect(written("#pinned", "flex-shrink")).toBe("1")
    for (const id of ["#pinned", "#word", "#text"]) expect(written(id, "min-width"), id).toBe("0")
  })

  it("AC-26: gives a row item squeezed to nothing a line of its own", () => {
    // An instruction that takes "the space left" beside a box that grows: the box takes the whole
    // row and the instruction is left one letter wide.
    const wide = (px: number) => ({ left: 0, right: px, height: 20 })
    const { scale } = start(
      `<div id="content">
         <div id="row"><p id="squeezed">Complete the boxes with words</p><div id="box">a box of words</div></div>
         <div id="row2"><p id="narrower">Complete the boxes with words</p><p id="small">a narrow column</p></div>
         <div id="stack"><p id="stacked">Complete the boxes with words</p></div>
       </div>`,
      (f) => {
        for (const id of ["#row", "#row2", "#stack"]) f.css($(id), { display: "flex" })
        f.css($("#stack"), { "flex-direction": "column" })
        f.boxes.set($("#squeezed"), (s) => wide(s >= 1.75 ? 0 : 144))
        // Less room than at 100 %, yet enough to read in.
        f.boxes.set($("#narrower"), (s) => wide(s > 1 ? 150 : 400))
        // As narrow as at 100 %: the page made it so.
        f.boxes.set($("#small"), () => wide(60))
        f.boxes.set($("#stacked"), (s) => wide(s > 1 ? 0 : 144))
      },
    )
    const written = (id: string, property: string) => $(id).style.getPropertyValue(property)

    scale.apply(150)
    expect(written("#squeezed", "flex-basis")).toBe("")
    expect(written("#row", "flex-wrap")).toBe("")

    scale.apply(200)
    expect(written("#squeezed", "flex-basis")).toBe("100%")
    expect(written("#row", "flex-wrap")).toBe("wrap")
    for (const id of ["#narrower", "#small", "#stacked", "#box"]) expect(written(id, "flex-basis"), id).toBe("")
    for (const id of ["#row2", "#stack"]) expect(written(id, "flex-wrap"), id).toBe("")
    expect(scale.corrections.ownLine).toBe(1)

    // The correction belongs to the size that needed it.
    scale.apply(125)
    expect(written("#squeezed", "flex-basis")).toBe("")
    expect(written("#row", "flex-wrap")).toBe("")
    expect(scale.corrections.ownLine).toBe(0)
  })

  it("AC-27: lets the kept-width items of a row shrink when one sticks out of the screen", () => {
    // Two one-glyph buttons at the end of a row: at their own width the second ends past the screen,
    // and the page would be shown a size smaller for a few pixels.
    const { f, scale } = start(
      `<div id="content">
         <div id="row"><p id="text">a long sentence</p><span id="controls"><button id="up">↑</button><button id="down">↓</button></span></div>
         <div id="list"><span id="marker">2.</span><p id="item">another long sentence</p></div>
       </div>`,
      (f) => {
        f.viewport = 390
        for (const id of ["#row", "#controls", "#list"]) f.css($(id), { display: "flex" })
        f.css($("#down"), { "flex-shrink": "0" })
        f.boxes.set($("#up"), { left: 288, right: 337, height: 40 })
        f.boxes.set($("#down"), (s) => ({ left: 345, right: s >= 2 ? 394 : 380, height: 40 }))
        f.boxes.set($("#marker"), { left: 16, right: 40, height: 20 })
        // Wider only at 200 %, and only while the last button keeps its width.
        f.pageWidth = (s) => (s >= 2 && $("#down").style.getPropertyValue("min-width") !== "0" ? 394 : 390)
      },
    )
    const written = (id: string, property: string) => $(id).style.getPropertyValue(property)

    // It fits: the items keep their width (AC-8).
    scale.apply(175)
    for (const id of ["#up", "#down", "#marker"]) expect(written(id, "min-width"), id).toBe("")
    expect(scale.corrections.shrunk).toBe(0)

    scale.apply(200)
    // The one that sticks out, and the other kept-width item of its row.
    for (const id of ["#up", "#down"]) expect(written(id, "min-width"), id).toBe("0")
    expect(written("#down", "flex-shrink")).toBe("1")
    expect(written("#up", "flex-shrink")).toBe("")
    // A marker in a row where nothing sticks out is not touched.
    expect(written("#marker", "min-width")).toBe("")
    expect(scale.usedSize).toBe(200)
    expect(scale.corrections.shrunk).toBe(1)

    // The correction belongs to the size that needed it.
    scale.apply(175)
    for (const id of ["#up", "#down"]) expect(written(id, "min-width"), id).toBe("")
    expect(written("#down", "flex-shrink")).toBe("")
    expect(scale.corrections.shrunk).toBe(0)

    // A page that is wider for another reason: shrinking does not make it fit, so nothing shrinks,
    // whether an item sticks out or not.
    f.pageWidth = (s) => (s > 1 ? 420 : 390)
    scale.apply(200)
    for (const id of ["#up", "#down", "#marker"]) expect(written(id, "min-width"), id).toBe("")
    expect(written("#down", "flex-shrink")).toBe("")
    expect(scale.usedSize).toBe(100)
    expect(scale.corrections.shrunk).toBe(0)
  })

  it("AC-9: straightens a tilted box that sticks out, and leaves one that fits", () => {
    const { scale } = start(
      `<div id="content"><div id="out">a</div><div id="in">b</div></div>`,
      (f) => {
        f.css($("#out"), { rotate: "-3deg" })
        f.css($("#in"), { transform: "matrix(1, 0, 0, 1, 0, 0)" })
        f.boxes.set($("#out"), { left: 10, right: 1400, height: 50 })
        f.boxes.set($("#in"), { left: 10, right: 300, height: 50 })
        // Wider only while the tilted box is tilted.
        f.pageWidth = (s) => (s > 1 && $("#out").style.getPropertyValue("transform") !== "none" ? 1400 : 1366)
      },
    )
    const written = vi.spyOn(CSSStyleDeclaration.prototype, "setProperty")
    scale.apply(200)
    // The test DOM does not know `rotate` and `scale` as properties, so look at what was asked for.
    const asked = written.mock.calls.filter((_, call) => written.mock.contexts[call] === $("#out").style)
    expect(asked.filter(([, value]) => value === "none").map(([property]) => property)).toEqual(["transform", "rotate", "scale"])
    expect($("#out").style.getPropertyValue("transform")).toBe("none")
    expect($("#in").style.getPropertyValue("transform")).toBe("")
    expect(scale.usedSize).toBe(200)
    expect(scale.corrections).toEqual({ straightened: 1, grown: 0, ownLine: 0, shrunk: 0 })
    scale.apply(100)
    expect($("#out").hasAttribute("style")).toBe(false)
  })

  it("AC-9: straightens a tilted box inside the page when that alone keeps the chosen size", () => {
    const { scale } = start(`<div id="content"><div id="slanted">a</div></div>`, (f) => {
      f.viewport = 320
      f.css($("#slanted"), { transform: "matrix(1, 0, -0.2, 1, 0, 0)" })
      // The box itself stays on the screen; the browser still counts the page as wider while it is slanted.
      f.boxes.set($("#slanted"), { left: 0, right: 320, height: 50 })
      f.pageWidth = (s) => (s > 1 && $("#slanted").style.getPropertyValue("transform") !== "none" ? 326 : 320)
    })
    scale.apply(125)
    expect($("#slanted").style.getPropertyValue("transform")).toBe("none")
    expect(scale.usedSize).toBe(125)
    expect(scale.corrections).toEqual({ straightened: 1, grown: 0, ownLine: 0, shrunk: 0 })
    scale.apply(100)
    expect($("#slanted").hasAttribute("style")).toBe(false)
  })

  it("AC-9: a tilted box inside the page keeps its tilt when straightening it does not make the page fit", () => {
    const { scale } = start(`<div id="content"><div id="slanted">a</div></div>`, (f) => {
      f.viewport = 320
      f.css($("#slanted"), { transform: "matrix(1, 0, -0.2, 1, 0, 0)" })
      f.boxes.set($("#slanted"), { left: 0, right: 320, height: 50 })
      f.pageWidth = (s) => (s > 1 ? 360 : 320)
    })
    scale.apply(125)
    expect($("#slanted").style.getPropertyValue("transform")).toBe("")
    expect(scale.usedSize).toBe(100)
    expect(scale.corrections).toEqual({ straightened: 0, grown: 0, ownLine: 0, shrunk: 0 })
  })

  it("AC-9: straightening inside the page leaves boxes alone whose transform hides, moves or resizes them", () => {
    const { scale } = start(
      `<div id="content"><div id="slanted">a</div><div id="hidden">b</div><div id="collapsed">c</div>
       <div id="moved">d</div><div id="flipped">e</div><div id="small">f</div><div id="turned">g</div>
       <div id="shrunk">h</div><div id="stretched">i</div></div>`,
      (f) => {
        f.viewport = 320
        f.css($("#slanted"), { transform: "matrix(1, 0, -0.2, 1, 0, 0)", scale: "0.9" })
        // Hidden by a scale of nothing, in either spelling.
        f.css($("#hidden"), { scale: "0" })
        f.boxes.set($("#hidden"), { left: 100, right: 100, height: 0 })
        f.css($("#collapsed"), { transform: "matrix(0, 0, 0, 0, 0, 0)" })
        f.boxes.set($("#collapsed"), { left: 100, right: 100, height: 0 })
        // Slanted, and also moved into its place.
        f.css($("#moved"), { transform: "matrix(1, 0, -0.2, 1, -40, 0)" })
        // Turned out of the plane.
        f.css($("#flipped"), { transform: "matrix3d(0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1)" })
        f.css($("#small"), { transform: "matrix(0.5, 0, 0, 0.5, 0, 0)" })
        f.css($("#turned"), { rotate: "x 90deg" })
        // Turned and also resized, `scale(0.5) rotate(10deg)`: taking the transform off would double the box.
        f.css($("#shrunk"), { transform: "matrix(0.492404, 0.0868241, -0.0868241, 0.492404, 0, 0)" })
        // `scale(2, 0.5) rotate(10deg)`: the same area, another shape.
        f.css($("#stretched"), { transform: "matrix(1.96962, 0.0868241, -0.347296, 0.492404, 0, 0)" })
        // Wider only while the slanted box is slanted.
        f.pageWidth = (s) => (s > 1 && $("#slanted").style.getPropertyValue("transform") !== "none" ? 326 : 320)
      },
    )
    const written = vi.spyOn(CSSStyleDeclaration.prototype, "setProperty")
    scale.apply(125)

    const askedOf = (id: string) =>
      written.mock.calls
        .filter(([, value], call) => value === "none" && written.mock.contexts[call] === $(id).style)
        .map(([property]) => property)
    // Only the property that slants the box: its own scale stays.
    expect(askedOf("#slanted")).toEqual(["transform"])
    for (const id of ["#hidden", "#collapsed", "#moved", "#flipped", "#small", "#turned", "#shrunk", "#stretched"]) {
      expect(askedOf(id), id).toEqual([])
    }
    expect(scale.usedSize).toBe(125)
    expect(scale.corrections).toEqual({ straightened: 1, grown: 0, ownLine: 0, shrunk: 0 })
  })

  it("AC-9: only a transform that slants or turns without resizing counts as a slant", () => {
    const slant = (transform: string) => slantProperties(transform, "none", "none")
    // rotate(10deg), rotate(-3deg), skewX(-11.3deg), skewY(5deg), rotate(10deg) skewX(10deg)
    expect(slant("matrix(0.984808, 0.173648, -0.173648, 0.984808, 0, 0)")).toEqual(["transform"])
    expect(slant("matrix(0.99863, -0.052336, 0.052336, 0.99863, 0, 0)")).toEqual(["transform"])
    expect(slant("matrix(1, 0, -0.2, 1, 0, 0)")).toEqual(["transform"])
    expect(slant("matrix(1, 0.0874887, 0, 1, 0, 0)")).toEqual(["transform"])
    expect(slant("matrix(0.984808, 0.173648, 0, 1.01543, 0, 0)")).toEqual(["transform"])
    // scale(0.5) rotate(10deg), scale(1.2) rotate(-3deg), scale(2, 0.5) rotate(10deg),
    // rotate(10deg) scaleX(-1), skew(10deg, 10deg)
    expect(slant("matrix(0.492404, 0.0868241, -0.0868241, 0.492404, 0, 0)")).toEqual([])
    expect(slant("matrix(1.19836, -0.0628032, 0.0628032, 1.19836, 0, 0)")).toEqual([])
    expect(slant("matrix(1.96962, 0.0868241, -0.347296, 0.492404, 0, 0)")).toEqual([])
    expect(slant("matrix(-0.984808, -0.173648, -0.173648, 0.984808, 0, 0)")).toEqual([])
    expect(slant("matrix(1, 0.176327, 0.176327, 1, 0, 0)")).toEqual([])
  })

  it("AC-9: a box turned in the plane with `rotate` is straightened inside the page by that property alone", () => {
    const { scale } = start(`<div id="content"><div id="turned">a</div></div>`, (f) => {
      f.viewport = 320
      f.css($("#turned"), { rotate: "-3deg", transform: "matrix(0.5, 0, 0, 0.5, 0, 0)" })
      f.pageWidth = (s) => (s > 1 ? 326 : 320)
    })
    const written = vi.spyOn(CSSStyleDeclaration.prototype, "setProperty")
    // The page stays wider, so the trial is taken back; what it tried is the point here.
    scale.apply(125)
    const tried = written.mock.calls
      .filter(([, value], call) => value === "none" && written.mock.contexts[call] === $("#turned").style)
      .map(([property]) => property)
    expect(tried).toEqual(["rotate"])
    expect(scale.corrections).toEqual({ straightened: 0, grown: 0, ownLine: 0, shrunk: 0 })
  })

  it("AC-9: a box that hides its overflow and is too short grows downward", () => {
    const { scale } = start(`<div id="content"><div id="card">a</div><div id="roomy">b</div></div>`, (f) => {
      for (const id of ["#card", "#roomy"]) f.css($(id), { "overflow-y": "hidden" })
      f.boxes.set($("#card"), { left: 0, right: 100, height: 120 })
      // Holds its text at 100 %; too short from 150 % on, until its height is automatic.
      f.heights.set($("#card"), (s) => ($("#card").style.getPropertyValue("height") === "auto" ? [200, 200] : [s >= 1.5 ? 200 : 120, 120]))
      f.heights.set($("#roomy"), () => [80, 120])
    })
    scale.apply(125)
    expect($("#card").style.getPropertyValue("height")).toBe("")
    scale.apply(200)
    expect($("#card").style.getPropertyValue("height")).toBe("auto")
    expect($("#card").style.getPropertyValue("max-height")).toBe("none")
    expect($("#card").style.getPropertyValue("min-height")).toBe("120px")
    expect($("#roomy").style.getPropertyValue("height")).toBe("")
    // Back at a size where it fits, the correction is gone.
    scale.apply(125)
    expect($("#card").style.getPropertyValue("height")).toBe("")
  })

  it("AC-9: a page still wider than at 100 % is shown at the next smaller size that fits", () => {
    const { scale } = start(`<div id="content"><p>a</p></div>`, (f) => {
      f.pageWidth = (s) => (s > 1.5 ? 1500 : 1366)
    })
    scale.apply(200)
    expect(scale.usedSize).toBe(150)
    expect(scale.size).toBe(200)
    expect(document.documentElement.style.getPropertyValue(TEXT_SCALE_VAR)).toBe("1.5")
    expect(document.documentElement.getAttribute(TEXT_SIZE_ATTR)).toBe("200")
  })

  it("AC-9: a page already wider than the viewport is compared with its own width at 100 %", () => {
    const { scale } = start(`<div id="content"><p>a</p></div>`, (f) => {
      f.viewport = 390
      f.pageWidth = () => 520
    })
    scale.apply(200)
    expect(scale.usedSize).toBe(200)
  })
})

describe("the setting on the page", () => {
  it("AC-10: the size is an attribute and a variable on <html>, gone at 100", () => {
    const { scale } = start(`<p>a</p>`)
    scale.apply(125)
    expect(document.documentElement.getAttribute(TEXT_SIZE_ATTR)).toBe("125")
    expect(document.documentElement.style.getPropertyValue(TEXT_SCALE_VAR)).toBe("1.25")
    scale.apply(100)
    expect(document.documentElement.hasAttribute(TEXT_SIZE_ATTR)).toBe(false)
    expect(document.documentElement.hasAttribute("style")).toBe(false)
  })

  it("AC-12: a value that is not one of the five sizes is read as 100", () => {
    for (const value of [110, 0, 250, "150", null, undefined, Number.NaN]) expect(normalizeTextSize(value)).toBe(100)
    for (const value of [100, 125, 150, 175, 200]) expect(normalizeTextSize(value)).toBe(value)
  })
})
