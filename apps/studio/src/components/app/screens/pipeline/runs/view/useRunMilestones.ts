import { useEffect, useRef, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { countText } from "./stepCopy"
import type { RunProgress } from "./useRunProgress"

const QUIET_MS = 30_000

/**
 * What the meter's polite live region says: the start, each step change, then at most one count every
 * 30 s and only after a quarter mark was passed. The bar itself is never a live region.
 */
export function useRunMilestones(progress: RunProgress | null): string {
  const { t, i18n } = useLingui()
  const [message, setMessage] = useState("")
  const last = useRef<{ step?: string; quarter: number; at: number; started: boolean }>({ quarter: 0, at: 0, started: false })

  const phase = progress?.phase
  const step = progress?.step
  const done = progress?.done
  const total = progress?.total

  useEffect(() => {
    if (!progress || phase === "idle" || phase === "queued") return
    const state = last.current
    const now = Date.now()
    if (!state.started) {
      state.started = true
      state.step = step
      state.at = now
      setMessage(t`${progress.stepLabel} started`)
      return
    }
    if (step !== state.step) {
      state.step = step
      state.quarter = 0
      state.at = now
      setMessage(t`Step ${progress.stepIndex} of ${progress.stepCount}: ${progress.stepLabel}`)
      return
    }
    if (done == null || total == null || total <= 0) return
    const quarter = Math.floor((done / total) * 4)
    if (quarter > state.quarter && now - state.at >= QUIET_MS) {
      state.quarter = quarter
      state.at = now
      setMessage(countText(i18n, done, total, progress.unit))
    }
    // The progress object is rebuilt every render; the fields in the list drive the effect.
  }, [phase, step, done, total])

  return message
}
