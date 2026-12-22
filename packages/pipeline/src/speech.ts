import { inputSignature } from "./output-freshness.js"
import { storeImmutableAsset } from "@adt/storage"
import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import yaml from "js-yaml"
import {
  DEFAULT_OPENAI_TTS_MODEL_ID,
  DEFAULT_ELEVENLABS_TTS_MODEL_ID,
  speechModelProvider,
  DEFAULT_ELEVENLABS_VOICE_ID,
  ELEVENLABS_SHIPPED_VOICE_NAMES,
  isTtsExcluded,
  EMPTY_AUTHORED_ELEMENT_AUDIO_IDS,
  isAuthoredElementAudioId,
  normalizeVoiceMapEntry,
  voiceSlotEntryId,
  parseVoicesConfigEntries,
  type AuthoredElementAudioIds,
  type SpeechConfig,
  type SpeechFileEntry,
  type TTSProviderConfig,
  type TTSRateLimitConfig,
  type TextCatalogEntry,
  type PrimarySpeechVoicesConfig,
  type VoiceMapEntry,
  type VoiceSlot,
} from "@adt/types"
import type {
  ElevenLabsVoiceSettingsOverrides,
  LlmLogEntry,
  RateLimiter,
  TTSSynthesizer,
  WhisperTranscriptionResult,
} from "@adt/llm"
import {
  buildElevenLabsOutputFormat,
  buildAzureOutputFormat,
  buildGeminiSpeechPrompt,
  resolveElevenLabsVoiceSettings,
  transcribeWithWhisper,
} from "@adt/llm"
import { getBaseLanguage, normalizeLocale } from "./language-context.js"
import {
  computeEntryTimeRanges,
  buildPageTranscript,
  MIN_TRANSCRIBABLE_SECONDS,
  supportsPageBatchedSpeech,
  type BatchEntry,
  type EntryAlignment,
  dedupeBatchEntries,
} from "./speech-batch.js"
import { sliceWav, wavDurationSeconds, findQuietCutSeconds } from "./audio-wav.js"

/** Active membership owns context; ID prefixes are only a legacy fallback. */
export function speechPageId(
  id: string,
  pageIds: readonly string[] = [],
  authoredElementAudioIds: AuthoredElementAudioIds = EMPTY_AUTHORED_ELEMENT_AUDIO_IDS,
): string | undefined {
  return id.endsWith("_easy_read") || isAuthoredElementAudioId(id, authoredElementAudioIds)
    ? undefined
    : pageIds[0] ?? /^(pg\d+)/.exec(id)?.[1]
}

/**
 * Page batching is an explicit provider/config decision. `speechPageId` owns
 * the id-level exclusion (`_easy_read`, `_audio`), so this predicate only
 * decides whether a resolved page may take the page-batch path.
 */
export function isPageBatchableSpeech(provider: string, language: string, speechConfig?: SpeechConfig): boolean {
  return speechConfig?.batch_by_page === true && provider === "gemini" && supportsPageBatchedSpeech(language)
}

export function isBatchableSpeechEntry(
  pageId: string | undefined,
  provider: string,
  language: string,
  speechConfig?: SpeechConfig,
): boolean {
  return pageId !== undefined && isPageBatchableSpeech(provider, language, speechConfig)
}

// ---------------------------------------------------------------------------
// Emoji stripping
// ---------------------------------------------------------------------------

const EMOJI_RE = /[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2702}-\u{27B0}\u{24C2}-\u{1F251}]/gu
const SAFE_TEXT_ID_RE = /^[A-Za-z0-9._-]+$/
const SAFE_LANGUAGE_RE = /^[A-Za-z0-9_-]+$/
const SAFE_FORMAT_RE = /^[a-z0-9]+$/
const DEFAULT_OPENAI_VOICE = "alloy"
const DEFAULT_GEMINI_VOICE = "Kore"
const DEFAULT_AZURE_MODEL = "azure-tts"
// Flash is the default: lower latency and higher documented throughput than Pro.
// Users can switch to Pro (or any model) via `speech.providers.gemini.model`.
const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash-preview-tts"
const DEFAULT_AUDIO_FORMAT = "mp3"
const GEMINI_AUDIO_FORMAT = "wav"

export function stripEmojis(text: string): string {
  if (!text) return text
  return text.replace(EMOJI_RE, "")
}

/**
 * `skippedReason` for an entry whose text has nothing speakable in it, so
 * `generateSpeechFile` returned null without calling a provider. Shared so both
 * execution paths write the same value and the log stays filterable.
 */
export const NO_SPEAKABLE_TEXT_REASON = "no-speakable-text"

/**
 * Build the common debug-log record for a TTS request. Keeping this next to
 * the generation helpers prevents the API runner, the one-item route, and the
 * CLI/DAG executor from drifting in their representation of the same call.
 */
export function buildTtsLogEntry(options: {
  textId: string
  language: string
  voice: string
  model: string
  provider: string
  text: string
  durationMs: number
  success: boolean
  cached: boolean
  attempt: number
  error?: string
  /**
   * Set when the entry produced no audio on purpose — `generateSpeechFile`
   * returns null for text with nothing speakable in it. Marks the row so it
   * isn't read as a synthesis that happened, and so the stats aggregation can
   * leave it out of call and cache counts.
   */
  skippedReason?: string
  params?: Record<string, unknown>
}): LlmLogEntry {
  return {
    requestId: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    taskType: "tts",
    pageId: options.textId,
    promptName: `tts-${options.provider}`,
    modelId: `${options.provider}/${options.model}`,
    cacheHit: options.cached,
    success: options.success,
    errorCount: options.success ? 0 : 1,
    attempt: Math.max(options.attempt, 1),
    durationMs: options.durationMs,
    ...(options.error ? { error: options.error } : {}),
    ...(options.skippedReason ? { skippedReason: options.skippedReason } : {}),
    ...(options.params ? { params: options.params } : {}),
    messages: [{
      role: "user",
      content: [{
        type: "text",
        text: `[${options.language}] voice=${options.voice}\n${options.text}`,
      }],
    }],
  }
}

/**
 * Build the debug-log record for a Whisper word-timestamp transcription.
 * Sits beside {@link buildTtsLogEntry} for the same reason: four call sites
 * feed this (the full Speech run, the two manual transcribe routes, and the
 * page-batched alignment pass), and a hand-rolled record per site is how the
 * TTS ones drifted.
 *
 * `taskType` is the real `word-timestamps` step name, so the Log tab's step
 * filter and the step badge work with no extra wiring.
 */
export function buildWordTimestampsLogEntry(options: {
  fileName: string
  language?: string
  prompt?: string
  durationMs: number
  success: boolean
  cached: boolean
  result?: WhisperTranscriptionResult
  error?: string
}): LlmLogEntry {
  return {
    requestId: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    taskType: "word-timestamps",
    pageId: options.fileName,
    promptName: "whisper-transcribe",
    modelId: "openai/whisper-1",
    cacheHit: options.cached,
    success: options.success,
    errorCount: options.success ? 0 : 1,
    attempt: 1,
    durationMs: options.durationMs,
    ...(options.error ? { error: options.error } : {}),
    params: {
      language: options.language ?? "",
      fileName: options.fileName,
      hasPrompt: Boolean(options.prompt),
      ...(options.result
        ? { words: options.result.words.length, durationSec: options.result.duration }
        : {}),
    },
    messages: [{
      role: "user",
      content: [{ type: "text", text: options.prompt ?? "" }],
    }],
  }
}

// ---------------------------------------------------------------------------
// Speakable text check
// ---------------------------------------------------------------------------

/**
 * Returns true if text contains at least one letter or number.
 * Punctuation-only text (e.g. "—", "...") is not speakable.
 */
export function isSpeakableText(text: string): boolean {
  if (!text || !text.trim()) return false
  return /[\p{L}\p{N}]/u.test(text)
}

// ---------------------------------------------------------------------------
// Voice resolution
// ---------------------------------------------------------------------------

export type VoiceMaps = Record<string, Record<string, VoiceMapEntry>>

export function loadVoicesConfig(configDir: string): VoiceMaps {
  const filePath = path.join(configDir, "voices.yaml")
  if (!fs.existsSync(filePath)) return {}
  const raw = yaml.load(fs.readFileSync(filePath, "utf-8"))
  const parsed = parseVoicesConfigEntries(raw ?? {})
  for (const error of parsed.errors) {
    const location = error.language
      ? `${error.provider}.${error.language}`
      : error.provider
    console.warn(`[speech] invalid voices.yaml entry ${location} at ${filePath}: ${error.message}`)
  }
  return parsed.data
}

/** A resolved voice: the provider's identifier plus its optional user-facing
 *  label (from `voices.yaml`). */
export interface ResolvedVoice {
  voice: string
  label?: string
}

export function resolvedVoiceLabel(
  provider: string,
  voice: string,
  configuredLabel?: string,
): string | undefined {
  const label = configuredLabel?.trim()
  if (label) return label
  return provider === "elevenlabs"
    ? ELEVENLABS_SHIPPED_VOICE_NAMES[voice]
    : undefined
}

/**
 * The user-facing narrator name for one voice slot, derived from the entries
 * that slot actually produced. Every consumer of the `audio_voices.json`
 * manifest — the packaged reader and the Studio preview — must resolve the
 * label through here so the two can never disagree about what a voice is
 * called.
 *
 * Manual uploads are skipped when anything else is available: they carry
 * `voice: "uploaded"`, and a configured voice with no label and no ElevenLabs
 * shipped name would otherwise rename the whole narrator to "uploaded" because
 * one line was re-recorded by hand.
 */
export function resolveNarratorLabel(
  entries: readonly SpeechFileEntry[],
  fallback: string,
): string {
  const named = entries.find((entry) => entry.provider !== "manual") ?? entries[0]
  if (!named) return fallback
  return (
    resolvedVoiceLabel(named.provider ?? "", named.voice, named.voiceLabel) ||
    named.voice ||
    fallback
  )
}

/**
 * Resolve the configured voice for a given provider, language code, and
 * voice slot ("primary"/"secondary"). Resolution: exact language match →
 * base language → `default` entry — the same fallback chain as before, now
 * applied to whichever mapping entry wins, then the requested slot is read
 * off it (see {@link normalizeVoiceMapEntry}).
 *
 * `primary` always resolves (falling back to the hardcoded provider default
 * when nothing is configured). `secondary` returns `null` when no secondary
 * voice is configured for the resolved entry — callers use this to decide
 * whether a language exposes a second selectable voice at all.
 */
export function resolveVoiceForSlot(
  provider: string,
  languageCode: string,
  voiceMaps: VoiceMaps,
  slot: VoiceSlot,
  defaultVoice?: string
): ResolvedVoice | null {
  const providerConfig = voiceMaps[provider]
  const normalized = normalizeLocale(languageCode).toLowerCase()
  const baseLang = getBaseLanguage(normalized)

  const rawEntry: VoiceMapEntry | undefined =
    providerConfig?.[normalized] ?? providerConfig?.[baseLang] ?? providerConfig?.["default"]
  const resolved = rawEntry !== undefined ? normalizeVoiceMapEntry(rawEntry) : undefined

  if (slot === "secondary") {
    const secondary = resolved?.secondary
    return secondary
      ? {
          voice: secondary.voice,
          label: resolvedVoiceLabel(provider, secondary.voice, secondary.label),
        }
      : null
  }

  if (resolved?.primary) {
    return {
      voice: resolved.primary.voice,
      label: resolvedVoiceLabel(provider, resolved.primary.voice, resolved.primary.label),
    }
  }

  const normalizedDefaultVoice = defaultVoice?.trim()
  const usesGenericDefault = !normalizedDefaultVoice || normalizedDefaultVoice === DEFAULT_OPENAI_VOICE
  const fallback =
    provider === "gemini" && usesGenericDefault
      ? DEFAULT_GEMINI_VOICE
      : provider === "elevenlabs" && usesGenericDefault
        ? DEFAULT_ELEVENLABS_VOICE_ID
        : normalizedDefaultVoice || DEFAULT_OPENAI_VOICE
  return {
    voice: fallback,
    label: resolvedVoiceLabel(provider, fallback),
  }
}

/**
 * Resolve the voice name for a given provider and language code.
 * Resolution: exact match → base language → default.
 * Always resolves the "primary" slot — see {@link resolveVoiceForSlot} for
 * secondary-voice resolution of legacy global mappings. Current per-book
 * secondary narrator profiles resolve through {@link resolveSpeechVoice}.
 */
export function resolveVoice(
  provider: string,
  languageCode: string,
  voiceMaps: VoiceMaps,
  defaultVoice?: string
): string {
  return resolveVoiceForSlot(provider, languageCode, voiceMaps, "primary", defaultVoice)!.voice
}

// ---------------------------------------------------------------------------
// Speech instructions resolution
// ---------------------------------------------------------------------------

export type InstructionsMap = Record<string, string>

export function loadSpeechInstructions(configDir: string): InstructionsMap {
  const filePath = path.join(configDir, "speech_instructions.yaml")
  if (!fs.existsSync(filePath)) return {}
  return yaml.load(fs.readFileSync(filePath, "utf-8")) as InstructionsMap
}

/**
 * Resolve accent/pronunciation instructions for a language code.
 * Resolution: exact match → base language → default.
 */
export function resolveInstructions(
  languageCode: string,
  instructionsMap: InstructionsMap
): string {
  const normalized = normalizeLocale(languageCode).toLowerCase()

  if (normalized in instructionsMap) return instructionsMap[normalized]

  const baseLang = getBaseLanguage(normalized)
  if (baseLang in instructionsMap) return instructionsMap[baseLang]

  return instructionsMap["default"] ?? ""
}

// ---------------------------------------------------------------------------
// Provider routing
// ---------------------------------------------------------------------------

export interface ProviderRouting {
  providers: Record<string, TTSProviderConfig>
  defaultProvider: string
}

/**
 * Resolve which TTS provider handles a given language code.
 * Checks each provider's `languages` list for exact match, then base language.
 * Falls back to defaultProvider.
 */
export function resolveProviderForLanguage(
  languageCode: string,
  routing: ProviderRouting
): string {
  const normalized = normalizeLocale(languageCode).toLowerCase()
  const baseLang = getBaseLanguage(normalized)

  for (const [providerName, config] of Object.entries(routing.providers)) {
    if (!config.languages || config.languages.length === 0) continue
    const normalizedLangs = config.languages.map((l: string) =>
      normalizeLocale(l).toLowerCase()
    )
    if (normalizedLangs.includes(normalized)) return providerName
    if (normalizedLangs.includes(baseLang)) return providerName
  }

  return routing.defaultProvider
}

const PROVIDER_DEFAULT_SPEECH_MODELS: Record<string, string> = {
  azure: DEFAULT_AZURE_MODEL,
  gemini: DEFAULT_GEMINI_MODEL,
  elevenlabs: DEFAULT_ELEVENLABS_TTS_MODEL_ID,
}

/**
 * The model a provider synthesizes with: its per-provider setting from Speech
 * settings first, then the global default (Settings → Models) — but only when
 * that id belongs to this provider. The global picker lists every provider's
 * models and stores a bare id, so a Gemini id must neither be sent to OpenAI
 * (a failed run) nor be ignored by Gemini (a silently different model). An id
 * of unknown shape still passes through for OpenAI, as it always has.
 */
export function resolveSpeechModel(
  provider: string,
  providerConfigs: Record<string, TTSProviderConfig>,
  defaultModel?: string
): string {
  const configuredModel = providerConfigs[provider]?.model?.trim()
  if (configuredModel) return configuredModel

  const providerDefault = PROVIDER_DEFAULT_SPEECH_MODELS[provider]
  const globalModel = defaultModel?.trim()
  if (globalModel) {
    const owner = speechModelProvider(globalModel)
    if (owner === provider || (owner === undefined && providerDefault === undefined)) {
      return globalModel
    }
  }
  return providerDefault ?? DEFAULT_OPENAI_TTS_MODEL_ID
}

/**
 * Lay a book's `speech.primary_voices` over the global voices.yaml map.
 *
 * Overriding by overlay rather than by a separate lookup means the per-book
 * entries go through the very same exact -> base language -> default chain as
 * the global ones, so an override set for `es` applies to an `es-UY` book
 * exactly as a global `es` mapping would.
 *
 * Both maps are keyed provider -> locale, so a language rerouted to another
 * provider falls back to that provider's global mapping instead of inheriting
 * a voice name the new provider cannot use.
 */
export function overlayPrimaryVoices(
  voiceMaps: VoiceMaps,
  primaryVoices?: PrimarySpeechVoicesConfig,
): VoiceMaps {
  if (!primaryVoices || Object.keys(primaryVoices).length === 0) return voiceMaps

  const merged: VoiceMaps = { ...voiceMaps }
  for (const [provider, byLocale] of Object.entries(primaryVoices)) {
    const languages: Record<string, VoiceMapEntry> = { ...(merged[provider] ?? {}) }
    for (const [locale, override] of Object.entries(byLocale)) {
      if (!override?.voice?.trim()) continue
      // Lowercased to match how resolveVoiceForSlot normalizes its lookups.
      const key = normalizeLocale(locale).toLowerCase()
      // Only the primary slot is overridden. A legacy entry of the extended
      // {primary, secondary} shape keeps its secondary rather than losing it
      // because the book renamed the primary narrator.
      const existing = languages[key]
      languages[key] = {
        ...(existing !== undefined ? normalizeVoiceMapEntry(existing) : {}),
        primary: {
          voice: override.voice,
          ...(override.label ? { label: override.label } : {}),
        },
      }
    }
    merged[provider] = languages
  }
  return merged
}

export interface ResolvedSpeechVoice {
  provider: string
  model: string
  voice: string
  label?: string
}

/** Resolve the complete provider/model/voice profile for one narrator slot.
 * Primary keeps the global provider routing and voices.yaml lookup. Secondary
 * is an exact, per-book locale override from speech.secondary_voices. */
export function resolveSpeechVoice(
  languageCode: string,
  slot: VoiceSlot,
  speech: SpeechConfig | undefined,
  voiceMaps: VoiceMaps,
  defaultModel?: string,
): ResolvedSpeechVoice | null {
  const providerConfigs = speech?.providers ?? {}
  if (slot === "secondary") {
    const normalized = normalizeLocale(languageCode)
    const configured = Object.entries(speech?.secondary_voices ?? {}).find(
      ([locale]) => normalizeLocale(locale) === normalized,
    )?.[1]
    if (!configured) return null
    return {
      provider: configured.provider,
      model:
        configured.model?.trim() ||
        resolveSpeechModel(configured.provider, providerConfigs, defaultModel),
      voice: configured.voice,
      label: resolvedVoiceLabel(configured.provider, configured.voice, configured.label),
    }
  }

  const routing: ProviderRouting = {
    providers: providerConfigs,
    defaultProvider: speech?.default_provider ?? "openai",
  }
  const provider = resolveProviderForLanguage(languageCode, routing)
  const resolvedVoice = resolveVoiceForSlot(
    provider,
    languageCode,
    overlayPrimaryVoices(voiceMaps, speech?.primary_voices),
    "primary",
    speech?.voice,
  )!
  return {
    provider,
    model: resolveSpeechModel(provider, providerConfigs, defaultModel),
    voice: resolvedVoice.voice,
    label: resolvedVoice.label,
  }
}

export function resolveSpeechFormat(
  provider: string,
  defaultFormat?: string
): string {
  if (provider === "gemini") return GEMINI_AUDIO_FORMAT
  return defaultFormat?.trim().toLowerCase() || DEFAULT_AUDIO_FORMAT
}

// ---------------------------------------------------------------------------
// Gemini TTS rate-limit resolution
// ---------------------------------------------------------------------------

// Documented per-minute request ceilings for Gemini-TTS (Google Cloud TTS QPM:
// flash-tts 150, pro-tts 125). These are used only as the *optimistic starting
// point* for the adaptive limiter — it backs off automatically when the
// account's real Gemini API tier turns out to be lower, so being generous here
// is safe.
const GEMINI_TTS_FLASH_RPM = 150
const GEMINI_TTS_PRO_RPM = 125
const GEMINI_TTS_UNKNOWN_RPM = 100
// Floor the adaptive limiter may drop to. Kept low enough to fall under a
// free-tier quota; recovery (reward) probes back up when calls succeed.
const GEMINI_TTS_MIN_RPM = 3

/** Documented requests-per-minute ceiling for a given Gemini TTS model. */
export function getDocumentedGeminiTtsRpm(model: string): number {
  const normalized = model.toLowerCase()
  if (normalized.includes("flash")) return GEMINI_TTS_FLASH_RPM
  if (normalized.includes("pro")) return GEMINI_TTS_PRO_RPM
  return GEMINI_TTS_UNKNOWN_RPM
}

export interface ResolvedGeminiTtsRateLimit {
  /** "auto" starts at the documented ceiling; "fixed" starts at a user-pinned value. */
  mode: "auto" | "fixed"
  startRpm: number
  minRpm: number
  maxRpm: number
}

/**
 * Resolve the adaptive rate-limiter bounds for Gemini TTS from config.
 *
 * - No config or `requests_per_minute: "auto"` → start at the documented ceiling
 *   for the model and let the limiter self-tune (this is the default).
 * - `requests_per_minute: <number>` → pin the starting ceiling to that number
 *   (the limiter still backs off below it on 429s).
 * - `min_requests_per_minute` / `max_requests_per_minute` override the floor/ceiling.
 */
export function resolveGeminiTtsRateLimit(args: {
  model: string
  rateLimit?: TTSRateLimitConfig
}): ResolvedGeminiTtsRateLimit {
  const documented = getDocumentedGeminiTtsRpm(args.model)
  const rl = args.rateLimit
  const rpm = rl?.requests_per_minute
  const minRpm = Math.max(1, rl?.min_requests_per_minute ?? GEMINI_TTS_MIN_RPM)

  if (rpm === undefined || rpm === "auto") {
    const maxRpm = Math.max(minRpm, rl?.max_requests_per_minute ?? documented)
    return { mode: "auto", startRpm: maxRpm, minRpm, maxRpm }
  }

  // Fixed numeric ceiling: start there, but still allow adaptive back-off.
  const maxRpm = Math.max(minRpm, rl?.max_requests_per_minute ?? rpm)
  return {
    mode: "fixed",
    startRpm: Math.min(rpm, maxRpm),
    minRpm: Math.min(minRpm, rpm),
    maxRpm,
  }
}

// ---------------------------------------------------------------------------
// ElevenLabs throttling + retry policy
// ---------------------------------------------------------------------------

// ElevenLabs has no adaptive limiter (its throttling is concurrency-based, not
// RPM-based) so we bound pressure two ways: cap how many entries synthesize in
// parallel, and retry 429/5xx with exponential backoff so a transient
// concurrency-limit hit doesn't fail the entry outright. The cap matches the
// low, plan-dependent concurrent-request ceilings (Free ~4, Starter ~5).
//
// Lives here rather than in the API service so the CLI/`runFullPipeline` DAG
// executor gets the same protection — its default concurrency is 32, far above
// any ElevenLabs plan ceiling.
export const ELEVENLABS_TTS_MAX_CONCURRENCY = 4
export const ELEVENLABS_TTS_MAX_RATE_LIMIT_RETRIES = 5
export const ELEVENLABS_TTS_BASE_RETRY_DELAY_MS = 2_000
export const ELEVENLABS_TTS_MAX_RETRY_DELAY_MS = 30_000

/** HTTP status embedded in a `createElevenLabsTTSSynthesizer` error message,
 *  which always formats failures as `... failed (<status>): <body>`. */
export function parseElevenLabsErrorStatus(message: string): number | null {
  const match = /\((\d{3})\)/.exec(message)
  return match ? Number(match[1]) : null
}

// Transport-level failures never reach an HTTP status, so they're matched by
// name. Kept deliberately narrow: these are node/undici network errors, not
// free-text from an upstream response body. `terminated` is undici's error for
// a connection dropped mid-response; `timed out` is the OpenAI synthesizer's
// own no-response timeout.
const TTS_NETWORK_ERROR_RE =
  /fetch failed|terminated|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket hang up|network|aborted due to timeout|timed out/i

export type TtsErrorKind = "rate-limit" | "transient" | "permanent"
export type ElevenLabsTtsErrorKind = TtsErrorKind

/**
 * Whether a TTS failure is worth retrying. Both the ElevenLabs and the OpenAI
 * synthesizers format HTTP failures as `... failed (<status>): <body>`.
 *
 * Keyed on the HTTP status rather than the response body. Matching free text
 * (e.g. `/try again/i`) misclassifies permanent 4xx responses whose body
 * happens to contain those words, burning five backoff waits — up to ~60s —
 * per entry on a request that will never succeed.
 */
export function classifyTtsError(message: string): TtsErrorKind {
  const status = parseElevenLabsErrorStatus(message)
  if (status === 429) return "rate-limit"
  if (status !== null) return status >= 500 && status <= 599 ? "transient" : "permanent"
  // No status → never reached the API. Retry genuine transport errors only.
  return TTS_NETWORK_ERROR_RE.test(message) ? "transient" : "permanent"
}

export const classifyElevenLabsTtsError = classifyTtsError

// OpenAI TTS quotas are far above our concurrency, so there's no limiter, but
// transport failures arrive in bursts: a dropped network path fails every
// in-flight request at once (#1067). Retry those and 429/5xx with jittered
// backoff, so a burst of 30 dropped requests doesn't retry in lockstep.
export const OPENAI_TTS_MAX_RETRIES = 4
export const OPENAI_TTS_BASE_RETRY_DELAY_MS = 1_000
export const OPENAI_TTS_MAX_RETRY_DELAY_MS = 15_000

/** Backoff for retry attempt `attemptCount` (1-based): exponential, capped,
 *  then scaled into [50%, 100%] by `random` to spread a burst of retries. */
export function openAiTtsRetryDelayMs(attemptCount: number, random: () => number = Math.random): number {
  const ceiling = Math.min(
    OPENAI_TTS_BASE_RETRY_DELAY_MS * 2 ** (attemptCount - 1),
    OPENAI_TTS_MAX_RETRY_DELAY_MS,
  )
  return Math.round(ceiling * (0.5 + random() / 2))
}

/** Exponential backoff for retry attempt `attemptCount` (1-based). */
export function elevenLabsTtsRetryDelayMs(attemptCount: number): number {
  return Math.min(
    ELEVENLABS_TTS_BASE_RETRY_DELAY_MS * 2 ** (attemptCount - 1),
    ELEVENLABS_TTS_MAX_RETRY_DELAY_MS
  )
}

// ---------------------------------------------------------------------------
// Cache helpers
// ---------------------------------------------------------------------------

export function computeSpeechCacheKey(data: {
  format?: string
  sampleRate?: number
  bitRate?: string
  text: string
  voice: string
  model: string
  instructions: string
  provider?: string
  /** Gemini sampling params for this item (from SpeechConfig). Only folded
   *  into the key for the Gemini provider, and only when set — an unset value
   *  isn't sent to Gemini, so it must not change the key. */
  geminiTemperature?: number
  geminiSeed?: number
  /** ElevenLabs continuity + normalization params for this item (from
   *  SpeechConfig). Only folded into the key for the elevenlabs provider —
   *  changing adjacent text or the normalization mode regenerates audio, but
   *  these must not affect the key for other providers. */
  elevenLabsPreviousText?: string
  elevenLabsNextText?: string
  elevenLabsApplyTextNormalization?: "auto" | "on" | "off"
} & ElevenLabsVoiceSettingsOverrides): string {
  // Gemini output also depends on any sampling params it's sent (temperature +
  // seed), so fold in whichever are set — tuning them regenerates Gemini audio,
  // and clearing them (disabling) also produces a distinct key. Gated on
  // provider so OpenAI/Azure keys are unaffected; a Gemini item with neither
  // set hashes identically to a request that sends no sampling params. Both
  // callers (generateSpeechFile and the stage-runner reuse check) pass
  // `provider`, so they stay in sync automatically.
  const {
    geminiTemperature,
    geminiSeed,
    elevenLabsPreviousText,
    elevenLabsNextText,
    elevenLabsApplyTextNormalization,
    elevenLabsStability,
    elevenLabsSimilarityBoost,
    elevenLabsStyle,
    elevenLabsUseSpeakerBoost,
    elevenLabsSpeed,
    format, sampleRate, bitRate,
    ...base
  } = data
  const gemini =
    base.provider === "gemini"
      ? {
          ...(geminiTemperature !== undefined ? { geminiTemperature } : {}),
          ...(geminiSeed !== undefined ? { geminiSeed } : {}),
        }
      : {}
  // Same gating for ElevenLabs: adjacent-text context and the normalization
  // mode are only sent (and thus only affect the audio) for that provider.
  //
  // `voice_settings` is different from every other field here: the request
  // ALWAYS carries a resolved block, so the key must hash the *effective*
  // values rather than only the user's overrides. Hashing just the overrides
  // would make a future change to DEFAULT_ELEVENLABS_VOICE_SETTINGS reuse
  // audio generated under the old defaults. `resolveElevenLabsVoiceSettings`
  // is the same function the synthesizer uses to build the body, so the two
  // cannot drift.
  const elevenlabs =
    base.provider === "elevenlabs"
      ? {
          ...(elevenLabsPreviousText ? { elevenLabsPreviousText } : {}),
          ...(elevenLabsNextText ? { elevenLabsNextText } : {}),
          ...(elevenLabsApplyTextNormalization
            ? { elevenLabsApplyTextNormalization }
            : {}),
          elevenLabsVoiceSettings: resolveElevenLabsVoiceSettings({
            elevenLabsStability,
            elevenLabsSimilarityBoost,
            elevenLabsStyle,
            elevenLabsUseSpeakerBoost,
            elevenLabsSpeed,
          }),
        }
      : {}
  const resolvedFormat = resolveSpeechFormat(base.provider ?? "openai", format)
  const outputEncoding = base.provider === "elevenlabs" ? buildElevenLabsOutputFormat(resolvedFormat, { sampleRate, bitRate })
    : base.provider === "azure" ? buildAzureOutputFormat(resolvedFormat, sampleRate, bitRate) : resolvedFormat
  return inputSignature({ ...base, ...gemini, ...elevenlabs, outputEncoding })
}

/**
 * The file name of a cached recording (SPEC-0018, Synthesis preamble).
 *
 * The input signature of an entry is also its freshness signature, and a change
 * of prompt wording alone must not mark published audio stale (SPEC-0001 owns
 * staleness). So the signature stays as it is and the cache gets a key of its
 * own, which also covers the full prompt text as sent: a recording made with an
 * earlier wording of the prompt is never returned for the current one.
 *
 * Only a Gemini request with performance instructions has prompt text beyond
 * its transcript. For every other request the key is the signature, so their
 * caches stay valid.
 */
export function speechRecordingCacheKey(
  signature: string,
  request: { provider?: string; transcript: string; instructions?: string },
): string {
  if (request.provider !== "gemini") return signature
  const prompt = buildGeminiSpeechPrompt(request.transcript, request.instructions)
  if (prompt === request.transcript) return signature
  return crypto.createHash("sha256").update(JSON.stringify({ signature, prompt })).digest("hex")
}

/**
 * What a caller may observe and bound of the provider requests a synthesis
 * makes (SPEC-0018, Requests and retries and Probe gate).
 */
export interface SpeechProviderRequestControls {
  /** Runs before every outbound provider request. A rejection is thrown to the
   *  caller and the request is not sent. Never runs for a cache hit or for an
   *  entry with nothing to say. */
  beforeProviderRequest?: () => void | Promise<void>
  /** Runs when a provider request returned audio. */
  onProviderAudio?: () => void
  /** Outbound requests this call may make (what is left of the caller's
   *  budget). */
  maxProviderRequests?: number
}

/**
 * Map the `elevenlabs_*` voice-tuning fields of a book's `SpeechConfig` onto
 * the camelCase option names used by `generateSpeechFile` and
 * `computeSpeechCacheKey`.
 *
 * Exists so the three execution paths (API stage-runner, CLI/`runFullPipeline`
 * DAG, single-item regeneration route) each spread one call instead of
 * restating five fields — the previous per-field duplication is exactly how
 * those paths drifted out of sync before, producing different cache keys for
 * the same audio.
 */
export function elevenLabsVoiceSettingsFromConfig(
  speech?: Pick<
    SpeechConfig,
    | "elevenlabs_stability"
    | "elevenlabs_similarity_boost"
    | "elevenlabs_style"
    | "elevenlabs_use_speaker_boost"
    | "elevenlabs_speed"
  > | null,
): ElevenLabsVoiceSettingsOverrides {
  return {
    elevenLabsStability: speech?.elevenlabs_stability,
    elevenLabsSimilarityBoost: speech?.elevenlabs_similarity_boost,
    elevenLabsStyle: speech?.elevenlabs_style,
    elevenLabsUseSpeakerBoost: speech?.elevenlabs_use_speaker_boost,
    elevenLabsSpeed: speech?.elevenlabs_speed,
  }
}

/**
 * The ElevenLabs `output_format` for a logged request.
 *
 * `buildElevenLabsOutputFormat` throws for a format ElevenLabs cannot produce.
 * On the success path that can't happen (synthesis would have thrown first), but
 * the failure path logs the request that just failed — and an unsupported format
 * is one reason it may have failed. Falling back to the generic format keeps the
 * log write from throwing inside an error handler and losing the entry.
 */
function resolveElevenLabsLoggedOutputFormat(input: {
  format: string
  sampleRate?: number
  bitRate?: string
}): string {
  try {
    return buildElevenLabsOutputFormat(input.format, {
      sampleRate: input.sampleRate,
      bitRate: input.bitRate,
    })
  } catch {
    return input.format
  }
}

/**
 * The ElevenLabs request parameters to record on a TTS debug log entry, so a
 * user can answer "which settings produced this audio file?".
 *
 * Two deliberate choices:
 *
 * 1. The `voice_settings` reported are the *effective* ones — defaults merged
 *    with the book's overrides via `resolveElevenLabsVoiceSettings`, the same
 *    function that builds the request body. A book that configures nothing still
 *    shows stability 0.7, and the log cannot drift from what was actually sent.
 * 2. Adjacent-text context is reported as presence + length, not the text
 *    itself. Whether context was sent is the useful fact; the neighbouring
 *    sentences would only bloat every log row.
 * 3. `outputFormat` is the ElevenLabs *wire* value (`mp3_44100_128`), not the
 *    generic `speech.format` (`mp3`). ElevenLabs only accepts a fixed set of
 *    (sample rate, bitrate) combinations, so a configured `sample_rate` /
 *    `bit_rate` gets snapped to the nearest supported one — and this log line is
 *    the only place that snapping is visible. Reporting the generic format
 *    instead would just echo the config back.
 *
 * Key order is meaningful: the debug panel renders these in insertion order, so
 * related settings stay adjacent.
 */
export function buildElevenLabsTtsLogParams(
  input: {
    model: string
    voice: string
    language: string
    /** Generic `speech.format` (mp3/wav/pcm/opus), snapped to a wire value below. */
    format: string
    sampleRate?: number
    bitRate?: string
    applyTextNormalization?: "auto" | "on" | "off"
    previousText?: string
    nextText?: string
  } & ElevenLabsVoiceSettingsOverrides,
): Record<string, unknown> {
  const voiceSettings = resolveElevenLabsVoiceSettings(input)
  return {
    voice: input.voice,
    model: input.model,
    language: input.language,
    outputFormat: resolveElevenLabsLoggedOutputFormat(input),
    stability: voiceSettings.stability,
    similarityBoost: voiceSettings.similarity_boost,
    style: voiceSettings.style,
    useSpeakerBoost: voiceSettings.use_speaker_boost,
    // Absent unless the book pinned a speed — matches the request body, where
    // an unset speed leaves ElevenLabs' own pacing alone.
    ...(voiceSettings.speed !== undefined ? { speed: voiceSettings.speed } : {}),
    // Absent when unset, mirroring the request: ElevenLabs applies its own
    // default rather than a value we chose.
    ...(input.applyTextNormalization
      ? { applyTextNormalization: input.applyTextNormalization }
      : {}),
    contextBefore: Boolean(input.previousText),
    contextAfter: Boolean(input.nextText),
    ...(input.previousText ? { contextBeforeChars: input.previousText.length } : {}),
    ...(input.nextText ? { contextAfterChars: input.nextText.length } : {}),
  }
}

const EASY_READ_ID_RE = /_easy_read$/

/**
 * Nearest non-excluded neighbor's text in reading order, used to build
 * ElevenLabs' previous_text/next_text (elevenlabs_use_context). Skips
 * TTS-excluded entries so context still flows across them instead of citing
 * text that has no audio of its own. Shared by the API's stage-runner and the
 * CLI/`runFullPipeline` DAG executor so both resolve identical adjacent text
 * for the same entry — keeping `computeSpeechCacheKey` in sync across paths.
 *
 * Two constraints beyond "pick the neighbour":
 *
 * 1. The text is emoji-stripped and screened with `isSpeakableText`, exactly
 *    like the entry's own `text` is before synthesis. Sending emoji only in the
 *    context fields would ask ElevenLabs to reason about characters it never has
 *    to speak; screening for speakability skips neighbours that are pure
 *    punctuation ("…", "—"), which `generateSpeechFile` never synthesizes and
 *    which carry no intonation to borrow — they would only sit in the cache key.
 * 2. The search stays inside the current entry's variant group. For the source
 *    language the stage-runner appends the Easy Read variants to the entry
 *    array (`[...catalog.entries, ...sourceEasyReadEntries]`), so a plain
 *    neighbour scan makes the last main-catalog entry's `next_text` an Easy
 *    Read rewrite of much earlier content — worse than no context at all.
 */
export function findAdjacentSpeechText(
  entries: TextCatalogEntry[],
  index: number,
  direction: 1 | -1,
  speechConfig: Parameters<typeof isTtsExcluded>[1],
  authoredElementAudioIds: AuthoredElementAudioIds = EMPTY_AUTHORED_ELEMENT_AUDIO_IDS,
): string | undefined {
  if (isAuthoredElementAudioId(entries[index]?.id ?? "", authoredElementAudioIds)) return undefined
  const wantEasyRead = EASY_READ_ID_RE.test(entries[index]?.id ?? "")
  for (let i = index + direction; i >= 0 && i < entries.length; i += direction) {
    const entry = entries[i]
    if (isAuthoredElementAudioId(entry.id, authoredElementAudioIds)) continue
    if (EASY_READ_ID_RE.test(entry.id) !== wantEasyRead) continue
    if (isTtsExcluded(entry.id, speechConfig, authoredElementAudioIds)) continue
    const text = stripEmojis(entry.text).trim()
    if (isSpeakableText(text)) return text
  }
  return undefined
}

function assertSafeSegment(
  value: string,
  pattern: RegExp,
  name: string
): string {
  if (!pattern.test(value)) {
    throw new Error(`Invalid ${name}: ${value}`)
  }
  return value
}

function assertWithinBase(base: string, target: string, name: string): void {
  const normalizedBase = path.resolve(base)
  const normalizedTarget = path.resolve(target)
  if (
    normalizedTarget !== normalizedBase &&
    !normalizedTarget.startsWith(normalizedBase + path.sep)
  ) {
    throw new Error(`Invalid ${name} path`)
  }
}

// ---------------------------------------------------------------------------
// Speech file generation
// ---------------------------------------------------------------------------

export interface GenerateSpeechFileOptions extends ElevenLabsVoiceSettingsOverrides, SpeechProviderRequestControls {
  sampleRate?: number
  bitRate?: string
  textId: string
  text: string
  language: string
  model: string
  voice: string
  instructions: string
  format: string
  bookDir: string
  cacheDir: string
  ttsSynthesizer: TTSSynthesizer
  rateLimiter?: RateLimiter
  provider?: string
  /** Which configured voice this file is for. Defaults to "primary" — the
   *  filename preserves the legacy bare `textId.ext`. "secondary" writes
   *  `textId--secondary.ext` instead (see {@link voiceSlotEntryId}) so the two
   *  variants never collide on disk. */
  voiceSlot?: VoiceSlot
  /** User-facing label for the voice (from `voices.yaml`), echoed onto the
   *  returned entry for display purposes only — not hashed into the cache key. */
  voiceLabel?: string
  /** Gemini sampling params (SpeechConfig temperature/seed). Passed to the
   *  synthesizer and folded into the cache key for the Gemini provider only.
   *  Undefined → not sent; Gemini uses its own defaults (sampling disabled). */
  geminiTemperature?: number
  geminiSeed?: number
  /** ElevenLabs continuity + normalization params (SpeechConfig
   *  elevenlabs_use_context/elevenlabs_apply_text_normalization). Passed to
   *  the synthesizer and folded into the cache key for the elevenlabs
   *  provider only. `previousText`/`nextText` are the caller-resolved
   *  adjacent catalog entries' text (only set when elevenlabs_use_context is
   *  enabled); undefined → not sent, ElevenLabs uses its own defaults. */
  elevenLabsPreviousText?: string
  elevenLabsNextText?: string
  elevenLabsApplyTextNormalization?: "auto" | "on" | "off"
  /** ElevenLabs `voice_settings` overrides, via
   *  {@link ElevenLabsVoiceSettingsOverrides}. Build these with
   *  {@link elevenLabsVoiceSettingsFromConfig} so every execution path derives
   *  the same values — and therefore the same cache key. */
  /** Run cancellation — aborts the rate-limiter wait and the TTS request. */
  signal?: AbortSignal
}

/**
 * Generate a single speech file from text using the configured TTS provider.
 * Returns null if text is not speakable.
 * Uses cache to skip re-generation when inputs match.
 */
export async function generateSpeechFile(
  options: GenerateSpeechFileOptions
): Promise<SpeechFileEntry | null> {
  const {
    textId,
    text,
    language,
    model,
    voice,
    instructions,
    format,
    bookDir,
    cacheDir,
    ttsSynthesizer,
    rateLimiter,
    provider,
    voiceSlot,
    voiceLabel,
    geminiTemperature,
    geminiSeed,
    elevenLabsPreviousText,
    elevenLabsNextText,
    elevenLabsApplyTextNormalization,
    elevenLabsStability,
    elevenLabsSimilarityBoost,
    elevenLabsStyle,
    elevenLabsUseSpeakerBoost,
    elevenLabsSpeed,
    signal,
    beforeProviderRequest,
    onProviderAudio,
    maxProviderRequests,
  } = options
  const slot: VoiceSlot = voiceSlot ?? "primary"

  // One object shared by the cache key and the synthesize() call below, so the
  // hashed settings can never diverge from the settings actually sent.
  const elevenLabsVoiceSettings: ElevenLabsVoiceSettingsOverrides = {
    elevenLabsStability,
    elevenLabsSimilarityBoost,
    elevenLabsStyle,
    elevenLabsUseSpeakerBoost,
    elevenLabsSpeed,
  }

  // Strip emojis and validate
  const sanitized = stripEmojis(text).trim()
  if (!isSpeakableText(sanitized)) return null

  const safeTextId = assertSafeSegment(textId, SAFE_TEXT_ID_RE, "text id")
  const safeFormat = assertSafeSegment(
    format.toLowerCase(),
    SAFE_FORMAT_RE,
    "audio format"
  )
  const normalizedLanguage = assertSafeSegment(
    normalizeLocale(language),
    SAFE_LANGUAGE_RE,
    "language code"
  )

  const hash = computeSpeechCacheKey({
    format, sampleRate: options.sampleRate, bitRate: options.bitRate,
    text: sanitized,
    voice,
    model,
    instructions,
    provider,
    geminiTemperature,
    geminiSeed,
    elevenLabsPreviousText,
    elevenLabsNextText,
    elevenLabsApplyTextNormalization,
    ...elevenLabsVoiceSettings,
  })

  const assetPrefix = voiceSlotEntryId(safeTextId, slot)
  const audioRoot = path.resolve(bookDir, "audio")
  const audioDir = path.resolve(audioRoot, normalizedLanguage)
  assertWithinBase(audioRoot, audioDir, "audio directory")

  // Check cache
  const cacheRoot = path.resolve(cacheDir, "tts")
  const cacheKey = speechRecordingCacheKey(hash, { provider, transcript: sanitized, instructions })
  const cachePath = path.resolve(cacheRoot, `${cacheKey}.${safeFormat}`)
  assertWithinBase(cacheRoot, cachePath, "cache file")
  if (fs.existsSync(cachePath)) {
    signal?.throwIfAborted()
    const asset = storeImmutableAsset(bookDir, ["audio", normalizedLanguage], assetPrefix, safeFormat, fs.readFileSync(cachePath), { repairCorruptFile: true })
    return {
      textId: safeTextId,
      language: normalizedLanguage,
      fileName: asset.fileName,
      audioHash: asset.contentHash,
      speechInputSignature: hash,
      source: "ai",
      voice,
      model,
      cached: true,
      provider,
      voiceSlot: slot,
      ...(voiceLabel ? { voiceLabel } : {}),
    }
  }

  // Generate speech via shared LLM TTS client
  await rateLimiter?.acquire(signal)
  signal?.throwIfAborted()
  const audioBytes = await ttsSynthesizer.synthesize({
    model,
    voice,
    input: sanitized,
    responseFormat: safeFormat,
    instructions: instructions || undefined,
    temperature: geminiTemperature,
    seed: geminiSeed,
    elevenLabsPreviousText,
    elevenLabsNextText,
    elevenLabsApplyTextNormalization,
    ...elevenLabsVoiceSettings,
    signal,
    beforeRequest: beforeProviderRequest,
    maxRequests: maxProviderRequests,
  })
  onProviderAudio?.()

  const buffer = Buffer.from(audioBytes)

  signal?.throwIfAborted()
  const asset = storeImmutableAsset(bookDir, ["audio", normalizedLanguage], assetPrefix, safeFormat, buffer, { repairCorruptFile: true })

  // Write to cache
  fs.mkdirSync(cacheRoot, { recursive: true })
  fs.writeFileSync(cachePath, buffer)

  return {
    textId: safeTextId,
    language: normalizedLanguage,
    fileName: asset.fileName,
    audioHash: asset.contentHash,
    speechInputSignature: hash,
    source: "ai",
    voice,
    model,
    cached: false,
    provider,
    voiceSlot: slot,
    ...(voiceLabel ? { voiceLabel } : {}),
  }
}

// ---------------------------------------------------------------------------
// Page-batched speech generation (experimental)
// ---------------------------------------------------------------------------

/** An entry whose audio could not be located in the page recording. Reported
 *  rather than written: a zero-length slice is a valid WAV file, so writing it
 *  would hand the user silence labelled as success (issue #846). */
export interface UnalignedPageEntry {
  textId: string
  alignment: EntryAlignment
  /** Length of the slice we would have written, in seconds. */
  seconds: number
  /** Human-readable explanation, surfaced to the user. */
  reason: string
}

export interface PageSpeechResult {
  entries: SpeechFileEntry[]
  unaligned: UnalignedPageEntry[]
  /** Ids the caller passed more than once. Each was narrated once. */
  duplicateIds: string[]
}

export interface GeneratePageSpeechFilesOptions {
  /** Page entries in reading order (already filtered of TTS-excluded ids). */
  entries: BatchEntry[]
  language: string
  model: string
  voice: string
  instructions: string
  /** Must be `wav` — the page audio is sliced sample-accurately. */
  format: string
  bookDir: string
  cacheDir: string
  ttsSynthesizer: TTSSynthesizer
  /** OpenAI key for the Whisper alignment pass that locates sentence bounds. */
  whisperApiKey: string
  rateLimiter?: RateLimiter
  provider?: string
  /** Which configured voice this page batch is for. Defaults to "primary" —
   *  see {@link GenerateSpeechFileOptions.voiceSlot}. */
  voiceSlot?: VoiceSlot
  voiceLabel?: string
  geminiTemperature?: number
  geminiSeed?: number
  signal?: AbortSignal
  onWhisperLog?: (entry: LlmLogEntry) => void
  beforeProviderRequest?: SpeechProviderRequestControls["beforeProviderRequest"]
  onProviderAudio?: SpeechProviderRequestControls["onProviderAudio"]
  maxProviderRequests?: SpeechProviderRequestControls["maxProviderRequests"]
}

/**
 * Synthesize a whole page in ONE request so tone stays consistent across
 * sentences, then cut the page audio back into one file per text entry — so
 * the rest of the pipeline (per-entry word timestamps, EPUB SMIL, web reader)
 * is unaffected. Sentence boundaries come from a Whisper pass over the page
 * audio aligned against the known entry texts. Returns one `SpeechFileEntry`
 * per speakable entry, in input order (non-speakable entries are dropped, as in
 * the per-entry path). Requires wav output (Gemini).
 *
 * The page audio is cached on the full ordered transcript + voice/model/
 * instructions/sampling; slicing is deterministic, so re-runs of an unchanged
 * page skip the model entirely and the sliced files are byte-stable (keeping
 * the downstream Whisper word-timestamp cache warm).
 */
export function computePageSpeechInputSignature(options: Pick<GeneratePageSpeechFilesOptions, "entries" | "voice" | "model" | "instructions" | "provider" | "geminiTemperature" | "geminiSeed">): string {
  return crypto.createHash("sha256").update(JSON.stringify({
    entries: options.entries.map((entry) => ({ id: entry.id, text: stripEmojis(entry.text).trim() })).filter((entry) => isSpeakableText(entry.text)),
    voice: options.voice, model: options.model, instructions: options.instructions,
    provider: options.provider ?? "", geminiTemperature: options.geminiTemperature, geminiSeed: options.geminiSeed, v: "batch-page-1",
  })).digest("hex")
}

export async function generatePageSpeechFiles(
  options: GeneratePageSpeechFilesOptions,
): Promise<PageSpeechResult> {
  const {
    entries, language, model, voice, instructions, format, bookDir, cacheDir,
    ttsSynthesizer, whisperApiKey, rateLimiter, provider, voiceSlot, voiceLabel,
    geminiTemperature, geminiSeed, signal, onWhisperLog,
    beforeProviderRequest, onProviderAudio, maxProviderRequests,
  } = options
  const slot: VoiceSlot = voiceSlot ?? "primary"

  const safeFormat = assertSafeSegment(format.toLowerCase(), SAFE_FORMAT_RE, "audio format")
  if (safeFormat !== "wav") {
    throw new Error(`Page-batched TTS requires wav output; received: ${format}`)
  }
  const normalizedLanguage = assertSafeSegment(
    normalizeLocale(language), SAFE_LANGUAGE_RE, "language code"
  )

  // Keep only speakable entries (mirrors generateSpeechFile's per-item skip),
  // and only the first occurrence of each id. Two entries sharing an id would
  // be narrated twice and then written to the same path, so the later slice
  // silently overwrites the earlier one — see issue #846. The caller guards
  // this too; this keeps the invariant true for every caller.
  const { unique: usable, duplicateIds } = dedupeBatchEntries(entries
    .map((e) => ({ id: assertSafeSegment(e.id, SAFE_TEXT_ID_RE, "text id"), text: stripEmojis(e.text).trim() }))
    .filter((e) => isSpeakableText(e.text)))
  if (usable.length === 0) return { entries: [], unaligned: [], duplicateIds }

  const transcript = buildPageTranscript(usable)

  // Page-level cache key: the audio depends on the whole ordered transcript
  // plus the same knobs the per-item key uses.
  const pageHash = computePageSpeechInputSignature({ entries: usable, voice, model, instructions, provider, geminiTemperature, geminiSeed })

  const audioRoot = path.resolve(bookDir, "audio")
  const audioDir = path.resolve(audioRoot, normalizedLanguage)
  assertWithinBase(audioRoot, audioDir, "audio directory")

  const pageCacheRoot = path.resolve(cacheDir, "tts-page")
  const pageCacheKey = speechRecordingCacheKey(pageHash, { provider, transcript, instructions })
  const pageCachePath = path.resolve(pageCacheRoot, `${pageCacheKey}.${safeFormat}`)
  assertWithinBase(pageCacheRoot, pageCachePath, "page cache file")

  // 1) One synthesis request for the whole page (cached).
  let pageBytes: Buffer
  let cached = false
  if (fs.existsSync(pageCachePath)) {
    pageBytes = fs.readFileSync(pageCachePath)
    cached = true
  } else {
    await rateLimiter?.acquire(signal)
    signal?.throwIfAborted()
    const audioBytes = await ttsSynthesizer.synthesize({
      model,
      voice,
      input: transcript,
      responseFormat: safeFormat,
      instructions: instructions || undefined,
      temperature: geminiTemperature,
      seed: geminiSeed,
      signal,
      beforeRequest: beforeProviderRequest,
      maxRequests: maxProviderRequests,
    })
    onProviderAudio?.()
    pageBytes = Buffer.from(audioBytes)
    fs.mkdirSync(pageCacheRoot, { recursive: true })
    fs.writeFileSync(pageCachePath, pageBytes)
  }

  // 2) Whisper the page (cached on audio hash) to find word onsets.
  const whisper = await generateWordTimestamps({
    audioBuffer: pageBytes,
    fileName: `${pageHash}.${safeFormat}`,
    apiKey: whisperApiKey,
    language: getBaseLanguage(language),
    prompt: transcript,
    cacheDir,
    onLog: onWhisperLog,
  })

  // 3) Slice the page audio into per-entry files at sentence boundaries.
  const totalDuration = wavDurationSeconds(pageBytes)
  const ranges = computeEntryTimeRanges(usable, whisper.words, totalDuration)

  // Snap each interior cut back into the quiet gap just before the next
  // sentence's first word, so boundaries land in the natural pause rather than
  // on a word attack (avoids clipped onsets / boundary clicks). The shared
  // boundary moves for both adjacent slices, keeping them contiguous.
  for (let k = 1; k < ranges.length; k++) {
    const snapped = findQuietCutSeconds(pageBytes, ranges[k].start, PAGE_SLICE_SNAP_WINDOW_SEC)
    const bounded = Math.min(Math.max(snapped, ranges[k - 1].start), totalDuration)
    ranges[k].start = bounded
    ranges[k - 1].end = bounded
  }

  fs.mkdirSync(audioDir, { recursive: true })
  const results: SpeechFileEntry[] = []
  const unaligned: UnalignedPageEntry[] = []
  for (const range of ranges) {
    signal?.throwIfAborted()

    // Refuse to write a slice that holds no audio. `sliceWav` happily returns
    // a valid 44-byte WAV for an empty range, so without this check the entry
    // is written and reported as a success and the user gets silence with no
    // indication anything went wrong — the core of issue #846. Report it
    // instead and let the caller decide; do NOT quietly re-synthesize, which
    // would substitute audio the user didn't ask for.
    const seconds = range.end - range.start
    if (range.alignment === "collapsed" || seconds < MIN_TRANSCRIBABLE_SECONDS) {
      unaligned.push({
        textId: range.id,
        alignment: range.alignment,
        seconds,
        reason:
          range.matchedTokens === 0
            ? `No audio found for this entry in the page recording (none of its words were heard). The page audio may be shorter than the text sent for narration.`
            : `Audio for this entry is only ${seconds.toFixed(3)}s, below the ${MIN_TRANSCRIBABLE_SECONDS}s minimum, so the page could not be split reliably here.`,
      })
      continue
    }

    // A short edge fade guarantees zero-amplitude slice edges (belt-and-braces
    // with the silence-snap above) so back-to-back playback has no clicks.
    const slice = sliceWav(pageBytes, range.start, range.end, PAGE_SLICE_FADE_MS)
    const asset = storeImmutableAsset(bookDir, ["audio", normalizedLanguage], voiceSlotEntryId(range.id, slot), safeFormat, slice, { repairCorruptFile: true })
    results.push({
      textId: range.id,
      language: normalizedLanguage,
      fileName: asset.fileName,
      audioHash: asset.contentHash,
      speechInputSignature: pageHash,
      source: "ai",
      voice,
      model,
      cached,
      provider,
      voiceSlot: slot,
      ...(voiceLabel ? { voiceLabel } : {}),
      // Real audio whose place in the page recording was worked out from its
      // neighbours, not heard. Kept, and said so (SPEC-0018 AC-6).
      ...(range.alignment === "interpolated" ? { alignment: "interpolated" as const } : {}),
    })
  }
  if (unaligned.length > 0) {
    console.warn(
      `[page-tts] ${normalizedLanguage}: ${unaligned.length}/${ranges.length} entries had no locatable audio in the page recording and were not written: ${unaligned.map((u) => u.textId).join(", ")}`,
    )
  }
  return { entries: results, unaligned, duplicateIds }
}

/** Window (seconds) before a detected word onset searched for a quiet cut point. */
const PAGE_SLICE_SNAP_WINDOW_SEC = 0.12
/** Edge fade (ms) applied to each per-entry slice to prevent boundary clicks. */
const PAGE_SLICE_FADE_MS = 8

// ---------------------------------------------------------------------------
// Word timestamp generation (Whisper) with cache
// ---------------------------------------------------------------------------

export interface GenerateWordTimestampsOptions {
  audioBuffer: Buffer
  /** Trusted identity recorded when this immutable audio was written. */
  audioHash?: string
  fileName: string
  apiKey: string
  language?: string
  prompt?: string
  cacheDir: string
  onLog?: (entry: LlmLogEntry) => void
}

export interface GenerateWordTimestampsResult extends WhisperTranscriptionResult {
  cached: boolean
  audioHash: string
}

/**
 * Transcribe an audio file with Whisper word-level timestamps, cached on
 * audio content + language + prompt so re-runs after a TTS cache hit are instant.
 */
export async function generateWordTimestamps(
  options: GenerateWordTimestampsOptions,
): Promise<GenerateWordTimestampsResult> {
  const { audioBuffer, fileName, apiKey, language, prompt, cacheDir, onLog } = options
  const startedAt = Date.now()
  const log = (
    success: boolean,
    cached: boolean,
    result?: WhisperTranscriptionResult,
    error?: string,
  ) =>
    onLog?.(
      buildWordTimestampsLogEntry({
        fileName,
        language,
        prompt,
        durationMs: Date.now() - startedAt,
        success,
        cached,
        result,
        error,
      }),
    )

  // Retained audio already has a write-time identity. Only unpublished page
  // audio or legacy callers without one need to derive it here, once; return
  // it so publication never has to read/hash the same audio again.
  const audioHash = options.audioHash ?? crypto.createHash("sha256").update(audioBuffer).digest("hex")
  const hash = crypto
    .createHash("sha256")
    .update(JSON.stringify({ audioHash, language: language ?? "", prompt: prompt ?? "", model: "whisper-1" }))
    .digest("hex")

  const cacheRoot = path.resolve(cacheDir, "word-timestamps")
  const cachePath = path.resolve(cacheRoot, `${hash}.json`)
  assertWithinBase(cacheRoot, cachePath, "cache file")

  if (fs.existsSync(cachePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cachePath, "utf-8")) as WhisperTranscriptionResult
      log(true, true, parsed)
      return { ...parsed, cached: true, audioHash }
    } catch {
      // Fall through to regenerate on parse failure
    }
  }

  let result: WhisperTranscriptionResult
  try {
    result = await transcribeWithWhisper(audioBuffer, fileName, apiKey, language, prompt)
  } catch (cause) {
    // Record the failure before rethrowing — a Whisper error that leaves no
    // trace is the black box this exists to remove.
    log(false, false, undefined, cause instanceof Error ? cause.message : String(cause))
    throw cause
  }

  log(true, false, result)
  fs.mkdirSync(cacheRoot, { recursive: true })
  fs.writeFileSync(cachePath, JSON.stringify(result, null, 2) + "\n")

  return { ...result, cached: false, audioHash }
}
