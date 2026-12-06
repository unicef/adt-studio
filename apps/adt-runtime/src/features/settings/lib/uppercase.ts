/**
 * The reader's "Uppercase" display setting (SPEC-0033).
 *
 * Display only: the reader sets `data-uppercase` on `<html>` and owns one
 * `<style>` whose rule draws every text in capitals. Page text, typed values,
 * saved answers and speech input never change.
 *
 * - The attribute goes on `<html>` because an in-place page turn rewrites the
 *   body's `class` and `style` (page-swap.ts `swapBodyAttributes`).
 * - The rule is injected rather than written in `globals.css`, so no compiled
 *   book stylesheet changes: the WebPub, PNLD and EPUB copies carry no reader
 *   and must stay byte-identical.
 * - The `<style>` has no page-scope marker, so `swapHead` keeps it across page
 *   turns.
 * - Custom activities read the attribute as their signal (see the
 *   custom-activity contract in packages/agents activity-generation.ts).
 */
import type { AppConfig } from "@/shared/state/config.atoms"

export const UPPERCASE_ATTRIBUTE = "data-uppercase"
export const UPPERCASE_STYLE_ID = "adt-uppercase"

/**
 * Elements whose case can carry meaning (maths variables, diagram labels,
 * code). They are left out of the rule and reset to `none`, so they do not
 * inherit uppercase from their paragraph either.
 */
export const KEEP_CASE_ELEMENTS = ["math", "svg", "code", "pre", "kbd", "samp"] as const

const KEEP_CASE_SELECTOR = KEEP_CASE_ELEMENTS.flatMap((tag) => [tag, `${tag} *`]).join(", ")
const SCOPE = `html[${UPPERCASE_ATTRIBUTE}] body`
const TARGET = `${SCOPE} :not(${KEEP_CASE_SELECTOR})`

export const UPPERCASE_CSS = [
  `${TARGET},`,
  `${TARGET}::placeholder,`,
  `${TARGET}::before,`,
  `${TARGET}::after {`,
  "  text-transform: uppercase !important;",
  "}",
  `${SCOPE} :is(${KEEP_CASE_ELEMENTS.join(", ")}) {`,
  "  text-transform: none;",
  "}",
].join("\n")

/**
 * Whether the setting may take effect at all. Fixed-layout text is positioned
 * in px and cannot re-wrap wider capitals; the embedded Storyboard previews
 * show the page as generated.
 */
export function uppercaseAvailable(config: Pick<AppConfig, "fixedLayout">, embed: boolean): boolean {
  return !embed && config.fixedLayout !== true
}

function ensureStyle(doc: Document): void {
  if (doc.getElementById(UPPERCASE_STYLE_ID)) return
  const style = doc.createElement("style")
  style.id = UPPERCASE_STYLE_ID
  style.textContent = UPPERCASE_CSS
  doc.head.appendChild(style)
}

/**
 * Turn uppercase on or off for the document. Returns whether anything
 * changed, so callers can tell layout listeners only on a real change.
 */
export function applyUppercase(on: boolean, doc: Document = document): boolean {
  const root = doc.documentElement
  const wasOn = root.hasAttribute(UPPERCASE_ATTRIBUTE)
  if (on) {
    ensureStyle(doc)
    root.setAttribute(UPPERCASE_ATTRIBUTE, "")
  } else {
    root.removeAttribute(UPPERCASE_ATTRIBUTE)
  }
  return wasOn !== on
}
