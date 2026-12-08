import { useAssistantPrefs, type AssistantId } from "@/hooks/use-assistant-prefs"

/**
 * Serious mode: the assistant is a calm orb of light instead of a book character (the "Calm
 * light" choice in Settings → Appearance and Add Book's top bar).
 */
export function useSerious(): boolean {
  const [prefs] = useAssistantPrefs()
  return prefs.assistant === "orb"
}

/** The assistant the person picked (`orb` is serious mode's calm light). */
export function useAssistantId(): AssistantId {
  const [prefs] = useAssistantPrefs()
  return prefs.assistant
}
