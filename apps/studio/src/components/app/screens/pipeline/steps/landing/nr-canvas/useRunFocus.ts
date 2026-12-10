import { useEffect, useReducer, useRef, useState } from "react"
import { useVariant } from "@/components/app/lab/variants"
import { prefersReducedMotion } from "@/lib/utils"
import type { NrStageModel } from "./model"
import { nextFocus, type FocusState } from "./runFocus"

export interface RunFocus {
  mode: "off" | "a" | "b" | "c"
  /** Following a run (lab `runfocus` on, the stage running, per-item data). */
  on: boolean
  focusKey: string | null
  /** The newest arrival (Lens) and recent arrivals with their time (Arrivals board). */
  latest: string | null
  arrivals: ReadonlyMap<string, number>
  paused: boolean
  setPaused: (paused: boolean) => void
}

const FRESH_MS = 4000

/** Lab `runfocus` (quiz-streaming design §3.1): which item just arrived, with the dwell and Pause rules. */
export function useRunFocus<T extends { key: string }>(model: NrStageModel<T>): RunFocus {
  const mode = useVariant("runfocus")
  const live = model.live
  const itemDone = live?.itemDone
  const on = mode !== "off" && live?.phase === "running" && !!itemDone
  const all = model.heroItem ? [model.heroItem, ...model.items] : [...model.items]
  const pageOf = (item: T) => (item as { pageNumber?: number }).pageNumber ?? 0
  const order = [...all].sort((a, b) => pageOf(a) - pageOf(b)).map((item) => item.key)
  const doneKeys = on && itemDone ? all.filter((item) => itemDone(item)).map((item) => item.key) : []
  const signature = doneKeys.join(",")
  const dwell = prefersReducedMotion() ? 5000 : 2500
  const [paused, setPaused] = useState(false)
  const state = useRef<FocusState | null>(null)
  const orderRef = useRef(order)
  orderRef.current = order
  const [, render] = useReducer((count: number) => count + 1, 0)

  useEffect(() => {
    if (!on) {
      state.current = null
      return
    }
    state.current = nextFocus(state.current, new Set(signature ? signature.split(",") : []), orderRef.current, performance.now(), dwell, paused)
    render()
  }, [on, signature, paused, dwell])

  // A waiting arrival takes the focus once the dwell has passed; New chips fade after 4 s.
  useEffect(() => {
    if (!on) return
    const timer = window.setInterval(() => {
      const current = state.current
      if (!current) return
      const now = performance.now()
      if (current.pending && !paused && now - current.swappedAt >= dwell) {
        state.current = nextFocus(current, current.done, orderRef.current, now, dwell, false)
        render()
      } else if ([...current.arrivals.values()].some((at) => now - at < FRESH_MS + 1000)) render()
    }, 500)
    return () => window.clearInterval(timer)
  }, [on, paused, dwell])

  const current = state.current
  const now = typeof performance === "undefined" ? 0 : performance.now()
  const arrivals = new Map([...(current?.arrivals ?? new Map<string, number>())].filter(([, at]) => now - at < FRESH_MS))
  let latest: string | null = null
  let latestAt = -Infinity
  for (const [key, at] of current?.arrivals ?? []) if (at >= latestAt) [latest, latestAt] = [key, at]
  return { mode, on, focusKey: on ? (current?.focusKey ?? null) : null, latest: on ? latest : null, arrivals: on ? arrivals : new Map(), paused, setPaused }
}
