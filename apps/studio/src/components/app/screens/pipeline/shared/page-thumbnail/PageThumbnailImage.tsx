import { useState, type CSSProperties } from "react"
import { FileText } from "lucide-react"
import { cn } from "@/lib/utils"
import { pageThumbnailSources, rememberLoadedThumbnail } from "./pageThumbnail"
import { isThumbnailReady, rememberReadyThumbnail } from "./readyThumbnails"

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
  const ready = isThumbnailReady(src, srcSet)
  const [state, setState] = useState<{ src: string; status: "loading" | "loaded" | "failed" }>(() => ({ src, status: ready ? "loaded" : "loading" }))
  const status = state.src === src ? state.status : ready ? "loaded" : "loading"
  // A new size of a picture already shown (S / M / L, a filter that resizes the cards): the browser keeps the old
  // image on screen until the new one is decoded, so do not fade it out meanwhile (EP02).
  const [shownPage, setShownPage] = useState<string | null>(null)
  const hidden = status !== "loaded" && shownPage !== pageId

  if (status === "failed")
    return (
      <span aria-hidden className="relative grid size-full place-items-center bg-muted text-muted-foreground/50">
        <FileText className="size-4" />
      </span>
    )
  return (
    <img
      src={src}
      srcSet={srcSet}
      alt={alt}
      loading={ready ? "eager" : "lazy"}
      // A picture loaded before is decoded with the frame that shows it (a new <img> of a cached URL otherwise paints
      // empty until an async decode lands, the empty-card blink on a stage change); new pictures decode off the frame.
      decoding={ready ? "sync" : "async"}
      draggable={false}
      onLoad={(event) => {
        rememberLoadedThumbnail(label, pageId, event.currentTarget.currentSrc || src)
        rememberReadyThumbnail(event.currentTarget.currentSrc || src)
        setState({ src, status: "loaded" })
        setShownPage(pageId)
        onSettled?.()
      }}
      onError={() => {
        setState({ src, status: "failed" })
        onSettled?.()
      }}
      style={style}
      className={cn(
        "transition-opacity duration-200 ease-out motion-reduce:transition-none",
        hidden ? "opacity-0" : dimmed ? "opacity-60" : "opacity-100",
        className,
      )}
    />
  )
}
