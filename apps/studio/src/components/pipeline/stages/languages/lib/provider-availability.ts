/** Which TTS providers a speech-settings dropdown may offer. */

type TtsAvailability = (modality: "tts", modelId: string) => boolean

/**
 * Whether `option` should be greyed out and unselectable. Mirror the Speech
 * Run check, which accepts credentials held in the browser or on the server.
 * The provider already saved for this language remains selectable even when
 * unavailable, so an imported book's configuration remains accessible.
 */
export function isProviderOptionDisabled(
  option: string,
  current: string,
  isAvailable: TtsAvailability,
): boolean {
  if (option === current) return false
  if (!["openai", "azure", "gemini", "elevenlabs"].includes(option)) return true
  // eslint-disable-next-line lingui/no-unlocalized-strings -- qualified model identifier, never rendered
  return !isAvailable("tts", `${option}:default`)
}
