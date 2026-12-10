import type { PrimarySpeechVoicesConfig, SecondarySpeechVoiceConfig } from "@adt/types"
import { normalizeLocale } from "@/lib/languages"

/*
 * The Read aloud settings (`speech` in the book config): the draft the settings dialog
 * edits, and how it loads from and saves to the config. Values are strings where an empty
 * field means "not set, use the default".
 */

export const SPEECH_PROVIDERS = ["openai", "azure", "gemini", "elevenlabs"] as const
export type SpeechProviderKey = (typeof SPEECH_PROVIDERS)[number]

export type ProviderStrings = Record<SpeechProviderKey, string>

const emptyProviderStrings = (): ProviderStrings => ({ openai: "", azure: "", gemini: "", elevenlabs: "" })

export interface SpeechDraft {
  speechModel: string
  format: string
  defaultProvider: string
  /** Model per voice service. */
  providerModels: ProviderStrings
  /** Comma-separated languages routed to each voice service. */
  providerLanguages: ProviderStrings
  bitRate: string
  sampleRate: string
  geminiTemperature: string
  geminiSeed: string
  elevenLabsUseContext: boolean
  elevenLabsApplyTextNormalization: string
  elevenLabsStability: string
  elevenLabsSimilarityBoost: string
  elevenLabsStyle: string
  /** "", "true" or "false" ("" = the default). */
  elevenLabsUseSpeakerBoost: string
  elevenLabsSpeed: string
  batchByPage: boolean
  wordHighlighting: boolean
  secondaryVoices: Record<string, SecondarySpeechVoiceConfig>
  /** Per-book primary voice overrides, keyed provider -> locale like voices.yaml. */
  primaryVoices: PrimarySpeechVoicesConfig
  excludedCategories: Set<string>
  /** The book's fallback voice (`speech.voice`). */
  defaultVoice: string
}

export function emptySpeechDraft(): SpeechDraft {
  return {
    speechModel: "",
    format: "",
    defaultProvider: "openai",
    providerModels: emptyProviderStrings(),
    providerLanguages: emptyProviderStrings(),
    bitRate: "",
    sampleRate: "",
    geminiTemperature: "",
    geminiSeed: "",
    elevenLabsUseContext: false,
    elevenLabsApplyTextNormalization: "",
    elevenLabsStability: "",
    elevenLabsSimilarityBoost: "",
    elevenLabsStyle: "",
    elevenLabsUseSpeakerBoost: "",
    elevenLabsSpeed: "",
    batchByPage: false,
    wordHighlighting: false,
    secondaryVoices: {},
    primaryVoices: {},
    excludedCategories: new Set(),
    defaultVoice: "",
  }
}

const numericOrBlank = (value: unknown) => (typeof value === "number" ? String(value) : "")

/**
 * Reads the merged `speech` config into the draft. Like before the move into the dialog,
 * a few fields (model, format, service, quality, per-service model and languages) keep
 * their previous value when the config does not set them.
 */
export function loadSpeechDraft(previous: SpeechDraft, value: unknown): SpeechDraft {
  const speech = value && typeof value === "object" ? (value as Record<string, unknown>) : null
  const next: SpeechDraft = {
    ...previous,
    geminiTemperature: numericOrBlank(speech?.temperature),
    geminiSeed: numericOrBlank(speech?.seed),
    batchByPage: speech?.batch_by_page === true,
    primaryVoices:
      speech?.primary_voices && typeof speech.primary_voices === "object"
        ? (speech.primary_voices as PrimarySpeechVoicesConfig)
        : {},
    secondaryVoices:
      speech?.secondary_voices && typeof speech.secondary_voices === "object"
        ? Object.fromEntries(
            Object.entries(speech.secondary_voices as Record<string, SecondarySpeechVoiceConfig>).map(
              ([locale, profile]) => [normalizeLocale(locale), profile],
            ),
          )
        : {},
    elevenLabsUseContext: speech?.elevenlabs_use_context === true,
    elevenLabsApplyTextNormalization:
      typeof speech?.elevenlabs_apply_text_normalization === "string" ? speech.elevenlabs_apply_text_normalization : "",
    elevenLabsStability: numericOrBlank(speech?.elevenlabs_stability),
    elevenLabsSimilarityBoost: numericOrBlank(speech?.elevenlabs_similarity_boost),
    elevenLabsStyle: numericOrBlank(speech?.elevenlabs_style),
    elevenLabsSpeed: numericOrBlank(speech?.elevenlabs_speed),
    elevenLabsUseSpeakerBoost:
      typeof speech?.elevenlabs_use_speaker_boost === "boolean" ? String(speech.elevenlabs_use_speaker_boost) : "",
    defaultVoice: typeof speech?.voice === "string" ? speech.voice : "",
  }
  if (!speech) return next

  if (speech.model) next.speechModel = String(speech.model)
  if (speech.format) next.format = String(speech.format)
  if (speech.default_provider) next.defaultProvider = String(speech.default_provider)
  if (speech.bit_rate) next.bitRate = String(speech.bit_rate)
  if (speech.sample_rate) next.sampleRate = String(speech.sample_rate)
  next.wordHighlighting = speech.word_highlighting === true
  next.excludedCategories = new Set(
    Array.isArray(speech.excluded_categories) ? (speech.excluded_categories as string[]) : [],
  )
  if (speech.providers && typeof speech.providers === "object") {
    const providers = speech.providers as Record<string, Record<string, unknown> | undefined>
    const models = { ...next.providerModels }
    const languages = { ...next.providerLanguages }
    for (const provider of SPEECH_PROVIDERS) {
      const entry = providers[provider]
      if (!entry) continue
      if (entry.model) models[provider] = String(entry.model)
      if (Array.isArray(entry.languages)) languages[provider] = (entry.languages as string[]).join(", ")
    }
    next.providerModels = models
    next.providerLanguages = languages
  }
  return next
}

export const splitLanguages = (value: string) =>
  value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)

/** The `speech` object to write, on top of what the book already has. */
export function buildSpeechConfig(
  draft: SpeechDraft,
  existingConfig: unknown,
  { writeVoice }: { writeVoice: boolean },
): Record<string, unknown> {
  const existing = (existingConfig ?? {}) as Record<string, unknown>
  const providers: Record<string, unknown> = {}
  for (const provider of SPEECH_PROVIDERS) {
    const model = draft.providerModels[provider].trim()
    const languages = splitLanguages(draft.providerLanguages[provider])
    if (model || languages.length > 0) {
      providers[provider] = {
        model: model || undefined,
        languages: languages.length > 0 ? languages : undefined,
      }
    }
  }
  // Guard the Gemini sampling inputs against values the SpeechConfig schema rejects — an
  // out-of-range value would be written to config.yaml and then make AppConfig.parse throw
  // on the next load, breaking the book. Clamp temperature to the schema's [0, 2]; seed
  // must be a finite integer. Invalid/blank → omit, which disables that param.
  const tempRaw = Number(draft.geminiTemperature.trim())
  const seedRaw = Number(draft.geminiSeed.trim())
  // Same guard for the ElevenLabs voice_settings sliders. Blank → omit, which falls back
  // to DEFAULT_ELEVENLABS_VOICE_SETTINGS.
  const clampedOrUndefined = (raw: string, min: number, max: number) => {
    const value = Number(raw.trim())
    if (!raw.trim() || !Number.isFinite(value)) return undefined
    return Math.min(max, Math.max(min, value))
  }
  const normalization = draft.elevenLabsApplyTextNormalization
  return {
    ...existing,
    ...(writeVoice ? { voice: draft.defaultVoice.trim() || undefined } : {}),
    model: draft.speechModel.trim() || undefined,
    format: draft.format.trim() || undefined,
    default_provider: draft.defaultProvider || undefined,
    providers: Object.keys(providers).length > 0 ? providers : undefined,
    secondary_voices: Object.keys(draft.secondaryVoices).length > 0 ? draft.secondaryVoices : undefined,
    primary_voices: Object.keys(draft.primaryVoices).length > 0 ? draft.primaryVoices : undefined,
    bit_rate: draft.bitRate.trim() || undefined,
    sample_rate: draft.sampleRate.trim() ? Number(draft.sampleRate.trim()) : undefined,
    temperature:
      draft.geminiTemperature.trim() && Number.isFinite(tempRaw) ? Math.min(2, Math.max(0, tempRaw)) : undefined,
    seed: draft.geminiSeed.trim() && Number.isFinite(seedRaw) ? Math.trunc(seedRaw) : undefined,
    batch_by_page: draft.batchByPage || undefined,
    word_highlighting: draft.wordHighlighting,
    excluded_categories: Array.from(draft.excludedCategories),
    elevenlabs_use_context: draft.elevenLabsUseContext || undefined,
    elevenlabs_apply_text_normalization:
      normalization === "auto" || normalization === "on" || normalization === "off" ? normalization : undefined,
    elevenlabs_stability: clampedOrUndefined(draft.elevenLabsStability, 0, 1),
    elevenlabs_similarity_boost: clampedOrUndefined(draft.elevenLabsSimilarityBoost, 0, 1),
    elevenlabs_style: clampedOrUndefined(draft.elevenLabsStyle, 0, 1),
    elevenlabs_speed: clampedOrUndefined(draft.elevenLabsSpeed, 0.7, 1.2),
    elevenlabs_use_speaker_boost:
      draft.elevenLabsUseSpeakerBoost === "" ? undefined : draft.elevenLabsUseSpeakerBoost === "true",
  }
}
