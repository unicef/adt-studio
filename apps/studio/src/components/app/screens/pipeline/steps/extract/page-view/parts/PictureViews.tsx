import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { ImageOff } from "lucide-react"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"
import { cn } from "@/lib/utils"
import { pageBoundsToCropRect } from "@/components/pipeline/stages/storyboard/components/ImageCropDialog"
import { pageViewThumbnailUrl } from "@/components/app/screens/pipeline/shared/page-thumbnail/pageThumbnail"
import type { ImageBounds, PageSize } from "@/components/app/screens/pipeline/steps/shared/page-inspector/types"
import { extractedImageUrl } from "../../useExtractImages"

/** Mid-grey checkerboard (design §2.3): a white logo on transparency and a white fill both stay visible. */
export const CHECKER =
  "bg-[repeating-conic-gradient(#aab0ba_0%_25%,#bfc4cc_0%_50%)] bg-[length:14px_14px] dark:bg-[repeating-conic-gradient(#4a5263_0%_25%,#5b6475_0%_50%)]"

export interface PictureRef {
  imageId: string
  pageId: string
  width?: number
  height?: number
  bounds?: ImageBounds
  pageSize: PageSize | null
  /** "One flat colour": the reason says it has no detail. */
  flat?: boolean
}

/** The element's inner size, kept current while it resizes. */
export function useBoxSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const measure = () => setSize({ w: node.clientWidth, h: node.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [ref, size] as const
}

/** The picture file on the checkerboard, with a hairline shadow that follows its shape. */
export function PictureFile({ label, picture, className, cacheKey }: { label: string; picture: PictureRef; className?: string; cacheKey?: number }) {
  const [failed, setFailed] = useState<string | null>(null)
  const src = extractedImageUrl(label, picture.imageId, cacheKey)
  return (
    <span className={cn("relative grid min-h-0 min-w-0 place-items-center overflow-hidden rounded-lg", CHECKER, className)}>
      {failed === src ? (
        <ImageOff className="size-5 text-white/80" aria-hidden />
      ) : (
        <img
          src={src}
          alt=""
          loading="lazy"
          onError={() => setFailed(src)}
          className="max-h-[calc(100%-12px)] max-w-[calc(100%-12px)] object-contain [filter:drop-shadow(0_0_0.5px_rgba(15,23,42,0.55))_drop-shadow(0_1px_2px_rgba(15,23,42,0.18))]"
        />
      )}
    </span>
  )
}

/** Where the picture's box sits on the page: the page zoomed so the box fills about 45 % of the view. */
function placeCrop(view: { w: number; h: number }, page: PageSize, box: { x: number; y: number; width: number; height: number } | null) {
  const fit = Math.min(view.w / page.w, view.h / page.h)
  if (!box || !(box.width > 0) || !(box.height > 0)) {
    const k = fit
    return { k, x: (view.w - page.w * k) / 2, y: (view.h - page.h * k) / 2, box: null }
  }
  const k = Math.max(fit, Math.min((0.45 * view.w) / box.width, (0.45 * view.h) / box.height, fit * 8))
  const place = (viewSize: number, pageSize: number, start: number, size: number) => {
    const drawn = pageSize * k
    if (drawn <= viewSize) return (viewSize - drawn) / 2
    return Math.min(0, Math.max(viewSize - drawn, viewSize / 2 - (start + size / 2) * k))
  }
  const x = place(view.w, page.w, box.x, box.width)
  const y = place(view.h, page.h, box.y, box.height)
  return { k, x, y, box: { left: x + box.x * k, top: y + box.y * k, width: box.width * k, height: box.height * k } }
}

export function WhereItSits({ label, picture, className, tone = "amber" }: { label: string; picture: PictureRef; className?: string; tone?: "amber" | "green" | "blue" }) {
  const { t } = useLingui()
  const [ref, view] = useBoxSize<HTMLSpanElement>()
  const page = picture.pageSize
  const crop = picture.bounds && page ? pageBoundsToCropRect(picture.bounds) : null
  const placed = view && page && view.w > 0 && view.h > 0 ? placeCrop(view, page, crop) : null
  const outline = tone === "green" ? "border-emerald-500" : tone === "blue" ? "border-[var(--chrome-hex)]" : "border-[#f59e0b] dark:border-[#fbbf24]"
  return (
    <span ref={ref} className={cn("relative block min-h-0 min-w-0 overflow-hidden rounded-lg bg-muted", className)}>
      {placed && page && (
        <>
          <img
            src={pageViewThumbnailUrl(label, picture.pageId)}
            alt=""
            loading="lazy"
            className="absolute max-w-none"
            style={{ left: placed.x, top: placed.y, width: page.w * placed.k, height: page.h * placed.k }}
          />
          {placed.box && view && (
            <span
              aria-hidden
              // A white ring under the dashes and a dimmed page around them: the box reads on any page colour (amber on an orange cover did not).
              className={cn("absolute rounded-[3px] border-2 border-dashed shadow-[0_0_0_2px_rgba(255,255,255,0.9),0_0_0_9999px_rgba(15,23,42,0.32)]", outline)}
              style={(() => {
                // Kept inside the view, so a picture in the page's corner still shows all four sides.
                const left = Math.max(3, placed.box.left - 3)
                const top = Math.max(3, placed.box.top - 3)
                const right = Math.min(view.w - 3, placed.box.left + placed.box.width + 3)
                const bottom = Math.min(view.h - 3, placed.box.top + placed.box.height + 3)
                return { left, top, width: Math.max(8, right - left), height: Math.max(8, bottom - top) }
              })()}
            />
          )}
        </>
      )}
      {!crop && (
        <span className="absolute inset-x-0 bottom-0 bg-background/85 px-2 py-0.5 text-center text-[10.5px] font-medium text-muted-foreground">{t`Position unknown`}</span>
      )}
    </span>
  )
}

/** Hover (or focus) a view: the same view at 2× in a popover. */
export function ZoomOnHover({ children, zoom, side = "left", label }: { children: ReactNode; zoom: ReactNode; side?: "left" | "right" | "top" | "bottom"; label: string }) {
  return (
    <HoverCard openDelay={250} closeDelay={80}>
      <HoverCardTrigger asChild>
        <button type="button" aria-label={label} className="block size-full min-h-0 min-w-0 cursor-zoom-in rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--chrome-hex)_55%,transparent)]">
          {children}
        </button>
      </HoverCardTrigger>
      <HoverCardContent side={side} align="center" sideOffset={10} className="w-auto overflow-hidden p-1.5">
        {zoom}
      </HoverCardContent>
    </HoverCard>
  )
}

/** The pair (design §2.3): the picture and where it sits, captioned, never smaller than 150 × 76. */
export function PictureViews({
  label,
  picture,
  height,
  zoomSide = "left",
  tone = "amber",
  captions = true,
  className,
  stacked = false,
}: {
  label: string
  picture: PictureRef
  /** Tailwind height of each view (h-[88px] …). */
  height: string
  zoomSide?: "left" | "right" | "top" | "bottom"
  tone?: "amber" | "green" | "blue"
  captions?: boolean
  className?: string
  stacked?: boolean
}) {
  const { t } = useLingui()
  const size = picture.width && picture.height ? `${picture.width} × ${picture.height}` : null
  return (
    <div className={cn("grid min-w-0 gap-2.5", stacked ? "grid-cols-1" : "grid-cols-2", className)}>
      <figure className="flex min-w-0 flex-col gap-1">
        <ZoomOnHover label={t`See the picture larger`} side={zoomSide} zoom={<PictureFile label={label} picture={picture} className="h-[260px] w-[420px] max-w-[60vw]" />}>
          <PictureFile label={label} picture={picture} className={cn("w-full min-w-[120px]", height)} />
        </ZoomOnHover>
        {captions && (
          <figcaption className="flex min-w-0 items-center gap-2 text-[11px] text-muted-foreground">
            <span className="truncate">{picture.flat ? t`One flat colour` : t`The picture`}</span>
            {size && <span className="ml-auto shrink-0 font-mono tabular-nums">{size}</span>}
          </figcaption>
        )}
      </figure>
      <figure className="flex min-w-0 flex-col gap-1">
        <ZoomOnHover label={t`See where it sits, larger`} side={zoomSide} zoom={<WhereItSits label={label} picture={picture} tone={tone} className="h-[260px] w-[420px] max-w-[60vw]" />}>
          <WhereItSits label={label} picture={picture} tone={tone} className={cn("w-full min-w-[120px]", height)} />
        </ZoomOnHover>
        {captions && <figcaption className="truncate text-[11px] text-muted-foreground">{t`Where it sits on the page`}</figcaption>}
      </figure>
    </div>
  )
}
