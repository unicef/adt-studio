import { describe, expect, it, vi } from "vitest"
import { fileURLToPath } from "node:url"
import type { LLMModel } from "@adt/llm"
import {
  buildCoreTtsPreparationConfig,
  coreTtsInputBasis,
  getCoreTtsPreparationLocales,
  loadCoreTtsProfiles,
  prepareCoreTtsCatalog,
  resolveCoreTtsProfile,
  resolveCoreTtsSpeechCatalog,
} from "../core-tts.js"
import { inputSignature } from "../output-freshness.js"

const config = {
  modelId: "openai:gpt-5.4",
  promptName: "core_tts_preparation",
  maxRetries: 0,
  batchSize: 50,
  latexToSpeech: true,
  languageNormalization: true,
}

function modelWith(entries: unknown[]): LLMModel {
  return {
    renderPrompt: vi.fn(),
    generateObject: vi.fn().mockResolvedValue({
      object: { entries },
      cached: false,
    }),
  }
}

describe("resolveCoreTtsProfile", () => {
  const profiles = { default: "default", sw: "base", "sw-tz": "exact" }

  it("resolves exact locale, base locale, then default", () => {
    expect(resolveCoreTtsProfile("sw_TZ", profiles)).toEqual({ key: "sw-tz", guidance: "exact" })
    expect(resolveCoreTtsProfile("sw-KE", profiles)).toEqual({ key: "sw", guidance: "base" })
    expect(resolveCoreTtsProfile("fr", profiles)).toEqual({ key: "default", guidance: "default" })
  })

  it("retains the Tanzanian Kiswahili normalization and pronunciation cases", () => {
    const configDir = fileURLToPath(new URL("../../../../config/", import.meta.url))
    const guidance = loadCoreTtsProfiles(configDir, configDir /* no Settings choices there */)["sw-tz"]

    expect(guidance).toContain('whole-word occurrence of "nne"')
    expect(guidance).toContain('output "n-ne"')
    expect(guidance).toContain("[ˈn̩.nɛ]")
    expect(guidance).toContain('whole-word occurrence of "mmoja"')
    expect(guidance).toContain('output "m-moja"')
    expect(guidance).toContain("[m̩.ˈmɔ.dʒa]")
    expect(guidance).toContain('"kipengele a"')
    expect(guidance).toContain("structural labels")
    expect(guidance).toContain("Roman-numeral ranges")
    expect(guidance).toContain('minus sign as "toa"')
  })
})

describe("Core TTS configuration", () => {
  it("honors an explicit language-normalization opt-out", () => {
    expect(
      buildCoreTtsPreparationConfig({
        core_tts: { language_normalization: false },
      }).languageNormalization,
    ).toBe(false)
  })

  it("prepares same-base regional outputs from source display text", () => {
    expect(
      getCoreTtsPreparationLocales(["en", "en_GB", "fr", "en-GB"], "en"),
    ).toEqual([
      { language: "en-GB", usesSourceDisplayText: true },
      { language: "fr", usesSourceDisplayText: false },
    ])
  })
})

describe("prepareCoreTtsCatalog", () => {
  it.each(["missing", "mismatched"])("preserves usable speech with %s input evidence during deterministic fallback", async (evidence) => {
    const entries = [{ id: "t1", text: "Display text" }]
    const profile = { key: "default", guidance: "Normalize." }
    const previous = await prepareCoreTtsCatalog({ entries, language: "en", config, profile,
      llmModel: modelWith([{ id: "t1", speech_text: "Retained speech", transformation_kinds: [], failure_reason: null }]) })
    if (evidence === "missing") delete previous.entries[0].input
    else previous.entries[0].speechText = "Untracked correction"
    const result = resolveCoreTtsSpeechCatalog({ entries: [{ ...entries[0], text: "Changed display" }], language: "en", config, profile, previous })
    expect(result.entries[0]).toEqual(previous.entries[0])
  })

  it("AC-25: the artifact set isolates authored preparation from real neighbours", () => {
    const authored = new Set(["pg001_im001_audio"])
    const profile = { key: "default", guidance: "Normalize." }
    const entries = [
      { id: "pg001_t001", text: "Hello" },
      { id: "pg001_im001_audio", text: "Mago" },
      { id: "pg001_t002", text: "Bye" },
    ]
    const signatureOf = (result: ReturnType<typeof resolveCoreTtsSpeechCatalog>, id: string) =>
      result.entries.find((entry) => entry.id === id)?.input?.signature

    const base = resolveCoreTtsSpeechCatalog({ entries, language: "en", config, profile, authoredElementAudioIds: authored })
    const neighbourChanged = resolveCoreTtsSpeechCatalog({
      entries: [{ ...entries[0], text: "Hello changed" }, entries[1], entries[2]],
      language: "en", config, profile, authoredElementAudioIds: authored,
    })
    expect(signatureOf(neighbourChanged, "pg001_im001_audio")).toBe(signatureOf(base, "pg001_im001_audio"))

    const authoredChanged = resolveCoreTtsSpeechCatalog({
      entries: [entries[0], { ...entries[1], text: "Mago changed" }, entries[2]],
      language: "en", config, profile, authoredElementAudioIds: authored,
    })
    expect(signatureOf(authoredChanged, "pg001_t001")).toBe(signatureOf(base, "pg001_t001"))
    expect(signatureOf(authoredChanged, "pg001_t002")).toBe(signatureOf(base, "pg001_t002"))
  })

  it("AC-25: prepareCoreTtsCatalog and resolveCoreTtsSpeechCatalog agree on the artifact set", async () => {
    const authored = new Set(["pg001_im001_audio"])
    const profile = { key: "default", guidance: "Normalize." }
    const entries = [
      { id: "pg001_t001", text: "Hello" },
      { id: "pg001_im001_audio", text: "Mago" },
      { id: "pg001_t002", text: "Bye" },
    ]
    const prepared = await prepareCoreTtsCatalog({
      entries,
      language: "en",
      config,
      profile,
      authoredElementAudioIds: authored,
      llmModel: modelWith([
        { id: "pg001_t001", speech_text: "Hello", transformation_kinds: ["language-normalization"], failure_reason: null },
        { id: "pg001_im001_audio", speech_text: "Mago", transformation_kinds: [], failure_reason: null },
        { id: "pg001_t002", speech_text: "Bye", transformation_kinds: ["language-normalization"], failure_reason: null },
      ]),
    })
    const resolved = resolveCoreTtsSpeechCatalog({
      entries, language: "en", config, profile, previous: prepared, authoredElementAudioIds: authored,
    })
    for (const id of ["pg001_t001", "pg001_im001_audio", "pg001_t002"]) {
      expect(resolved.entries.find((entry) => entry.id === id)?.input?.signature)
        .toBe(prepared.entries.find((entry) => entry.id === id)?.input?.signature)
    }
  })

  it("AC-16: an authored script is prepared from its display text when normalization is disabled", async () => {
    const authored = new Set(["pg001_im001_audio"])
    const profile = { key: "default", guidance: "Normalize." }
    const llm = modelWith([])

    const result = await prepareCoreTtsCatalog({
      entries: [{ id: "pg001_im001_audio", text: "Mago" }],
      language: "en",
      config: { ...config, languageNormalization: false, latexToSpeech: false },
      profile,
      authoredElementAudioIds: authored,
      llmModel: llm,
    })

    const entry = result.entries.find((item) => item.id === "pg001_im001_audio")
    expect(entry?.speechText).toBe("Mago")
    expect(entry?.status).toBe("ready")
    expect(entry?.fallbackReason).toBeUndefined()
    expect(llm.generateObject).not.toHaveBeenCalled()
  })

  it("uses one structured call for LaTeX and normalization", async () => {
    const llm = modelWith([{ id: "t1", speech_text: "one half", transformation_kinds: ["latex-to-speech", "language-normalization"], failure_reason: null }])
    const result = await prepareCoreTtsCatalog({
      entries: [{ id: "t1", text: "$\\frac{1}{2}$" }],
      language: "en",
      config,
      profile: { key: "default", guidance: "Normalize for spoken English." },
      llmModel: llm,
      now: "2026-08-05T00:00:00.000Z",
    })

    expect(llm.generateObject).toHaveBeenCalledTimes(1)
    expect(result.entries[0]).toMatchObject({
      displayText: "$\\frac{1}{2}$",
      speechText: "one half",
      changed: true,
      status: "ready",
    })
  })

  it("prepares simple dollar-delimited math without language normalization", async () => {
    const llm = modelWith([{ id: "t1", speech_text: "x plus one", transformation_kinds: ["latex-to-speech"], failure_reason: null }])
    const result = await prepareCoreTtsCatalog({
      entries: [{ id: "t1", text: "$x+1$" }],
      language: "en",
      config: { ...config, languageNormalization: false },
      profile: { key: "default", guidance: "" },
      llmModel: llm,
    })

    expect(llm.generateObject).toHaveBeenCalledTimes(1)
    expect(result.entries[0]).toMatchObject({
      displayText: "$x+1$",
      speechText: "x plus one",
      transformations: ["latex-to-speech"],
      status: "ready",
    })
  })

  it("declares display fallback after a raw-LaTeX conversion failure", async () => {
    const result = await prepareCoreTtsCatalog({
      entries: [{ id: "t1", text: "$\\frac{1}{2}$" }],
      language: "en",
      config,
      profile: { key: "default", guidance: "Normalize." },
      llmModel: modelWith([{ id: "t1", speech_text: "$\\frac{1}{2}$", transformation_kinds: [], failure_reason: null }]),
    })
    expect(result.entries[0]).toMatchObject({ status: "failed", speechText: "$\\frac{1}{2}$", fallbackReason: "failed" })
  })

  it("passes prepared source and target display text as target context", async () => {
    const llm = modelWith([{ id: "t1", speech_text: "un medio", transformation_kinds: ["language-normalization"], failure_reason: null }])
    await prepareCoreTtsCatalog({
      entries: [{ id: "t1", text: "1/2" }],
      language: "es",
      config,
      profile: { key: "default", guidance: "Normalize." },
      llmModel: llm,
      sourceContext: new Map([["t1", { displayText: "$\\frac{1}{2}$", speechText: "one half" }]]),
    })
    expect(vi.mocked(llm.generateObject).mock.calls[0]?.[0].context).toMatchObject({
      entries: [{ display_text: "1/2", source_speech_text: "one half" }],
    })
  })

  it("preserves a manual edit when display text is unchanged", async () => {
    const previous = await prepareCoreTtsCatalog({
      entries: [{ id: "t1", text: "25" }],
      language: "en",
      config: { ...config, languageNormalization: false },
      profile: { key: "default", guidance: "" },
      llmModel: modelWith([]),
    })
    previous.entries[0] = {
      ...previous.entries[0],
      speechText: "twenty-five",
      changed: true,
      generation: { ...previous.entries[0].generation, mode: "manual" },
    }
    const llm = modelWith([])
    const result = await prepareCoreTtsCatalog({
      entries: [{ id: "t1", text: "25" }],
      language: "en",
      config,
      profile: { key: "default", guidance: "Normalize." },
      llmModel: llm,
      previous,
    })
    expect(result.entries[0]?.speechText).toBe("twenty-five")
    expect(llm.generateObject).not.toHaveBeenCalled()
  })
})


describe("speech fallback and retry admission", () => {
  const entries = [{ id: "t1", text: "Bonjour" }, { id: "t2", text: "Monde" }]
  const profile = { key: "fr", guidance: "Normalize for French speech." }
  it("disabled normalization consumes only the display text, not a neighbor or unused model/prompt", () => {
    const disabled = { ...config, languageNormalization: false, latexToSpeech: false }
    const before = coreTtsInputBasis({ entries, index: 0, language: "fr", config: disabled, profile })
    const after = coreTtsInputBasis({ entries: [entries[0], { ...entries[1], text: "Changed neighbor" }], index: 0, language: "fr", config: { ...disabled, modelId: "other", promptName: "other" }, profile })
    expect(after.signature).toBe(before.signature)
    expect(after.input.next_display_text).toBeNull()
  })
  it("declares missing fallback without a provider, preserves manual text after changes, and makes disabled normalization clean", () => {
    const fallback = resolveCoreTtsSpeechCatalog({ entries, language: "fr", config, profile })
    expect(fallback.entries.map((entry) => entry.speechText)).toEqual(["Bonjour", "Monde"])
    expect(fallback.entries.every((entry) => entry.fallbackReason === "missing")).toBe(true)
    fallback.entries[0].generation.mode = "manual"
    fallback.entries[0].speechText = "My pronunciation"
    const changed = resolveCoreTtsSpeechCatalog({ entries: [{ id: "t1", text: "Salut" }], language: "fr", config, profile, previous: fallback })
    expect(changed.entries[0].speechText).toBe("My pronunciation")
    const disabled = resolveCoreTtsSpeechCatalog({ entries, language: "fr", config: { ...config, languageNormalization: false, latexToSpeech: false }, profile })
    expect(disabled.entries.every((entry) => entry.status === "ready" && !entry.fallbackReason)).toBe(true)
  })
  it("reuses an unchanged failed attempt and prepares again only on explicit retry or relevant input change", async () => {
    const failing = modelWith([])
    vi.mocked(failing.generateObject).mockRejectedValue(new Error("provider unavailable"))
    const failed = await prepareCoreTtsCatalog({ entries, language: "fr", config, profile, llmModel: failing })
    expect(failed.entries.every((entry) => entry.fallbackReason === "failed")).toBe(true)
    const llm = modelWith([{ id: "t1", speech_text: "Bonjour", transformation_kinds: [], failure_reason: null }])
    const unchanged = await prepareCoreTtsCatalog({ entries, language: "fr", config, profile, previous: failed, llmModel: llm })
    expect(llm.generateObject).not.toHaveBeenCalled()
    expect(unchanged.entries).toEqual(failed.entries)
    const retry = await prepareCoreTtsCatalog({ entries, language: "fr", config, profile, previous: failed, llmModel: llm, retryIds: ["t1"] })
    expect(llm.generateObject).toHaveBeenCalledTimes(1)
    expect(retry.entries[0]).toMatchObject({ speechText: "Bonjour", status: "ready" })
    expect(retry.entries[0].fallbackReason).toBeUndefined()
    expect(retry.entries[1]).toEqual(failed.entries[1])
  })
  it("prepares a fallback recorded without an attempt on the next ordinary preparation run", async () => {
    const fallback = resolveCoreTtsSpeechCatalog({ entries, language: "fr", config, profile })
    expect(fallback.entries.every((entry) => entry.fallbackReason === "missing")).toBe(true)
    const llm = modelWith(entries.map((entry) => ({ id: entry.id, speech_text: entry.text, transformation_kinds: [], failure_reason: null })))
    const prepared = await prepareCoreTtsCatalog({ entries, language: "fr", config, profile, previous: fallback, llmModel: llm })
    expect(llm.generateObject).toHaveBeenCalledTimes(1)
    expect(prepared.entries.map((entry) => [entry.status, entry.fallbackReason])).toEqual([["ready", undefined], ["ready", undefined]])
  })
  it("keeps a checked never-attempted fallback on ordinary runs and prepares it only on explicit retry", async () => {
    const fallback = resolveCoreTtsSpeechCatalog({ entries, language: "fr", config, profile })
    const checked = fallback.entries[0]
    checked.review = { signature: checked.input!.signature, contentHash: inputSignature(checked.speechText), action: "checked" }
    const llm = modelWith([{ id: "t2", speech_text: "Monde", transformation_kinds: [], failure_reason: null }])
    const ordinary = await prepareCoreTtsCatalog({ entries, language: "fr", config, profile, previous: fallback, llmModel: llm })
    // Only the unchecked entry is prepared; the accepted fallback is kept as reviewed.
    const batch = (vi.mocked(llm.generateObject).mock.calls[0][0] as { context: { entries: Array<{ id: string }> } }).context.entries
    expect(batch.map((entry) => entry.id)).toEqual(["t2"])
    expect(ordinary.entries[0]).toEqual(checked)
    vi.mocked(llm.generateObject).mockResolvedValueOnce({ object: { entries: [{ id: "t1", speech_text: "Bonjour", transformation_kinds: [], failure_reason: null }] }, cached: false })
    const retried = await prepareCoreTtsCatalog({ entries, language: "fr", config, profile, previous: ordinary, llmModel: llm, retryIds: ["t1"] })
    expect(retried.entries[0]).toMatchObject({ status: "ready", speechText: "Bonjour" })
  })
  it("keeps a never-attempted fallback labelled missing when its neighboring context changes", () => {
    const fallback = resolveCoreTtsSpeechCatalog({ entries, language: "fr", config, profile })
    const neighborChanged = resolveCoreTtsSpeechCatalog({ entries: [entries[0], { id: "t2", text: "Le monde" }], language: "fr", config, profile, previous: fallback })
    expect(neighborChanged.entries[0].input?.signature).not.toBe(fallback.entries[0].input?.signature)
    expect(neighborChanged.entries[0].fallbackReason).toBe("missing")
    expect(neighborChanged.entries[1].fallbackReason).toBe("outdated")
  })
  it.each(["checked", "manual"])("a changed source context invalidates only the %s fallback acceptance", async mode => {
    const failing = modelWith([])
    vi.mocked(failing.generateObject).mockRejectedValue(new Error("Controlled failure"))
    const previous = await prepareCoreTtsCatalog({ entries, language: "fr", config, profile, llmModel: failing })
    const retained = previous.entries[0]
    if (mode === "checked") retained.review = { action: "checked", signature: retained.input!.signature, contentHash: inputSignature(retained.speechText) }
    else retained.generation.mode = "manual"
    expect(resolveCoreTtsSpeechCatalog({ entries, language: "fr", config, profile, previous }).entries[0]).toEqual(retained)
    const sourceContext = new Map([["t1", { displayText: "Changed source", speechText: "Changed prepared source" }]])
    const resolved = resolveCoreTtsSpeechCatalog({ entries, language: "fr", config, profile, previous, sourceContext })
    if (mode === "manual") expect(resolved.entries[0]).toEqual(retained)
    else {
      expect(resolved.entries[0]).toMatchObject({ fallbackReason: "outdated", speechText: "Bonjour" })
      expect(resolved.entries[0].review).toBeUndefined()
    }
    const llm = modelWith([{ id: "t1", speech_text: "Bonjour", transformation_kinds: [], failure_reason: null }])
    const prepared = await prepareCoreTtsCatalog({ entries, language: "fr", config, profile, previous: resolved, sourceContext, llmModel: llm })
    expect(llm.generateObject).toHaveBeenCalledTimes(mode === "checked" ? 1 : 0)
    expect(prepared.entries[0]).toEqual(mode === "manual" ? retained : expect.objectContaining({ status: "ready" }))
  })
  it("keeps every phrase on exhausted batch failure without adding retries", async () => {
    const llm = modelWith([])
    vi.mocked(llm.generateObject).mockRejectedValue(new Error("provider unavailable"))
    const result = await prepareCoreTtsCatalog({ entries, language: "fr", config: { ...config, batchSize: 1 }, profile, llmModel: llm })
    expect(llm.generateObject).toHaveBeenCalledTimes(2)
    expect(result.entries.map((entry) => entry.speechText)).toEqual(["Bonjour", "Monde"])
    expect(result.entries.every((entry) => entry.fallbackReason === "failed")).toBe(true)
  })
  it("rejects a cancelled late result instead of declaring fallback", async () => {
    const controller = new AbortController()
    const llm = modelWith([])
    vi.mocked(llm.generateObject).mockImplementation(async () => { controller.abort(); throw new Error("late error") })
    await expect(prepareCoreTtsCatalog({ entries, language: "fr", config, profile, llmModel: llm, signal: controller.signal })).rejects.toThrow()
  })
})


it.each([["ordinary", "generated"], ["retry", "generated"], ["ordinary", "unchanged"], ["retry", "unchanged"]] as const)("%s preparation recovers a legacy %s failure without usable speech", async (action, mode) => {
  const entries = [{id: "t1", text: "Hello"}]
  const profile = {key: "en", guidance: "Normalize English."}
  const previous = resolveCoreTtsSpeechCatalog({entries, language: "en", config, profile})
  // Pre-branch invalidation wrote mode "unchanged" with the display-text reason.
  previous.entries[0] = {...previous.entries[0], speechText: null, status: "failed", source: undefined, input: undefined, fallbackReason: undefined,
    failureReason: mode === "unchanged" ? "Display text changed; rerun Core TTS preparation." : previous.entries[0].failureReason,
    generation: {...previous.entries[0].generation, mode}}
  const llm = modelWith([{id: "t1", speech_text: "Hello aloud", transformation_kinds: ["language-normalization"], failure_reason: null}])
  const result = await prepareCoreTtsCatalog({entries, language: "en", config, profile, previous, llmModel: llm, ...(action === "retry" ? {retryIds: ["t1"]} : {})})
  expect(llm.generateObject).toHaveBeenCalledTimes(1)
  expect(result.entries[0]).toMatchObject({speechText: "Hello aloud", status: "ready", source: "ai"})
  expect(previous.entries[0].speechText).toBeNull()
  const reused = await prepareCoreTtsCatalog({entries, language: "en", config, profile, previous: result, llmModel: llm})
  expect(llm.generateObject).toHaveBeenCalledTimes(1)
  expect(reused.entries).toEqual(result.entries)
})

it.each(["manual", "usable-unknown", "empty-unknown"])("Retry preserves %s preparation without explicit replacement", async kind => {
  const entries = [{id: "t1", text: "Hello"}]
  const profile = {key: "en", guidance: "Normalize English."}
  const previous = resolveCoreTtsSpeechCatalog({entries, language: "en", config, profile})
  previous.entries[0] = {...previous.entries[0], speechText: kind === "usable-unknown" ? "Legacy correction" : null, status: kind === "empty-unknown" ? "ready" : "failed", source: undefined, input: undefined,
    generation: {...previous.entries[0].generation, mode: kind === "manual" ? "manual" : "generated"}}
  const llm = modelWith([])
  const result = await prepareCoreTtsCatalog({entries, language: "en", config, profile, previous, llmModel: llm, retryIds: ["t1"]})
  expect(llm.generateObject).not.toHaveBeenCalled()
  expect(result.entries).toEqual(previous.entries)
})
