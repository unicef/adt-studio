import { poolThumbnail } from "@/components/app/screens/pipeline/shared/page-thumbnail/thumbnailPool"

/**
 * The top bar's pictures (the app logo, the open book's cover), loaded and decoded while the app boots, so a cold reload
 * draws them with the bar instead of empty squares for a few frames (`KeptImage` takes the decoded element).
 * The cover's URL is UI memory from the last time the book was open (it carries the book's modified time).
 */
const COVER_KEY = "adt.cover-url."

function absolute(src: string): string {
  try {
    return new URL(src, window.location.href).href
  } catch {
    return src
  }
}

export function rememberCoverUrl(label: string, src: string | null): void {
  try {
    if (!src) localStorage.removeItem(COVER_KEY + label)
    else if (localStorage.getItem(COVER_KEY + label) !== src) localStorage.setItem(COVER_KEY + label, src)
  } catch {
    return
  }
}

export function warmChromeImages(logoSrc: string): void {
  if (typeof window === "undefined") return
  poolThumbnail(absolute(logoSrc))
  const label = window.location.pathname.startsWith("/pipeline/") ? window.location.pathname.split("/")[2] : null
  if (!label) return
  try {
    const cover = localStorage.getItem(COVER_KEY + decodeURIComponent(label))
    if (cover) poolThumbnail(absolute(cover))
  } catch {
    return
  }
}
