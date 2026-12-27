import { useAssistantPrefs, type AssistantId } from "@/hooks/use-assistant-prefs"

/** The assistant the person picked (Settings → Appearance, the onboarding's "Meet ADT"). */
export function useAssistantId(): AssistantId {
  const [prefs] = useAssistantPrefs()
  return prefs.assistant
}
