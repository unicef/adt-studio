import { useCallback, useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { api, type WordTimestamp, type WordTimestampEditGuard, type WordTimestampEntry } from "@/api/client"
import { useApiKey } from "@/hooks/use-api-key"
import { useOutputs } from "@/hooks/use-outputs"
import type { VoiceSlot } from "./speechRows"

export type ClipErrorKind = "generate" | "upload" | "transcribe" | "timing"

export interface ClipError {
  kind: ClipErrorKind
  message: string
}

/** Where an action was started. The person can switch language while it runs, and a clip has the same id in all of them. */
export interface Started {
  scope: string
}

/**
 * Per-clip audio actions for one language and narrator voice: create, upload a
 * replacement, transcribe word timing and correct it by hand, plus the
 * whole-language Transcribe all and the book-wide Delete all. Credentials ride
 * the request headers the client already builds, so a key configured on the
 * server works without a browser key.
 */
export function useSpeechAudio(label: string, language: string, slot: VoiceSlot) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  // Each clip's audio as the screen knows it: an upload is guarded on it (develop's `OutputReplacement` baseline),
  // so it never replaces audio that was made again since.
  const { data: outputCatalog } = useOutputs(label)
  const { apiKey, geminiKey, elevenLabsKey, azureKey, azureRegion } = useApiKey()
  const [errors, setErrors] = useState<Record<string, ClipError>>({})

  const scope = `${language}\n${slot}`
  const started = useCallback(
    (textId: string): Started => {
      setErrors((prev) => {
        const key = `${scope}\n${textId}`
        if (!(key in prev)) return prev
        const next = { ...prev }
        delete next[key]
        return next
      })
      return { scope }
    },
    [scope],
  )

  const recordError = useCallback(
    (from: Started | undefined, textId: string, kind: ClipErrorKind, error: unknown) =>
      setErrors((prev) => ({ ...prev, [`${from?.scope ?? scope}\n${textId}`]: { kind, message: error instanceof Error ? error.message : String(error) } })),
    [scope],
  )

  const timestamps = useQuery({
    queryKey: ["books", label, "tts-timestamps", language],
    queryFn: () => api.getWordTimestamps(label, language),
    enabled: !!label && !!language,
  })

  const timestampsById = useMemo(() => {
    const map: Record<string, WordTimestampEntry> = {}
    for (const entry of Object.values(timestamps.data?.entries ?? {})) {
      if ((entry.voiceSlot ?? "primary") === slot) map[entry.textId] = entry
    }
    return map
  }, [timestamps.data, slot])

  const invalidateAudio = useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["books", label, "tts"] }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "outputs"] }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "tts-timestamps"] }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "step-status"] }),
      ]),
    [queryClient, label],
  )

  const invalidateTimestamps = useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["books", label, "tts-timestamps"] }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "outputs"] }),
      ]),
    [queryClient, label],
  )

  const generate = useMutation({
    mutationFn: (textId: string) =>
      api.generateGeminiTTSForItem(label, textId, language, slot, {
        geminiApiKey: geminiKey,
        openaiApiKey: apiKey || undefined,
        azure: azureKey && azureRegion ? { key: azureKey, region: azureRegion } : undefined,
        elevenLabsApiKey: elevenLabsKey || undefined,
      }),
    onMutate: started,
    onSuccess: invalidateAudio,
    onError: (error, textId, from) => recordError(from, textId, "generate", error),
  })

  const upload = useMutation({
    mutationFn: async ({ textId, file }: { textId: string; file: File }) => {
      const baseline = outputCatalog?.outputs.find(
        (output) =>
          output.identity.kind === "audio" &&
          output.identity.id === textId &&
          output.identity.language === language &&
          output.identity.voiceSlot === slot,
      )
      if (!baseline) throw new Error(t`Refresh audio status before uploading a recording.`)
      return api.uploadTTSForItem(label, textId, language, slot, file, {
        identity: baseline.identity,
        signature: baseline.signature,
        contentHash: baseline.contentHash,
      })
    },
    onMutate: ({ textId }) => started(textId),
    onSuccess: invalidateAudio,
    onError: (error, { textId }, from) => recordError(from, textId, "upload", error),
  })

  const transcribe = useMutation({
    mutationFn: (textId: string) => api.transcribeOne(label, textId, language, slot, apiKey),
    onMutate: started,
    onSuccess: invalidateTimestamps,
    onError: (error, textId, from) => recordError(from, textId, "transcribe", error),
  })

  // `guard` is the timing's version and audio identity as the Word timing editor opened it (WordTimestampViewer): the
  // server rejects the save (409) if the timing or the audio changed since. The editor shows that error itself.
  const saveTimestamps = useMutation({
    mutationFn: ({ textId, words, duration, guard }: { textId: string; words: WordTimestamp[]; duration: number; guard: WordTimestampEditGuard }) =>
      api.saveWordTimestamps(label, language, textId, { ...guard, words, duration, voiceSlot: slot }),
    onMutate: ({ textId }) => started(textId),
    onSuccess: invalidateTimestamps,
    onError: (error, { textId }, from) => recordError(from, textId, "timing", error),
  })

  const transcribeAll = useMutation({
    mutationFn: () => api.transcribeAll(label, language, apiKey),
    onSuccess: invalidateTimestamps,
  })

  const deleteAll = useMutation({
    mutationFn: () => api.deleteTTS(label),
    onSuccess: invalidateAudio,
  })

  const errorFor = useCallback((textId: string) => errors[`${scope}\n${textId}`], [errors, scope])

  // What is being done to a clip of this language and voice.
  const here = (action: { isPending: boolean; context: Started | undefined }) => action.isPending && action.context?.scope === scope
  const generating = here(generate) ? generate.variables : undefined
  const uploading = here(upload) ? upload.variables?.textId : undefined
  const transcribing = here(transcribe) ? transcribe.variables : undefined
  const savingTimestamps = here(saveTimestamps) ? saveTimestamps.variables?.textId : undefined
  const busy = useMemo(() => ({ generating, uploading, transcribing, savingTimestamps }), [generating, uploading, transcribing, savingTimestamps])

  return {
    timestampsById,
    timingFailed: timestamps.data?.failed,
    errorFor,
    busy,
    generate,
    upload,
    transcribe,
    saveTimestamps,
    transcribeAll,
    deleteAll,
  }
}
