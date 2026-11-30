/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import { useRef, useState } from "react"
import type { SetupDecided } from "@adt/types"
import { useWizardForm } from "../../../core/wizardForm"
import { applySettings } from "../../engine/answers"
import { morph } from "../shared/motion"
import type { CreateRun, useCreateRun } from "../shared/useCreateRun"

export const END_STATES = [
  { value: "real", label: "Real" },
  { value: "started", label: "Started" },
  { value: "no-ai", label: "No AI provider" },
  { value: "split", label: "Split" },
  { value: "warning", label: "Didn't start" },
  { value: "saving", label: "Still saving" },
  { value: "failed", label: "Failed" },
  { value: "taken", label: "Name taken" },
] as const

export type EndState = (typeof END_STATES)[number]["value"]

/**
 * The create run, canned: the same shape as useCreateRun, but nothing is saved. It goes
 * saving → starting → the state picked in the toolbar, with short pauses, so the ending can be
 * reached (and replayed) as often as wanted without making books.
 */
export function useMockCreate(state: EndState, onOpen: (name: string) => void): ReturnType<typeof useCreateRun> {
  const form = useWizardForm()
  const [runs, setRuns] = useState<CreateRun[]>([])
  const timers = useRef<number[]>([])
  const later = (ms: number, fn: () => void) => {
    timers.current.push(window.setTimeout(() => morph(fn), ms))
  }

  const start = async (settings: SetupDecided) => {
    applySettings(form, settings)
    const values = form.state.values
    const name = values.label.trim() || "Sample book"
    const n = runs.length
    const split = state === "split" || values.scope === "split"
    const extract = state === "started" || state === "warning"
    const patch = (p: Partial<CreateRun>) => setRuns((rs) => rs.map((r) => (r.n === n ? { ...r, ...p } : r)))
    setRuns((rs) => [...rs, { n, name, extract, split, status: "saving" }])
    if (state === "saving") return
    if (state === "failed") return later(1300, () => patch({ status: "failed", failure: { kind: "failed", detail: "Lab: the server said 500 (simulated)." } }))
    if (state === "taken") return later(900, () => patch({ status: "failed", failure: { kind: "taken", detail: "Lab: a book with this name exists (simulated)." } }))
    const label = `lab-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`
    if (!extract) return later(1300, () => patch({ status: "done", label }))
    later(1100, () => patch({ status: "extracting", label }))
    later(2300, () => patch(state === "warning" ? { status: "done", warning: "Lab: the extraction queue didn't answer (simulated)." } : { status: "done" }))
  }

  const last = runs[runs.length - 1]
  return {
    runs,
    start,
    reset: () => {
      for (const t of timers.current) window.clearTimeout(t)
      timers.current = []
      setRuns([])
    },
    locked: !!last && last.status !== "failed",
    open: (label: string) => onOpen(label),
  }
}
