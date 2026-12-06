import { useEffect, useRef, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import type { CreateRun } from "../shared/useCreateRun"

/** Where the ending is: still working, or set up (four ways). A failed run has no ending: step 4 stays editable. */
type EndKind = "saving" | "started" | "no-ai" | "split" | "warning"

export function endKind(run: CreateRun): EndKind {
  if (run.status === "saving" || run.status === "extracting") return "saving"
  if (run.warning) return "warning"
  if (run.split) return "split"
  return run.extract ? "started" : "no-ai"
}

/** The book's state in a few words: the card's eyebrow and the bottom bar say the same. */
export function useEndStatus(run: CreateRun | null): { text: string; tone: "busy" | "ok" | "warn" | "idle" } {
  const { t } = useLingui()
  if (!run || run.status === "failed") return { text: t`Ready to set up`, tone: "idle" }
  const k = endKind(run)
  if (k === "saving") return { text: t`Setting up`, tone: "busy" }
  if (k === "no-ai") return { text: t`Set up · needs an AI provider`, tone: "warn" }
  if (k === "warning") return { text: t`Set up · one thing left`, tone: "warn" }
  return { text: t`Book set up`, tone: "ok" }
}

/** True once the run turned done while this was on screen (for one-time entrance moments). */
export function useBecameDone(run: CreateRun | null) {
  const done = run?.status === "done"
  const was = useRef(done)
  const [became, setBecame] = useState(false)
  useEffect(() => {
    if (done && !was.current) setBecame(true)
    was.current = done
  }, [done])
  return became
}

// eslint-disable-next-line lingui/no-unlocalized-strings -- a media query, never shown
const SHORT = "(max-height: 820px)"
/** The window is short (a 1280×800 laptop): step 4 tightens so it fits above the bottom bar. */
export function useShortWindow() {
  const [short, setShort] = useState(() => typeof window !== "undefined" && window.matchMedia(SHORT).matches)
  useEffect(() => {
    const q = window.matchMedia(SHORT)
    const on = () => setShort(q.matches)
    q.addEventListener("change", on)
    return () => q.removeEventListener("change", on)
  }, [])
  return short
}
