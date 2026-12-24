import { useEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"
import { bridgeIframeKeys } from "./iframeKeyBridge"
import { SectionSkeleton } from "./PageSkeleton"
import { KeptImage } from "@/components/app/ui/KeptImage"
import { framePainted } from "./framePainted"

export interface InteractiveBlockProps {
  src: string
  frameTitle: string
  frameWidth: number
  frameHeight: number
  displayWidth: number
  animateHeight?: boolean
  className?: string
  /** A small screenshot of this section already loaded (the rail's), drawn under the frame until it has loaded. */
  placeholderSrc?: string | null
  /** The reader's script draws its content after the document has loaded (step-by-step activities): the placeholder stays until then. */
  drawnLater?: boolean
}

const HEIGHT_SETTLE_MS = 180
const REVEAL_TIMEOUT_MS = 1500
const DRAWN_LATER_TIMEOUT_MS = 15_000
/** A document whose content is not drawn yet is only its empty frame. */
const EMPTY_HEIGHT = 120

const measuredHeights = new Map<string, number>()
const MEASURED_CAP = 60

let lastSettledHeight: number | null = null

function rememberHeight(src: string, height: number): void {
  measuredHeights.delete(src)
  measuredHeights.set(src, height)
  if (measuredHeights.size > MEASURED_CAP) {
    measuredHeights.delete(measuredHeights.keys().next().value as string)
  }
  lastSettledHeight = height
}

function startingHeight(src: string): number | null {
  return measuredHeights.get(src) ?? lastSettledHeight
}

function isBlankFrame(frame: HTMLIFrameElement): boolean {
  try {
    return frame.contentWindow?.location.href === "about:blank"
  } catch {
    return false
  }
}

export function InteractiveBlock({
  src,
  frameTitle,
  frameWidth,
  frameHeight,
  displayWidth,
  animateHeight = true,
  className,
  placeholderSrc = null,
  drawnLater = false,
}: InteractiveBlockProps) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState<number | null>(() => startingHeight(src))
  // What a script still has to draw isn't there yet when a section seen before loads again: only its height tells.
  const knownContent = !drawnLater && measuredHeights.has(src)
  const [ready, setReady] = useState(knownContent)
  // The frame is shown only once its document has loaded in this mount: a known height alone used to show the
  // frame's empty white sheet for the whole load when the canvas opened again (a stage change, a reload).
  const [loaded, setLoaded] = useState<string | null>(null)
  const loadedRef = useRef<string | null>(null)
  const shown = ready && loaded === src
  // A section seen before reveals in place (its placeholder is the same size); a first one fades in.
  const [known] = useState(() => measuredHeights.has(src))
  const scale = displayWidth / frameWidth

  useEffect(() => {
    setHeight(startingHeight(src))
    setReady(!drawnLater && measuredHeights.has(src))
  }, [src, drawnLater])

  const [canAnimate, setCanAnimate] = useState(() => measuredHeights.has(src))
  useEffect(() => {
    if (!ready) {
      setCanAnimate(false)
      return
    }
    const frame = requestAnimationFrame(() => setCanAnimate(true))
    return () => cancelAnimationFrame(frame)
  }, [ready])

  useEffect(() => {
    let settle: ReturnType<typeof setTimeout> | undefined
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return
      const data = event.data as { type?: unknown; height?: unknown } | null
      if (!data || data.type !== "adt-preview:height") return
      if (typeof data.height !== "number" || data.height <= 0) return
      const next = Math.ceil(data.height)
      clearTimeout(settle)
      // The document's bare text can come first, before the script takes it away to draw the activity.
      if (drawnLater && next < EMPTY_HEIGHT) {
        setReady(false)
        return
      }
      const apply = () => {
        rememberHeight(src, next)
        setHeight(next)
        setReady(true)
      }
      // Once the document has loaded (its pictures and styles are in), its height is final: a section seen for the
      // first time shows at once instead of 180 ms later. Before that, heights settle first.
      if (loadedRef.current === src) apply()
      else settle = setTimeout(apply, HEIGHT_SETTLE_MS)
    }
    window.addEventListener("message", onMessage)
    return () => {
      clearTimeout(settle)
      window.removeEventListener("message", onMessage)
    }
  }, [src, drawnLater])

  // A document that never tells its height is shown all the same, after a while.
  useEffect(() => {
    if (ready || loaded !== src) return
    const timeout = setTimeout(() => setReady(true), drawnLater ? DRAWN_LATER_TIMEOUT_MS : REVEAL_TIMEOUT_MS)
    return () => clearTimeout(timeout)
  }, [src, ready, loaded, drawnLater])

  const unbridge = useRef<() => void>(undefined)
  useEffect(() => () => unbridge.current?.(), [])

  return (
    <div className={cn("relative overflow-hidden bg-card", className)}>
      <div
        className={cn(
          "overflow-hidden",
          canAnimate && animateHeight && "transition-[height] duration-200 ease-out",
        )}
        style={{ height: Math.round((height ?? frameHeight) * scale) }}
      >
        <iframe
          ref={frameRef}
          src={src}
          title={frameTitle}
          onLoad={(event) => {
            // A frame mounted while the page itself loads (a reload) first fires a load for its empty starting document.
            if (isBlankFrame(event.currentTarget)) return
            // Shown once its pictures and fonts are decoded too, so the text and the picture arrive together instead
            // of the text first and an empty picture box for a few frames.
            void framePainted(event.currentTarget).then(() => {
              setLoaded(src)
              loadedRef.current = src
            })
            if (!drawnLater && measuredHeights.has(src)) setReady(true)
            unbridge.current?.()
            unbridge.current = bridgeIframeKeys(event.currentTarget)
          }}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          style={{
            width: frameWidth,
            height: height ?? frameHeight,
            transform: `scale(${scale})`,
            transformOrigin: "0 0",
          }}
          className={cn(
            "block border-0 bg-white duration-200",
            // Hidden with opacity, not visibility: a hidden frame is not painted, so its picture would still be drawn
            // one frame after the text when it is shown.
            shown ? !known && "animate-in fade-in-0" : "pointer-events-none opacity-0",
          )}
        />
      </div>
      {!shown &&
        (placeholderSrc ? (
          // The section's own picture: not marked as a placeholder, so a stage switch goes straight to it.
          <div aria-hidden className="absolute inset-0 overflow-hidden">
            <SectionSkeleton className="absolute inset-0 rounded-none border-0" />
            <KeptImage src={placeholderSrc} alt="" className="relative size-full object-cover object-top" />
          </div>
        ) : (
          <div data-skeleton="section" className="absolute inset-0">
            <SectionSkeleton className="absolute inset-0 rounded-none border-0" />
          </div>
        ))}
    </div>
  )
}
