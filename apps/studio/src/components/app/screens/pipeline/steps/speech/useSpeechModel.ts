import { useMemo, useState } from "react"
import type { AuthoredElementAudioIds } from "@adt/types"
import { useQuery } from "@tanstack/react-query"
import { api } from "@/api/client"
import type { CoreTtsCatalogEntry, TextCatalogEntry, TextCatalogResponse, TTSLanguageData, TTSResponse } from "@/api/client"
import { useBook } from "@/hooks/use-books"
import { useElevenLabsVoices } from "@/hooks/use-elevenlabs-voices"
import { useActiveConfig } from "@/hooks/use-debug"
import { normalizeLocale } from "@/lib/languages"
import { isBaseLanguage, resolveLanguages } from "../translate/translateState"
import { useEasyRead, useSpeech, useTextCatalog } from "../shared/queries"
import { buildSpeechRows, countCategories, countRows, type VoiceSlot } from "./speechRows"
import { useSpeechAudio } from "./useSpeechAudio"
import { useTtsExclusions } from "./useTtsExclusions"
import { useVoiceSlots } from "./useVoiceSlots"

const NONE: never[] = []

/** What a speech-text save is checked against (develop's edit guard). */
export interface SpeechTextGuard {
  version: number
  sourceSignature: string
}

export function byLocale<T>(record: Record<string, T> | undefined, code: string): T | undefined {
  if (!record || !code) return undefined
  if (record[code]) return record[code]
  const wanted = normalizeLocale(code).toLowerCase()
  const key = Object.keys(record).find((candidate) => normalizeLocale(candidate.replace("_", "-")).toLowerCase() === wanted)
  return key ? record[key] : undefined
}

function speechEntriesFor(catalog: TextCatalogResponse | null | undefined, code: string): CoreTtsCatalogEntry[] {
  return byLocale(catalog?.speechTexts, code)?.entries ?? NONE
}

export function useSpeechModel(label: string) {
  const tts = useSpeech(label)
  const catalog = useTextCatalog(label)
  const easyRead = useEasyRead(label)
  const config = useActiveConfig(label)
  const book = useBook(label)
  // The text catalog is the source of truth for authored element audio (develop's LanguageView): a legacy image id
  // ending in `_audio` is a normal caption.
  const authoredElementAudioIds = useMemo<AuthoredElementAudioIds>(
    () =>
      new Set(
        (catalog.data?.entries ?? NONE)
          .filter((entry) => entry.locations?.some((location) => location.role === "element-audio"))
          .map((entry) => entry.id),
      ),
    [catalog.data],
  )
  const exclusions = useTtsExclusions(label, authoredElementAudioIds)

  const merged = config.data?.merged as Record<string, unknown> | undefined
  const speechConfig = merged?.speech as Record<string, unknown> | undefined
  const data: TTSResponse | undefined = tts.data

  const { languages, baseLanguage } = useMemo(
    () =>
      resolveLanguages({
        configuredOutputs: merged?.output_languages as string[] | undefined,
        editingLanguage: merged?.editing_language as string | undefined,
        bookLanguage: book.data?.languageCode ?? book.data?.metadata?.language_code ?? null,
        translationCodes: [...Object.keys(catalog.data?.translations ?? {}), ...Object.keys(data?.languages ?? {})],
      }),
    [merged, book.data, catalog.data, data],
  )

  const [picked, setPicked] = useState<string | null>(null)
  const language = picked && languages.includes(picked) ? picked : (languages[0] ?? "")
  const isBase = isBaseLanguage(language, baseLanguage)
  const languageData: TTSLanguageData | undefined = byLocale(data?.languages, language)
  const baseData: TTSLanguageData | undefined = isBase ? undefined : byLocale(data?.languages, baseLanguage)

  const voices = useVoiceSlots(languageData, speechConfig, language)
  const [pickedSlot, setSlot] = useState<VoiceSlot>("primary")
  const slot: VoiceSlot = voices.hasSecondary ? pickedSlot : "primary"
  const audio = useSpeechAudio(label, language, slot)

  const sourceEntries = useMemo<TextCatalogEntry[]>(() => {
    const base = catalog.data?.entries ?? NONE
    const easy = (easyRead.data?.blocks ?? NONE).flatMap((block) => block.entries.map((entry) => ({ id: entry.easyReadId, text: entry.text })))
    return easy.length > 0 ? [...base, ...easy] : base
  }, [catalog.data, easyRead.data])

  const speechEntries = speechEntriesFor(catalog.data, language)
  const speechById = useMemo(() => new Map(speechEntries.map((entry) => [entry.id, entry])), [speechEntries])
  // The language's speech texts version and source signature: the guard of a "What the voice says" save.
  const speechBlock = byLocale(catalog.data?.speechTexts, language)
  const speechVersion = speechBlock?.version ?? null
  const speechSourceSignature = speechBlock?.sourceSignature ?? null
  const speechGuard = useMemo<SpeechTextGuard | null>(
    () => (speechVersion !== null && speechSourceSignature !== null ? { version: speechVersion, sourceSignature: speechSourceSignature } : null),
    [speechVersion, speechSourceSignature],
  )

  const translatedEntries = isBase ? null : (byLocale(catalog.data?.translations, language)?.entries ?? NONE)
  const live = data?.live === true
  // Older books keep a language's files under another spelling of its code ("pt_BR"), as develop plays them.
  const audioFolder = languageData?.storageLanguage ?? language
  const baseAudioFolder = baseData?.storageLanguage ?? baseLanguage
  // How long the original clips are, for the times beside them in a translated language.
  const baseTiming = useQuery({
    queryKey: ["books", label, "tts-timestamps", baseLanguage],
    queryFn: () => api.getWordTimestamps(label, baseLanguage),
    enabled: !!label && !!baseLanguage && !isBase && !!baseData,
  })
  const baseDurations = useMemo(
    () => new Map(Object.values(baseTiming.data?.entries ?? {}).flatMap((entry) => ((entry.voiceSlot ?? "primary") === slot ? [[entry.textId, entry.duration] as const] : []))),
    [baseTiming.data, slot],
  )

  const rows = useMemo(
    () =>
      buildSpeechRows({
        sourceEntries,
        translatedEntries,
        speechEntries,
        audio: languageData?.entries ?? NONE,
        baseAudio: baseData?.entries ?? NONE,
        failed: languageData?.failed ?? NONE,
        timingFailed: audio.timingFailed,
        slot,
        live,
        exclusionFor: exclusions.exclusionFor,
        authoredElementAudioIds,
      }),
    [sourceEntries, translatedEntries, speechEntries, languageData, baseData, audio.timingFailed, slot, live, exclusions.exclusionFor],
  )

  const counts = useMemo(() => countRows(rows), [rows])
  const categories = useMemo(() => countCategories(rows), [rows])
  const hasAudio = useMemo(() => Object.values(data?.languages ?? {}).some((entry) => entry.entries.length > 0), [data])
  const audioCount = (code: string) => (byLocale(data?.languages, code)?.entries ?? NONE).filter((entry) => (entry.voiceSlot ?? "primary") === "primary").length
  const { describeVoice } = useElevenLabsVoices()
  /** The model and voice a language's clips were made with ("tts-1 · alloy"), as develop's language list; nothing for the person's own recordings. */
  const madeWith = (code: string): string | undefined => {
    const first = byLocale(data?.languages, code)?.entries.find((entry) => (entry.voiceSlot ?? "primary") === "primary" && entry.provider !== "manual")
    if (!first) return undefined
    const voice = first.voiceLabel || (first.provider === "elevenlabs" ? describeVoice(first.voice) : first.voice)
    return [first.model, voice].filter(Boolean).join(" · ") || undefined
  }

  return {
    tts,
    catalog,
    speechConfig,
    wordHighlighting: speechConfig?.word_highlighting === true,
    languages,
    baseLanguage,
    language,
    setLanguage: setPicked,
    isBase,
    languageData,
    audioFolder,
    baseAudioFolder,
    baseDurations,
    voices,
    slot,
    setSlot,
    audio,
    exclusions,
    speechById,
    speechVersion,
    speechGuard,
    rows,
    counts,
    categories,
    live,
    hasAudio,
    audioCount,
    madeWith,
    isLoading: tts.isPending || catalog.isPending,
    error: tts.error ?? catalog.error,
    refetch: () => {
      void tts.refetch()
      void catalog.refetch()
    },
  }
}
