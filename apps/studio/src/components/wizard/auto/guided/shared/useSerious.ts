import { useAssistantPrefs } from "@/hooks/use-assistant-prefs"

/**
 * Serious mode: the assistant is a calm orb of light instead of the book wizard (the user's
 * preference, in Settings → Appearance and Add Book's top bar).
 */
export function useSerious(): boolean {
  const [prefs] = useAssistantPrefs()
  return prefs.serious
}
