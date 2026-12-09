import { useCallback, useRef, useState } from "react"
import { setAssistantPrefs, useAssistantPrefs, type AssistantId } from "@/hooks/use-assistant-prefs"

/**
 * A pick the person just made. One-off reactions key on `n`, so they play once per real pick and never
 * on a re-render, on mount, or when the assistant changes elsewhere (another window, Add Book's top bar).
 */
export interface Pick {
  id: AssistantId
  n: number
}

/** Drops the pick once the saved assistant changed elsewhere, so returning to it never replays the cheer. */
export function settlePick(pick: Pick | null, saved: AssistantId): Pick | null {
  return pick && pick.id !== saved ? null : pick
}

/** Whether `pick` is a reaction `id` should play (the person just picked it). */
export function reactsTo(pick: Pick | null, id: AssistantId): pick is Pick {
  return pick !== null && pick.id === id
}

/**
 * The picker's state for one screen (Settings → Appearance, the onboarding step): the last pick
 * made here, `made` (how many picks were made here; unlike `pick`, it stays when the pick is dropped,
 * so it keys what plays per pick), and `choose`, which saves the assistant and records the pick.
 */
export function useJustPicked() {
  const [prefs] = useAssistantPrefs()
  const [pick, setPick] = useState<Pick | null>(null)
  // The count only goes up (even after a pick is dropped), so every pick has its own key.
  const count = useRef(0)
  const [made, setMade] = useState(0)
  const settled = settlePick(pick, prefs.assistant)
  // Dropped during render, so no child ever sees the stale pick next to the new assistant.
  if (settled !== pick) setPick(settled)
  const choose = useCallback((id: AssistantId) => {
    setAssistantPrefs({ assistant: id })
    count.current += 1
    setMade(count.current)
    setPick({ id, n: count.current })
  }, [])
  return { pick: settled, made, choose }
}
