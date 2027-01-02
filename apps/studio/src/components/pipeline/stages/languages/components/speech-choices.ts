import { useState } from "react"
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import type { ModelChoiceFieldState, SpeechChoicesResponse, TextMapChoicesWrite, VoicesChoicesWrite } from "@adt/types"
import { api, type VoiceMapEntry } from "@/api/client"
import { toast } from "@/components/ui/sonner"
import { useModelChoiceErrorMessage } from "@/components/app/screens/settings/modelChoices"

/**
 * SPEC-0011 S (G3): the global Speech maps are edited here from a book page.
 * Each entry the user changes is saved as its own choice in the Settings
 * overlay with the revision it was loaded at; an untouched entry keeps
 * following the shipped file. The draft is a set of per-entry edits laid over
 * the server's values, so a refetch (after a conflict, a Reset or a save
 * elsewhere) updates untouched entries and never drops an edit.
 */

export const SPEECH_CHOICES_QUERY_KEY = ["speech-choices"] as const

const has = (map: object | undefined, key: string) => !!map && Object.prototype.hasOwnProperty.call(map, key)
const chosen = (state: ModelChoiceFieldState | undefined) => !!state && state.state !== "absent"

/** Every read that shows a Speech map, and the shared Settings revision. */
export function refreshSpeechReads(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: SPEECH_CHOICES_QUERY_KEY }),
    queryClient.invalidateQueries({ queryKey: ["voice-mappings"] }),
    queryClient.invalidateQueries({ queryKey: ["speech-instructions"] }),
    queryClient.invalidateQueries({ queryKey: ["core-tts-profiles"] }),
    queryClient.invalidateQueries({ queryKey: ["model-choices"] }),
  ])
}

export function useSpeechChoices() {
  return useQuery({ queryKey: SPEECH_CHOICES_QUERY_KEY, queryFn: () => api.getSpeechChoices() })
}

/** Send, record the answer, and report a failure both inline and as a toast.
 * A failure is rethrown so a Save & re-run does not run on unsaved settings. */
function useSpeechCommit() {
  const queryClient = useQueryClient()
  const errorMessage = useModelChoiceErrorMessage()
  const [error, setError] = useState<string | null>(null)
  const commit = async (send: () => Promise<SpeechChoicesResponse>, fallback: string) => {
    try {
      const response = await send()
      queryClient.setQueryData(SPEECH_CHOICES_QUERY_KEY, response)
      setError(null)
      await refreshSpeechReads(queryClient)
      return response
    } catch (caught) {
      const message = errorMessage(caught, fallback)
      setError(message)
      toast.error(message)
      await refreshSpeechReads(queryClient)
      throw caught
    }
  }
  return { error, commit }
}

type TextEdit = { action: "set"; value: string } | { action: "remove" }
export type TextSpeechMap = "instructions" | "core_tts_profiles"

/** The instructions or Core TTS profiles editor's draft over the server values. */
export function useTextMapDraft(map: TextSpeechMap) {
  const query = useSpeechChoices()
  const { t } = useLingui()
  const { error, commit } = useSpeechCommit()
  const [edits, setEdits] = useState<Record<string, TextEdit>>({})
  const [resetting, setResetting] = useState(false)
  const effective = query.data?.effective[map] ?? {}
  const shipped = query.data?.shipped[map] ?? {}
  const states = query.data?.choices.speech?.[map] ?? {}

  const entries: Record<string, string> = { ...effective }
  for (const [key, edit] of Object.entries(edits)) {
    if (edit.action === "remove") delete entries[key]
    else entries[key] = edit.value
  }

  const drop = (key: string) => setEdits((current) => {
    const next = { ...current }
    delete next[key]
    return next
  })
  /** Typing the value the server already has is no change. */
  const update = (key: string, value: string) => {
    if (has(effective, key) && effective[key] === value) drop(key)
    else setEdits((current) => ({ ...current, [key]: { action: "set", value } }))
  }
  const remove = (key: string) => {
    if (has(effective, key)) setEdits((current) => ({ ...current, [key]: { action: "remove" } }))
    else drop(key)
  }
  const add = (key: string) => {
    if (!key || has(entries, key)) return
    setEdits((current) => ({ ...current, [key]: { action: "set", value: "" } }))
  }

  const send = (changes: TextMapChoicesWrite["changes"]) => () => map === "instructions"
    ? api.updateSpeechInstructions(changes, query.data?.choices.revision ?? 0)
    : api.updateCoreTtsProfiles(changes, query.data?.choices.revision ?? 0)
  const save = async () => {
    const changes = Object.entries(edits).map(([language, edit]) =>
      edit.action === "set" ? { language, action: "set" as const, value: edit.value } : { language, action: "remove" as const })
    if (changes.length === 0) return
    await commit(send(changes), t`The speech settings couldn't be saved.`)
    setEdits({})
  }
  /** Reset removes the user's choice: the shipped entry applies again. */
  const reset = async (key: string) => {
    setResetting(true)
    try {
      await commit(send([{ language: key, action: "reset" }]), t`Unable to restore the shipped value.`)
      drop(key)
      toast.success(t`Shipped value restored.`)
    } catch { /* reported inline and as a toast; the draft is kept */ } finally { setResetting(false) }
  }

  return {
    isLoading: query.isLoading,
    entries,
    dirty: Object.keys(edits).length > 0,
    error,
    resetting,
    update,
    remove,
    add,
    save,
    reset,
    /** The user's own choice over a shipped entry: Reset brings the shipped one back. */
    canReset: (key: string) => chosen(states[key]) && has(shipped, key) && !has(edits, key),
    /** Shipped entries the user removed, which Reset restores. */
    removedShipped: Object.keys(states)
      .filter((key) => chosen(states[key]) && (states[key] as { value: unknown }).value === null && has(shipped, key) && !has(edits, key))
      .sort(),
  }
}

export interface VoiceCell {
  voice: string
  label?: string
}

const cellOf = (entry?: VoiceMapEntry): VoiceCell =>
  typeof entry === "string"
    ? { voice: entry }
    : { voice: entry?.primary.voice ?? "", label: entry?.primary.label }

type VoiceEdit = { provider: string; language: string; cell: VoiceCell | null }
const voiceKey = (provider: string, language: string) => JSON.stringify([provider, language])

/** The voice mappings editor's draft: one edit per provider and language cell. */
export function useVoiceMapDraft(providers: readonly string[]) {
  const query = useSpeechChoices()
  const { t } = useLingui()
  const { error, commit } = useSpeechCommit()
  const [edits, setEdits] = useState<Record<string, VoiceEdit>>({})
  const [addedLanguages, setAddedLanguages] = useState<string[]>([])
  const [resetting, setResetting] = useState(false)
  const effective = query.data?.effective.voices ?? {}
  const shipped = query.data?.shipped.voices ?? {}
  const states = query.data?.choices.speech?.voices ?? {}

  const cell = (provider: string, language: string): VoiceCell => {
    const edit = edits[voiceKey(provider, language)]
    if (edit) return edit.cell ?? { voice: "" }
    return cellOf(effective[provider]?.[language])
  }
  const setCell = (provider: string, language: string, value: VoiceCell | null) =>
    setEdits((current) => ({ ...current, [voiceKey(provider, language)]: { provider, language, cell: value } }))
  const update = (provider: string, language: string, voice: string, label?: string) =>
    setCell(provider, language, { voice, ...(label && label !== voice ? { label } : {}) })
  const removeLanguage = (language: string) => {
    setAddedLanguages((current) => current.filter((added) => added !== language))
    setEdits((current) => {
      const next = { ...current }
      for (const provider of providers) {
        if (has(effective[provider], language)) next[voiceKey(provider, language)] = { provider, language, cell: null }
        else delete next[voiceKey(provider, language)]
      }
      return next
    })
  }

  const languages = new Set<string>(addedLanguages)
  for (const provider of providers) for (const language of Object.keys(effective[provider] ?? {})) languages.add(language)
  for (const edit of Object.values(edits)) if (edit.cell) languages.add(edit.language)
  // A row stays while any cell is mapped or being edited; only Remove hides it.
  const visible = [...languages].filter((language) => addedLanguages.includes(language)
    || providers.some((provider) => {
      const edit = edits[voiceKey(provider, language)]
      return edit ? edit.cell !== null : has(effective[provider], language)
    }))
  visible.sort((a, b) => a === "default" ? -1 : b === "default" ? 1 : a.localeCompare(b))
  const addLanguage = (language: string) => {
    if (!language || visible.includes(language)) return
    setAddedLanguages((current) => [...current, language])
  }

  /** As before, a blank voice is no mapping, and only ElevenLabs keeps a label. */
  const changes = (): VoicesChoicesWrite["changes"] => Object.values(edits).flatMap((edit): VoicesChoicesWrite["changes"] => {
    const voice = edit.cell?.voice.trim() ?? ""
    const present = has(effective[edit.provider], edit.language)
    if (!voice) return present ? [{ provider: edit.provider, language: edit.language, action: "remove" as const }] : []
    const label = edit.provider === "elevenlabs" ? edit.cell?.label?.trim() : undefined
    const value: VoiceMapEntry = label ? { primary: { voice, label } } : voice
    if (present && JSON.stringify(cellOf(effective[edit.provider][edit.language])) === JSON.stringify(cellOf(value))) return []
    return [{ provider: edit.provider, language: edit.language, action: "set" as const, value }]
  })
  const dirty = Object.keys(edits).length > 0 || addedLanguages.length > 0
  const save = async () => {
    const pending = changes()
    if (pending.length > 0) {
      await commit(() => api.updateVoiceMappings(pending, query.data?.choices.revision ?? 0), t`The speech settings couldn't be saved.`)
    }
    setEdits({})
    setAddedLanguages([])
  }
  const reset = async (provider: string, language: string) => {
    setResetting(true)
    try {
      await commit(() => api.updateVoiceMappings([{ provider, language, action: "reset" }], query.data?.choices.revision ?? 0), t`Unable to restore the shipped value.`)
      setEdits((current) => {
        const next = { ...current }
        delete next[voiceKey(provider, language)]
        return next
      })
      toast.success(t`Shipped value restored.`)
    } catch { /* reported inline and as a toast; the draft is kept */ } finally { setResetting(false) }
  }

  return {
    isLoading: query.isLoading,
    languages: visible,
    cell,
    update,
    removeLanguage,
    addLanguage,
    dirty,
    error,
    resetting,
    save,
    reset,
    canReset: (provider: string, language: string) =>
      chosen(states[provider]?.[language]) && has(shipped[provider], language) && !edits[voiceKey(provider, language)],
    /** Shipped mappings the user removed, which Reset restores. */
    removedShipped: Object.entries(states).flatMap(([provider, byLanguage]) => Object.entries(byLanguage)
      .filter(([language, state]) => chosen(state) && (state as { value: unknown }).value === null && has(shipped[provider], language) && !edits[voiceKey(provider, language)])
      .map(([language]) => ({ provider, language })))
      .sort((a, b) => a.language.localeCompare(b.language) || a.provider.localeCompare(b.provider)),
  }
}
