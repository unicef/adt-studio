import { useState } from "react"
import { useBookRun, type StageState } from "@/hooks/use-book-run"

/** What Extract's cards say about their pictures while a run checks them. */
export type PictureCheck = "checking" | "checked"

const PICTURE_STEPS = ["image-filtering", "image-meaningfulness", "image-segmentation", "image-cropping"] as const

/**
 * The run's check of the pictures (board card 6): "checking" from its first part to its last, then "checked" until the
 * run's own end is off the screen. One answer for the whole book: which pages are already checked is not known (ledger
 * B10), so no card can say it before all of them. "checked" only follows a "checking" seen here: in a run started from
 * another window the parts can still read "done" from the run before. Nothing for a run that failed or was cancelled,
 * nor when the book has every part switched off.
 */
export function usePictureCheck(state: StageState, finished: boolean): PictureCheck | null {
  const { stepState } = useBookRun()
  const states = PICTURE_STEPS.map((step) => stepState(step))
  const read = stepState("extract")
  const running = state === "running"
  const [seen, setSeen] = useState(false)
  const over = states.every((state) => state === "done" || state === "skipped")
  const started = states.some((state) => state === "running" || state === "done")
  const possible = (running || state === "done") && (read === "done" || read === "skipped") && !states.includes("error")
  const checking = possible && running && started && !over
  if (checking && !seen) setSeen(true)
  if (!possible && seen) setSeen(false)
  if (checking) return "checking"
  return possible && seen && over && (running || finished) ? "checked" : null
}
