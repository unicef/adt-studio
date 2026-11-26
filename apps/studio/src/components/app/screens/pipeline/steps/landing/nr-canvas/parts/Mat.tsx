import { useRef, useState, type ReactNode } from "react"
import { ImageOff } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * A picture on a mat: the picture sits whole (`object-contain`) on a blurred copy of itself, so any box
 * shape is filled without cropping or grey bands. The box never depends on the picture: it pulses while
 * `src` is unknown or loading and shows an icon when the picture fails.
 */
export function Mat({
  src,
  pad = "3%",
  dim = false,
  className,
  children,
}: {
  /** `undefined` while the picture is not known yet (the mat pulses). */
  src: string | undefined
  pad?: string
  dim?: boolean
  className?: string
  children?: ReactNode
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<{ src: string | undefined; status: "loading" | "loaded" | "failed"; cover?: boolean }>({ src, status: "loading" })
  const status = state.src === src ? state.status : "loading"
  // F26: a picture whose shape is within ±25% of its box fills it (≤ 12% cropped per side); anything
  // further sits whole on the blurred mat. The box never changes size, so the swap is not a shift.
  const cover = state.src === src && !!state.cover
  return (
    <div ref={boxRef} className={cn("relative size-full overflow-hidden bg-muted", className)}>
      {src && status !== "failed" && (
        <img src={src} alt="" aria-hidden decoding="async" loading="lazy" className="nr-mat-bg absolute inset-0 size-full object-cover" />
      )}
      <div className="absolute inset-0 hidden bg-black/20 dark:block" />
      {(!src || status === "loading") && <div className="absolute inset-0 bg-muted motion-safe:animate-pulse" />}
      {status === "failed" && (
        <div className="absolute inset-0 grid place-items-center text-muted-foreground/60">
          <ImageOff className="size-[1.4em] min-h-4 min-w-4" strokeWidth={1.8} />
        </div>
      )}
      {src && status !== "failed" && (
        <img
          src={src}
          alt=""
          decoding="async"
          loading="lazy"
          onLoad={(event) => {
            const box = boxRef.current
            const image = event.currentTarget
            const boxRatio = box && box.clientHeight > 0 ? box.clientWidth / box.clientHeight : 0
            const imageRatio = image.naturalHeight > 0 ? image.naturalWidth / image.naturalHeight : 0
            const within = boxRatio > 0 && imageRatio > 0 && Math.abs(Math.log(imageRatio / boxRatio)) <= Math.log(1.25)
            setState({ src, status: "loaded", cover: within })
          }}
          onError={() => setState({ src, status: "failed" })}
          style={{ padding: cover ? 0 : pad }}
          className={cn(
            "absolute inset-0 size-full transition-opacity duration-300 motion-reduce:transition-none",
            cover ? "object-cover" : "object-contain drop-shadow-[0_6px_14px_rgba(0,0,0,0.25)]",
            status === "loaded" ? (dim ? "opacity-55" : "opacity-100") : "opacity-0",
          )}
        />
      )}
      {children}
    </div>
  )
}
