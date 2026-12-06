import { createHash } from "node:crypto"

import { DomUtils, parseDocument } from "htmlparser2"
import type { ContentFrame } from "@adt/types"

/**
 * A page's `#content` framing: the width, padding and background its wrapper
 * carries (SPEC-0032 D1). Studio's own renders store that wrapper with the
 * page; an imported page keeps it the same way, sanitized here.
 */

/** Classes Studio or the reader runtime add on their own. Keeping them would
 * either duplicate Studio's or freeze a page hidden. */
const TRANSIENT_CLASSES = new Set(["opacity-0", "opacity-100", "invisible", "visible", "hidden"])

/** A class that could break out of its attribute, or an arbitrary value that
 * loads a URL or shows text. */
function isKeepableClass(className: string): boolean {
  if (/[<>"'`=\s\\]/.test(className)) return false
  if (TRANSIENT_CLASSES.has(className)) return false
  // Tailwind arbitrary values: `bg-[url(...)]` fetches, `content-['…']` renders text.
  if (/\[/.test(className) && /url\(|^(?:[\w-]+:)*content-/i.test(className)) return false
  return true
}

function keepableStyle(style: string | undefined): string | undefined {
  const value = style?.trim()
  if (!value) return undefined
  if (/expression\s*\(|javascript:|url\s*\(|@import|[<>]/i.test(value)) return undefined
  return value
}

function keepableBackgroundColor(value: string | undefined): string | undefined {
  const color = value?.trim()
  if (!color) return undefined
  return /^(?:#[0-9a-f]{3,8}|[a-z]+|(?:rgb|rgba|hsl|hsla)\([\d\s.,%/]+\))$/i.test(color) ? color : undefined
}

/** Sanitize the attributes of a `#content` element into a framing. Returns
 * null when nothing worth keeping is left: a bare wrapper is scaffolding. */
export function contentFrameFromAttributes(attribs: Record<string, string | undefined>): ContentFrame | null {
  const classes = [...new Set((attribs.class ?? "").split(/\s+/).filter(Boolean).filter(isKeepableClass))]
  const style = keepableStyle(attribs.style)
  const backgroundColor = keepableBackgroundColor(attribs["data-background-color"])
  if (classes.length === 0 && !style && !backgroundColor) return null
  return {
    classes,
    ...(style ? { style } : {}),
    ...(backgroundColor ? { backgroundColor } : {}),
  }
}

/** The framing of a page's `#content` element, whatever element carries the
 * id. Null when the page has none, or nothing worth keeping. */
export function readContentFrame(html: string): ContentFrame | null {
  const contentRoot = DomUtils.findOne(
    (el) => el.type === "tag" && el.attribs?.id === "content",
    parseDocument(html).children,
    true,
  )
  return contentRoot ? contentFrameFromAttributes(contentRoot.attribs ?? {}) : null
}

/** A stable fingerprint of a framing, independent of class order. A page with
 * no framing has a fingerprint too, so removing a wrapper reads as an edit. */
export function contentFrameFingerprint(frame: ContentFrame | null): string {
  const canonical = frame
    ? {
        classes: [...frame.classes].sort(),
        style: frame.style ?? null,
        backgroundColor: frame.backgroundColor ?? null,
      }
    : null
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex")
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
}

/** The attributes a framing writes on a `#content` element, with a leading
 * space, or "" for none. `extraClasses` are Studio's own (e.g. `opacity-0`). */
export function contentFrameAttributes(frame: ContentFrame | null | undefined, extraClasses: string[] = []): string {
  const classes = [...(frame?.classes ?? []), ...extraClasses.filter((c) => !(frame?.classes ?? []).includes(c))]
  return [
    classes.length > 0 ? ` class="${escapeAttribute(classes.join(" "))}"` : "",
    frame?.style ? ` style="${escapeAttribute(frame.style)}"` : "",
    frame?.backgroundColor ? ` data-background-color="${escapeAttribute(frame.backgroundColor)}"` : "",
  ].join("")
}

/** Wrap a projected `<section>` in its page's framing, the shape Studio's own
 * renders store. Without a framing the section is returned unchanged. */
export function wrapInContentFrame(sectionHtml: string, frame: ContentFrame | null | undefined): string {
  if (!frame) return sectionHtml
  return `<div id="content"${contentFrameAttributes(frame)}>${sectionHtml}</div>`
}
