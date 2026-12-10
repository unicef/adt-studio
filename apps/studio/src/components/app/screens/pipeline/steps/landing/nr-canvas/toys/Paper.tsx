import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { clamp } from "../geometry"

/** A page of the book as a sheet of paper: centred, as wide as reads well, never taller than the box. */
export function paperBox(width: number, height: number, picture: boolean) {
  const w = Math.min(width * 0.9, picture ? 980 : 760, height * (picture ? 1.7 : 1.9))
  const h = Math.min(height * 0.94, w / (picture ? 1.55 : 1.7))
  const pad = clamp(20, w * 0.05, 44)
  const picW = picture ? w * 0.4 : 0
  const gap = picture ? pad * 0.9 : 0
  const textX = pad + picW + gap
  return { x: (width - w) / 2, y: (height - h) / 2, w, h, pad, picW, textX, textW: w - textX - pad, fs: clamp(16, w / 40, 23) }
}

export type PaperBox = ReturnType<typeof paperBox>

/** The sheet itself: the real picture on the left (when there is one) and the toy's text on the right. */
export function Paper({ box, src, children, className }: { box: PaperBox; src?: string; children: ReactNode; className?: string }) {
  return (
    <div
      className={cn("absolute rounded-[12px] bg-white text-zinc-900 shadow-[0_18px_40px_-22px_rgba(15,23,42,0.45)] ring-1 ring-zinc-200", className)}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, fontSize: box.fs }}
    >
      {src && (
        <div aria-hidden className="absolute overflow-hidden rounded-[8px] bg-zinc-100" style={{ left: box.pad, top: box.pad, width: box.picW, height: box.h - box.pad * 2 }}>
          <img src={src} alt="" className="size-full object-cover" draggable={false} />
        </div>
      )}
      <div className="absolute flex flex-col justify-center" style={{ left: box.textX, top: box.pad, width: box.textW, height: box.h - box.pad * 2 }}>
        {children}
      </div>
    </div>
  )
}
