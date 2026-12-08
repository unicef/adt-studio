import { useEffect, useRef, useState, type CSSProperties } from "react"
import { prefersReducedMotion } from "@/lib/utils"
import { useSerious } from "../shared/useSerious"

const COLORS = ["var(--brand-400)", "var(--brand-600)", "#fbbf24", "#34d399", "#f472b6", "#a78bfa"]

/** No burst with reduced motion, or in serious mode. */
export function Confetti({ on, count = 18, spread = 110 }: { on: boolean; count?: number; spread?: number }) {
  const serious = useSerious()
  const was = useRef(on)
  const [burst, setBurst] = useState(0)
  useEffect(() => {
    if (on && !was.current && !prefersReducedMotion() && !serious) setBurst((b) => b + 1)
    was.current = on
  }, [on, serious])
  if (!burst || serious) return null
  return (
    <span key={burst} aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 z-0">
      {Array.from({ length: count }, (_, i) => {
        const a = (i / count) * Math.PI * 2 + (i % 3) * 0.3
        const d = spread * (0.55 + ((i * 37) % 45) / 100)
        return (
          <span
            key={i}
            className="absolute left-0 top-0 block rounded-[2px] opacity-0 animate-gd-end-confetti motion-reduce:hidden"
            style={{ width: i % 2 ? 7 : 5, height: i % 2 ? 11 : 8, background: COLORS[i % COLORS.length], "--x": `${Math.cos(a) * d}px`, "--y": `${Math.sin(a) * d * 0.7 - 40}px`, "--r": `${(i * 47) % 360}deg`, animationDelay: `${(i % 5) * 25}ms` } as CSSProperties}
          />
        )
      })}
    </span>
  )
}
