import { OutputMetadata } from "./output-freshness.js"
import { z } from "zod"
import { TextCatalogCategory, getTextCatalogCategory } from "./text-catalog.js"
import {
  EMPTY_AUTHORED_ELEMENT_AUDIO_IDS,
  isAuthoredElementAudioId,
  type AuthoredElementAudioIds,
} from "./element-audio.js"

export const TTSRateLimitConfig = z.object({
  /**
   * Requests per minute for this provider. `"auto"` (the default when omitted)
   * starts at the documented ceiling for the selected model and adaptively
   * backs off when the account gets rate-limited, then probes back up. A number
   * pins the starting ceiling instead (still backs off on 429s).
   */
  requests_per_minute: z
    .union([z.literal("auto"), z.number().int().min(1)])
    .optional(),
  /** Floor the adaptive limiter may drop to under sustained throttling. */
  min_requests_per_minute: z.number().int().min(1).optional(),
  /** Ceiling the adaptive limiter may recover to (overrides the per-model default). */
  max_requests_per_minute: z.number().int().min(1).optional(),
})
export type TTSRateLimitConfig = z.infer<typeof TTSRateLimitConfig>

export const TTSProviderConfig = z.object({
  model: z.string().optional(),
  languages: z.array(z.string()).optional(),
  /**
   * Adaptive RPM limiter config — currently only read for the `gemini`
   * provider (see `resolveGeminiTtsRateLimit`/`stage-runner.ts`). It parses
   * fine under `providers.elevenlabs`/`providers.azure`/`providers.openai`
   * too but is silently ignored there: ElevenLabs is throttled by a fixed
   * internal concurrency cap instead (its plans limit concurrent
   * connections, not requests/minute), and Azure/OpenAI have no adaptive
   * limiter at all.
   */
  rate_limit: TTSRateLimitConfig.optional(),
})
export type TTSProviderConfig = z.infer<typeof TTSProviderConfig>

/**
 * Below this temperature Gemini's TTS models return no audio at all —
 * reproducibly, whatever the input. Reported upstream (fails at <= 0.4, works
 * from 0.5):
 * https://discuss.ai.google.dev/t/gemini-2-5-tts-model-not-working-at-low-temperatures/137850
 *
 * We honour a lower value rather than clamping it — it is the user's setting —
 * but warn before the run and name it in the resulting error.
 */
export const GEMINI_TTS_MIN_USABLE_TEMPERATURE = 0.5

/**
 * The highest temperature at which Gemini 2.5 TTS is reported to return no
 * audio. Between this and {@link GEMINI_TTS_MIN_USABLE_TEMPERATURE} nothing is
 * known either way, so nothing is claimed.
 */
export const GEMINI_TTS_MAX_FAILING_TEMPERATURE = 0.4

/**
 * Is this the known-risk configuration of SPEC-0018 (AC-2): Gemini 2.5 TTS at a
 * temperature of 0.4 or below? The warning, the serial probe and the run-wide
 * stop all hang on this one answer. Without a model it answers for the
 * temperature alone (a book's settings, before any voice is resolved).
 */
export function isGeminiTtsRiskyTemperature(temperature: number | undefined, model?: string): boolean {
  if (temperature === undefined || !(temperature <= GEMINI_TTS_MAX_FAILING_TEMPERATURE)) return false
  return model === undefined || /^gemini-2\.5-.*tts/.test(model)
}

/**
 * Floor for `speech.batch_max_chars`. Below this a page splits into so many
 * separate requests that the cap works against itself: Gemini's voice can
 * differ between requests, so over-splitting reintroduces the drift the cap
 * exists to prevent.
 */
export const MIN_BATCH_MAX_CHARS = 120

export const SpeechProvider = z.enum(["openai", "azure", "gemini", "elevenlabs"])
export type SpeechProvider = z.infer<typeof SpeechProvider>

export const SecondarySpeechVoiceConfig = z.object({
  provider: SpeechProvider,
  model: z.string().trim().min(1).optional(),
  voice: z.string().trim().min(1),
  label: z.string().trim().min(1).optional(),
})
export type SecondarySpeechVoiceConfig = z.infer<typeof SecondarySpeechVoiceConfig>

/** A per-book primary voice override. Only the voice itself: a language's
 *  provider and model are already book-level settings of their own. */
export const PrimarySpeechVoiceConfig = z.object({
  voice: z.string().trim().min(1),
  label: z.string().trim().min(1).optional(),
})
export type PrimarySpeechVoiceConfig = z.infer<typeof PrimarySpeechVoiceConfig>

/**
 * Per-book overrides for the primary narrator, layered over the global
 * `voices.yaml`. Shaped like that file — provider, then locale — so a book
 * that reroutes a language to another provider falls back to the global
 * mapping for the new provider instead of carrying a voice name the new
 * provider cannot use, and gets its earlier choice back if it switches
 * returns.
 */
export const PrimarySpeechVoicesConfig = z.record(
  z.string(),
  z.record(z.string(), PrimarySpeechVoiceConfig),
)
export type PrimarySpeechVoicesConfig = z.infer<typeof PrimarySpeechVoicesConfig>

export const SpeechConfig = z.object({
  model: z.string().optional(),
  format: z.string().optional(),
  voice: z.string().optional(),
  voices_config: z.string().optional(),
  instructions_config: z.string().optional(),
  word_highlighting: z.boolean().optional(),
  default_provider: z.string().optional(),
  providers: z.record(z.string(), TTSProviderConfig).optional(),
  /** Optional per-book secondary narrator profiles keyed by normalized locale. */
  secondary_voices: z.record(z.string(), SecondarySpeechVoiceConfig).optional(),
  /** Optional per-book primary voice overrides, keyed provider → locale.
   *  Absent means the global voices.yaml mapping applies, as it always has. */
  primary_voices: PrimarySpeechVoicesConfig.optional(),
  bit_rate: z.string().optional(),
  sample_rate: z.number().optional(),
  /**
   * Gemini TTS sampling controls, passed through best-effort. Ignored by
   * OpenAI/Azure (their APIs have no such parameter). When unset, neither is
   * sent and Gemini uses its own defaults.
   *
   * Neither parameter is documented for Gemini's TTS models, and **neither
   * controls voice identity** — that comes from the voice name and from the
   * performance notes in the prompt. Reaching for a low temperature or a fixed
   * seed to stop a voice drifting between sentences does not work.
   *
   * Worse, a `temperature` below ~0.5 makes Gemini's TTS models return no
   * audio at all, reproducibly, whatever the input:
   * https://discuss.ai.google.dev/t/gemini-2-5-tts-model-not-working-at-low-temperatures/137850
   * The value is honoured rather than clamped — it is the user's setting — but
   * it is warned about before a run and named in the resulting error.
   */
  temperature: z.number().min(0).max(2).optional(),
  seed: z.number().int().optional(),
  /**
   * ElevenLabs-only TTS tuning. Ignored by OpenAI/Azure/Gemini (their APIs
   * have no equivalent parameters). `elevenlabs_use_context` sends the
   * adjacent catalog entry's text as ElevenLabs' `previous_text`/`next_text`
   * so tone flows across entry boundaries instead of each entry sounding like
   * an isolated, stateless request. `elevenlabs_apply_text_normalization`
   * controls whether ElevenLabs expands things like numbers/dates/
   * abbreviations before synthesis ("auto" lets ElevenLabs decide, "on"
   * forces it — slower but safer for odd formatting, "off" disables it —
   * required for some languages/models). When unset, neither is sent and
   * ElevenLabs uses its own defaults.
   */
  elevenlabs_use_context: z.boolean().optional(),
  elevenlabs_apply_text_normalization: z.enum(["auto", "on", "off"]).optional(),
  /**
   * ElevenLabs `voice_settings` overrides. ElevenLabs applies the *voice's own
   * stored dashboard settings* whenever `voice_settings` is omitted from the
   * request, which for community/cloned voices can mean a low `stability` or a
   * non-zero `style` — and ElevenLabs documents that those cause "inconsistent
   * speed, mispronunciation and the addition of extra sounds", i.e. filler
   * sounds like "ehm" that aren't in the source text. So we always send a
   * resolved `voice_settings` block (see `DEFAULT_ELEVENLABS_VOICE_SETTINGS`)
   * and these fields override individual values.
   *
   * `elevenlabs_speed` has no default: it is only sent when explicitly set, so
   * an unset value leaves ElevenLabs' own pacing untouched.
   */
  elevenlabs_stability: z.number().min(0).max(1).optional(),
  elevenlabs_similarity_boost: z.number().min(0).max(1).optional(),
  elevenlabs_style: z.number().min(0).max(1).optional(),
  elevenlabs_use_speaker_boost: z.boolean().optional(),
  elevenlabs_speed: z.number().min(0.7).max(1.2).optional(),
  /**
   * Experimental (Gemini only): synthesize a whole page's text in ONE request
   * so tone stays consistent across sentences, then slice the page audio back
   * into per-entry files using a Whisper alignment pass. Requires an OpenAI key
   * (for Whisper). Non-page entries (glossary, quiz, easy-read) and non-Gemini
   * languages keep the per-entry path.
   */
  batch_by_page: z.boolean().optional(),
  /**
   * Cap (in characters) on a single page-batched request's transcript. When a
   * page exceeds it, the page is split into several requests at entry
   * boundaries — never mid-entry, which would desync the alignment pass from
   * the entry ids.
   *
   * Unset means one request per page however long it is, which is the old
   * behaviour. Google recommends splitting transcripts into smaller chunks
   * because "speech quality and consistency may begin to drift with generated
   * outputs that are longer than a few minutes" — a multi-minute page is a
   * common source of the voice changing partway through.
   */
  batch_max_chars: z.number().int().min(MIN_BATCH_MAX_CHARS).optional(),
  /** Text categories excluded from read-aloud (no audio generated or packaged) */
  excluded_categories: z.array(TextCatalogCategory).optional(),
  /** Individual text ids excluded from read-aloud; also mutes their `_easy_read` variants */
  excluded_text_ids: z.array(z.string()).optional(),
})
export type SpeechConfig = z.infer<typeof SpeechConfig>

// ---------------------------------------------------------------------------
// Dual voice slots (primary + optional secondary)
// ---------------------------------------------------------------------------

/** Stable identifiers for a book's optional dual selectable voices. Every
 *  provider/language combination has a required `primary` voice; `secondary`
 *  is optional. Speech identity everywhere is `language + voiceSlot + textId`. */
export const VOICE_SLOTS = ["primary", "secondary"] as const
export const VoiceSlot = z.enum(VOICE_SLOTS)
export type VoiceSlot = z.infer<typeof VoiceSlot>

/** Optional reader manifest emitted when selectable narration is packaged. */
const PackagedVoice = z.object({ label: z.string(), audios: z.record(z.string(), z.string().min(1)) })
export const PackagedAudioVoices = z.object({
  defaultVoice: VoiceSlot,
  voices: z.object({ primary: PackagedVoice, secondary: PackagedVoice.optional() }),
}).refine(manifest => manifest.voices[manifest.defaultVoice] !== undefined)
export type PackagedAudioVoices = z.infer<typeof PackagedAudioVoices>

export const DEFAULT_VOICE_SLOT: VoiceSlot = "primary"

/** Appended to the secondary voice's on-disk filename / word-timestamp map
 *  key so it never collides with the primary variant of the same textId.
 *  Primary keeps the bare `textId` (unchanged, backward compatible). */
export const SECONDARY_VOICE_SLOT_SUFFIX = "--secondary"

/**
 * The slot-qualified identity for a catalog entry, used for on-disk audio
 * filenames (`textId.ext` / `textId--secondary.ext`) and word-timestamp map
 * keys. Primary preserves the legacy bare `textId`; secondary appends
 * {@link SECONDARY_VOICE_SLOT_SUFFIX}. Missing/undefined slot is treated as
 * primary, matching how legacy (pre-dual-voice) data is consumed.
 */
export function voiceSlotEntryId(textId: string, slot?: VoiceSlot | null): string {
  return slot === "secondary" ? `${textId}${SECONDARY_VOICE_SLOT_SUFFIX}` : textId
}

/** Inverse of {@link voiceSlotEntryId}: recovers the base textId and slot
 *  from a slot-qualified id (e.g. a word-timestamp map key).
 *
 *  This assumes no catalog id itself ends in
 *  {@link SECONDARY_VOICE_SLOT_SUFFIX}. Ids are generated in fixed shapes
 *  (`pg001_t001`, `gl001_def`, `qz001_que`, plus an `_easy_read` suffix), none
 *  of which contain a double hyphen — so the suffix is unambiguous in
 *  practice, though nothing validates it. */
export function parseVoiceSlotEntryId(id: string): { textId: string; voiceSlot: VoiceSlot } {
  if (id.endsWith(SECONDARY_VOICE_SLOT_SUFFIX)) {
    return {
      textId: id.slice(0, -SECONDARY_VOICE_SLOT_SUFFIX.length),
      voiceSlot: "secondary",
    }
  }
  return { textId: id, voiceSlot: "primary" }
}

/** A single voice's provider identifier + optional user-facing label. */
export const VoiceSlotConfig = z.object({
  voice: z.string().trim().min(1),
  label: z.string().trim().min(1).optional(),
})
export type VoiceSlotConfig = z.infer<typeof VoiceSlotConfig>

/** Extended legacy voices.yaml entry retained for compatibility with projects
 * created during dual-voice development. New secondary narrators live in the
 * book's speech.secondary_voices configuration. */
export const VoiceSlots = z.object({
  primary: VoiceSlotConfig,
  secondary: VoiceSlotConfig.optional(),
})
export type VoiceSlots = z.infer<typeof VoiceSlots>

/**
 * A raw `voices.yaml` per-language entry. Legacy books configure a plain
 * scalar string (the provider's voice identifier) — equivalent to
 * `{ primary: { voice: <string> } }` with no secondary. Books created during
 * dual-voice development stored an extended {@link VoiceSlots} shape; it
 * remains readable, while current editors write only a primary mapping.
 */
export const VoiceMapEntry = z.union([z.string(), VoiceSlots])
export type VoiceMapEntry = z.infer<typeof VoiceMapEntry>

export const VoiceLanguageMap = z.record(z.string(), VoiceMapEntry)
export type VoiceLanguageMap = z.infer<typeof VoiceLanguageMap>

/** Whole `voices.yaml`: provider name -> language code -> mapping entry. */
export const VoicesConfig = z.record(z.string(), VoiceLanguageMap)
export type VoicesConfig = z.infer<typeof VoicesConfig>

export interface ParsedVoicesConfig {
  data: VoicesConfig
  errors: Array<{ provider: string; language?: string; message: string }>
}

/** Parse a global voices document without discarding valid mappings because one
 * provider or language entry is malformed. */
export function parseVoicesConfigEntries(input: unknown): ParsedVoicesConfig {
  const data: VoicesConfig = {}
  const errors: ParsedVoicesConfig["errors"] = []
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return {
      data,
      errors: [{ provider: "<root>", message: "Expected a mapping object" }],
    }
  }

  for (const [provider, rawLanguages] of Object.entries(input)) {
    if (!rawLanguages || typeof rawLanguages !== "object" || Array.isArray(rawLanguages)) {
      errors.push({ provider, message: "Expected a language mapping object" })
      continue
    }
    const languages: VoiceLanguageMap = {}
    for (const [language, rawEntry] of Object.entries(rawLanguages)) {
      const parsed = VoiceMapEntry.safeParse(rawEntry)
      if (parsed.success) {
        languages[language] = parsed.data
      } else {
        errors.push({ provider, language, message: parsed.error.message })
      }
    }
    if (Object.keys(languages).length > 0) data[provider] = languages
  }
  return { data, errors }
}

/**
 * Normalizes a raw `voices.yaml` entry (legacy scalar or full slots object)
 * into the canonical {@link VoiceSlots} shape. A legacy string always
 * resolves to a primary-only mapping (no secondary).
 */
export function normalizeVoiceMapEntry(entry: VoiceMapEntry): VoiceSlots {
  return typeof entry === "string" ? { primary: { voice: entry } } : entry
}

export function isSpeechWordHighlightingEnabled(
  config?: Pick<SpeechConfig, "word_highlighting"> | null,
): boolean {
  return config?.word_highlighting === true
}

/** Accepts plain string arrays so callers can pass unvalidated config data;
 * unknown category values simply never match. */
export interface TtsExclusionConfig {
  excluded_categories?: string[]
  excluded_text_ids?: string[]
}

const EASY_READ_SUFFIX_RE = /_easy_read$/

/**
 * Whether a text catalog entry is excluded from read-aloud, either by its
 * category or individually by id. An `{id}_easy_read` variant inherits the
 * exclusion of its source entry, so muting an element silences both its
 * regular and Easy Read audio.
 */
export function isTtsExcluded(
  textId: string,
  config?: TtsExclusionConfig | null,
  authoredElementAudioIds: AuthoredElementAudioIds = EMPTY_AUTHORED_ELEMENT_AUDIO_IDS,
): boolean {
  if (!config) return false
  const baseId = textId.replace(EASY_READ_SUFFIX_RE, "")
  if (config.excluded_text_ids?.some((id) => id === textId || id === baseId)) {
    return true
  }
  // Authored element audio is its own surface: muting captions/text must not
  // silence it. An explicit excluded_text_ids entry still wins above. The
  // artifact set, not the id suffix, decides what is authored.
  if (isAuthoredElementAudioId(textId, authoredElementAudioIds)) return false
  const categories = config.excluded_categories
  if (!categories || categories.length === 0) return false
  if (categories.includes(getTextCatalogCategory(textId, authoredElementAudioIds))) return true
  return baseId !== textId && categories.includes(getTextCatalogCategory(baseId, authoredElementAudioIds))
}

export const SpeechFileEntry = z.object({
  ...OutputMetadata.shape,
  textId: z.string(),
  language: z.string(),
  fileName: z.string(),
  audioHash: z.string().optional(),
  speechInputSignature: z.string().optional(),
  /** Explicit single-item synthesis under a page-batch preference when no
   * alignment key was available. Its input/context remains per item. */
  pageBatchFallback: z.literal("single-item").optional(),
  /** Set on a page-batched slice whose start and end were worked out from the
   * neighbouring entries because the transcriber heard none of its words. The
   * audio is real, but its bounds are an estimate. Absent means located. */
  alignment: z.literal("interpolated").optional(),
  voice: z.string(),
  model: z.string(),
  cached: z.boolean(),
  provider: z.string().optional(),
  /** Which configured voice produced this file. Missing/undefined means
   *  primary — entries persisted before dual-voice support never set this
   *  field and every consumer must treat that as primary (see
   *  {@link resolveEntryVoiceSlot}). */
  voiceSlot: VoiceSlot.optional(),
  /** User-facing label for the voice (from `voices.yaml`), if configured. */
  voiceLabel: z.string().optional(),
})
export type SpeechFileEntry = z.infer<typeof SpeechFileEntry>

/** A catalog entry whose speech generation failed during the last run. */
export const SpeechFailedEntry = z.object({
  textId: z.string(),
  error: z.string(),
  /** Which voice slot failed. Missing/undefined means primary, mirroring
   *  {@link SpeechFileEntry.voiceSlot}. */
  voiceSlot: VoiceSlot.optional(),
  /**
   * True when the entry was never sent: the run stopped sending requests of
   * its configuration after the probe's qualifying failure (SPEC-0018, Probe
   * gate). `error` then carries the probe's reason. Such an entry is counted
   * and shown apart from the entries whose own request failed.
   */
  notAttempted: z.boolean().optional(),
})
export type SpeechFailedEntry = z.infer<typeof SpeechFailedEntry>

/** The effective voice slot of a persisted entry/failure — missing/undefined
 *  always means primary, so legacy (pre-dual-voice) data keeps working. */
export function resolveEntryVoiceSlot(
  entry?: { voiceSlot?: VoiceSlot } | null,
): VoiceSlot {
  return entry?.voiceSlot ?? DEFAULT_VOICE_SLOT
}

/**
 * Persisted speech entries in a stable order: catalog order by textId, then
 * primary before its secondary counterpart. Ids absent from `orderedIds` sort
 * to the tail, keeping their relative order (Array#sort is stable).
 *
 * Both writers of TTSOutput.entries — the stage runner and the one-item
 * route — sort through here, so `entries[0]` is the primary voice of the
 * first catalog entry regardless of which entries were reused and which were
 * regenerated in a given run.
 */
export function sortSpeechEntries<T extends { textId: string; voiceSlot?: VoiceSlot }>(
  entries: readonly T[],
  orderedIds: readonly string[],
): T[] {
  const order = new Map(orderedIds.map((id, index) => [id, index]))
  const slotRank = (entry: T) => (resolveEntryVoiceSlot(entry) === "secondary" ? 1 : 0)
  return [...entries].sort((left, right) => {
    const byOrder =
      (order.get(left.textId) ?? Number.MAX_SAFE_INTEGER) -
      (order.get(right.textId) ?? Number.MAX_SAFE_INTEGER)
    return byOrder !== 0 ? byOrder : slotRank(left) - slotRank(right)
  })
}

export const TTSOutput = z.object({
  legacySnapshotOf: z.number().int().positive().optional(),
  timingVersion: z.number().int().positive().nullable().optional(),
  entries: z.array(SpeechFileEntry),
  generatedAt: z.string(),
  /** Per-item failures from the run that produced this output, so the UI can
   * mark them without re-running. Cleared by the next successful run. */
  failed: z.array(SpeechFailedEntry).optional(),
})
export type TTSOutput = z.infer<typeof TTSOutput>

/** Playback uses a normalized selection key but retains the physical namespace.
 * Optional on the wire for compatibility with clients/tests from older servers. */
export const TTSReadEntry = SpeechFileEntry.pick({
  textId: true, language: true, fileName: true, voice: true, model: true,
  cached: true, provider: true, voiceLabel: true, alignment: true,
}).extend({ language: z.string().optional(), voiceSlot: VoiceSlot, cacheKey: z.string().optional() })
export type TTSReadEntry = z.infer<typeof TTSReadEntry>
export const TTSReadLanguage = z.object({
  entries: z.array(TTSReadEntry), failed: z.array(SpeechFailedEntry).optional(),
  /** Text ids the language's speech catalog lists more than once. Each is
   * narrated once; the repeat is a fault in the book's data. */
  duplicateTextIds: z.array(z.string()).optional(),
  generatedAt: z.string(), version: z.number(), storageLanguage: z.string().optional(),
})
export type TTSReadLanguage = z.infer<typeof TTSReadLanguage>
export const TTSReadResponse = z.object({ languages: z.record(z.string(), TTSReadLanguage), live: z.boolean().optional() })
export type TTSReadResponse = z.infer<typeof TTSReadResponse>

export const WordTimestamp = z.object({
  word: z.string(),
  start: z.number(),
  end: z.number(),
})
export type WordTimestamp = z.infer<typeof WordTimestamp>

export const WordTimestampEntry = z.object({
  ...OutputMetadata.shape,
  audioHash: z.string().optional(),
  /** Verified representation change on the first physical audio snapshot.
   * Existing input/review signatures can still name this legacy filename;
   * valid only while audioHash matches the active audio. No media is rehashed. */
  legacyAudioFileName: z.string().optional(),
  textId: z.string(),
  language: z.string(),
  words: z.array(WordTimestamp),
  duration: z.number(),
  /** Which configured voice this transcription belongs to. Missing/undefined
   *  means primary (see {@link resolveEntryVoiceSlot}). The parent
   *  {@link WordTimestampOutput.entries} record is keyed by
   *  {@link voiceSlotEntryId} rather than by this field, so primary and
   *  secondary transcripts of the same textId never collide. */
  voiceSlot: VoiceSlot.optional(),
})
export type WordTimestampEntry = z.infer<typeof WordTimestampEntry>

/** Read-time metadata receipt. It never hashes or snapshots media on opening. */
export const WordTimestampEditGuard = z.object({
  baseVersion: z.number().int().nonnegative(),
  audioHash: z.string().min(1).optional(),
  audioIdentity: z.string().min(1).optional(),
})
export type WordTimestampEditGuard = z.infer<typeof WordTimestampEditGuard>

export const WordTimestampSaveRequest = WordTimestampEditGuard.extend({
  words: z.array(WordTimestamp),
  duration: z.number(),
  voiceSlot: VoiceSlot.optional(),
}).strict().refine((guard) => !!(guard.audioIdentity || guard.audioHash), {
  message: "An audio identity or audio hash is required",
})
export type WordTimestampSaveRequest = z.infer<typeof WordTimestampSaveRequest>

export const WordTimestampReadEntry = WordTimestampEntry.extend({
  version: z.number().int().nonnegative(),
  audioIdentity: z.string().optional(),
})
export type WordTimestampReadEntry = z.infer<typeof WordTimestampReadEntry>

export const WordTimestampSaveResponse = z.object({
  ok: z.literal(true),
  entry: WordTimestampReadEntry,
})
export type WordTimestampSaveResponse = z.infer<typeof WordTimestampSaveResponse>

export const WordTimestampOutput = z.object({
  entries: z.record(z.string(), WordTimestampEntry),
  generatedAt: z.string(),
  /** Per-item word-timestamp failures from the run that produced this output,
   * so the Speech view can mark them for pruning or one-by-one regeneration
   * (mirrors {@link TTSOutput.failed}). Cleared for an item on a successful
   * re-transcription and reset by the next full speech run. */
  failed: z.array(SpeechFailedEntry).optional(),
})
export type WordTimestampOutput = z.infer<typeof WordTimestampOutput>

/**
 * Text-to-speech model ids per provider — the single source for the Studio
 * pickers and for the runtime's check that a globally chosen speech model
 * actually belongs to the provider a book synthesizes with.
 */
export const TTS_MODELS_BY_PROVIDER = {
  openai: ["gpt-4o-mini-tts", "tts-1", "tts-1-hd"],
  azure: ["azure-tts"],
  gemini: [
    "gemini-3.1-flash-tts-preview",
    "gemini-2.5-flash-preview-tts",
    "gemini-2.5-pro-preview-tts",
  ],
  elevenlabs: ["eleven_multilingual_v2", "eleven_turbo_v2_5", "eleven_flash_v2_5"],
} as const satisfies Record<string, readonly string[]>
export type TtsModelProvider = keyof typeof TTS_MODELS_BY_PROVIDER

/**
 * Which provider a speech model id belongs to: the known list first, then the
 * id's shape for newer or custom ids (`gemini-*`, `gpt-*` / `tts-*`,
 * `eleven_*`, `azure*`). `undefined` when nothing matches, so the caller
 * decides what an unrecognised id means.
 */
export function speechModelProvider(modelId: string): TtsModelProvider | undefined {
  const id = modelId.trim().toLowerCase()
  if (!id) return undefined
  for (const [provider, models] of Object.entries(TTS_MODELS_BY_PROVIDER)) {
    if ((models as readonly string[]).includes(id)) return provider as TtsModelProvider
  }
  if (id.startsWith("gemini-")) return "gemini"
  if (id.startsWith("gpt-") || id.startsWith("tts-")) return "openai"
  if (id.startsWith("eleven_")) return "elevenlabs"
  if (id.startsWith("azure")) return "azure"
  return undefined
}
