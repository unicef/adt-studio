import { useId } from "react"
import { clamp } from "../geometry"
import type { NrToyTrack } from "../model"
import type { SheetBox, SheetLayers } from "../stages/extractToy"

/** Viewbox height of each layer's SVG; widths follow the sheet ratio. */
const VB = 1000
const ramp = (amount: number, from: number, to: number) => clamp(0, (amount - from) / (to - from), 1)

/** The resting sheet: as large as the box allows, centred, with room for the dot and its verb on the right. */
export function pullApartBox(width: number, height: number, ratio: number) {
  const h = Math.min(height * 0.94, (width * 0.72) / ratio)
  const w = h * ratio
  return { x: (width - w) / 2, y: (height - h) / 2, w, h }
}

/** The dot rests by the sheet's right edge and is pulled straight up. */
export function pullApartTrack(width: number, height: number, ratio: number): NrToyTrack {
  const box = pullApartBox(width, height, ratio)
  const y0 = box.y + box.h * 0.62
  return { x0: box.x + box.w + 30, y0, x1: box.x + box.w + 30, y1: y0 - box.h * 0.42 }
}

interface Layer {
  key: string
  boxes: readonly SheetBox[]
  /** The paper: it carries the whole page at rest, the edge lines and any background picture. */
  paper?: boolean
}

/**
 * Extract's toy, "pull apart": the real page (or spread) lifts into its layers — the paper with its page
 * numbers, the text blocks, the pictures — each cut from the page image by its PDF layout boxes, so at
 * rest the stack is exactly the page. The amount tilts the stack back and spreads the layers apart. Only the
 * page's own content shows: no outlines or labels on the layers.
 */
export function PullApart({
  width,
  height,
  amount,
  layers,
  srcFor,
}: {
  width: number
  height: number
  amount: number
  layers: SheetLayers
  srcFor: (page: number) => string
}) {
  const id = useId()
  const box = pullApartBox(width, height, layers.ratio)
  const vw = layers.ratio * VB
  const tilt = amount * 55
  const spin = amount * (layers.ratio > 1 ? -10 : -22)
  const gap = box.h * 0.26 * amount
  const stack: Layer[] = [
    { key: "paper", boxes: [...layers.backgrounds, ...layers.edges], paper: true },
    ...(layers.text.length ? [{ key: "text", boxes: layers.text }] : []),
    ...(layers.pictures.length ? [{ key: "pictures", boxes: layers.pictures }] : []),
  ]
  const images = (clip?: string) =>
    layers.pages.map((page) => (
      <image key={page.page} href={srcFor(page.page)} x={page.x * vw} y={0} width={page.w * vw} height={VB} preserveAspectRatio="none" clipPath={clip ? `url(#${clip})` : undefined} />
    ))
  const rects = (boxes: readonly SheetBox[]) =>
    boxes.map((b, index) => <rect key={index} x={b.x * vw} y={b.y * VB} width={b.w * vw} height={b.h * VB} />)

  return (
    <div aria-hidden className="absolute inset-0 [perspective:1800px]">
      <div
        className="absolute [transform-style:preserve-3d]"
        style={{ left: box.x, top: box.y, width: box.w, height: box.h, transform: `rotateX(${tilt}deg) rotateZ(${spin}deg) scale(${1 - 0.16 * amount})` }}
      >
        {stack.map((layer, index) => {
          const clip = `${id}-${layer.key}`
          return (
            <div
              key={layer.key}
              className="absolute inset-0 [transform-style:preserve-3d]"
              style={{ transform: `translateZ(${(index - (stack.length - 1) / 2) * gap}px)` }}
            >
              <svg
                viewBox={`0 0 ${vw} ${VB}`}
                preserveAspectRatio="none"
                className="absolute inset-0 size-full overflow-visible"
                style={layer.paper ? { filter: "drop-shadow(0 10px 22px rgba(15,23,42,0.18))" } : undefined}
              >
                <defs>
                  <clipPath id={clip}>{rects(layer.boxes)}</clipPath>
                </defs>
                {layer.paper && <rect width={vw} height={VB} fill="#fff" />}
                {layer.paper && <g opacity={1 - ramp(amount, 0.02, 0.2)}>{images()}</g>}
                {images(clip)}
              </svg>
            </div>
          )
        })}
      </div>
    </div>
  )
}
