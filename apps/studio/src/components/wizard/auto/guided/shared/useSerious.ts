import { useAssistantPrefs } from "@/hooks/use-assistant-prefs"
import { useLab } from "../lab/LabContext"

/**
 * Serious mode: the assistant is a calm orb of light instead of the book wizard (the user's
 * preference, in Settings → Appearance and Add Book's top bar). In the dev lab, `?assistant=`
 * overrides it.
 */
export function useSerious(): boolean {
  const [prefs] = useAssistantPrefs()
  const forced = useLab()?.values.assistant
  if (forced === "wizard") return false
  if (forced === "serious") return true
  return prefs.serious
}
