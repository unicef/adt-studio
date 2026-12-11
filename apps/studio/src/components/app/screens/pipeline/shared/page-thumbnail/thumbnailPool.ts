/**
 * Loaded and decoded page pictures, kept as image elements to put straight into the next screen that shows them.
 *
 * A new <img> of a picture the browser already has still loads and decodes it again in a later task (measured: none
 * of a grid's pictures `complete` at mount, all of them 1-5 frames later), so a stage change drew empty cards for a
 * moment. An element that already holds the decoded picture paints in the frame it is inserted in. One element per
 * URL: a screen that shows the same picture twice uses the plain <img> for the second.
 */
const LIMIT = 240

const available = new Map<string, HTMLImageElement>()
const made = new Set<string>()

function trim(): void {
  while (available.size > LIMIT) {
    const oldest = available.keys().next().value as string
    available.delete(oldest)
    made.delete(oldest)
  }
}

/** After a picture loaded on screen: makes its pooled element (in the background) for the next screen. */
export function poolThumbnail(url: string): void {
  if (!url || made.has(url) || typeof Image === "undefined") return
  made.add(url)
  const image = new Image()
  image.decoding = "async"
  image.src = url
  image
    .decode()
    .then(() => {
      available.set(url, image)
      trim()
    })
    .catch(() => made.delete(url))
}

/**
 * A picture already loaded by an `Image` of its own (a preload): that element becomes the pooled one, decoded in the
 * background, instead of loading the picture a second time.
 */
export function adoptThumbnail(url: string, image: HTMLImageElement): Promise<void> {
  if (!url || made.has(url)) return Promise.resolve()
  made.add(url)
  return image
    .decode()
    .then(() => {
      available.set(url, image)
      trim()
    })
    .catch(() => {
      made.delete(url)
    })
}

/** The largest pooled picture whose URL passes `test` (the URL with the biggest `width=`), if any. */
export function findPooledThumbnail(test: (url: string) => boolean): string | null {
  let best: string | null = null
  let bestWidth = -1
  for (const url of made) {
    if (!test(url)) continue
    const width = Number(/[?&]width=(\d+)/.exec(url)?.[1] ?? 0)
    if (width > bestWidth) {
      best = url
      bestWidth = width
    }
  }
  return best
}

/** Whether this picture has a pooled element (free now, or used by a screen that may be giving it back). */
export function hasPooledThumbnail(url: string): boolean {
  return made.has(url)
}

/** The pooled element for this picture, loaded and decoded, if one is free (it is then the caller's until released). */
export function claimThumbnail(url: string): HTMLImageElement | null {
  const image = available.get(url)
  if (!image || !image.complete || image.naturalWidth === 0) return null
  available.delete(url)
  return image
}

/** Gives a claimed element back (its screen went away). */
export function releaseThumbnail(url: string, image: HTMLImageElement): void {
  available.delete(url)
  available.set(url, image)
  made.add(url)
  trim()
}
