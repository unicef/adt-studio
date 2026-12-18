/**
 * Persistence helpers for Jotai atoms.
 *
 * Replaces the cookies.js helpers from the vanilla runtime. Each book ships
 * as a multi-page EPUB-style bundle, so atoms need to survive full page reloads
 * (every navigation reloads the document and re-mounts the runtime).
 *
 * Storage strategy:
 *  - WebPub/EPUB mode (showNavigationControls disabled): the book is often
 *    consumed inside an external reader where cookies don't reliably persist
 *    across navigations. Use localStorage as the primary store.
 *  - Web mode: localStorage is shared across books on the same origin, which
 *    leaks settings between titles. Use cookies scoped to the basePath.
 *
 * The original implementation chose between cookies and localStorage at boot
 * by inspecting the loaded config. We mirror that with a custom Jotai storage
 * adapter that delegates to whichever store the runtime selected.
 */
import { atomWithStorage, createJSONStorage } from "jotai/utils"
import { atom } from "jotai"
import { getBasePath } from "@/shared/lib/utils"

export type StorageMode = "cookie" | "localStorage"

let storageMode: StorageMode = "localStorage"

export function setStorageMode(mode: StorageMode) {
  storageMode = mode
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null
  const target = `${name}=`
  const parts = document.cookie.split(";")
  for (let raw of parts) {
    raw = raw.trim()
    if (raw.startsWith(target)) return decodeURIComponent(raw.slice(target.length))
  }
  return null
}

function writeCookie(name: string, value: string, days = 365) {
  if (typeof document === "undefined") return
  const expires = new Date(Date.now() + days * 86_400_000).toUTCString()
  const path = getBasePath()
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=${path}`
}

function eraseCookie(name: string) {
  if (typeof document === "undefined") return
  const path = getBasePath()
  document.cookie = `${name}=; Max-Age=-99999999; path=${path}`
}

/**
 * The book label when the reader runs framed inside a Studio preview (the
 * Preview stage's /books/<label>/adt/… or the /books/<label>/adt-preview/…
 * iframe), otherwise null.
 */
export function studioPreviewBookLabel(
  win: Pick<Window, "parent" | "location"> | undefined = typeof window === "undefined" ? undefined : window,
): string | null {
  if (!win || win.parent === win) return null
  return win.location.pathname.match(/\/books\/([^/]+)\//)?.[1] ?? null
}

/** The settings stored per book in a Studio preview: those a book can default
 * and lock, which the preview reports back for the export (see
 * subscribePreviewSettings), and the text size, which it does not report. */
const READER_SETTING_KEYS = new Set(["dockWidth", "dockPosition", "dockAlign", "theme", "iconSize", "reduceMotion", "textSize"])

/**
 * Studio previews every book on one origin, so one localStorage. In a preview
 * the reader settings are stored per book: one book's defaults or the author's
 * picks must not reach another book's preview, and through it that book's
 * export (#1198). Known at module load, because persisted atoms read storage
 * when they are created.
 */
const previewBookLabel = studioPreviewBookLabel()

function storageKey(key: string): string {
  return previewBookLabel && READER_SETTING_KEYS.has(key) ? `adtPreview.${previewBookLabel}.${key}` : key
}

const adapter = {
  getItem(name: string): string | null {
    const key = storageKey(name)
    if (storageMode === "localStorage" && typeof localStorage !== "undefined") {
      const fromLs = localStorage.getItem(key)
      if (fromLs !== null) return fromLs
    }
    return readCookie(key)
  },
  setItem(name: string, value: string) {
    const key = storageKey(name)
    if (storageMode === "localStorage" && typeof localStorage !== "undefined") {
      localStorage.setItem(key, value)
      return
    }
    writeCookie(key, value)
  },
  removeItem(name: string) {
    const key = storageKey(name)
    if (typeof localStorage !== "undefined") localStorage.removeItem(key)
    eraseCookie(key)
  },
}

const jsonStorage = createJSONStorage<unknown>(() => adapter)

/**
 * Structural mirror of jotai's `SyncStorage<Value>` — that type is declared in
 * `jotai/vanilla/utils/atomWithStorage` but not re-exported from `jotai/utils`
 * (only the functions are), and deep-importing an internal path is brittle.
 * Matching the shape is enough: overload resolution is structural.
 */
interface SyncJsonStorage<Value> {
  getItem: (key: string, initialValue: Value) => Value
  setItem: (key: string, newValue: Value) => void
  removeItem: (key: string) => void
}

/**
 * The JSON storage only ever JSON.parse/stringify's, so it is value-type
 * agnostic at runtime — but its static type pins one `Value`. Re-type it per
 * atom so `atomWithStorage` resolves its **sync** overload.
 *
 * This matters beyond tidiness: passing a storage TypeScript can't match to the
 * sync shape (the previous `as never`) selects the ASYNC overload, whose atoms
 * are `WritableAtom<T | Promise<T>, [SetStateActionWithReset<T | Promise<T>>],
 * Promise<void>>`. Those reject a plain `store.set(atom, value)` and forced
 * `as never` casts on callers. The adapter is synchronous and `getOnInit: true`
 * reads at creation, so the sync shape is also the honest one.
 */
function syncStorageFor<T>(): SyncJsonStorage<T> {
  return jsonStorage as unknown as SyncJsonStorage<T>
}

// `getOnInit: true` makes atomWithStorage read the persisted value
// synchronously at atom creation, so consumers see a plain T (not T | Promise<T>).
const STORAGE_OPTS = { getOnInit: true } as const

/** Boolean toggle that survives page navigation. */
export function persistedBoolAtom(key: string, defaultValue: boolean) {
  return atomWithStorage<boolean>(key, defaultValue, syncStorageFor<boolean>(), STORAGE_OPTS)
}

/** Number value that survives page navigation. */
export function persistedNumberAtom(key: string, defaultValue: number) {
  return atomWithStorage<number>(key, defaultValue, syncStorageFor<number>(), STORAGE_OPTS)
}

/** String value that survives page navigation. */
export function persistedStringAtom(key: string, defaultValue: string) {
  return atomWithStorage<string>(key, defaultValue, syncStorageFor<string>(), STORAGE_OPTS)
}

/** Object (JSON-serializable) value that survives page navigation. */
export function persistedJsonAtom<T>(key: string, defaultValue: T) {
  return atomWithStorage<T>(key, defaultValue, syncStorageFor<T>(), STORAGE_OPTS)
}

/** In-memory atom — resets every page load. */
export function ephemeralAtom<T>(initial: T) {
  return atom(initial)
}

/**
 * Returns true if the configured storage already holds a value for `key`.
 * Used at boot to decide whether to seed an atom from a config-provided
 * default — we only override when the reader hasn't picked their own value.
 */
export function hasPersistedValue(key: string): boolean {
  return adapter.getItem(key) !== null
}
