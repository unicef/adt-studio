import { LAB_ENABLED } from "../variants"

/**
 * Runtime measurements for the lab verify log (design §7, F25/F27): layout shift above 0.05 after a
 * not-run screen opens, and the Spotlight's empty share. Lab only; readable as `window.__labMeasures`
 * so a reviewer (or a headless check) can read them instead of eyeballing.
 */
export interface LabMeasure {
  text: string
  path: string
  at: number
}

declare global {
  interface Window {
    __labMeasures?: LabMeasure[]
  }
}

export function recordLabMeasure(text: string, warn = false) {
  if (!LAB_ENABLED || typeof window === "undefined") return
  const list = (window.__labMeasures ??= [])
  const entry = { text, path: window.location.pathname, at: Date.now() }
  const last = list[list.length - 1]
  if (last && last.text === text && last.path === entry.path) return
  list.push(entry)
  if (list.length > 200) list.shift()
  if (warn) console.warn(`[lab] ${text}`)
}

/**
 * Sums layout shifts (no recent input) for 5 s after a not-run screen mounts; above 0.05 it logs
 * `CLS {value} · {stage} · nrcanvas={v} · {w}×{h}`.
 */
export function watchLayoutShift(label: string): () => void {
  if (!LAB_ENABLED || typeof PerformanceObserver === "undefined") return () => {}
  let total = 0
  let observer: PerformanceObserver | null = null
  try {
    observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
        if (!entry.hadRecentInput) total += entry.value
      }
    })
    observer.observe({ type: "layout-shift", buffered: true })
  } catch {
    return () => {}
  }
  const timer = window.setTimeout(() => {
    observer?.disconnect()
    // eslint-disable-next-line lingui/no-unlocalized-strings -- lab measurement log (dev only), not UI text
    if (total > 0.05) recordLabMeasure(`CLS ${total.toFixed(3)} · ${label} · ${window.innerWidth}×${window.innerHeight}`, true)
  }, 5000)
  return () => {
    window.clearTimeout(timer)
    observer?.disconnect()
  }
}
