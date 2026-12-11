import { useLayoutEffect, useRef, type CSSProperties } from "react"
import { claimThumbnail, releaseThumbnail } from "./thumbnailPool"

interface PooledThumbnailProps {
  url: string
  alt: string
  className: string
  style?: CSSProperties
  onSettled?: () => void
  /** No free pooled element: the caller draws a plain <img> instead. */
  onMiss: () => void
}

function dress(image: HTMLImageElement, { alt, className, style }: Pick<PooledThumbnailProps, "alt" | "className" | "style">) {
  image.alt = alt
  image.draggable = false
  image.className = className
  image.removeAttribute("style")
  if (style) Object.assign(image.style, style)
}

/**
 * A page picture already loaded and decoded (`thumbnailPool`), put into this spot before the frame is painted, so a
 * stage change never shows its card empty. The wrapper has no box of its own (`display: contents`): the picture sizes
 * against the card as a plain <img> would.
 */
export function PooledThumbnail({ url, alt, className, style, onSettled, onMiss }: PooledThumbnailProps) {
  const host = useRef<HTMLSpanElement>(null)
  const image = useRef<HTMLImageElement | null>(null)
  const latest = useRef({ alt, className, style, onSettled, onMiss })
  useLayoutEffect(() => {
    latest.current = { alt, className, style, onSettled, onMiss }
    if (image.current) dress(image.current, latest.current)
  })

  useLayoutEffect(() => {
    const spot = host.current
    const claimed = spot ? claimThumbnail(url) : null
    if (!spot || !claimed) {
      latest.current.onMiss()
      return
    }
    dress(claimed, latest.current)
    spot.appendChild(claimed)
    image.current = claimed
    latest.current.onSettled?.()
    return () => {
      claimed.remove()
      image.current = null
      releaseThumbnail(url, claimed)
    }
  }, [url])

  return <span ref={host} className="contents" />
}
