import { useState, type CSSProperties } from "react"
import { FileText } from "lucide-react"
import { cn } from "@/lib/utils"
import { pageThumbnailSources, rememberLoadedThumbnail } from "./pageThumbnail"
import { readyThumbnailUrl, rememberReadyThumbnail } from "./readyThumbnails"
import { poolThumbnail } from "./thumbnailPool"
import { PooledThumbnail } from "./PooledThumbnail"

export function PageThumbnailImage({
  label,
  pageId,
  cssWidth,
  alt = "",
  dimmed = false,
  className,
  style,
  onSettled,
}: {
  label: string
  pageId: string
  cssWidth: number
  alt?: string
  dimmed?: boolean
  className?: string
  style?: CSSProperties
  onSettled?: () => void
}) {
  const { src, srcSet } = pageThumbnailSources(label, pageId, cssWidth)
  // A picture already loaded this session (a stage change, a filter) is in the image cache: shown at once, no fade.
  // Decided when the picture is first asked for, so a picture that finishes loading later keeps its srcset.
  const [mount, setMount] = useState(() => ({ src, readyUrl: readyThumbnailUrl(src, srcSet) }))
  if (mount.src !== src) setMount({ src, readyUrl: readyThumbnailUrl(src, srcSet) })
  const readyUrl = mount.src === src ? mount.readyUrl : readyThumbnailUrl(src, srcSet)
  const ready = readyUrl !== null
  const [state, setState] = useState<{ src: string; status: "loading" | "loaded" | "failed" }>(() => ({ src, status: ready ? "loaded" : "loading" }))
  const status = state.src === src ? state.status : ready ? "loaded" : "loading"
  // A new size of a picture already shown (S / M / L, a filter that resizes the cards): the browser keeps the old
  // image on screen until the new one is decoded, so do not fade it out meanwhile (EP02).
  const [shownPage, setShownPage] = useState<string | null>(null)
  const hidden = status !== "loaded" && shownPage !== pageId
  // A picture loaded before goes in as its pooled, already decoded element; a plain <img> only if none is free.
  const [poolMissed, setPoolMissed] = useState<string | null>(null)
  const imageClassName = cn(
    "transition-opacity duration-200 ease-out motion-reduce:transition-none",
    hidden ? "opacity-0" : dimmed ? "opacity-60" : "opacity-100",
    className,
  )

  if (status === "failed")
    return (
      <span aria-hidden className="relative grid size-full place-items-center bg-muted text-muted-foreground/50">
        <FileText className="size-4" />
      </span>
    )
  if (readyUrl && poolMissed !== readyUrl)
    return (
      <PooledThumbnail
        url={readyUrl}
        alt={alt}
        className={imageClassName}
        style={style}
        onSettled={() => {
          setShownPage(pageId)
          onSettled?.()
        }}
        onMiss={() => setPoolMissed(readyUrl)}
      />
    )
  return (
    <img
      // Ready: only the URL that loaded, with no srcset. An <img> with a srcset never takes the browser's synchronous
      // "already available" path, so even a cached picture would paint empty for a few frames.
      src={readyUrl ?? src}
      srcSet={readyUrl ? undefined : srcSet}
      alt={alt}
      loading={ready ? "eager" : "lazy"}
      // A picture loaded before is decoded with the frame that shows it (a new <img> of a cached URL otherwise paints
      // empty until an async decode lands, the empty-card blink on a stage change); new pictures decode off the frame.
      decoding={ready ? "sync" : "async"}
      draggable={false}
      onLoad={(event) => {
        rememberLoadedThumbnail(label, pageId, event.currentTarget.currentSrc || src)
        rememberReadyThumbnail(event.currentTarget.currentSrc || src)
        poolThumbnail(event.currentTarget.currentSrc || src)
        setState({ src, status: "loaded" })
        setShownPage(pageId)
        onSettled?.()
      }}
      onError={() => {
        setState({ src, status: "failed" })
        onSettled?.()
      }}
      style={style}
      className={imageClassName}
    />
  )
}
