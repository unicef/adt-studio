import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createLLMModel, createPromptEngine } from "@adt/llm"
import { translateCatalog, translationInputSignature } from "../catalog-translation.js"
import { prepareCoreTtsCatalog, resolveCoreTtsSpeechCatalog } from "../core-tts.js"
import { generateEasyRead } from "../easy-read.js"
import { inputSignature } from "../output-freshness.js"
import type { EasyReadOutput } from "@adt/types"

let directory: string
const transport = vi.fn<typeof fetch>()
let response: unknown
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "adt-catalog-transport-"))
  fs.writeFileSync(path.join(directory, "translate.liquid"), '{% chat role: "user" %}{{ target_language_code }}:{% for t in texts %}{{ t.text }}|{% endfor %}{% endchat %}')
  fs.writeFileSync(path.join(directory, "prepare.liquid"), '{% chat role: "user" %}{{ language }}:{% for e in entries %}{{ e.id }}:{{ e.display_text }}|{% endfor %}{% endchat %}')
  fs.writeFileSync(path.join(directory, "easy.liquid"), '{% chat role: "user" %}{{ section_text }}:{% for t in texts %}{{ t.text }}|{% endfor %}{% endchat %}')
  transport.mockReset().mockImplementation(async () => Response.json({
    id: "test", object: "chat.completion", created: 0, model: "test",
    choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(response) }, finish_reason: "stop" }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  }))
  vi.stubGlobal("fetch", transport)
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(directory, { recursive: true, force: true }) })
const translationConfig = { sourceLanguage: "en", modelId: "ollama:tinyllama", promptName: "translate", maxRetries: 0, batchSize: 50 }
function model(logs?: unknown[]) {
  return createLLMModel({ modelId: "ollama:tinyllama", promptEngine: createPromptEngine(directory), cacheDir: path.join(directory, ".cache"), logLevel: "silent", onLog: (entry) => logs?.push(entry) })
}

describe("catalog execution at the HTTP provider boundary", () => {
  it("measures a 120-phrase catalog: three initial batches, zero no-op/cache calls, one changed-output call, with usage logs", async () => {
    const entries = Array.from({ length: 120 }, (_, index) => ({ id: `pg${String(Math.floor(index / 10) + 1).padStart(3, "0")}_t${String(index % 10 + 1).padStart(3, "0")}`, text: `Phrase ${index}` }))
    const respond = transport.getMockImplementation()!
    transport.mockImplementation(async (...args) => {
      const messages = JSON.stringify(JSON.parse(String(args[1]?.body)).messages)
      response = { translations: [...messages.matchAll(/Phrase \d+(?: changed)?/g)].map(([text]) => `French ${text}`) }
      return respond(...args)
    })
    const logs: unknown[] = []
    const llmModel = model(logs)
    const first = await translateCatalog({ entries, language: "fr", config: translationConfig, llmModel })
    expect(transport).toHaveBeenCalledTimes(3)
    expect(await translateCatalog({ entries, language: "fr", config: translationConfig, llmModel, previous: first })).toBe(first)
    expect(transport).toHaveBeenCalledTimes(3)
    await translateCatalog({ entries, language: "fr", config: translationConfig, llmModel })
    expect(transport).toHaveBeenCalledTimes(3)
    const changed = await translateCatalog({ entries: entries.map((entry, index) => index === 51 ? { ...entry, text: `${entry.text} changed` } : entry), language: "fr", config: translationConfig, llmModel, previous: first })
    expect(transport).toHaveBeenCalledTimes(4)
    expect(changed.entries.filter((entry, index) => entry.text !== first.entries[index].text)).toHaveLength(1)
    expect(logs.filter((entry) => !(entry as { cacheHit: boolean }).cacheHit)).toHaveLength(4)
    expect(logs).toEqual(expect.arrayContaining([expect.objectContaining({ cacheHit: false, usage: expect.objectContaining({ inputTokens: 10, outputTokens: 5 }) }), expect.objectContaining({ cacheHit: true })]))
  })

  it("skips current translation, preserves protected neighbors, and distinguishes freshness from request caching", async () => {
    const entries = [{ id: "a", text: "Hello" }, { id: "b", text: "World" }]
    response = { translations: ["Bonjour", "Monde"] }
    const llmModel = model()
    const first = await translateCatalog({ entries, language: "fr", config: translationConfig, llmModel })
    expect(transport).toHaveBeenCalledTimes(1)
    const noop = await translateCatalog({ entries, language: "fr", config: translationConfig, llmModel, previous: first })
    expect(noop).toBe(first)
    expect(transport).toHaveBeenCalledTimes(1)
    await translateCatalog({ entries, language: "fr", config: translationConfig, llmModel })
    expect(transport).toHaveBeenCalledTimes(1) // Identical complete request was cached.
    first.entries[1] = { id: "b", text: "My French", source: "manual" }
    response = { translations: ["Salut"] }
    const changed = await translateCatalog({ entries: [{ ...entries[0], text: "Hi" }, entries[1]], language: "fr", config: translationConfig, llmModel, previous: first })
    expect(transport).toHaveBeenCalledTimes(2)
    expect(changed.entries[1]).toEqual(first.entries[1])
    expect(changed.entries[0].text).toBe("Salut")
    expect(first.entries[0].text).toBe("Bonjour")
  })

  it("preserves unknown content and rejects replacement after the reviewed inputs change", async () => {
    const entry = { id: "a", text: "Hello" }
    const previous = { entries: [{ id: "a", text: "Legacy correction" }], generatedAt: "old" }
    const llmModel = model()
    expect(await translateCatalog({ entries: [entry], previous, language: "fr", config: translationConfig, llmModel })).toBe(previous)
    await expect(translateCatalog({ entries: [{ ...entry, text: "Changed" }], previous, language: "fr", config: translationConfig, llmModel,
      scope: { replace: [{ identity: { kind: "translation", id: "a", language: "fr" }, signature: translationInputSignature(entry, "fr", translationConfig), contentHash: inputSignature(previous.entries[0].text) }] },
    })).rejects.toThrow("changed since review")
    expect(transport).not.toHaveBeenCalled()
  })

  it("reuses a failed attempt until explicitly retried, then keeps identical speech text", async () => {
    const config = { modelId: "ollama:tinyllama", promptName: "prepare", maxRetries: 0, batchSize: 50, latexToSpeech: true, languageNormalization: true }
    const entries = [{ id: "a", text: "Bonjour" }]
    const profile = { key: "fr", guidance: "Normalize" }
    const llmModel = model()
    const respond = transport.getMockImplementation()!
    transport.mockRejectedValue(new TypeError("fetch failed"))
    const previous = await prepareCoreTtsCatalog({ entries, language: "fr", config, profile, llmModel })
    expect(previous.entries[0].fallbackReason).toBe("failed")
    const attempts = transport.mock.calls.length
    transport.mockImplementation(respond)
    await prepareCoreTtsCatalog({ entries, language: "fr", config, profile, previous, llmModel })
    expect(transport).toHaveBeenCalledTimes(attempts)
    response = { entries: [{ id: "a", speech_text: "Bonjour", transformation_kinds: [], failure_reason: null }] }
    const result = await prepareCoreTtsCatalog({ entries, language: "fr", config, profile, previous, llmModel, retryIds: ["a"] })
    expect(transport).toHaveBeenCalledTimes(attempts + 1)
    expect(result.entries[0].speechText).toBe(previous.entries[0].speechText)
    expect(result.entries[0].status).toBe("ready")
  })

  it("prepares a never-attempted fallback on the next ordinary run", async () => {
    const config = { modelId: "ollama:tinyllama", promptName: "prepare", maxRetries: 0, batchSize: 50, latexToSpeech: true, languageNormalization: true }
    const entries = [{ id: "a", text: "Bonjour" }]
    const profile = { key: "fr", guidance: "Normalize" }
    const missing = resolveCoreTtsSpeechCatalog({ entries, language: "fr", config, profile })
    expect(missing.entries[0].fallbackReason).toBe("missing")
    response = { entries: [{ id: "a", speech_text: "Bonjour", transformation_kinds: [], failure_reason: null }] }
    const result = await prepareCoreTtsCatalog({ entries, language: "fr", config, profile, previous: missing, llmModel: model() })
    expect(transport).toHaveBeenCalledTimes(1)
    expect(result.entries[0]).toMatchObject({ status: "ready", speechText: "Bonjour" })
    expect(result.entries[0].fallbackReason).toBeUndefined()
  })

  it("keeps full Easy Read section context while publishing only selected generated entries", async () => {
    const block: EasyReadOutput["blocks"][number] = { pageId: "pg001", pageNumber: 1, sectionId: "s1", sectionIndex: 0, sectionType: "text",
      entries: ["a", "b"].map((id) => ({ sourceId: id, easyReadId: `${id}_easy_read`, originalText: id, text: id, pageId: "pg001", sectionId: "s1", sectionIndex: 0 })) }
    const previous: EasyReadOutput = { generatedAt: "old", blocks: [{ ...block, entries: [{ ...block.entries[1], text: "My text", source: "manual" }] }] }
    response = { texts: ["Easy a"] }
    const result = await generateEasyRead([block], { enabled: true, language: "en", modelId: "ollama:tinyllama", promptName: "easy", maxRetries: 0, batchSize: 50, tts: true }, model(), { previous })
    expect(transport).toHaveBeenCalledTimes(1)
    const body = JSON.parse(String(transport.mock.calls[0][1]?.body))
    expect(JSON.stringify(body.messages)).toContain("a\\nb")
    expect(result.blocks[0].entries.map((entry) => entry.text)).toEqual(["Easy a", "My text"])
    expect(previous.blocks[0].entries[0].text).toBe("My text")
  })
})

it("discards a skipped translation returned by an in-flight provider and retries it on a later run", async () => {
  const scope: import("@adt/types").OutputRunScope = {}
  response = { translations: ["Bonjour"] }
  const respond = transport.getMockImplementation()!
  transport.mockImplementation(async (...args) => {
    scope.skip = [{ kind: "translation", id: "a", language: "fr" }]
    return respond(...args)
  })
  const llmModel = model()
  const entries = [{ id: "a", text: "Hello" }]
  const skipped = await translateCatalog({ entries, language: "fr", config: translationConfig, llmModel, scope })
  expect(skipped.entries).toEqual([])
  const retried = await translateCatalog({ entries, language: "fr", config: translationConfig, llmModel, previous: skipped })
  expect(retried.entries[0].text).toBe("Bonjour")
  expect(transport).toHaveBeenCalledTimes(1) // Later request reuses the valid cached response.
})

it("bounds provider preparation failures and retains every requested phrase as fallback", async () => {
  transport.mockImplementation(async () => Response.json({ error: { message: "Bad request", type: "invalid_request_error" } }, { status: 400 }))
  const entries = [{ id: "a", text: "Bonjour" }, { id: "b", text: "Voisin" }]
  const config = { modelId: "ollama:tinyllama", promptName: "prepare", maxRetries: 0, batchSize: 50, latexToSpeech: true, languageNormalization: true }
  const result = await prepareCoreTtsCatalog({ entries, language: "fr", config, profile: { key: "fr", guidance: "Normalize" }, llmModel: model() })
  expect(transport).toHaveBeenCalledTimes(1)
  expect(result.entries.map((entry) => [entry.id, entry.speechText, entry.fallbackReason])).toEqual([["a", "Bonjour", "failed"], ["b", "Voisin", "failed"]])
  const repeated = await prepareCoreTtsCatalog({ entries, language: "fr", config, profile: { key: "fr", guidance: "Normalize" }, llmModel: model(), previous: result })
  expect(repeated.entries).toEqual(result.entries)
  expect(transport).toHaveBeenCalledTimes(1)
})

it("counts translation validation retries at transport without resubmitting protected text", async () => {
  const entries = [{ id: "a", text: "First" }, { id: "b", text: "Protected source" }, { id: "c", text: "Last" }]
  const protectedEntry = { id: "b", text: "Hand correction", source: "manual" as const }
  const previous = { entries: [protectedEntry], generatedAt: "old" }
  const respond = transport.getMockImplementation()!
  let providerCost = 0
  transport.mockImplementation(async (...args) => {
    providerCost += 0.015 // Fixture tariff per actual HTTP call, including failed validation.
    response = { translations: transport.mock.calls.length === 1 ? [] : ["Premier", "Dernier"] }
    return respond(...args)
  })
  const logs: import("@adt/llm").LlmLogEntry[] = []
  const llmModel = model(logs)
  const adapter = vi.spyOn(llmModel, "generateObject")
  const config = { ...translationConfig, maxRetries: 1 }
  const result = await translateCatalog({ entries, language: "fr", config, previous, llmModel })
  expect(adapter).toHaveBeenCalledTimes(1)
  expect(transport).toHaveBeenCalledTimes(2)
  expect(providerCost).toBe(0.03)
  expect(logs.map(({ attempt, cacheHit, success, usage }) => ({ attempt, cacheHit, success, usage }))).toEqual([
    { attempt: 0, cacheHit: false, success: false, usage: { inputTokens: 10, outputTokens: 5 } },
    { attempt: 1, cacheHit: false, success: true, usage: { inputTokens: 10, outputTokens: 5 } },
  ])
  for (const [, request] of transport.mock.calls) {
    const messages = JSON.stringify(JSON.parse(String(request?.body)).messages)
    expect(messages).not.toContain("Protected source")
    expect(messages).not.toContain("Hand correction")
  }
  expect(result.entries).toHaveLength(3)
  expect(result.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: "a", text: "Premier", source: "ai" }),
    protectedEntry,
    expect.objectContaining({ id: "c", text: "Dernier", source: "ai" }),
  ]))
  const logCount = logs.length
  expect(await translateCatalog({ entries, language: "fr", config, previous: result, llmModel })).toBe(result)
  expect(adapter).toHaveBeenCalledTimes(1)
  expect(transport).toHaveBeenCalledTimes(2)
  expect(logs).toHaveLength(logCount)
  expect(providerCost).toBe(0.03)
})

it.each([120, 8_850])("#1201: keeps concurrent fixed translation windows across %i entries and accounts for requests, cache, provider and cost separately", async (entryCount) => {
  const entries = Array.from({ length: entryCount }, (_, i) => ({ id: `entry-${i}`, text: `Phrase ${i}` }))
  const windowCount = Math.ceil(entryCount / translationConfig.batchSize)
  // Exercise a middle window at textbook scale, so neither earlier nor later
  // windows may shift when a correction is excluded from a request.
  const correctionIndex = entryCount === 120 ? 7 : 4_407
  let providerCost = 0
  const fixtureTariffPerCall = 0.015 // Test provider billing, not a live-model price.
  const respond = transport.getMockImplementation()!
  transport.mockImplementation(async (...args) => {
    providerCost += fixtureTariffPerCall
    const messages = JSON.stringify(JSON.parse(String(args[1]?.body)).messages)
    response = { translations: [...messages.matchAll(/Phrase \d+/g)].map(([text]) => `French ${text}`) }
    return respond(...args)
  })
  const logs: import("@adt/llm").LlmLogEntry[] = []
  const llmModel = model(logs)
  const adapter = vi.spyOn(llmModel, "generateObject")
  const initial = await translateCatalog({ entries, language: "fr", config: translationConfig, llmModel, concurrency: 3 })
  expect(transport).toHaveBeenCalledTimes(windowCount)
  const originalWindows = adapter.mock.calls.map(([request]) => (request.context as { texts: Array<{ text: string }> }).texts)
  const correction = { ...initial.entries[correctionIndex], text: "Hand correction", source: "manual" as const }
  const saved = { ...initial, entries: initial.entries.map((e, i) => i === correctionIndex ? correction : e) }
  adapter.mockClear(); transport.mockClear(); logs.length = 0; providerCost = 0
  for (let i = 0; i < 2; i++) {
    expect(await translateCatalog({ entries, language: "fr", config: translationConfig, llmModel, previous: saved })).toBe(saved)
  }
  expect(adapter).not.toHaveBeenCalled()
  expect(transport).not.toHaveBeenCalled()
  expect(providerCost).toBe(0)
  expect(logs).toEqual([]) // Skipped current output is not a cache hit.

  // Deliberately missing AI output gives full eligibility without bypassing
  // current-output admission or introducing a force-fresh production switch.
  const previous = { entries: [correction], generatedAt: "fixture" }
  for (let pass = 0; pass < 2; pass++) {
    adapter.mockClear(); transport.mockClear(); logs.length = 0; providerCost = 0
    const progress = vi.fn()
    const output = await translateCatalog({ entries, language: "fr", config: translationConfig, llmModel, previous, concurrency: 3, onProgress: progress })
    expect(progress.mock.calls).toEqual(Array.from({ length: windowCount + 1 }, (_, completed) => [completed, windowCount]))
    expect(adapter).toHaveBeenCalledTimes(windowCount)
    const requests = adapter.mock.calls.map(([request]) => (request.context as { texts: Array<{ text: string }> }).texts)
    requests.forEach((request, index) => {
      if (index === Math.floor(correctionIndex / translationConfig.batchSize)) {
        expect(request.map((entry) => entry.text)).toEqual(originalWindows[index].map((entry) => entry.text).filter((text) => text !== entries[correctionIndex].text))
      } else {
        expect(request).toEqual(originalWindows[index]) // Unchanged complete cache bodies, including indexes.
      }
    })
    expect(requests.flat().some((entry) => entry.text === entries[correctionIndex].text)).toBe(false)
    expect(output.entries).toHaveLength(entryCount)
    expect(output.entries.find((e) => e.id === correction.id)).toEqual(correction)
    expect(transport).toHaveBeenCalledTimes(pass === 0 ? 1 : 0)
    expect(providerCost).toBe(pass === 0 ? fixtureTariffPerCall : 0)
    expect(logs.filter((l) => l.cacheHit)).toHaveLength(windowCount - (pass === 0 ? 1 : 0))
    expect(logs.filter((l) => !l.cacheHit)).toHaveLength(pass === 0 ? 1 : 0)
    // Usage and the transport billing ledger count actual provider calls.
    expect(logs.filter((l) => !l.cacheHit).reduce((sum, l) => sum + (l.usage?.inputTokens ?? 0), 0)).toBe(pass === 0 ? 10 : 0)
  }
  const protectedOnly = { entries: entries.map((e) => ({ ...e, source: "manual" as const })), generatedAt: "fixture" }
  adapter.mockClear(); transport.mockClear()
  await translateCatalog({ entries, language: "fr", config: translationConfig, llmModel, previous: protectedOnly })
  expect(adapter).not.toHaveBeenCalled()
  expect(transport).not.toHaveBeenCalled()
  const removed = await translateCatalog({ entries: [], language: "fr", config: translationConfig, llmModel, previous: saved })
  expect(removed.entries).toEqual([])
  expect(saved.entries[correctionIndex]).toEqual(correction)
}, 30_000)
