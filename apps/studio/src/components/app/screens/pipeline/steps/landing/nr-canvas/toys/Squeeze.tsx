import { cn } from "@/lib/utils"
import { clamp } from "../geometry"
import type { NrToyTrack } from "../model"
import { paperBox } from "./Paper"

/** The page reflows to one column below this width (CSS px). */
const STACK_BELOW = 560

/** Room kept right of the page for the dot's verb, so it never sits on the text. */
const VERB_ROOM = 220

/** The page at its widest (the same sheet the other toys show) and narrowest (a phone), centred in the box. */
export function squeezeBox(width: number, height: number) {
  const sheet = paperBox(width - VERB_ROOM, height, true)
  const phone = clamp(260, sheet.h * 0.5, sheet.w * 0.4)
  return { cx: width / 2, y: sheet.y, h: sheet.h, wide: sheet.w, phone, pad: sheet.pad, fs: sheet.fs }
}

export const squeezeWidth = (box: ReturnType<typeof squeezeBox>, amount: number) => box.wide - (box.wide - box.phone) * amount

/** The dot rides the page's right edge, half way down, from the widest page in to the phone. */
export function squeezeTrack(width: number, height: number): NrToyTrack {
  const box = squeezeBox(width, height)
  const y = box.y + box.h / 2
  return { x0: box.cx + box.wide / 2, y0: y, x1: box.cx + box.phone / 2, y1: y }
}

/**
 * Storyboard's toy, "squeeze": the page's real picture and text; dragging its edge in narrows it to a phone,
 * and the same content reflows live (one column on narrow screens). It shows what Storyboard is for — pages
 * that fit any screen — without the AI. Only the content shows: no browser frame or size labels.
 */
export function Squeeze({ width, height, amount, src, text }: { width: number; height: number; amount: number; src?: string; text: string }) {
  const box = squeezeBox(width, height)
  const w = squeezeWidth(box, amount)
  const stacked = w < STACK_BELOW
  return (
    <div aria-hidden className="absolute inset-0">
      <div
        className={cn(
          "absolute flex overflow-hidden rounded-[12px] bg-white text-zinc-900 shadow-[0_18px_40px_-22px_rgba(15,23,42,0.45)] ring-1 ring-zinc-200",
          stacked ? "flex-col" : "flex-row items-center",
        )}
        style={{ left: box.cx - w / 2, top: box.y, width: w, height: box.h, fontSize: box.fs, padding: box.pad, gap: box.pad * 0.9 }}
      >
        {src && (
          <div className={cn("shrink-0 overflow-hidden rounded-[8px] bg-zinc-100", stacked ? "h-[42%] w-full" : "h-full w-[42%]")}>
            <img src={src} alt="" className="size-full object-cover" draggable={false} />
          </div>
        )}
        <p
          dir="auto"
          className={cn(
            "min-h-0 flex-1 overflow-hidden leading-[1.6]",
            stacked ? "text-[1.05em] [mask-image:linear-gradient(to_bottom,black_80%,transparent)]" : "text-[1.3em]",
          )}
        >
          {text}
        </p>
      </div>
    </div>
  )
}
