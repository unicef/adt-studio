import path from "node:path"
import crypto from "node:crypto"
import { Hono } from "hono"
import { z } from "zod"
import {
  TextMapChoicesWrite,
  VoicesChoicesWrite,
  normalizeVoiceMapEntry,
  type ModelChoicesSnapshot,
  type SpeechChoicesResponse,
} from "@adt/types"
import {
  layTextChoices,
  layVoiceChoices,
  loadCoreTtsProfiles,
  loadShippedCoreTtsProfiles,
  loadShippedSpeechInstructions,
  loadShippedVoicesConfig,
  loadSpeechInstructions,
  loadVoicesConfig,
  speechOverridesFromSnapshot,
} from "@adt/pipeline"
import { commitModelChoices, readModelChoices, type SpeechChoiceChange } from "@adt/storage"

/** Subset of ElevenLabs' `GET /v2/voices` response we surface to the UI. The
 *  upstream payload also carries sample URLs, sharing metadata and settings we
 *  have no use for, so it is never passed through verbatim. */
const ElevenLabsVoice = z.object({
  voice_id: z.string(),
  name: z.string().optional(),
  category: z.string().optional(),
  labels: z.record(z.string(), z.string()).optional(),
  verified_languages: z
    .array(z.object({ language: z.string().optional(), accent: z.string().optional() }))
    .optional(),
})
export type ElevenLabsVoice = z.infer<typeof ElevenLabsVoice>

const ElevenLabsVoicesResponse = z.object({
  voices: z.array(ElevenLabsVoice).optional(),
  has_more: z.boolean().optional(),
  next_page_token: z.string().nullish(),
})

const ELEVENLABS_VOICES_PAGE_SIZE = 100
// Enough for any realistic workspace; bounds a pathological pagination loop.
const ELEVENLABS_VOICES_MAX_PAGES = 5
const ELEVENLABS_VOICES_CACHE_TTL_MS = 5 * 60_000

// Keyed by a hash of the API key, never the key itself, so different accounts
// don't see each other's voices and the key never sits in a map key.
const elevenLabsVoicesCache = new Map<
  string,
  { expiresAt: number; voices: ElevenLabsVoice[] }
>()

/** Subset of Azure's `GET /cognitiveservices/voices/list` entries the UI needs.
 *  Azure voice names embed their locale (`es-UY-ValentinaNeural`), so unlike
 *  OpenAI/Gemini these are only usable for the locale they belong to. */
const AzureVoice = z.object({
  ShortName: z.string(),
  DisplayName: z.string().optional(),
  LocalName: z.string().optional(),
  Locale: z.string().optional(),
  LocaleName: z.string().optional(),
  Gender: z.string().optional(),
  VoiceType: z.string().optional(),
  StyleList: z.array(z.string()).optional(),
})

/** Flattened for the UI: `shortName` is what goes into voices.yaml. */
export interface AzureVoiceSummary {
  shortName: string
  displayName: string
  locale: string
  localeName?: string
  gender?: string
}

const AZURE_VOICES_CACHE_TTL_MS = 30 * 60_000
const azureVoicesCache = new Map<
  string,
  { expiresAt: number; voices: AzureVoiceSummary[] }
>()

/** Azure ships ~500 voices and the list changes rarely, so it is cached longer
 *  than ElevenLabs' account-scoped one. Keyed by a hash of key+region so two
 *  regions (which expose different voice sets) never share an entry. */
async function fetchAzureVoices(
  apiKey: string,
  region: string,
): Promise<AzureVoiceSummary[]> {
  const cacheKey = crypto.createHash("sha256").update(`${region}:${apiKey}`).digest("hex")
  const cached = azureVoicesCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached.voices

  // Same host and key the Azure synthesizer already uses (see @adt/llm speech.ts).
  const url = `https://${encodeURIComponent(region)}.tts.speech.microsoft.com/cognitiveservices/voices/list`
  const response = await fetch(url, {
    headers: { "Ocp-Apim-Subscription-Key": apiKey },
  })
  if (!response.ok) {
    const message = await response.text()
    throw new Error(
      `Azure voices request failed (${response.status}): ${message || response.statusText}`
    )
  }

  const voices = z
    .array(AzureVoice)
    .parse(await response.json())
    .map((voice) => ({
      shortName: voice.ShortName,
      displayName: voice.LocalName || voice.DisplayName || voice.ShortName,
      locale: voice.Locale ?? "",
      localeName: voice.LocaleName,
      gender: voice.Gender,
    }))
    .sort((left, right) => left.shortName.localeCompare(right.shortName))

  azureVoicesCache.set(cacheKey, {
    expiresAt: Date.now() + AZURE_VOICES_CACHE_TTL_MS,
    voices,
  })
  return voices
}

async function fetchElevenLabsVoices(apiKey: string): Promise<ElevenLabsVoice[]> {
  const cacheKey = crypto.createHash("sha256").update(apiKey).digest("hex")
  const cached = elevenLabsVoicesCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached.voices

  const voices: ElevenLabsVoice[] = []
  let pageToken: string | undefined
  for (let page = 0; page < ELEVENLABS_VOICES_MAX_PAGES; page++) {
    const url = new URL("https://api.elevenlabs.io/v2/voices")
    url.searchParams.set("page_size", String(ELEVENLABS_VOICES_PAGE_SIZE))
    url.searchParams.set("sort", "name")
    if (pageToken) url.searchParams.set("next_page_token", pageToken)

    const response = await fetch(url, { headers: { "xi-api-key": apiKey } })
    if (!response.ok) {
      const message = await response.text()
      throw new Error(
        `ElevenLabs voices request failed (${response.status}): ${message || response.statusText}`
      )
    }
    const parsed = ElevenLabsVoicesResponse.parse(await response.json())
    voices.push(...(parsed.voices ?? []))
    if (!parsed.has_more || !parsed.next_page_token) break
    pageToken = parsed.next_page_token
  }

  elevenLabsVoicesCache.set(cacheKey, {
    expiresAt: Date.now() + ELEVENLABS_VOICES_CACHE_TTL_MS,
    voices,
  })
  return voices
}

export function createSpeechConfigRoutes(configPath: string, booksDir: string): Hono {
  const app = new Hono()
  const configDir = path.join(path.dirname(configPath), "config")

  // SPEC-0011 S (G3): the three global Speech maps are the shipped files with
  // the user's committed choices laid over them. Saves record one choice per
  // entry in the Settings overlay; the shipped files are never written.
  const shipped = () => ({
    voices: loadShippedVoicesConfig(configDir),
    instructions: loadShippedSpeechInstructions(configDir),
    core_tts_profiles: loadShippedCoreTtsProfiles(configDir),
  })
  /** Values and revision from ONE snapshot, as the Models responses do. */
  const respond = (choices: ModelChoicesSnapshot): SpeechChoicesResponse => {
    const base = shipped()
    const overrides = speechOverridesFromSnapshot(choices)
    return {
      effective: {
        voices: layVoiceChoices(base.voices, overrides.voices),
        instructions: layTextChoices(base.instructions, overrides.instructions),
        core_tts_profiles: layTextChoices(base.core_tts_profiles, overrides.core_tts_profiles),
      },
      shipped: base,
      choices,
    }
  }
  const has = (map: object | undefined, key: string): boolean => !!map && Object.prototype.hasOwnProperty.call(map, key)

  app.get("/speech-config/choices", (c) => c.json(respond(readModelChoices(booksDir))))

  app.get("/speech-config/core-tts-profiles", (c) => c.json(loadCoreTtsProfiles(configDir, booksDir)))

  app.get("/speech-config/instructions", (c) => c.json(loadSpeechInstructions(configDir, booksDir)))

  app.get("/speech-config/voices", (c) => c.json(loadVoicesConfig(configDir, booksDir)))

  /** `remove` hides a shipped entry with a `null` choice; an entry the file
   * does not ship has nothing to hide, so removing it drops the user's own. */
  const textChanges = (map: "instructions" | "core_tts_profiles", body: TextMapChoicesWrite): SpeechChoiceChange[] => {
    const base = shipped()[map]
    return body.changes.map((change): SpeechChoiceChange => {
      const speech = { map, language: change.language }
      if (change.action === "set") return { speech, action: "set", value: change.value }
      if (change.action === "remove" && has(base, change.language)) return { speech, action: "set", value: null }
      return { speech, action: "reset" }
    })
  }

  for (const [route, map] of [["core-tts-profiles", "core_tts_profiles"], ["instructions", "instructions"]] as const) {
    app.put(`/speech-config/${route}`, async (c) => {
      const parsed = TextMapChoicesWrite.safeParse(await c.req.json())
      if (!parsed.success) return c.json({ error: parsed.error.message }, 400)
      return c.json(respond(commitModelChoices(booksDir, parsed.data.expectedRevision, textChanges(map, parsed.data))))
    })
  }

  // A voice is kept as the global primary voice only, exactly as before: a
  // legacy { primary, secondary } entry is saved as its primary mapping.
  app.put("/speech-config/voices", async (c) => {
    const parsed = VoicesChoicesWrite.safeParse(await c.req.json())
    if (!parsed.success) return c.json({ error: parsed.error.message }, 400)
    const base = shipped().voices
    const changes = parsed.data.changes.map((change): SpeechChoiceChange => {
      const speech = { map: "voices" as const, provider: change.provider, language: change.language }
      if (change.action === "set") {
        const primary = normalizeVoiceMapEntry(change.value).primary
        return { speech, action: "set", value: primary.label ? { primary } : primary.voice }
      }
      if (change.action === "remove" && has(base[change.provider], change.language)) return { speech, action: "set", value: null }
      return { speech, action: "reset" }
    })
    return c.json(respond(commitModelChoices(booksDir, parsed.data.expectedRevision, changes)))
  })

  // GET /speech-config/elevenlabs-voices — human-readable names for the
  // opaque voice IDs stored in voices.yaml. ElevenLabs voice IDs look like
  // `21m00Tcm4TlvDq8ikWAM`, so without this the UI can only show the raw ID.
  //
  // Returns 200 with an empty list rather than an error when no key is
  // configured, so the UI degrades to a free-text input instead of showing a
  // failure for something that is optional.
  app.get("/speech-config/elevenlabs-voices", async (c) => {
    const apiKey =
      c.req.header("X-ElevenLabs-API-Key")?.trim() || process.env.ELEVENLABS_API_KEY
    if (!apiKey) return c.json({ voices: [] })

    try {
      return c.json({ voices: await fetchElevenLabsVoices(apiKey) })
    } catch (err) {
      // Never log or echo the key. The message is upstream text only.
      const message = err instanceof Error ? err.message : String(err)
      console.warn(`[speech-config] failed to list ElevenLabs voices: ${message}`)
      return c.json({ voices: [], error: message }, 502)
    }
  })

  // GET /speech-config/azure-voices — Azure's catalogue, so the UI can offer
  // real voice names instead of asking the user to guess
  // `es-UY-ValentinaNeural` from memory. Optional `?language=` filters to the
  // voices valid for that locale (Azure voices are locale-scoped, unlike
  // OpenAI's and Gemini's).
  //
  // Mirrors the ElevenLabs route: an empty list rather than an error when no
  // credentials are configured, so the UI degrades to free-text entry.
  app.get("/speech-config/azure-voices", async (c) => {
    const apiKey =
      c.req.header("X-Azure-Speech-Key")?.trim() || process.env.AZURE_SPEECH_KEY
    const region =
      c.req.header("X-Azure-Speech-Region")?.trim() || process.env.AZURE_SPEECH_REGION
    if (!apiKey || !region) return c.json({ voices: [] })

    try {
      const voices = await fetchAzureVoices(apiKey, region)
      const language = c.req.query("language")?.trim()
      if (!language) return c.json({ voices })

      // Keep every voice sharing the base language — an es-UY book can
      // sensibly narrate with any Spanish voice — but float the exact-locale
      // ones to the top. Fall back to the full list rather than handing the
      // user an empty picker for a locale Azure doesn't cover.
      const normalized = language.toLowerCase().replace("_", "-")
      const base = normalized.split("-")[0]
      const sameLanguage = voices.filter(
        (v) => v.locale.toLowerCase().split("-")[0] === base,
      )
      if (sameLanguage.length === 0) return c.json({ voices })
      const exactFirst = [
        ...sameLanguage.filter((v) => v.locale.toLowerCase() === normalized),
        ...sameLanguage.filter((v) => v.locale.toLowerCase() !== normalized),
      ]
      return c.json({ voices: exactFirst })
    } catch (err) {
      // Never log or echo the key. The message is upstream text only.
      const message = err instanceof Error ? err.message : String(err)
      console.warn(`[speech-config] failed to list Azure voices: ${message}`)
      return c.json({ voices: [], error: message }, 502)
    }
  })

  return app
}
