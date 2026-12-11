import { useState, type CSSProperties } from "react"
import { hasPooledThumbnail, poolThumbnail } from "@/components/app/screens/pipeline/shared/page-thumbnail/thumbnailPool"
import { PooledThumbnail } from "@/components/app/screens/pipeline/shared/page-thumbnail/PooledThumbnail"

function absolute(src: string): string {
  try {
    return new URL(src, window.location.href).href
  } catch {
    return src
  }
}

/**
 * An image that is drawn again on every screen change of the same chrome (the top bar's logo, the book cover): once
 * loaded it is kept decoded (`thumbnailPool`), so the next screen, the boot frame's replacement included, shows it in
 * its first frame instead of blank until it loads again.
 */
export function KeptImage({
  src,
  alt,
  className,
  style,
  onError,
  loading,
}: {
  src: string
  alt: string
  className?: string
  style?: CSSProperties
  onError?: () => void
  /** For the plain <img> drawn when the picture is not pooled yet. */
  loading?: "lazy" | "eager"
}) {
  const url = absolute(src)
  const [pooled] = useState(() => hasPooledThumbnail(url))
  const [missed, setMissed] = useState<string | null>(null)
  if (pooled && missed !== url)
    return <PooledThumbnail url={url} alt={alt} className={className ?? ""} style={style} onMiss={() => setMissed(url)} />
  return (
    <img
      src={src}
      alt={alt}
      className={className}
      style={style}
      loading={loading}
      draggable={false}
      onLoad={() => poolThumbnail(url)}
      onError={onError}
    />
  )
}
