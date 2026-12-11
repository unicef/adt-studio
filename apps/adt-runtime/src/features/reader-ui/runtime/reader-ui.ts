import { getDefaultStore } from "jotai"
import { buildReaderUiCss, googleFontsCss2Url, isSafeGoogleFontFamily, type ReaderUi } from "@adt/types/reader-ui"
import { iconSizeAtom, previewThemeAtom, readerUiAtom } from "@/shared/state/ui.atoms"

/** A custom px icon size is applied through `--adt-icon-size` (see globals.css). */
export function designIconSize(ui: ReaderUi | null | undefined): string | undefined {
  const size = ui?.icon_size
  return typeof size === "number" ? "custom" : size
}

export const READER_UI_STYLE_ID = "adt-reader-ui"
export const READER_UI_MESSAGE = "adt-studio/reader-ui"

function writeStyle(ui: ReaderUi | null): void {
  if (typeof document === "undefined") return
  const css = buildReaderUiCss(ui)
  let el = document.getElementById(READER_UI_STYLE_ID) as HTMLStyleElement | null
  if (!css) {
    el?.remove()
    return
  }
  if (!el) {
    el = document.createElement("style")
    el.id = READER_UI_STYLE_ID
    // Appended last so it outranks the copy baked into tailwind_output.css,
    // which is what a live edit has to replace. Created after page-head.ts
    // claimed the page's styles, so a page swap leaves it alone.
    document.head.appendChild(el)
  }
  el.textContent = css
}

export const READER_FONT_LINK_ID = "adt-reader-font"

/** Packaged books bundle the reader font in fonts.css; the Studio preview loads it from Google instead. */
export function writePreviewFontLink(ui: ReaderUi | null): void {
  const family = ui?.google_font
  const href = family && isSafeGoogleFontFamily(family) ? googleFontsCss2Url([family]) : null
  let el = document.getElementById(READER_FONT_LINK_ID) as HTMLLinkElement | null
  if (!href) {
    el?.remove()
    return
  }
  if (!el) {
    el = document.createElement("link")
    el.id = READER_FONT_LINK_ID
    el.rel = "stylesheet"
    document.head.appendChild(el)
  }
  if (el.href !== href) el.href = href
}

export function applyReaderUi(ui: ReaderUi | null | undefined): void {
  const next = ui ?? null
  getDefaultStore().set(readerUiAtom, next)
  writeStyle(next)
}

function previewColorMode(data: { colorMode?: unknown }): "light" | "dark" | null {
  return data.colorMode === "light" || data.colorMode === "dark" ? data.colorMode : null
}

function isReaderUiMessage(data: unknown): data is { type: string; readerUi: ReaderUi | null; colorMode?: unknown } {
  if (!data || typeof data !== "object") return false
  const d = data as Record<string, unknown>
  return (
    d.type === READER_UI_MESSAGE &&
    (d.readerUi === null || (typeof d.readerUi === "object" && d.readerUi !== undefined))
  )
}

/**
 * Follow live reader-UI edits from the Studio page hosting this preview.
 * Only messages from the direct parent are honoured, and only while the
 * runtime actually runs inside a frame. Values still go through
 * `buildReaderUiCss`, which drops anything that is not a plain colour.
 */
export function subscribeReaderUiPreview(): () => void {
  if (typeof window === "undefined" || window.parent === window) return () => {}
  const handler = (event: MessageEvent) => {
    if (event.source !== window.parent) return
    if (!isReaderUiMessage(event.data)) return
    applyReaderUi(event.data.readerUi)
    writePreviewFontLink(event.data.readerUi)
    getDefaultStore().set(iconSizeAtom, designIconSize(event.data.readerUi) ?? "md")
    getDefaultStore().set(previewThemeAtom, previewColorMode(event.data))
  }
  window.addEventListener("message", handler)
  // Tell the editor we are listening, so it can send the current draft even
  // when this page loaded after its last change (navigation, repackage).
  window.parent.postMessage({ type: "adt-runtime/reader-ui-ready" }, "*")
  return () => window.removeEventListener("message", handler)
}
