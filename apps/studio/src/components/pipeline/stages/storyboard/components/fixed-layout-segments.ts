// Fixed-layout paragraph segments and inline text edits (#1206).
//
// The fixed renderer (`renderSegmentsToHtml` in packages/pipeline
// fixed-layout-rendering.ts) writes each positioned text leaf as
// `<p data-id data-segments="[…]">`: one `<span style>` per styled segment and
// bare text per unstyled one. EPUB packaging, read-aloud word highlighting and
// ADT round-trip import rebuild the paragraph's text from `data-segments`, so an
// inline edit must keep the two in step or those consumers restore old text.
//
// Supported edits are text and line breaks. Each piece of edited text is mapped
// onto one of the paragraph's ORIGINAL segment style maps by comparing CSS
// declarations; a line break is a "\n" in segment text — the contract the reader
// runtime already renders as <br> (`applyPlainTextWithLineBreaks`). Formatting
// no original map describes (bold, a new colour, extra markup) cannot be stored
// in segments: it is left in the draft as typed and reported, never folded into
// a style map or silently dropped.

export interface FixedSegment {
  text: string
  style?: Record<string, string>
}

interface StyleCandidate {
  key: string
  style: Record<string, string>
  /** The inline style written for this map — the renderer's own bytes when known. */
  inline: string
}

interface MappedRuns {
  segments: FixedSegment[]
  inline: (string | null)[]
}

export function parseFixedSegments(attr: string | null): FixedSegment[] | null {
  if (attr === null) return null
  try {
    const parsed: unknown = JSON.parse(attr)
    if (!Array.isArray(parsed)) return null
    const out: FixedSegment[] = []
    for (const item of parsed) {
      if (!item || typeof item !== "object") return null
      const { text, style } = item as { text?: unknown; style?: unknown }
      if (typeof text !== "string") return null
      if (style !== undefined && (style === null || typeof style !== "object" || Array.isArray(style))) return null
      out.push(style === undefined ? { text } : { text, style: style as Record<string, string> })
    }
    return out
  } catch {
    return null
  }
}

const isStyled = (segment: FixedSegment) => !!segment.style && Object.keys(segment.style).length > 0

/**
 * The inline style the fixed renderer writes for a segment style map. Mirrors
 * `styleMapToInline` and its bundled-font fallback in packages/pipeline
 * fixed-layout-rendering.ts, which Studio cannot import (HTTP-only layer rule).
 */
export function segmentInlineStyle(style: Record<string, string>): string {
  return Object.entries(style)
    .map(([k, v]) => `${k}:${k === "font-family" ? withBundledFallback(v) : v}`)
    .join(";")
}

function withBundledFallback(fontFamily: string): string {
  if (/\bmerriweather\b/i.test(fontFamily)) return fontFamily
  const generics = /\b(serif|sans-serif|monospace|cursive|fantasy|system-ui)\b/i
  const m = fontFamily.match(generics)
  if (m) {
    const idx = fontFamily.toLowerCase().lastIndexOf(m[0].toLowerCase())
    // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS font family, not user-visible
    return fontFamily.slice(0, idx) + "Merriweather," + fontFamily.slice(idx)
  }
  // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS font family, not user-visible
  return fontFamily.replace(/\s*$/, "") + ",Merriweather,serif"
}

/**
 * CSS declarations of an inline style as the browser's CSSOM normalizes them.
 * `caret-color` is left out: WebKit adds it to text typed in a carried style,
 * and it colours only the editing caret, never the text.
 */
function declarations(doc: Document, styleText: string): Map<string, string> {
  const probe = doc.createElement("span")
  probe.setAttribute("style", styleText)
  const out = new Map<string, string>()
  const style = probe.style
  for (let i = 0; i < style.length; i++) {
    const name = style.item(i)
    if (name === "caret-color") continue
    const priority = style.getPropertyPriority(name)
    out.set(name, style.getPropertyValue(name).trim() + (priority ? ` !${priority}` : ""))
  }
  return out
}

const keyOf = (decls: Map<string, string>) =>
  [...decls.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}:${v}`).join(";")

/** Pair a renderer-shaped paragraph's runs with its own segments: run i ↔ segment i. */
function pairedRuns(paragraph: Element, segments: FixedSegment[]): { style: Record<string, string>; inline: string }[] {
  const nodes = Array.from(paragraph.childNodes)
  const out: { style: Record<string, string>; inline: string }[] = []
  let n = 0
  for (const segment of segments) {
    if (!isStyled(segment)) {
      if (segment.text === "") continue
      if (nodes[n]?.nodeType !== 3) return []
      n++
      continue
    }
    const node = nodes[n++]
    if (!node || node.nodeType !== 1) return []
    const el = node as Element
    if (el.tagName !== "SPAN" || el.attributes.length !== 1 || !el.hasAttribute("style")) return []
    out.push({ style: segment.style!, inline: el.getAttribute("style")! })
  }
  return n === nodes.length ? out : []
}

function candidatesFor(doc: Document, sources: { paragraph: Element | null; segments: FixedSegment[] }[]): Map<string, StyleCandidate> {
  const byKey = new Map<string, StyleCandidate>()
  const add = (style: Record<string, string>, inline: string) => {
    const key = keyOf(declarations(doc, inline))
    if (key && !byKey.has(key)) byKey.set(key, { key, style, inline })
  }
  // The renderer's exact bytes first, then the renderer form of every original map.
  for (const { paragraph, segments } of sources) {
    if (paragraph) for (const pair of pairedRuns(paragraph, segments)) add(pair.style, pair.inline)
  }
  for (const { segments } of sources) {
    for (const segment of segments) if (isStyled(segment)) add(segment.style!, segmentInlineStyle(segment.style!))
  }
  return byKey
}

/**
 * The declarations an inline wrapper the browser may produce adds: a
 * `<span style>`, or the `<font color face>` Chromium writes when it carries a
 * deleted run's style into newly typed text. Null for any other element.
 */
function ownDeclarations(el: Element): Map<string, string> | null {
  const doc = el.ownerDocument
  const names = Array.from(el.attributes).map((a) => a.name)
  const tag = el.tagName.toLowerCase()
  if (tag === "span" && names.every((n) => n === "style")) return declarations(doc, el.getAttribute("style") ?? "")
  if (tag !== "font" || !names.every((n) => n === "color" || n === "face")) return null
  const probe = doc.createElement("span")
  const color = el.getAttribute("color")
  const face = el.getAttribute("face")
  if (color !== null) probe.style.setProperty("color", color)
  if (face !== null) probe.style.setProperty("font-family", face)
  // A value the CSSOM rejects is formatting no style map can describe.
  if ((color !== null && !probe.style.getPropertyValue("color")) || (face !== null && !probe.style.getPropertyValue("font-family"))) return null
  return declarations(doc, probe.getAttribute("style") ?? "")
}

/**
 * Map a paragraph's (edited) content onto segments built from the original
 * style maps. Returns null when the content has formatting none of them describes.
 */
function mapRuns(paragraph: Element, candidates: Map<string, StyleCandidate>): MappedRuns | null {
  const doc = paragraph.ownerDocument
  const pieces: { owner: Node; candidate: StyleCandidate | null; text: string }[] = []
  // A line the browser opened as a <div> (WebKit does so for Shift+Enter) ends
  // the text before it; the break is written before the next text that follows.
  let breakPending = false
  const push = (owner: Node, candidate: StyleCandidate | null, text: string) => {
    if (breakPending && text !== "") {
      breakPending = false
      const prev = pieces[pieces.length - 1]
      if (prev) prev.text += "\n"
    }
    const last = pieces[pieces.length - 1]
    if (last && last.owner === owner && last.candidate === candidate) last.text += text
    else pieces.push({ owner, candidate, text })
  }
  const openLine = () => {
    const text = pieces.map((p) => p.text).join("")
    if (text !== "" && !text.endsWith("\n")) breakPending = true
  }
  const walk = (node: Node, owner: Node, decls: Map<string, string>, candidate: StyleCandidate | null): boolean => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        push(owner, candidate, child.textContent ?? "")
        continue
      }
      if (child.nodeType === 8) continue
      if (child.nodeType !== 1) return false
      const el = child as Element
      const tag = el.tagName.toLowerCase()
      if (tag === "br" && el.attributes.length === 0) {
        push(owner, candidate, "\n")
        continue
      }
      if (tag === "div") {
        if (Array.from(el.attributes).some((a) => a.name !== "style")) return false
        const merged = new Map([...decls, ...declarations(doc, el.getAttribute("style") ?? "")])
        const found = merged.size > 0 ? candidates.get(keyOf(merged)) : null
        if (found === undefined) return false
        // The line continues the run it was opened from.
        openLine()
        const last = pieces[pieces.length - 1]
        const lineOwner = last ? last.owner : owner
        if (!walk(el, lineOwner, merged, merged.size > 0 ? found : candidate)) return false
        openLine()
        continue
      }
      const own = ownDeclarations(el)
      if (own === null) return false
      const merged = new Map([...decls, ...own])
      let next: StyleCandidate | null = null
      if (merged.size > 0) {
        const found = candidates.get(keyOf(merged))
        if (!found) return false
        next = found
      }
      if (!walk(el, owner === paragraph ? el : owner, merged, next)) return false
    }
    return true
  }
  if (!walk(paragraph, paragraph, new Map(), null)) return null
  const kept = pieces.filter((p) => p.text !== "")
  return {
    segments: kept.map((p) => (p.candidate ? { text: p.text, style: p.candidate.style } : { text: p.text })),
    inline: kept.map((p) => p.candidate?.inline ?? null),
  }
}

const sameSegments = (a: FixedSegment[], b: FixedSegment[]) =>
  a.length === b.length &&
  a.every((s, i) => s.text === b[i].text && JSON.stringify(s.style ?? null) === JSON.stringify(b[i].style ?? null))

function writeRuns(paragraph: Element, mapped: MappedRuns): void {
  const doc = paragraph.ownerDocument
  const fragment = doc.createDocumentFragment()
  mapped.segments.forEach((segment, i) => {
    const inline = mapped.inline[i]
    let target: Node = fragment
    if (inline !== null) {
      const span = doc.createElement("span")
      span.setAttribute("style", inline)
      fragment.appendChild(span)
      target = span
    }
    segment.text.split("\n").forEach((line, j) => {
      if (j > 0) target.appendChild(doc.createElement("br"))
      if (line) target.appendChild(doc.createTextNode(line))
    })
  })
  paragraph.replaceChildren(fragment)
}

/**
 * After an edited innerHTML has been spliced into `paragraph`, bring its
 * `data-segments` in step. `source` is the paragraph as it was before the edit.
 * Supported edits are rewritten in the renderer's form with updated segments;
 * an unchanged paragraph keeps its source bytes; anything else is left exactly
 * as edited, with its segments untouched, for `unsupportedFixedEdits` to report.
 */
export function syncFixedParagraphEdit(paragraph: Element, source: Element): void {
  const stored = parseFixedSegments(paragraph.getAttribute("data-segments"))
  if (!stored) return
  const candidates = candidatesFor(paragraph.ownerDocument, [{ paragraph: source, segments: stored }])
  const mapped = mapRuns(paragraph, candidates)
  if (!mapped) return
  if (sameSegments(mapped.segments, stored)) {
    // Nothing the segments record changed (e.g. the browser re-serialized a
    // style): keep the source bytes if the source itself was consistent.
    const sourceMapped = mapRuns(source, candidates)
    if (sourceMapped && sameSegments(sourceMapped.segments, stored)) {
      paragraph.replaceChildren(...Array.from(source.childNodes).map((n) => n.cloneNode(true)))
      return
    }
  } else {
    paragraph.setAttribute("data-segments", JSON.stringify(mapped.segments))
  }
  writeRuns(paragraph, mapped)
}

/**
 * Data-ids of fixed-layout paragraphs changed in `draftHtml` (relative to
 * `baseHtml`) whose content does not match their `data-segments`: saving them
 * would store stale segment text or formatting the segments cannot carry.
 */
export function unsupportedFixedEdits(draftHtml: string, baseHtml: string): string[] {
  const parser = new DOMParser()
  const draft = parser.parseFromString(`<div>${draftHtml}</div>`, "text/html")
  const base = parser.parseFromString(`<div>${baseHtml}</div>`, "text/html")
  const baseById = new Map<string, Element>()
  for (const el of Array.from(base.querySelectorAll("[data-id][data-segments]"))) {
    const id = el.getAttribute("data-id")!
    if (!baseById.has(id)) baseById.set(id, el)
  }
  const flagged: string[] = []
  for (const el of Array.from(draft.querySelectorAll("[data-id][data-segments]"))) {
    const id = el.getAttribute("data-id")!
    const original = baseById.get(id) ?? null
    if (original && original.outerHTML === el.outerHTML) continue
    const stored = parseFixedSegments(el.getAttribute("data-segments"))
    const originalSegments = original ? parseFixedSegments(original.getAttribute("data-segments")) ?? [] : []
    const mapped = stored
      ? mapRuns(el, candidatesFor(draft, [
          { paragraph: original, segments: originalSegments },
          { paragraph: null, segments: stored },
        ]))
      : null
    if (!stored || !mapped || !sameSegments(mapped.segments, stored)) flagged.push(id)
  }
  // A block (a pasted <div class>, <h2>, <p>, a list…) cannot live inside a
  // <p>: parsing the draft splits it out after the paragraph, and the
  // paragraph's own </p> leaves an empty <p></p> behind it. Such a paragraph
  // compares clean above, so it is caught by that trace instead.
  const baseSplits = splitBlocksAfter(base)
  for (const [id, count] of splitBlocksAfter(draft)) {
    if (count > (baseSplits.get(id) ?? 0) && !flagged.includes(id)) flagged.push(id)
  }
  return flagged
}

/** Per fixed paragraph id, the empty attribute-less <p> elements that follow it before the next one. */
function splitBlocksAfter(doc: Document): Map<string, number> {
  const out = new Map<string, number>()
  for (const empty of Array.from(doc.querySelectorAll("p"))) {
    if (empty.attributes.length > 0 || empty.childNodes.length > 0) continue
    for (let prev = empty.previousElementSibling; prev; prev = prev.previousElementSibling) {
      if (prev.matches("[data-id][data-segments]")) {
        const id = prev.getAttribute("data-id")!
        out.set(id, (out.get(id) ?? 0) + 1)
        break
      }
    }
  }
  return out
}

interface RenderedSections {
  sections: { sectionIndex: number; html: string }[]
}

/** `unsupportedFixedEdits` across a rendering draft, against the saved rendering. */
export function unsupportedFixedRenderingEdits(draft: RenderedSections | null, base: RenderedSections | null | undefined): string[] {
  if (!draft) return []
  return draft.sections.flatMap((section) => {
    const saved = base?.sections.find((s) => s.sectionIndex === section.sectionIndex)
    return saved && saved.html === section.html ? [] : unsupportedFixedEdits(section.html, saved?.html ?? "")
  })
}
