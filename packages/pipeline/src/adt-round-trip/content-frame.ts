import { createHash } from "node:crypto"

import { DomUtils, parseDocument } from "htmlparser2"
import type { ContentFrame } from "@adt/types"

import { escapeAttr } from "../html-escape.js"

/**
 * A page's `#content` framing: the width, padding and background its wrapper
 * carries (SPEC-0032 D1). Studio's own renders store that wrapper with the
 * page; an imported page keeps it the same way, sanitized here.
 *
 * The rules are stricter than the section's (`removeExecutableImportedMarkup`):
 * framing is layout only, so anything that loads a URL, shows text or hides
 * the page is dropped.
 */

/** Classes Studio or the reader runtime add on their own. Keeping them would
 * either duplicate Studio's or freeze a page hidden. */
const TRANSIENT_CLASSES = new Set(["opacity-0", "opacity-100", "invisible", "visible", "hidden"])

/** A class that could break out of its attribute, or an arbitrary value that
 * loads a URL or shows text (`bg-[url(…)]`, `content-['…']`,
 * `before:[content:attr(x)]`). */
function isKeepableClass(className: string): boolean {
  if (/[<>"'`=\s\\]/.test(className)) return false
  if (TRANSIENT_CLASSES.has(className)) return false
  if (/\[/.test(className) && /url\(|image|content/i.test(className)) return false
  if (/(?:^|:)content-/i.test(className)) return false
  return true
}

/** Layout properties a framing may set inline. */
const STYLE_PROPERTIES = /^(?:(?:min-|max-)?(?:width|height)|margin(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?|padding(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?|background-color|border-radius|box-sizing|text-align|gap)$/i
/** Functions a value may use: none of them loads anything. */
const STYLE_FUNCTIONS = new Set(["rgb", "rgba", "hsl", "hsla", "calc", "min", "max", "clamp", "var"])

function keepableDeclaration(declaration: string): string | null {
  const separator = declaration.indexOf(":")
  if (separator < 0) return null
  const property = declaration.slice(0, separator).trim().toLowerCase()
  const value = declaration.slice(separator + 1).trim()
  if (!STYLE_PROPERTIES.test(property) || !value) return null
  // Escapes can spell `url(`; quotes and these characters never belong in layout values.
  if (/[\\"'<>@;{}]|\/\*/.test(value)) return null
  for (const match of value.matchAll(/([a-z-]+)\s*\(/gi)) {
    if (!STYLE_FUNCTIONS.has(match[1].toLowerCase())) return null
  }
  return `${property}: ${value}`
}

function keepableStyle(style: string | undefined): string | undefined {
  const kept = (style ?? "").split(";").map(keepableDeclaration).filter((value): value is string => value !== null)
  return kept.length > 0 ? kept.join("; ") : undefined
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

/** Sanitize a framing from anywhere outside Studio, e.g. a manifest record an
 * outside editor could have changed. */
export function sanitizeContentFrame(frame: ContentFrame | null | undefined): ContentFrame | null {
  if (!frame) return null
  return contentFrameFromAttributes({
    class: frame.classes.join(" "),
    style: frame.style,
    "data-background-color": frame.backgroundColor,
  })
}

/** The framing of a page's `#content` element, whatever element carries the
 * id. Null when the page has none or nothing worth keeping, and when the id
 * isn't on a wrapper around a `<section>` (on the section itself, or inside
 * it): wrapping the section in it would apply the framing twice. */
export function readContentFrame(html: string): ContentFrame | null {
  const contentRoot = DomUtils.findOne(
    (el) => el.type === "tag" && el.attribs?.id === "content",
    parseDocument(html).children,
    true,
  )
  if (!contentRoot || contentRoot.name === "section") return null
  const wrapsSection = DomUtils.findOne(
    (el) => el.type === "tag" && el.name === "section",
    contentRoot.children ?? [],
    true,
  )
  if (!wrapsSection) return null
  return contentFrameFromAttributes(contentRoot.attribs ?? {})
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

/** The attributes a framing writes on a `#content` element, with a leading
 * space, or "" for none. `extraClasses` are Studio's own (e.g. `opacity-0`). */
export function contentFrameAttributes(frame: ContentFrame | null | undefined, extraClasses: string[] = []): string {
  const own = frame?.classes ?? []
  const classes = [...own, ...extraClasses.filter((c) => !own.includes(c))]
  return [
    classes.length > 0 ? ` class="${escapeAttr(classes.join(" "))}"` : "",
    frame?.style ? ` style="${escapeAttr(frame.style)}"` : "",
    frame?.backgroundColor ? ` data-background-color="${escapeAttr(frame.backgroundColor)}"` : "",
  ].join("")
}

/** Wrap a projected `<section>` in its page's framing, the shape Studio's own
 * renders store. Without a framing the section is returned unchanged. */
export function wrapInContentFrame(sectionHtml: string, frame: ContentFrame | null | undefined): string {
  if (!frame) return sectionHtml
  return `<div id="content"${contentFrameAttributes(frame)}>${sectionHtml}</div>`
}
