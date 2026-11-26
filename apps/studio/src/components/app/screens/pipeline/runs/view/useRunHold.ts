import { useCallback, useEffect, useSyncExternalStore } from "react"

/**
 * Keeps a stage on its run view (Spotlight or Fill-in, lab `runview`) from the moment a run is shown
 * there until the user presses a button or leaves the stage, so not run → running → done never swaps the
 * screen by itself. Replaces the 15 s window of `useRunFinished` for these views. Not stored: a reload
 * after the finish opens the results screen.
 *
 * - "watching": a run view is showing this stage's active run.
 * - "finished" / "stopped": the run ended (done, or cancelled / failed) while the view was showing it.
 */
export type HoldStatus = "watching" | "finished" | "stopped"

const holds = new Map<string, HoldStatus>()
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function set(slug: string, status: HoldStatus | null) {
  if ((holds.get(slug) ?? null) === status) return
  if (status) holds.set(slug, status)
  else holds.delete(slug)
  emit()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Whether a run view is holding this stage (the step keeps showing it instead of the results). */
export function useRunHeld(slug: string): HoldStatus | null {
  return useSyncExternalStore(subscribe, () => holds.get(slug) ?? null)
}

/** True when a run view is showing this stage's run, so "finished elsewhere" toasts can stay quiet. */
export function isRunWatched(slug: string): boolean {
  return holds.has(slug)
}

/**
 * Called by the run view itself. `active` is the stage's run state; `ended` says how it ended
 * ("done" or anything else). Unmounting (leaving the stage) drops the hold.
 */
export function useArmRunHold(slug: string, active: boolean, enabled: boolean, endedDone: boolean) {
  const status = useRunHeld(slug)
  useEffect(() => {
    if (!enabled) return
    if (active) set(slug, "watching")
    else if (holds.get(slug) === "watching") set(slug, endedDone ? "finished" : "stopped")
  }, [slug, active, enabled, endedDone])
  useEffect(() => {
    if (!enabled) return
    return () => set(slug, null)
  }, [slug, enabled])
  const dismiss = useCallback(() => set(slug, null), [slug])
  return { status: enabled ? status : null, dismiss }
}

const resultLines = new Map<string, string>()
const resultListeners = new Set<() => void>()

/** The stage's finished line ("11 pictures described"), published by its canvas model for the run slot. */
export function publishResultLine(slug: string, line: string | null | undefined) {
  if ((resultLines.get(slug) ?? null) === (line ?? null)) return
  if (line) resultLines.set(slug, line)
  else resultLines.delete(slug)
  for (const listener of resultListeners) listener()
}

export function useResultLine(slug: string): string | null {
  return useSyncExternalStore(
    (listener) => {
      resultListeners.add(listener)
      return () => resultListeners.delete(listener)
    },
    () => resultLines.get(slug) ?? null,
  )
}

const startedHere = new Set<string>()

/** R08: the run button on this screen was pressed — only then does the meter take focus when it appears. */
export function markRunStartedHere(slug: string) {
  startedHere.add(slug)
}

/** Reads and clears the flag (the meter that appears for this run takes focus once). */
export function takeRunStartedHere(slug: string): boolean {
  const here = startedHere.has(slug)
  startedHere.delete(slug)
  return here
}
