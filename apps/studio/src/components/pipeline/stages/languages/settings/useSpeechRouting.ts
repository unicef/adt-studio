import { useQuery } from "@tanstack/react-query"
import type { SecondarySpeechVoiceConfig, SpeechProvider } from "@adt/types"
import { api } from "@/api/client"
import { useApiKey } from "@/hooks/use-api-key"
import { getBaseLanguage, normalizeLocale } from "@/lib/languages"
import { resolveLocaleMapping, resolveSpeechProviderForLanguage } from "@/lib/speech-routing"
import { isProviderOptionDisabled, type ProviderKeyAvailability } from "../lib/provider-availability"
import { SPEECH_PROVIDERS, splitLanguages, type SpeechDraft, type SpeechProviderKey } from "./speechDraft"

// ElevenLabs models whose text normalization is gated behind an Enterprise plan (they
// disable it by default to keep latency low). Mirrors the same set in @adt/llm's
// ElevenLabs synthesizer, which surfaces the upstream error.
const ELEVENLABS_ENTERPRISE_NORMALIZATION_MODELS = new Set(["eleven_turbo_v2_5", "eleven_flash_v2_5"])

// The generic `speech.format` values ElevenLabs can produce. Mirrors
// `buildElevenLabsOutputFormat` in @adt/llm, which throws for anything else.
const ELEVENLABS_SUPPORTED_FORMATS = new Set(["mp3", "opus", "wav", "pcm"])

const isProviderKey = (value: string): value is SpeechProviderKey =>
  (SPEECH_PROVIDERS as readonly string[]).includes(value)

/**
 * Which voice service, model and voice each book language uses, and the edits the
 * "Voices per language" table makes. Mirrors the pipeline's own resolution.
 */
export function useSpeechRouting({
  draft,
  update,
  baseLanguage,
  outputLanguages,
}: {
  draft: SpeechDraft
  /** Applies a change to the draft and marks Read aloud dirty. */
  update: (change: (draft: SpeechDraft) => Partial<SpeechDraft>) => void
  baseLanguage: string
  outputLanguages: Set<string>
}) {
  // A provider with no key can be picked here but fails the whole Speech run on the first
  // item it reaches, so offer only the providers this browser holds a credential for.
  const { hasApiKey, hasAzureKey, hasGeminiKey, hasElevenLabsKey } = useApiKey()
  const providerKeyAvailable: ProviderKeyAvailability = {
    openai: hasApiKey,
    azure: hasAzureKey,
    gemini: hasGeminiKey,
    elevenlabs: hasElevenLabsKey,
  }
  const providerOptionDisabled = (option: string, current: string) =>
    isProviderOptionDisabled(option, current, providerKeyAvailable)

  const { data: voiceMappings } = useQuery({
    queryKey: ["voice-mappings"],
    queryFn: () => api.getVoiceMappings(),
  })
  const { data: speechInstructions } = useQuery({
    queryKey: ["speech-instructions"],
    queryFn: () => api.getSpeechInstructions(),
  })

  // A live speech config to resolve providers with.
  const providers: Record<string, { model?: string; languages: string[] }> = {}
  for (const provider of SPEECH_PROVIDERS) {
    const model = draft.providerModels[provider]
    const languages = draft.providerLanguages[provider]
    if (model || languages) providers[provider] = { model: model || undefined, languages: splitLanguages(languages) }
  }
  const speechConfig = {
    model: draft.speechModel || undefined,
    default_provider: draft.defaultProvider || undefined,
    providers,
  }

  const allLanguages = [baseLanguage, ...Array.from(outputLanguages).filter((lang) => lang !== baseLanguage)]
  const providerFor = (lang: string) => resolveSpeechProviderForLanguage(lang, speechConfig)

  // Which providers any language is actually routed to.
  const providersInUse = new Set<string>(allLanguages.map(providerFor))
  for (const profile of Object.values(draft.secondaryVoices)) providersInUse.add(profile.provider)

  const elevenLabsModel = draft.providerModels.elevenlabs
  // ElevenLabs disables text normalization by default on the v2.5 models to keep latency
  // low, and enabling it there needs an Enterprise plan, so this combination 400s.
  const normalizationNeedsEnterprise =
    (draft.elevenLabsApplyTextNormalization === "on" || draft.elevenLabsApplyTextNormalization === "auto") &&
    ELEVENLABS_ENTERPRISE_NORMALIZATION_MODELS.has(elevenLabsModel)

  // `speech.format` is book-wide while providers are routed per language, so a format only
  // some providers accept fails every ElevenLabs entry mid-run. Warn at edit time.
  const normalizedFormat = draft.format.trim().toLowerCase()
  const formatUnsupportedByElevenLabs = normalizedFormat !== "" && !ELEVENLABS_SUPPORTED_FORMATS.has(normalizedFormat)

  const getProviderModel = (provider: string) => (isProviderKey(provider) ? draft.providerModels[provider] : "")
  const setProviderModel = (provider: string, value: string) => {
    if (!isProviderKey(provider)) return
    update((current) => ({ providerModels: { ...current.providerModels, [provider]: value } }))
  }

  // Both mirror the pipeline's resolution (exact locale → base language → `default`) via
  // resolveLocaleMapping; voices.yaml keys on lowercase locales (`es-uy`). The book's own
  // overrides sit on top of the global voices.yaml map (overlayPrimaryVoices).
  const getPrimaryVoiceMap = (provider: string): Record<string, string> | undefined => {
    const mappings = voiceMappings?.[provider]
    const overrides = draft.primaryVoices[provider]
    if (!mappings && !overrides) return undefined
    const merged: Record<string, string> = Object.fromEntries(
      Object.entries(mappings ?? {}).map(([locale, entry]) => [
        locale,
        typeof entry === "string" ? entry : entry.primary.voice,
      ]),
    )
    for (const [locale, override] of Object.entries(overrides ?? {})) {
      if (override.voice.trim()) merged[normalizeLocale(locale).toLowerCase()] = override.voice
    }
    return merged
  }

  const resolveVoice = (lang: string, provider: string) => resolveLocaleMapping(getPrimaryVoiceMap(provider), lang).value
  const resolveInstruction = (lang: string) => resolveLocaleMapping(speechInstructions, lang).value

  // ADT ships only an English `default` for ElevenLabs and Azure, so a non-English language
  // routed there with no mapping narrates in an English voice. OpenAI and Gemini voices are
  // multilingual, so falling through to their default is harmless.
  const usesEnglishDefaultVoice = (lang: string, provider: string) => {
    if (provider !== "elevenlabs" && provider !== "azure") return false
    if (getBaseLanguage(normalizeLocale(lang)) === "en") return false
    return resolveLocaleMapping(getPrimaryVoiceMap(provider), lang).source === "default"
  }

  /** Routes a language to another voice service. */
  const routeLanguageTo = (lang: string, newProvider: string) => {
    update((current) => {
      const languages = { ...current.providerLanguages }
      for (const provider of SPEECH_PROVIDERS) {
        const list = splitLanguages(languages[provider])
        const filtered = list.filter((code) => normalizeLocale(code) !== normalizeLocale(lang))
        if (filtered.length !== list.length) languages[provider] = filtered.join(", ")
      }
      // Languages on the default service need no entry.
      if (newProvider !== current.defaultProvider && isProviderKey(newProvider)) {
        const list = splitLanguages(languages[newProvider])
        if (!list.some((code) => normalizeLocale(code) === normalizeLocale(lang))) {
          list.push(lang)
          languages[newProvider] = list.join(", ")
        }
      }
      return { providerLanguages: languages }
    })
  }

  /** Overrides this book's voice for one provider/locale. Clearing it uses the shared mapping again. */
  const updatePrimaryVoice = (lang: string, provider: string, voice: string, label?: string) => {
    update((current) => {
      const locale = normalizeLocale(lang).toLowerCase()
      const forProvider = { ...(current.primaryVoices[provider] ?? {}) }
      if (!voice.trim()) delete forProvider[locale]
      else forProvider[locale] = { voice, ...(label && label !== voice ? { label } : {}) }
      const next = { ...current.primaryVoices }
      if (Object.keys(forProvider).length > 0) next[provider] = forProvider
      else delete next[provider]
      return { primaryVoices: next }
    })
  }

  const updateSecondaryVoice = (lang: string, updates: Partial<SecondarySpeechVoiceConfig>) => {
    update((current) => {
      const profile = current.secondaryVoices[lang]
      if (!profile) return {}
      return { secondaryVoices: { ...current.secondaryVoices, [lang]: { ...profile, ...updates } } }
    })
  }

  const addSecondaryVoice = (lang: string, provider: string) => {
    update((current) => ({
      secondaryVoices: { ...current.secondaryVoices, [lang]: { provider: provider as SpeechProvider, voice: "" } },
    }))
  }

  const removeSecondaryVoice = (lang: string) => {
    update((current) => {
      const next = { ...current.secondaryVoices }
      delete next[lang]
      return { secondaryVoices: next }
    })
  }

  return {
    allLanguages,
    providerFor,
    providersInUse,
    providerOptionDisabled,
    normalizationNeedsEnterprise,
    normalizedFormat,
    formatUnsupportedByElevenLabs,
    getProviderModel,
    setProviderModel,
    resolveVoice,
    resolveInstruction,
    usesEnglishDefaultVoice,
    routeLanguageTo,
    updatePrimaryVoice,
    updateSecondaryVoice,
    addSecondaryVoice,
    removeSecondaryVoice,
  }
}

export type SpeechRouting = ReturnType<typeof useSpeechRouting>
