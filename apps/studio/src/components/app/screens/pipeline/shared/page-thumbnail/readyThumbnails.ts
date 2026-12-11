/**
 * Page pictures already loaded in this session, by absolute URL. A picture mounted again (a stage change, a filter)
 * with one of these URLs is in the browser's image cache: it shows at once, with no placeholder and no fade-in.
 */
const ready = new Set<string>()

function absolute(url: string, base: string): string {
  try {
    return new URL(url, base).href
  } catch {
    return url
  }
}

function baseUrl(): string {
  return typeof window === "undefined" ? "http://localhost/" : window.location.href
}

/** The URLs of a `srcset` ("a 1x, b 2x" → [a, b]). */
export function srcSetUrls(srcSet: string): string[] {
  return srcSet
    .split(",")
    .map((entry) => entry.trim().split(/\s+/)[0] ?? "")
    .filter((url) => url !== "")
}

export function rememberReadyThumbnail(url: string, base = baseUrl()): void {
  if (url) ready.add(absolute(url, base))
}

/**
 * The URL this `src` / `srcset` pair already loaded in this session (the one the browser picked, `currentSrc`: the 2x
 * file on a Retina screen), or null. The largest candidate wins.
 */
export function readyThumbnailUrl(src: string, srcSet = "", base = baseUrl()): string | null {
  const candidates = [...srcSetUrls(srcSet).reverse(), src].filter((url) => url !== "").map((url) => absolute(url, base))
  return candidates.find((url) => ready.has(url)) ?? null
}

/** Whether the picture this `src` / `srcset` pair would show was loaded before in this session. */
export function isThumbnailReady(src: string, srcSet = "", base = baseUrl()): boolean {
  return readyThumbnailUrl(src, srcSet, base) !== null
}

/** Tests only. */
export function forgetReadyThumbnails(): void {
  ready.clear()
}

/**
 * Whether an element's box is within `margin` px of the viewport (the same test an IntersectionObserver with that
 * root margin makes), so a thumbnail on screen can start loading before the first paint.
 */
export function nearViewport(
  box: { top: number; bottom: number; left: number; right: number; width: number; height: number },
  viewport: { width: number; height: number },
  margin: number,
): boolean {
  if (box.width <= 0 && box.height <= 0) return false
  return box.bottom >= -margin && box.top <= viewport.height + margin && box.right >= -margin && box.left <= viewport.width + margin
}
