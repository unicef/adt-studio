/**
 * The reader's text-size pass (SPEC-0028).
 *
 * While a size above 100 % is chosen, every text element carries its own final
 * font size, written inline from the size the browser draws it at. Reading the
 * rendered size is what makes this work the same from disk and over HTTP, and
 * for a size written in any way (a class, a `clamp()`, an inline style).
 *
 * Inside `#content` a fit step keeps the page as wide as it is at 100 %, so
 * larger text makes a page longer and never wider.
 *
 * At 100 % nothing of this is on the page: `apply(100)` removes every
 * declaration, attribute, style element, observer and listener.
 */

export const TEXT_SIZES = [100, 125, 150, 175, 200] as const
export type TextSize = (typeof TEXT_SIZES)[number]

/** A stored value that is not one of the five sizes is read as 100. */
export function normalizeTextSize(value: unknown): TextSize {
  return (TEXT_SIZES as readonly unknown[]).includes(value) ? (value as TextSize) : 100
}

export const TEXT_SCALE_VAR = "--adt-text-scale"
export const TEXT_SIZE_ATTR = "data-text-size"
/** Marks a subtree the pass leaves alone: the glyphs of the control itself. */
export const TEXT_SCALE_SKIP_ATTR = "data-text-scale-skip"
const STYLE_ATTR = "data-adt-text-scale"

const TILT_PROPERTIES = ["transform", "rotate", "scale"] as const
const CAP_PX = 72
const NARROW_CAP_PX = 48
const NARROW_VIEWPORT_PX = 640
const RESIZE_SETTLE_MS = 150
/** The longest text without a space that is taken for a marker ("✱", "2.", "(a)", "10.") and not for a word. */
const MARKER_LENGTH = 4
/** A row item narrower than this many times its font size, and than half its width at 100 %, has been squeezed out. */
const SQUEEZED_EMS = 4

/** Not text: media, embedded content and elements that never draw anything. */
const SKIPPED_TAGS = new Set([
  "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "LINK", "META", "BR", "WBR",
  "IMG", "PICTURE", "SOURCE", "TRACK", "VIDEO", "AUDIO", "CANVAS", "IFRAME", "OBJECT", "EMBED",
])

/**
 * What the pass reads from the browser. Injected so the rules can be tested in
 * a DOM that does not lay out.
 */
export interface TextScaleMetrics {
  /** A reader of the element's computed style, by CSS property name. */
  style(el: Element): (property: string) => string
  viewportWidth(): number
  /** How far the page content reaches across, from the side the text starts at. */
  pageWidth(): number
  box(el: Element): { left: number; right: number; height: number }
  scrollHeight(el: Element): number
  clientHeight(el: Element): number
}

export function browserMetrics(doc: Document): TextScaleMetrics {
  const win = doc.defaultView as Window
  return {
    style: (el) => {
      const computed = win.getComputedStyle(el)
      return (property) => computed.getPropertyValue(property)
    },
    viewportWidth: () => win.innerWidth,
    // The page content, not the document: a tooltip or a panel of the reader
    // that sticks out for a moment must not count as a wider page.
    pageWidth: () => {
      const page = doc.querySelector("main") ?? doc.getElementById("content")
      if (!page) return doc.documentElement.scrollWidth
      const box = page.getBoundingClientRect()
      const rtl = win.getComputedStyle(page).direction === "rtl"
      const before = rtl ? win.innerWidth - (box.right + win.scrollX) : box.left + win.scrollX
      return before + page.scrollWidth
    },
    box: (el) => el.getBoundingClientRect(),
    scrollHeight: (el) => el.scrollHeight,
    clientHeight: (el) => el.clientHeight,
  }
}

export interface TextScale {
  /** Show the page at `size`. 100 removes everything the pass wrote. */
  apply(size: TextSize): void
  /** Measure the whole page again: new content after a page turn, or a new viewport. */
  refresh(): void
  /** The chosen size. */
  readonly size: TextSize
  /** The size this page is drawn at: lower than `size` only when the page did not fit. */
  readonly usedSize: TextSize
  /** What the fit step's measured corrections did on this page. */
  readonly corrections: { straightened: number; grown: number; ownLine: number; shrunk: number }
}

type Styled = HTMLElement | MathMLElement
interface Declaration { written: string; original: string; originalPriority: string }
type Ledger = Map<Styled, Map<string, Declaration>>

/** Write an inline `!important` declaration, remembering what was there. */
function write(ledger: Ledger, el: Styled, property: string, value: string): void {
  let declarations = ledger.get(el)
  if (!declarations) ledger.set(el, (declarations = new Map()))
  const current = el.style.getPropertyValue(property)
  const previous = declarations.get(property)
  // A value somebody else put there since our last write is the new original.
  const ours = previous !== undefined && current === previous.written
  const original = ours ? previous.original : current
  const originalPriority = ours ? previous.originalPriority : el.style.getPropertyPriority(property)
  el.style.setProperty(property, value, "important")
  declarations.set(property, { written: el.style.getPropertyValue(property), original, originalPriority })
}

/** Remove our declarations from an element and put back what it had. */
function erase(ledger: Ledger, el: Styled): void {
  const declarations = ledger.get(el)
  if (!declarations) return
  for (const [property, declaration] of declarations) {
    // Somebody else overwrote ours: that value is theirs to keep.
    if (el.style.getPropertyValue(property) !== declaration.written) continue
    if (declaration.original) el.style.setProperty(property, declaration.original, declaration.originalPriority)
    else el.style.removeProperty(property)
  }
  if (el.getAttribute("style") === "") el.removeAttribute("style")
  ledger.delete(el)
}

/**
 * Take one of our declarations off an element for a moment, putting back what
 * the element had. Returns the value to write again, or null when it is not ours.
 */
function lift(ledger: Ledger, el: Styled, property: string): string | null {
  const declarations = ledger.get(el)
  const declaration = declarations?.get(property)
  if (!declarations || !declaration || el.style.getPropertyValue(property) !== declaration.written) return null
  if (declaration.original) el.style.setProperty(property, declaration.original, declaration.originalPriority)
  else el.style.removeProperty(property)
  declarations.delete(property)
  return declaration.written
}

function isSkipped(el: Element): boolean {
  return SKIPPED_TAGS.has(el.tagName) || el.tagName.toLowerCase() === "svg" || el.hasAttribute(TEXT_SCALE_SKIP_ATTR)
}

/** `root` and the elements under it that the pass covers. */
function coveredElements(root: Element): Styled[] {
  if (!root.isConnected || root.closest(`svg, [${TEXT_SCALE_SKIP_ATTR}]`)) return []
  if (isSkipped(root)) return []
  const found: Styled[] = []
  const visit = (el: Element): void => {
    if ("style" in el) found.push(el as Styled)
    for (const child of Array.from(el.children)) if (!isSkipped(child)) visit(child)
  }
  visit(root)
  return found
}

const px = (value: string): number => Number.parseFloat(value)

/**
 * The properties that only slant or turn a box in the plane, from its computed
 * values. Empty when nothing does, and also when taking them off could show or
 * move something: a transform that moves the box, flattens it to nothing or
 * turns it out of the plane, or a scale of nothing.
 */
export function slantProperties(transform: string, rotate: string, scale: string): string[] {
  const set = (value: string): boolean => value !== "" && value !== "none"
  const found: string[] = []
  if (set(transform)) {
    const matrix = transform.match(/^matrix\(([^)]+)\)$/)
    if (!matrix) return []
    const [a, b, c, d, e, f] = matrix[1].split(",").map(Number)
    if (![a, b, c, d, e, f].every(Number.isFinite)) return []
    if (Math.abs(e) > 0.01 || Math.abs(f) > 0.01) return []
    if (Math.abs(a * d - b * c) < 1e-6) return []
    // A slant or a turn keeps the box's size: the area is unchanged and not mirrored, and the
    // box's first side keeps its length (a turn, with or without a slant along that side), or both
    // sides keep their place on the diagonal (a slant along one axis). Anything else also resizes
    // the box — `scale(0.5) rotate(10deg)` — and taking the transform off would undo that too.
    const near = (value: number, target: number): boolean => Math.abs(value - target) < 1e-3
    // A transform that neither slants nor turns (a plain scale) is not ours to take off.
    if (!near(b, 0) || !near(c, 0)) {
      if (!near(a * d - b * c, 1)) return []
      if (!near(a * a + b * b, 1) && !(near(a, 1) && near(d, 1))) return []
      found.push("transform")
    }
  }
  if (set(rotate)) {
    // One angle turns in the plane; an axis in front of it does not.
    if (!/^-?[\d.]+(e-?\d+)?(deg|grad|rad|turn)$/.test(rotate.trim())) return []
    found.push("rotate")
  }
  if (set(scale) && scale.trim().split(/\s+/).some((part) => !(Math.abs(Number.parseFloat(part)) > 0))) return []
  return found
}
const round = (value: number): number => Math.round(value * 1000) / 1000

export function createTextScale(
  doc: Document = document,
  metrics: TextScaleMetrics = browserMetrics(doc),
): TextScale {
  const root = doc.documentElement
  const win = doc.defaultView as Window

  let chosen: TextSize = 100
  let used: TextSize = 100
  let active = false

  /** Sizes and the fit step's unconditional writes. */
  const base: Ledger = new Map()
  /** The fit step's measured corrections; evaluated again at every size. */
  const corrected: Ledger = new Map()
  /** Boxes in `#content` that are tilted or scaled at 100 %. */
  const tilted = new Set<Styled>()
  /** Of those, the ones that are only slanted or turned in the plane, with the properties that do it. */
  const slanted = new Map<Styled, string[]>()
  /** Boxes in `#content` that hide their overflow and are tall enough at 100 %, with that height. */
  const hiders = new Map<Styled, number>()
  /** Items of a row in `#content` that hold text that can wrap, with their width and font size at 100 %. */
  const squeezable = new Map<Styled, { width: number; size: number }>()
  /** Items of a row in `#content` with nothing to wrap, with the shrinking rules they were left out of. */
  const keptWidth = new Map<Styled, { minWidth: boolean; shrink: boolean }>()
  /** The page's width at 100 %. */
  let widthAt100 = 0
  let viewportAtLastPass = 0
  /** The fonts a pass over the whole page has measured with. */
  const measuredFonts = new Map<string, number>()
  const done = { straightened: 0, grown: 0, ownLine: 0, shrunk: 0 }

  let fitStyle: HTMLStyleElement | null = null
  let stillStyle: HTMLStyleElement | null = null
  let observer: MutationObserver | null = null
  let pendingChanged = new Set<Element>()
  let frame = 0
  let resizeTimer: ReturnType<typeof setTimeout> | undefined
  let dispatching = false

  const setScale = (size: number): void => {
    root.style.setProperty(TEXT_SCALE_VAR, String(size / 100))
    root.setAttribute(TEXT_SIZE_ATTR, String(chosen))
  }

  /**
   * Run `work` with transitions off. An element that animates its font size
   * (`transition: all`) would otherwise report a size on the way to the one it
   * is going to, and the pass would measure that.
   */
  const settled = (work: () => void): void => {
    stillStyle = doc.createElement("style")
    stillStyle.setAttribute(STYLE_ATTR, "still")
    stillStyle.textContent = "*, *::before, *::after { transition: none !important; }"
    doc.head.append(stillStyle)
    try {
      work()
      // Let the final sizes take effect before transitions are back on.
      if (doc.body) metrics.style(doc.body)("font-size")
    } finally {
      stillStyle.remove()
      stillStyle = null
      // Our own writes are not changes to measure.
      observer?.takeRecords()
    }
  }

  const isWider = (): boolean => metrics.pageWidth() > Math.max(metrics.viewportWidth(), widthAt100) + 1

  const resetCorrections = (): void => {
    for (const el of Array.from(corrected.keys())) erase(corrected, el)
    done.straightened = 0
    done.grown = 0
    done.ownLine = 0
    done.shrunk = 0
  }

  /** The measured half of the fit step. Needs layout at the chosen size. */
  const fit = (): void => {
    resetCorrections()
    used = chosen
    setScale(chosen)
    // A row item left with almost no width gets a line of its own. An item that takes "the space
    // left" (a flex basis of 0) beside one that grows with its text is given none of the row.
    for (const [el, at100] of squeezable) {
      if (!el.isConnected || !el.parentElement) continue
      const box = metrics.box(el)
      const width = box.right - box.left
      if (width >= at100.width / 2 || width >= SQUEEZED_EMS * at100.size * (chosen / 100)) continue
      write(corrected, el, "flex-basis", "100%")
      write(corrected, el.parentElement as Styled, "flex-wrap", "wrap")
      done.ownLine += 1
    }
    // A box that hides its overflow and is now too short grows downward.
    for (const [el, height] of hiders) {
      if (!el.isConnected || metrics.scrollHeight(el) <= metrics.clientHeight(el) + 2) continue
      write(corrected, el, "height", "auto")
      write(corrected, el, "max-height", "none")
      write(corrected, el, "min-height", `${round(height)}px`)
      if (metrics.scrollHeight(el) > metrics.clientHeight(el) + 2) {
        write(corrected, el, "min-height", `${metrics.scrollHeight(el)}px`)
      }
      done.grown += 1
    }
    if (!isWider()) return
    const viewport = metrics.viewportWidth()
    // A row item that kept its width and now sticks out of the screen may shrink after all,
    // and with it the other such items of its row, so that they stay the same size. Only when
    // that is what makes the page fit: otherwise a marker would be squeezed for nothing.
    const rows = new Set<Element>()
    for (const el of keptWidth.keys()) {
      if (!el.isConnected || !el.parentElement) continue
      const box = metrics.box(el)
      if (box.left < -1 || box.right > viewport + 1) rows.add(el.parentElement)
    }
    if (rows.size > 0) {
      const tried: Array<[Styled, string]> = []
      for (const [el, kept] of keptWidth) {
        if (!el.isConnected || !el.parentElement || !rows.has(el.parentElement)) continue
        if (kept.minWidth) tried.push([el, "min-width"])
        if (kept.shrink) tried.push([el, "flex-shrink"])
      }
      for (const [el, property] of tried) write(corrected, el, property, property === "min-width" ? "0" : "1")
      if (!isWider()) {
        done.shrunk += rows.size
        return
      }
      for (const [el, property] of tried) {
        lift(corrected, el, property)
        if (corrected.get(el)?.size === 0) corrected.delete(el)
        if (el.getAttribute("style") === "") el.removeAttribute("style")
      }
    }
    // A tilted or scaled box that sticks out of the page is drawn straight.
    const straight = new Set<Styled>()
    for (const el of tilted) {
      if (!el.isConnected) continue
      const box = metrics.box(el)
      if (box.left >= -1 && box.right <= viewport + 1) continue
      for (const property of TILT_PROPERTIES) write(corrected, el, property, "none")
      straight.add(el)
      done.straightened += 1
    }
    // A slanted box can count as overflow while it stays on the page itself (a slanted
    // box around a counter-slanted one). The boxes that are only slanted or turned in
    // the plane, and draw something, lose that slant too, and stay that way only when
    // it is what makes the page fit. A transform that hides, moves or resizes a box is
    // not touched here: taking it off would show or move content.
    if (isWider()) {
      const tried: Array<[Styled, string[]]> = []
      for (const [el, properties] of slanted) {
        if (!el.isConnected || straight.has(el)) continue
        const box = metrics.box(el)
        if (box.right - box.left < 1 || box.height < 1) continue
        for (const property of properties) write(corrected, el, property, "none")
        tried.push([el, properties])
      }
      if (tried.length > 0 && !isWider()) done.straightened += tried.length
      else {
        for (const [el, properties] of tried) {
          for (const property of properties) lift(corrected, el, property)
          if (corrected.get(el)?.size === 0) corrected.delete(el)
          if (el.getAttribute("style") === "") el.removeAttribute("style")
        }
      }
    }
    // Last resort: the next smaller size on this page, until it fits.
    while (isWider() && used > 100) {
      used = (used - 25) as TextSize
      setScale(used)
    }
  }

  /**
   * Measure `roots` (or the whole page) at 100 % and write their sizes.
   * Everything happens in one task, so nothing is painted in between.
   */
  const pass = (roots: Element[] | null): void => {
    if (!doc.body) return
    const started = win.performance?.now() ?? 0
    const full = roots === null
    const elements = full
      ? coveredElements(doc.body)
      : Array.from(new Set(roots.flatMap(coveredElements)))

    settled(() => {
      // Back to 100 %: the variable at 1, the fit rules off, our own
      // declarations off the elements about to be measured.
      root.style.setProperty(TEXT_SCALE_VAR, "1")
      root.removeAttribute(TEXT_SIZE_ATTR)
      resetCorrections()
      if (full) {
        for (const el of Array.from(base.keys())) erase(base, el)
        tilted.clear()
        slanted.clear()
        hiders.clear()
        squeezable.clear()
        keptWidth.clear()
      } else {
        for (const el of elements) {
          erase(base, el)
          tilted.delete(el)
          slanted.delete(el)
          hiders.delete(el)
          squeezable.delete(el)
          keptWidth.delete(el)
        }
        for (const el of Array.from(base.keys())) if (!el.isConnected) base.delete(el)
      }

      // The line height we wrote on an element is a ratio, and a ratio is
      // inherited as a ratio: under it, a new element that inherits its line
      // height would measure `1.5 × its own size` where the page's `30px` gives
      // 30px. So the elements above the measured ones get their own line
      // height back while we read.
      const lifted: Array<[Styled, string]> = []
      if (!full) {
        const measured = new Set<Element>(elements)
        const seen = new Set<Element>()
        for (const el of roots) {
          for (let above = el.parentElement; above && !seen.has(above); above = above.parentElement) {
            seen.add(above)
            if (measured.has(above)) continue
            const ratio = lift(base, above as Styled, "line-height")
            if (ratio !== null) lifted.push([above as Styled, ratio])
          }
        }
      }

      // Read everything, then write: one layout.
      const content = doc.getElementById("content")
      const cap = metrics.viewportWidth() < NARROW_VIEWPORT_PX ? NARROW_CAP_PX : CAP_PX
      const reads = elements.map((el) => {
        const style = metrics.style(el)
        const inContent = !!content && content !== el && content.contains(el)
        const read = { el, size: px(style("font-size")), lineHeight: px(style("line-height")), fit: null as null | ReturnType<typeof readFit> }
        if (inContent) read.fit = readFit(el, style)
        return read
      })
      for (const [el, ratio] of lifted) write(base, el, "line-height", ratio)
      if (full) {
        widthAt100 = metrics.pageWidth()
        viewportAtLastPass = metrics.viewportWidth()
        // This pass measures with every font that has arrived: none of them is news later.
        for (const [font, faces] of loadedFonts()) measuredFonts.set(font, Math.max(faces, measuredFonts.get(font) ?? 0))
      }

      for (const { el, size, lineHeight, fit: box } of reads) {
        if (!(size > 0)) continue
        write(base, el, "font-size", `min(calc(${round(size)}px * var(${TEXT_SCALE_VAR})), ${round(Math.max(size, cap))}px)`)
        if (lineHeight > 0) write(base, el, "line-height", String(round(lineHeight / size)))
        if (box) writeFit(el, box)
      }

      fit()
    })
    // For the acceptance run (AC-23): how long the last pass over the page took.
    if (full) {
      try {
        win.performance.clearMeasures("adt-text-scale:page")
        win.performance.measure("adt-text-scale:page", { start: started, end: win.performance.now() })
      } catch {
        // No User Timing here; nothing depends on it.
      }
    }
  }

  /** What the fit step needs to know about an element of the page content. */
  const readFit = (el: Styled, style: (property: string) => string) => {
    const parentStyle = el.parentElement ? metrics.style(el.parentElement) : null
    const parentDisplay = parentStyle ? parentStyle("display") : ""
    const inRow = /flex/.test(parentDisplay) && !/^column/.test(parentStyle ? parentStyle("flex-direction") : "")
    const ownBox = inRow ? metrics.box(el) : null
    const overflowY = style("overflow-y")
    const hides = overflowY === "hidden" || overflowY === "clip"
    const position = style("position")
    return {
      item: /flex|grid/.test(parentDisplay),
      flexItem: /flex/.test(parentDisplay),
      display: style("display"),
      minWidth: style("min-width"),
      maxWidth: style("max-width"),
      whiteSpace: style("white-space"),
      // Text for screen readers only: clipped to nothing, and it must stay on one line.
      visuallyHidden: position === "absolute" && (style("clip") !== "auto" || style("clip-path") !== "none"),
      shrink: style("flex-shrink"),
      // Its width and font size at 100 %, to tell later whether the row left it any room.
      row: ownBox ? { width: ownBox.right - ownBox.left, size: px(style("font-size")) } : null,
      // Written downward, a box's width is the height of its lines: there is nothing to wrap into.
      vertical: /^(vertical|sideways)/.test(style("writing-mode")),
      margins: (px(style("margin-left")) || 0) + (px(style("margin-right")) || 0),
      tilted: [style("transform"), style("rotate"), style("scale")].some((value) => value !== "" && value !== "none"),
      slant: slantProperties(style("transform"), style("rotate"), style("scale")),
      // Only a box that holds its content at 100 % is one that may have to grow.
      height: hides && metrics.scrollHeight(el) <= metrics.clientHeight(el) + 2 ? metrics.box(el).height : null,
    }
  }

  /** The fit step's writes that do not depend on the chosen size. */
  const writeFit = (el: Styled, box: ReturnType<typeof readFit>): void => {
    const tag = el.tagName
    const type = (el as HTMLInputElement).type
    const field = (tag === "INPUT" && type !== "checkbox" && type !== "radio") || tag === "SELECT" || tag === "TEXTAREA"
    // A list marker, an option's number, a label written downward: a row item with nothing to wrap
    // keeps its width. Made shrinkable, it loses width in the same proportion as the long text
    // beside it, and its glyph is drawn over that text.
    const text = el.textContent?.trim() ?? ""
    const unwrappable = box.item && text !== "" && (box.vertical || (!/\s/.test(text) && Array.from(text).length <= MARKER_LENGTH))
    // A box may get narrower than its text …
    if (box.item && box.minWidth === "auto") {
      if (!unwrappable) write(base, el, "min-width", "0")
    }
    else if (box.minWidth.endsWith("px") && px(box.minWidth) > 0) write(base, el, "min-width", `min(${box.minWidth}, 100%)`)
    // … and never wider than its container.
    if (box.item || field || tag === "TABLE" || /^inline-(block|flex|grid)$/.test(box.display)) {
      const room = box.margins > 0 ? `calc(100% - ${round(box.margins)}px)` : "100%"
      write(base, el, "max-width", box.maxWidth === "none" || box.maxWidth === "" ? room : `min(${box.maxWidth}, ${room})`)
    }
    if (box.whiteSpace === "nowrap" && !box.visuallyHidden) write(base, el, "white-space", "normal")
    if (box.flexItem && box.shrink === "0" && text && !unwrappable) write(base, el, "flex-shrink", "1")
    if (unwrappable) {
      const kept = { minWidth: box.minWidth === "auto", shrink: box.flexItem && box.shrink === "0" }
      if (kept.minWidth || kept.shrink) keptWidth.set(el, kept)
    }
    if (box.tilted) tilted.add(el)
    if (box.slant.length > 0) slanted.set(el, box.slant)
    if (box.height !== null) hiders.set(el, box.height)
    if (box.row && box.row.size > 0 && text && !unwrappable) squeezable.set(el, box.row)
  }

  /** Sort what the observer saw into elements to measure now and elements to measure next frame. */
  const onMutations = (records: MutationRecord[]): void => {
    const added: Element[] = []
    let textChanged = false
    for (const record of records) {
      if (record.type === "attributes") {
        const el = record.target as Element
        // An attribute written again with the value it had is not a change.
        if (el.getAttribute(record.attributeName as string) === record.oldValue) continue
        if (record.attributeName === "style") {
          // A style change matters only when it replaced a declaration of ours.
          const declarations = base.get(el as Styled)
          if (declarations && Array.from(declarations).every(([property, d]) => (el as Styled).style.getPropertyValue(property) === d.written)) continue
        }
        pendingChanged.add(el)
        continue
      }
      for (const node of Array.from(record.addedNodes)) {
        if (node.nodeType === 1) added.push(node as Element)
        else if (node.nodeType === 3) textChanged = true
      }
      if (record.removedNodes.length > 0) textChanged = true
    }
    if (added.length > 0) pass(added)
    else if (textChanged) settled(fit)
    if (pendingChanged.size > 0 && !frame) {
      frame = win.requestAnimationFrame(() => {
        frame = 0
        const changed = Array.from(pendingChanged)
        pendingChanged = new Set()
        if (active) pass(changed)
      })
    }
  }

  const onResize = (): void => {
    if (dispatching) return
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => {
      // Sizes at 100 % follow the width (`clamp()` with a viewport term,
      // breakpoints); a phone's address bar sliding away only changes the height.
      if (active && metrics.viewportWidth() !== viewportAtLastPass) pass(null)
    }, RESIZE_SETTLE_MS)
  }

  /**
   * The fonts that have arrived: how many loaded faces there are of each family, weight, style
   * and range. Two faces can share all four and be different fonts, so they are counted.
   */
  const loadedFonts = (): Map<string, number> => {
    const faces = new Map<string, number>()
    doc.fonts?.forEach((face) => {
      if (face.status !== "loaded") return
      const key = `${face.family}|${face.weight}|${face.style}|${face.unicodeRange}`
      faces.set(key, (faces.get(key) ?? 0) + 1)
    })
    return faces
  }

  /**
   * A web font that arrives after the pass changes how wide the text is: what the
   * fit step measured with the fallback font no longer holds. The event alone is
   * not news: WebKit reports it after every layout, the pass's own included, and
   * takes a loaded font off its list for a moment and puts it back. Only a font no
   * pass has measured with starts one: more loaded faces of a kind than the most a
   * pass has seen. A face that comes back brings the count to what it was.
   */
  const onFontsLoaded = (): void => {
    if (!active) return
    for (const [font, faces] of loadedFonts()) {
      if (faces > (measuredFonts.get(font) ?? 0)) return pass(null)
    }
  }

  const start = (): void => {
    active = true
    fitStyle = doc.createElement("style")
    fitStyle.setAttribute(STYLE_ATTR, "fit")
    fitStyle.textContent =
      `html[${TEXT_SIZE_ATTR}] #content { overflow-wrap: anywhere; } ` +
      `html[${TEXT_SIZE_ATTR}] #content :where(fieldset, th, td) { min-width: 0; } ` +
      // The reader's own interface gets no fit step, only this: a long word
      // of a label may break instead of pushing a panel wider than the screen.
      `html[${TEXT_SIZE_ATTR}] :where(#interface-container, #nav-container) { overflow-wrap: anywhere; }`
    doc.head.append(fitStyle)
    pass(null)
    observer = new MutationObserver(onMutations)
    observer.observe(doc.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class", "style"],
      attributeOldValue: true,
    })
    win.addEventListener("resize", onResize)
    doc.fonts?.addEventListener("loadingdone", onFontsLoaded)
  }

  const stop = (): void => {
    active = false
    observer?.disconnect()
    observer = null
    win.removeEventListener("resize", onResize)
    doc.fonts?.removeEventListener("loadingdone", onFontsLoaded)
    clearTimeout(resizeTimer)
    if (frame) win.cancelAnimationFrame(frame)
    frame = 0
    pendingChanged = new Set()
    settled(() => {
      resetCorrections()
      for (const el of Array.from(base.keys())) erase(base, el)
      root.style.removeProperty(TEXT_SCALE_VAR)
      if (root.getAttribute("style") === "") root.removeAttribute("style")
      root.removeAttribute(TEXT_SIZE_ATTR)
      fitStyle?.remove()
      fitStyle = null
    })
    tilted.clear()
    slanted.clear()
    hiders.clear()
    squeezable.clear()
    keptWidth.clear()
    measuredFonts.clear()
    used = 100
  }

  /** The glossary popover, the audio badges and the comment pins measure again on `resize`. */
  const announce = (): void => {
    dispatching = true
    try {
      win.dispatchEvent(new Event("resize"))
    } finally {
      dispatching = false
    }
  }

  return {
    apply(size) {
      if (size === chosen && active === size > 100) return
      chosen = size
      if (size === 100) {
        if (active) stop()
      } else if (!active) {
        start()
      } else {
        // Between two sizes above 100 only the variable changes.
        settled(fit)
      }
      announce()
    },
    refresh() {
      if (active) pass(null)
    },
    get size() {
      return chosen
    },
    get usedSize() {
      return used
    },
    get corrections() {
      return { ...done }
    },
  }
}
