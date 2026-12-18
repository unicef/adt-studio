import { describe, expect, it } from "vitest"
import {
  isGeminiTtsRiskyTemperature,
  SpeechConfig,
  SpeechFileEntry,
  SpeechFailedEntry,
  TTSOutput,
  VoiceMapEntry,
  VoiceSlots,
  VoicesConfig,
  parseVoicesConfigEntries,
  isTtsExcluded,
  normalizeVoiceMapEntry,
  resolveEntryVoiceSlot,
  voiceSlotEntryId,
  parseVoiceSlotEntryId,
  sortSpeechEntries,
} from "../speech.js"
import { MIN_BATCH_MAX_CHARS, TTS_MODELS_BY_PROVIDER, speechModelProvider } from "../speech.js"
import {
  getTextCatalogCategory,
  answerTextId,
  sectionIdOfAnswerTextId,
} from "../text-catalog.js"

describe("getTextCatalogCategory", () => {
  const authored = new Set(["pg001_im001_audio"])
  it("classifies catalog entry ids by their conventions", () => {
    expect(getTextCatalogCategory("pg001_t001")).toBe("text")
    expect(getTextCatalogCategory("qz001_que")).toBe("text")
    expect(getTextCatalogCategory("pg001_im001")).toBe("captions")
    expect(getTextCatalogCategory("pg001_sec001_ans_a")).toBe("answers")
    expect(getTextCatalogCategory("gl001")).toBe("glossary")
    expect(getTextCatalogCategory("gl001_def")).toBe("glossary")
    expect(getTextCatalogCategory("gl_manual_1")).toBe("glossary")
    expect(getTextCatalogCategory("pg001_t001_easy_read")).toBe("easy-read")
    expect(getTextCatalogCategory("pg001_im001_audio", authored)).toBe("text")
    expect(getTextCatalogCategory("pg001_listen_audio")).toBe("text")
  })

  it("AC-14: a legacy image id ending in _audio stays a caption unless the artifact authored it", () => {
    expect(getTextCatalogCategory("pg003_im007_audio")).toBe("captions")
    expect(getTextCatalogCategory("pg003_im007_audio", new Set(["pg003_im007_audio"]))).toBe("text")
  })

  it("prefers easy-read over the source entry's category", () => {
    expect(getTextCatalogCategory("pg001_im001_easy_read")).toBe("easy-read")
    expect(getTextCatalogCategory("gl001_easy_read")).toBe("easy-read")
  })
})

/**
 * Answer ids are the one catalog id derived from a sectionId, so when a section
 * retires this is what says which entries — and which audio — retire with it.
 */
describe("sectionIdOfAnswerTextId", () => {
  it("recovers the owning section from a canonical answer id", () => {
    expect(sectionIdOfAnswerTextId("pg001_sec003_ans_a")).toBe("pg001_sec003")
  })

  it("recovers it from the legacy `_sN` shape the agent tools used to mint", () => {
    expect(sectionIdOfAnswerTextId("pg001_s1_ans_a")).toBe("pg001_s1")
    // Variable-length legacy seqs: the separator is the only thing stopping
    // `_s1` from claiming `_s11`'s answers.
    expect(sectionIdOfAnswerTextId("pg001_s11_ans_a")).toBe("pg001_s11")
  })

  it("resolves suffixed variants to the same owner", () => {
    expect(sectionIdOfAnswerTextId("pg001_sec003_ans_a--secondary")).toBe("pg001_sec003")
    expect(sectionIdOfAnswerTextId("pg001_sec003_ans_a_easy_read")).toBe("pg001_sec003")
  })

  it("tolerates page ids that contain the separator's characters", () => {
    // Spread pages carry concatenated ids; nothing about the shape is validated.
    expect(sectionIdOfAnswerTextId("pg001002_sec001_ans_a")).toBe("pg001002_sec001")
  })

  it("returns null for ids that are not answers", () => {
    expect(sectionIdOfAnswerTextId("pg001_t001")).toBeNull()
    expect(sectionIdOfAnswerTextId("gl001_def")).toBeNull()
    expect(sectionIdOfAnswerTextId("qz001_o1_exp")).toBeNull()
    // Shares the prefix but is not an answer of that section.
    expect(sectionIdOfAnswerTextId("pg001_sec003_answer")).toBeNull()
    // No owner to the left of the separator.
    expect(sectionIdOfAnswerTextId("_ans_a")).toBeNull()
  })

  it("round-trips ids built by answerTextId", () => {
    expect(sectionIdOfAnswerTextId(answerTextId("pg001_sec003", "item-1"))).toBe("pg001_sec003")
  })
})

describe("isTtsExcluded", () => {
  it("is not excluded without config", () => {
    expect(isTtsExcluded("pg001_t001")).toBe(false)
    expect(isTtsExcluded("pg001_t001", {})).toBe(false)
    expect(isTtsExcluded("pg001_t001", null)).toBe(false)
  })

  it("excludes individually muted ids", () => {
    const config = { excluded_text_ids: ["pg001_t002"] }
    expect(isTtsExcluded("pg001_t002", config)).toBe(true)
    expect(isTtsExcluded("pg001_t001", config)).toBe(false)
  })

  it("mutes the easy-read variant of a muted source entry", () => {
    const config = { excluded_text_ids: ["pg001_t002"] }
    expect(isTtsExcluded("pg001_t002_easy_read", config)).toBe(true)
    expect(isTtsExcluded("pg001_t001_easy_read", config)).toBe(false)
  })

  it("excludes whole categories", () => {
    const config = { excluded_categories: ["captions", "glossary"] }
    expect(isTtsExcluded("pg001_im001", config)).toBe(true)
    expect(isTtsExcluded("gl001_def", config)).toBe(true)
    expect(isTtsExcluded("pg001_t001", config)).toBe(false)
    expect(isTtsExcluded("pg001_sec001_ans_a", config)).toBe(false)
  })

  it("AC-21: authored element audio is not muted by the captions or text categories", () => {
    const captions = { excluded_categories: ["captions"] as const }
    const text = { excluded_categories: ["text"] as const }
    const authored = new Set(["pg001_im001_audio"])
    expect(isTtsExcluded("pg001_im001_audio", captions, authored)).toBe(false)
    expect(isTtsExcluded("pg001_im001_audio", text, authored)).toBe(false)
    expect(isTtsExcluded("pg001_im001", captions)).toBe(true)
    expect(isTtsExcluded("pg001_t001", text)).toBe(true)
    // A real text id ending _audio is not synthetic; it follows text rules.
    expect(isTtsExcluded("pg001_listen_audio", text)).toBe(true)
  })

  it("AC-14: a legacy image id ending in _audio follows caption muting", () => {
    const captions = { excluded_categories: ["captions"] as const }
    expect(isTtsExcluded("pg003_im007_audio", captions)).toBe(true)
    expect(isTtsExcluded("pg003_im007_audio", captions, new Set(["pg003_im007_audio"]))).toBe(false)
  })

  it("AC-21: an explicit excluded_text_ids entry still mutes the authored audio", () => {
    const config = { excluded_text_ids: ["pg001_im001_audio"] }
    expect(isTtsExcluded("pg001_im001_audio", config)).toBe(true)
  })

  it("applies the source entry's excluded category to its easy-read variant", () => {
    const config = { excluded_categories: ["captions"] }
    expect(isTtsExcluded("pg001_im001_easy_read", config)).toBe(true)
    expect(isTtsExcluded("pg001_t001_easy_read", config)).toBe(false)
  })

  it("excludes all easy-read variants when the easy-read category is muted", () => {
    const config = { excluded_categories: ["easy-read"] }
    expect(isTtsExcluded("pg001_t001_easy_read", config)).toBe(true)
    expect(isTtsExcluded("pg001_t001", config)).toBe(false)
  })
})

describe("SpeechConfig exclusions", () => {
  it("accepts exclusion fields", () => {
    const result = SpeechConfig.safeParse({
      excluded_categories: ["captions", "easy-read"],
      excluded_text_ids: ["pg001_t001"],
    })

    expect(result.success).toBe(true)
  })

  describe("SpeechConfig secondary voices", () => {
    it("accepts a per-language secondary provider, model, and voice", () => {
      expect(
        SpeechConfig.safeParse({
          secondary_voices: {
            "es-UY": {
              provider: "gemini",
              model: "gemini-2.5-flash-preview-tts",
              voice: "Puck",
            },
          },
        }).success,
      ).toBe(true)
    })

    it("accepts per-book primary overrides keyed provider then locale", () => {
      expect(
        SpeechConfig.safeParse({
          primary_voices: {
            azure: { "es-uy": { voice: "es-UY-MateoNeural", label: "Mateo" } },
          },
        }).success,
      ).toBe(true)
    })

    it("rejects a primary override with an empty voice", () => {
      expect(
        SpeechConfig.safeParse({
          primary_voices: { azure: { "es-uy": { voice: "" } } },
        }).success,
      ).toBe(false)
    })

    it("rejects unsupported providers and empty voices", () => {
      expect(
        SpeechConfig.safeParse({
          secondary_voices: {
            "es-UY": { provider: "unsupported", voice: "" },
          },
        }).success,
      ).toBe(false)
    })
  })

  it("rejects unknown categories", () => {
    const result = SpeechConfig.safeParse({
      excluded_categories: ["page-numbers"],
    })
    expect(result.success).toBe(false)
  })
})

describe("SpeechConfig ElevenLabs options", () => {
  it("accepts elevenlabs_use_context and elevenlabs_apply_text_normalization", () => {
    const result = SpeechConfig.safeParse({
      elevenlabs_use_context: true,
      elevenlabs_apply_text_normalization: "on",
    })
    expect(result.success).toBe(true)
  })

  it("defaults both fields to unset when omitted", () => {
    const result = SpeechConfig.safeParse({})
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.elevenlabs_use_context).toBeUndefined()
      expect(result.data.elevenlabs_apply_text_normalization).toBeUndefined()
    }
  })

  it("rejects an invalid elevenlabs_apply_text_normalization value", () => {
    const result = SpeechConfig.safeParse({
      elevenlabs_apply_text_normalization: "always",
    })
    expect(result.success).toBe(false)
  })

  it("accepts the voice_settings tuning fields", () => {
    const result = SpeechConfig.safeParse({
      elevenlabs_stability: 0.7,
      elevenlabs_similarity_boost: 0.5,
      elevenlabs_style: 0,
      elevenlabs_use_speaker_boost: true,
      elevenlabs_speed: 1,
    })
    expect(result.success).toBe(true)
  })

  it("leaves the voice_settings tuning fields unset when omitted", () => {
    const result = SpeechConfig.safeParse({})
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.elevenlabs_stability).toBeUndefined()
      expect(result.data.elevenlabs_style).toBeUndefined()
      expect(result.data.elevenlabs_speed).toBeUndefined()
    }
  })

  // An out-of-range value written to config.yaml would make AppConfig.parse
  // throw on the next load, breaking the whole book.
  it.each([
    ["elevenlabs_stability", 1.5],
    ["elevenlabs_stability", -0.1],
    ["elevenlabs_similarity_boost", 2],
    ["elevenlabs_style", 1.1],
    ["elevenlabs_speed", 0.5],
    ["elevenlabs_speed", 1.5],
  ])("rejects out-of-range %s = %s", (field, value) => {
    expect(SpeechConfig.safeParse({ [field]: value }).success).toBe(false)
  })
})

describe("TTSOutput", () => {
  const entry = {
    textId: "pg001_t001",
    language: "en",
    fileName: "pg001_t001.mp3",
    voice: "alloy",
    model: "gpt-4o-mini-tts",
    cached: false,
  }

  it("accepts output without failures (existing data)", () => {
    const result = TTSOutput.safeParse({
      entries: [entry],
      generatedAt: "2026-01-01T00:00:00.000Z",
    })
    expect(result.success).toBe(true)
  })

  it("accepts per-item failures", () => {
    const result = TTSOutput.safeParse({
      entries: [entry],
      generatedAt: "2026-01-01T00:00:00.000Z",
      failed: [{ textId: "pg001_t002", error: "Gemini rate limit" }],
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.failed).toHaveLength(1)
    }
  })
})

// ---------------------------------------------------------------------------
// Dual voice slots
// ---------------------------------------------------------------------------

describe("voiceSlotEntryId / parseVoiceSlotEntryId", () => {
  it("preserves the bare textId for the primary slot (legacy compatible)", () => {
    expect(voiceSlotEntryId("pg001_t001", "primary")).toBe("pg001_t001")
    expect(voiceSlotEntryId("pg001_t001")).toBe("pg001_t001")
    expect(voiceSlotEntryId("pg001_t001", undefined)).toBe("pg001_t001")
    expect(voiceSlotEntryId("pg001_t001", null)).toBe("pg001_t001")
  })

  it("suffixes the secondary slot", () => {
    expect(voiceSlotEntryId("pg001_t001", "secondary")).toBe("pg001_t001--secondary")
  })

  it("round-trips through parseVoiceSlotEntryId", () => {
    expect(parseVoiceSlotEntryId("pg001_t001")).toEqual({
      textId: "pg001_t001",
      voiceSlot: "primary",
    })
    expect(parseVoiceSlotEntryId("pg001_t001--secondary")).toEqual({
      textId: "pg001_t001",
      voiceSlot: "secondary",
    })
  })
})

describe("normalizeVoiceMapEntry", () => {
  it("normalizes a legacy scalar string to a primary-only mapping", () => {
    expect(normalizeVoiceMapEntry("alloy")).toEqual({ primary: { voice: "alloy" } })
  })

  it("passes through a canonical slots object unchanged", () => {
    const entry: VoiceMapEntry = {
      primary: { voice: "alloy", label: "Alloy" },
      secondary: { voice: "shimmer", label: "Shimmer" },
    }
    expect(normalizeVoiceMapEntry(entry)).toEqual(entry)
  })
})

describe("resolveEntryVoiceSlot", () => {
  it("treats a missing voiceSlot as primary", () => {
    expect(resolveEntryVoiceSlot(undefined)).toBe("primary")
    expect(resolveEntryVoiceSlot(null)).toBe("primary")
    expect(resolveEntryVoiceSlot({})).toBe("primary")
  })

  it("returns the explicit voiceSlot when set", () => {
    expect(resolveEntryVoiceSlot({ voiceSlot: "secondary" })).toBe("secondary")
    expect(resolveEntryVoiceSlot({ voiceSlot: "primary" })).toBe("primary")
  })
})

describe("VoiceSlots / VoiceMapEntry schema", () => {
  it("accepts a canonical primary/secondary mapping", () => {
    const result = VoiceSlots.safeParse({
      primary: { voice: "alloy", label: "Alloy" },
      secondary: { voice: "shimmer", label: "Shimmer" },
    })
    expect(result.success).toBe(true)
  })

  it("requires a primary voice", () => {
    const result = VoiceSlots.safeParse({ secondary: { voice: "shimmer" } })
    expect(result.success).toBe(false)
  })

  it("rejects empty voice identifiers and labels", () => {
    expect(VoiceSlots.safeParse({ primary: { voice: " " } }).success).toBe(false)
    expect(
      VoiceSlots.safeParse({ primary: { voice: "alloy", label: " " } }).success,
    ).toBe(false)
  })

  it("VoiceMapEntry accepts both legacy scalars and canonical objects", () => {
    expect(VoiceMapEntry.safeParse("alloy").success).toBe(true)
    expect(
      VoiceMapEntry.safeParse({ primary: { voice: "alloy" } }).success
    ).toBe(true)
  })
})

describe("VoicesConfig", () => {
  it("parses a whole voices.yaml document mixing legacy and canonical entries", () => {
    const result = VoicesConfig.safeParse({
      openai: {
        default: "alloy",
        en: { primary: { voice: "alloy" }, secondary: { voice: "shimmer" } },
        es: "coral",
      },
    })

    expect(result.success).toBe(true)
  })
})

describe("parseVoicesConfigEntries", () => {
  it("preserves valid mappings when a sibling entry is invalid", () => {
    const result = parseVoicesConfigEntries({
      openai: {
        es: "coral",
        en: { secondary: { voice: "shimmer" } },
      },
    })
    expect(result.data).toEqual({ openai: { es: "coral" } })
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toEqual(
      expect.objectContaining({ provider: "openai", language: "en" }),
    )
  })
})

describe("SpeechFileEntry voiceSlot/voiceLabel", () => {
  it("accepts legacy entries without voiceSlot/voiceLabel", () => {
    const result = SpeechFileEntry.safeParse({
      textId: "pg001_t001",
      language: "en",
      fileName: "pg001_t001.mp3",
      voice: "alloy",
      model: "gpt-4o-mini-tts",
      cached: false,
    })
    expect(result.success).toBe(true)
  })

  it("accepts a secondary entry with a voiceLabel", () => {
    const result = SpeechFileEntry.safeParse({
      textId: "pg001_t001",
      language: "en",
      fileName: "pg001_t001--secondary.mp3",
      voice: "shimmer",
      model: "gpt-4o-mini-tts",
      cached: false,
      voiceSlot: "secondary",
      voiceLabel: "Shimmer",
    })
    expect(result.success).toBe(true)
  })

  it("rejects an invalid voiceSlot value", () => {
    const result = SpeechFileEntry.safeParse({
      textId: "pg001_t001",
      language: "en",
      fileName: "pg001_t001.mp3",
      voice: "alloy",
      model: "gpt-4o-mini-tts",
      cached: false,
      voiceSlot: "tertiary",
    })
    expect(result.success).toBe(false)
  })
})

describe("SpeechFailedEntry voiceSlot", () => {
  it("accepts a failure without voiceSlot (legacy)", () => {
    expect(
      SpeechFailedEntry.safeParse({ textId: "pg001_t002", error: "boom" }).success
    ).toBe(true)
  })

  it("accepts a failure with an explicit secondary voiceSlot", () => {
    expect(
      SpeechFailedEntry.safeParse({
        textId: "pg001_t002",
        error: "boom",
        voiceSlot: "secondary",
      }).success
    ).toBe(true)
  })
})

describe("sortSpeechEntries", () => {
  const entry = (textId: string, voiceSlot?: "primary" | "secondary") => ({
    textId,
    ...(voiceSlot ? { voiceSlot } : {}),
  })
  const shape = (entries: ReturnType<typeof entry>[]) =>
    entries.map((e) => [e.textId, e.voiceSlot ?? "primary"])

  it("orders by catalog position, primary before its secondary", () => {
    // Interleaved the way a mixed reuse/regenerate run produces them.
    const sorted = sortSpeechEntries(
      [
        entry("pg001_t002", "secondary"),
        entry("pg001_t001", "secondary"),
        entry("pg001_t002"),
        entry("pg001_t001"),
      ],
      ["pg001_t001", "pg001_t002"],
    )

    expect(shape(sorted)).toEqual([
      ["pg001_t001", "primary"],
      ["pg001_t001", "secondary"],
      ["pg001_t002", "primary"],
      ["pg001_t002", "secondary"],
    ])
  })

  it("treats a missing voiceSlot as primary", () => {
    const sorted = sortSpeechEntries(
      [entry("pg001_t001", "secondary"), entry("pg001_t001")],
      ["pg001_t001"],
    )

    expect(shape(sorted)).toEqual([
      ["pg001_t001", "primary"],
      ["pg001_t001", "secondary"],
    ])
  })

  it("sorts ids missing from the catalog to the tail, keeping their order", () => {
    const sorted = sortSpeechEntries(
      [entry("orphan_b"), entry("pg001_t001"), entry("orphan_a")],
      ["pg001_t001"],
    )

    expect(sorted.map((e) => e.textId)).toEqual(["pg001_t001", "orphan_b", "orphan_a"])
  })

  it("handles an empty catalog without reordering", () => {
    const sorted = sortSpeechEntries([entry("b"), entry("a")], [])

    expect(sorted.map((e) => e.textId)).toEqual(["b", "a"])
  })

  it("does not mutate the input array", () => {
    const input = [entry("pg001_t002"), entry("pg001_t001")]

    sortSpeechEntries(input, ["pg001_t001", "pg001_t002"])

    expect(input.map((e) => e.textId)).toEqual(["pg001_t002", "pg001_t001"])
  })
})

describe("speechModelProvider", () => {
  it("maps every listed model to its provider", () => {
    for (const [provider, models] of Object.entries(TTS_MODELS_BY_PROVIDER)) {
      for (const model of models) expect(speechModelProvider(model)).toBe(provider)
    }
  })

  it("recognises newer or custom ids by their shape", () => {
    expect(speechModelProvider("gemini-4-tts-preview")).toBe("gemini")
    expect(speechModelProvider("GPT-5-mini-tts")).toBe("openai")
    expect(speechModelProvider("tts-2")).toBe("openai")
    expect(speechModelProvider("eleven_v3")).toBe("elevenlabs")
    expect(speechModelProvider("azure-neural")).toBe("azure")
  })

  it("returns undefined for an id it cannot place", () => {
    expect(speechModelProvider("")).toBeUndefined()
    expect(speechModelProvider("  ")).toBeUndefined()
    expect(speechModelProvider("my-custom-voice-model")).toBeUndefined()
  })
})

describe("speech.batch_max_chars", () => {
  it("AC-7: accepts a whole number at or above the floor and keeps it", () => {
    expect(SpeechConfig.parse({ batch_max_chars: MIN_BATCH_MAX_CHARS }).batch_max_chars).toBe(MIN_BATCH_MAX_CHARS)
    expect(SpeechConfig.parse({ batch_max_chars: 4000 }).batch_max_chars).toBe(4000)
  })

  it("AC-7: rejects a value below the floor, a fraction and a non-number", () => {
    expect(SpeechConfig.safeParse({ batch_max_chars: MIN_BATCH_MAX_CHARS - 1 }).success).toBe(false)
    expect(SpeechConfig.safeParse({ batch_max_chars: 500.5 }).success).toBe(false)
    expect(SpeechConfig.safeParse({ batch_max_chars: "500" }).success).toBe(false)
  })

  it("AC-7: a config without the setting stays valid and gains no default", () => {
    const parsed = SpeechConfig.parse({})
    expect("batch_max_chars" in parsed).toBe(false)
  })
})

describe("isGeminiTtsRiskyTemperature", () => {
  it("AC-2: 0.4 and below is the known-risk range; unset, 0.45 and 0.5 are not", () => {
    expect(isGeminiTtsRiskyTemperature(0)).toBe(true)
    expect(isGeminiTtsRiskyTemperature(0.4)).toBe(true)
    expect(isGeminiTtsRiskyTemperature(0.45)).toBe(false)
    expect(isGeminiTtsRiskyTemperature(0.5)).toBe(false)
    expect(isGeminiTtsRiskyTemperature(undefined)).toBe(false)
  })

  it("AC-2: applies to Gemini 2.5 TTS models, and to any model when none is named", () => {
    expect(isGeminiTtsRiskyTemperature(0, "gemini-2.5-flash-preview-tts")).toBe(true)
    expect(isGeminiTtsRiskyTemperature(0, "gemini-2.5-pro-preview-tts")).toBe(true)
    expect(isGeminiTtsRiskyTemperature(0, "gemini-3.8-flash-tts")).toBe(false)
  })
})

