/**
 * SPEC-0011 S cut G3: lay the user's committed Speech choices over a shipped
 * map. A choice replaces the entry with the same key; a `null` choice deletes
 * it, so resolution falls to the base language or `default` exactly as when
 * the entry is missing from the file. Keys are compared as written, as the
 * resolvers already do; nothing is normalized or restricted here.
 */
import type { ModelChoiceFieldState, ModelChoicesSnapshot, VoiceMapEntry } from "@adt/types"

export function layTextChoices(shipped: Record<string, string>, choices: Record<string, string | null>): Record<string, string> {
  const merged: Record<string, string> = { ...shipped }
  for (const [key, value] of Object.entries(choices)) {
    if (value === null) delete merged[key]
    else merged[key] = value
  }
  return merged
}

export function layVoiceChoices(
  shipped: Record<string, Record<string, VoiceMapEntry>>,
  choices: Record<string, Record<string, unknown>>,
): Record<string, Record<string, VoiceMapEntry>> {
  const merged: Record<string, Record<string, VoiceMapEntry>> = { ...shipped }
  for (const [provider, languages] of Object.entries(choices)) {
    const shippedEntries = Object.prototype.hasOwnProperty.call(merged, provider) ? merged[provider] : undefined
    const entries: Record<string, VoiceMapEntry> = { ...(shippedEntries ?? {}) }
    for (const [language, value] of Object.entries(languages)) {
      if (value === null) delete entries[language]
      else entries[language] = value as VoiceMapEntry
    }
    // As the shipped parser does, a provider left without entries is omitted.
    if (Object.keys(entries).length > 0) merged[provider] = entries
    else delete merged[provider]
  }
  return merged
}

/** The committed Speech values of one choices snapshot, in the shape the lay
 * functions take, so a response pairs its values with the revision they were
 * resolved from. Absent entries are skipped; `null` stays a removal. */
export function speechOverridesFromSnapshot(snapshot: ModelChoicesSnapshot): {
  voices: Record<string, Record<string, unknown>>
  instructions: Record<string, string | null>
  core_tts_profiles: Record<string, string | null>
} {
  const values = <T>(entries: Record<string, ModelChoiceFieldState>): Record<string, T> =>
    Object.fromEntries(Object.entries(entries).flatMap(([key, entry]) => entry.state === "absent" ? [] : [[key, entry.value as T]]))
  const speech = snapshot.speech ?? { voices: {}, instructions: {}, core_tts_profiles: {} }
  return {
    voices: Object.fromEntries(Object.entries(speech.voices).map(([provider, entries]) => [provider, values<unknown>(entries)])),
    instructions: values<string | null>(speech.instructions),
    core_tts_profiles: values<string | null>(speech.core_tts_profiles),
  }
}
