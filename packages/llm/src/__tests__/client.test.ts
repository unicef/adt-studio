import { afterEach, describe, expect, it, vi } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { z } from "zod"
import type { LocalizedText, ProviderManifest, ReasoningEffortSupport, StructuredOutputStrategy } from "@adt/types"
import { createLLMModel, fingerprintStructuredTextRequest } from "../client.js"
import type { GenerateObjectOptions } from "../types.js"
import type { LlmLogEntry } from "../log.js"
import { computeHash, computeCacheHash, computeCacheKeyV2, readCache, writeCache } from "../cache.js"
import { createProviderRegistry, type ProviderRegistry } from "../registry.js"
import { AiProviderError } from "../ports/errors.js"
import { StructuredTextError } from "../ports/structured-text-backend.js"
import type {
  AnyProviderModule,
  BackendContext,
  CacheFingerprint,
  ProviderModule,
  StructuredTextRequest,
  StructuredTextResult,
} from "../ports/index.js"

const label: LocalizedText = {
  en: "API key",
  "pt-BR": "Chave de API",
  es: "Clave de API",
  fr: "Clé d'API",
  sq: "Kyçi API",
  uk: "Ключ API",
}

interface FakeProviderOptions {
  id?: string
  strategies?: StructuredOutputStrategy[]
  recursiveSchemas?: boolean
  temperature?: boolean
  requiredCredential?: boolean
  fingerprint?: CacheFingerprint
  minimumRequestTimeoutMs?: number
  reasoningEfforts?: ReasoningEffortSupport[]
  inferenceOptionsFor?: ProviderModule<{ apiKey?: string }>["inferenceOptionsFor"]
}

function makeManifest(options: FakeProviderOptions): ProviderManifest {
  const id = options.id ?? "fake"
  return {
    id,
    displayName: id,
    modalities: ["structured-text"],
    credentialFields: [
      {
        key: "apiKey",
        kind: "secret",
        label,
        required: options.requiredCredential ?? false,
        header: `X-ADT-${id}-Key`,
        legacyHeaders: [],
        storageKey: `adt-studio-${id}-key`,
        legacyStorageKeys: [],
      },
    ],
    capabilities: {
      "structured-text": {
        strategies: options.strategies ?? ["native-schema", "json-mode"],
        recursiveSchemas: options.recursiveSchemas ?? true,
        imageInput: false,
        temperature: options.temperature ?? true,
        reasoningEfforts: options.reasoningEfforts,
      },
    },
    defaultModels: { "structured-text": "fake-1" },
    minimumRequestTimeoutMs: options.minimumRequestTimeoutMs,
  }
}

function makeRegistry(options: FakeProviderOptions = {}): {
  registry: ProviderRegistry
  requests: StructuredTextRequest[]
  contexts: Array<BackendContext<{ apiKey?: string }>>
  generate: ReturnType<typeof vi.fn>
} {
  const requests: StructuredTextRequest[] = []
  const contexts: Array<BackendContext<{ apiKey?: string }>> = []
  const generate = vi.fn(
    async (): Promise<StructuredTextResult<unknown>> => ({
      object: { ok: true },
      usage: { inputTokens: 1, outputTokens: 2 },
    }),
  )

  const module: ProviderModule<{ apiKey?: string }> = {
    manifest: makeManifest(options),
    inferenceOptionsFor: options.inferenceOptionsFor,
    credentialSchema: options.requiredCredential
      ? z.object({ apiKey: z.string().min(1) })
      : z.object({ apiKey: z.string().min(1).optional() }),
    cacheFingerprint: () => options.fingerprint ?? { adapterVersion: "fake-1" },
    createStructuredTextBackend: (context) => {
      contexts.push(context)
      return {
        generateStructured: async <T>(request: StructuredTextRequest) => {
          requests.push(request)
          return (await generate()) as StructuredTextResult<T>
        },
      }
    },
  }

  const registry = createProviderRegistry()
    .register(module as AnyProviderModule)
    .freeze()

  return { registry, requests, contexts, generate }
}

const schema = z.object({ ok: z.boolean() })
const messages = [{ role: "user" as const, content: "hello" }]

describe("effective inference recipe parity", () => {
  const reasoningEfforts: ReasoningEffortSupport[] = [
    { models: "fake-1", efforts: ["low", "high"], default: "low" },
  ]
  const cases: Array<{ name: string; defaults?: "high"; request: Partial<GenerateObjectOptions>; applied?: string; timeout: number }> = [
    { name: "unset effort", request: {}, timeout: 120_000 },
    { name: "model default effort", defaults: "high", request: {}, applied: "high", timeout: 180_000 },
    { name: "request overrides model default", defaults: "high", request: { reasoningEffort: "low" }, applied: "low", timeout: 120_000 },
    { name: "supported effort", request: { reasoningEffort: "high" }, applied: "high", timeout: 180_000 },
    { name: "capability-clamped effort", request: { reasoningEffort: "max" }, applied: "high", timeout: 180_000 },
    { name: "explicit provider options win", request: { reasoningEffort: "high", providerOptions: { openai: { reasoningEffort: "low" } } }, applied: "low", timeout: 180_000 },
  ]
  it.each(cases)("AC-18: fingerprints the executed request for $name", async ({ defaults, request, applied, timeout }) => {
    const fake = makeRegistry({ reasoningEfforts, temperature: false })
    const options = { modelId: "fake:fake-1", registry: fake.registry, reasoningEffort: defaults }
    const input = { schema, messages, temperature: 0.7, maxTokens: 100, timeoutMs: 120_000, ...request }
    const fingerprint = fingerprintStructuredTextRequest(options, input)
    expect(fake.generate).not.toHaveBeenCalled()
    await createLLMModel({ ...options, logLevel: "silent" }).generateObject(input)
    const actual = fake.requests[0]!
    expect(actual.temperature).toBeUndefined()
    expect(actual.timeoutMs).toBe(timeout)
    expect(actual.providerOptions).toEqual(applied ? { openai: { reasoningEffort: applied } } : undefined)
    expect(fingerprint).toBe(computeCacheHash({ identity: computeCacheKeyV2({
      providerId: "fake", modelId: "fake-1", fingerprint: { adapterVersion: "fake-1" },
      operation: "structured-text", messages: [], schema: actual.schema,
      structuredOutputStrategy: actual.strategy, temperature: actual.temperature,
      maxTokens: actual.maxTokens, providerOptions: actual.providerOptions,
    }), timeoutMs: actual.timeoutMs }))
  })

  it("AC-18: compares fitted inference settings and timeout floors, not unsupported raw preferences", () => {
    const supported = makeRegistry({ reasoningEfforts, minimumRequestTimeoutMs: 600_000 })
    const options = { modelId: "fake:fake-1", registry: supported.registry }
    const fingerprint = (request: Partial<GenerateObjectOptions>) => fingerprintStructuredTextRequest(options, { schema, ...request })
    expect(fingerprint({ reasoningEffort: "max", timeoutMs: 1000 })).toBe(fingerprint({ reasoningEffort: "high", timeoutMs: 5000 }))
    expect(fingerprint({ reasoningEffort: "high" })).not.toBe(fingerprint({ reasoningEffort: "low" }))
    expect(fingerprint({ reasoningEffort: "high", timeoutMs: 500_000 })).not.toBe(fingerprint({ reasoningEffort: "high", timeoutMs: 5000 }))
    const unsupported = { modelId: "fake:fake-1", registry: makeRegistry().registry }
    expect(fingerprintStructuredTextRequest(unsupported, { schema, reasoningEffort: "high" })).toBe(fingerprintStructuredTextRequest(unsupported, { schema }))
    expect(supported.generate).not.toHaveBeenCalled()
  })

  it.each<Partial<GenerateObjectOptions>>([{ recursiveSchema: true }, { looseSchema: true }, { mode: "json" }])(
    "AC-18: binds supported temperature and executed schema strategy for %j", async traits => {
      const fake = makeRegistry({ recursiveSchemas: false, temperature: true,
        inferenceOptionsFor: (_operation, _model, _options, strategy) => ({ providerOptions: { strategy } }) })
      const options = { modelId: "fake:fake-1", registry: fake.registry }
      const input = { schema, messages, temperature: 0.2, ...traits }
      const fingerprint = fingerprintStructuredTextRequest(options, input)
      expect(fingerprint).not.toBe(fingerprintStructuredTextRequest(options, { ...input, temperature: 0.7 }))
      expect(fingerprint).not.toBe(fingerprintStructuredTextRequest(options, { schema, temperature: 0.2 }))
      expect(fake.generate).not.toHaveBeenCalled()
      await createLLMModel({ ...options, logLevel: "silent" }).generateObject(input)
      const actual = fake.requests[0]!
      expect(actual.strategy).toBe("json-mode")
      expect(actual.temperature).toBe(0.2)
      expect(actual.providerOptions).toEqual({ strategy: "json-mode" })
      expect(fingerprint).toBe(computeCacheHash({ identity: computeCacheKeyV2({ providerId: "fake", modelId: "fake-1",
        fingerprint: { adapterVersion: "fake-1" }, operation: "structured-text", messages: [], schema,
        structuredOutputStrategy: actual.strategy, temperature: actual.temperature, providerOptions: actual.providerOptions }),
      timeoutMs: actual.timeoutMs }))
    },
  )

  it("AC-18: includes adapter-normalized options in both recipe and executed cache identity", async () => {
    const fake = makeRegistry({
      reasoningEfforts,
      inferenceOptionsFor: (_operation, _model, options) => ({ providerOptions: { normalized: options?.openai } }),
    })
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-inference-parity-"))
    try {
      const options = { modelId: "fake:fake-1", registry: fake.registry }
      const input = { schema, messages, reasoningEffort: "high" as const }
      const fingerprint = fingerprintStructuredTextRequest(options, input)
      expect(fake.requests).toHaveLength(0)
      const llm = createLLMModel({ ...options, cacheDir, logLevel: "silent" })
      await llm.generateObject(input)
      const actual = fake.requests[0]!
      const keyInput = { providerId: "fake", modelId: "fake-1", fingerprint: { adapterVersion: "fake-1" },
        operation: "structured-text", messages, schema, structuredOutputStrategy: actual.strategy,
        providerOptions: actual.providerOptions }
      expect(actual.providerOptions).toEqual({ normalized: { reasoningEffort: "high" } })
      expect(readCache(cacheDir, computeCacheKeyV2(keyInput))).toEqual({ ok: true })
      expect(fingerprint).toBe(computeCacheHash({ identity: computeCacheKeyV2({ ...keyInput, messages: [] }), timeoutMs: actual.timeoutMs }))
      expect(await llm.generateObject({ ...input, reasoningEffort: "max" })).toMatchObject({ cached: true })
      expect(fake.generate).toHaveBeenCalledTimes(1)
      await llm.generateObject({ ...input, reasoningEffort: "low" })
      expect(fake.generate).toHaveBeenCalledTimes(2)
    } finally { fs.rmSync(cacheDir, { recursive: true, force: true }) }
  })
})

describe("createLLMModel provider resolution", () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it("forwards request-scoped credentials to the resolved backend", async () => {
    const { registry, contexts } = makeRegistry({ id: "openai" })

    const llm = createLLMModel({
      modelId: "openai:gpt-4.1",
      registry,
      credentials: { openaiApiKey: "sk-request" },
      logLevel: "silent",
    })
    await llm.generateObject({ schema, messages })

    expect(contexts).toHaveLength(1)
    expect(contexts[0]?.credentials).toEqual({ apiKey: "sk-request" })
    expect(contexts[0]?.modelId).toBe("gpt-4.1")
  })

  it("never forwards one provider's credential to another provider", async () => {
    const { registry, contexts } = makeRegistry({ id: "anthropic" })

    const llm = createLLMModel({
      modelId: "anthropic:claude-3-5-sonnet-latest",
      registry,
      credentials: { openaiApiKey: "sk-openai", anthropicApiKey: "ak-anthropic" },
      logLevel: "silent",
    })
    await llm.generateObject({ schema, messages })

    expect(contexts[0]?.credentials).toEqual({ apiKey: "ak-anthropic" })
  })

  it("applies a timeout floor declared by the provider manifest", async () => {
    const { registry, requests } = makeRegistry({ minimumRequestTimeoutMs: 600_000 })
    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })

    await llm.generateObject({ schema, messages, timeoutMs: 120_000 })

    expect(requests[0]?.timeoutMs).toBe(600_000)
  })

  it("preserves a requested timeout above the provider manifest floor", async () => {
    const { registry, requests } = makeRegistry({ minimumRequestTimeoutMs: 600_000 })
    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })

    await llm.generateObject({ schema, messages, timeoutMs: 900_000 })

    expect(requests[0]?.timeoutMs).toBe(900_000)
  })

  it("merges manifest-driven credentials over the legacy struct", async () => {
    const { registry, contexts } = makeRegistry({ id: "openai" })

    const llm = createLLMModel({
      modelId: "openai:gpt-4.1",
      registry,
      credentials: { openaiApiKey: "sk-legacy" },
      providerCredentials: { openai: { apiKey: "sk-declarative" } },
      logLevel: "silent",
    })
    await llm.generateObject({ schema, messages })

    expect(contexts[0]?.credentials).toEqual({ apiKey: "sk-declarative" })
  })

  it("does not retry a configuration error", async () => {
    const { registry } = makeRegistry({ id: "openai" })

    const llm = createLLMModel({
      modelId: "unregistered:some-model",
      registry,
      logLevel: "silent",
    })

    await expect(
      llm.generateObject({ schema, messages, maxRetries: 5 }),
    ).rejects.toThrow(AiProviderError)
  })

  it("fails with a credential error naming no value when a required key is missing", async () => {
    const { registry } = makeRegistry({ id: "openai", requiredCredential: true })

    const llm = createLLMModel({
      modelId: "openai:gpt-4.1",
      registry,
      logLevel: "silent",
    })

    await expect(llm.generateObject({ schema, messages })).rejects.toThrow(
      AiProviderError,
    )
  })
})

describe("createLLMModel strategy selection", () => {
  it("uses the provider's preferred strategy when no mode is requested", async () => {
    const { registry, requests } = makeRegistry({
      strategies: ["native-schema", "json-mode"],
    })

    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })
    await llm.generateObject({ schema, messages })

    expect(requests[0]?.strategy).toBe("native-schema")
  })

  it("honours mode: json when the provider declares json-mode", async () => {
    const { registry, requests } = makeRegistry({
      strategies: ["native-schema", "json-mode"],
    })

    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })
    await llm.generateObject({ schema, messages, mode: "json" })

    expect(requests[0]?.strategy).toBe("json-mode")
  })

  it("falls back to the provider's preference when mode is unsupported", async () => {
    const { registry, requests } = makeRegistry({ strategies: ["tool-call"] })

    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })
    await llm.generateObject({ schema, messages, mode: "json" })

    expect(requests[0]?.strategy).toBe("tool-call")
  })

  it("avoids the native strict schema for a recursive schema the provider can't nest", async () => {
    const { registry, requests } = makeRegistry({
      strategies: ["native-schema", "json-mode", "tool-call"],
      recursiveSchemas: false,
    })

    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })
    await llm.generateObject({ schema, messages, recursiveSchema: true })

    expect(requests[0]?.strategy).toBe("json-mode")
  })

  it("keeps the native strict schema when the provider nests recursion natively", async () => {
    const { registry, requests } = makeRegistry({
      strategies: ["native-schema", "json-mode"],
      recursiveSchemas: true,
    })

    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })
    await llm.generateObject({ schema, messages, recursiveSchema: true })

    expect(requests[0]?.strategy).toBe("native-schema")
  })

  it("treats a loose schema like a recursive one when native strict can't express it", async () => {
    const { registry, requests } = makeRegistry({
      strategies: ["native-schema", "parse-repair"],
      recursiveSchemas: false,
    })

    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })
    await llm.generateObject({ schema, messages, looseSchema: true })

    expect(requests[0]?.strategy).toBe("parse-repair")
  })

  it("resolves a recursive schema to tool calling on a tool-only adapter", async () => {
    const { registry, requests } = makeRegistry({
      strategies: ["tool-call"],
      recursiveSchemas: false,
    })

    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })
    await llm.generateObject({ schema, messages, recursiveSchema: true })

    expect(requests[0]?.strategy).toBe("tool-call")
  })
})

describe("createLLMModel capability gating", () => {
  it("forwards temperature when the model accepts it", async () => {
    const { registry, requests } = makeRegistry({ temperature: true })

    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })
    await llm.generateObject({ schema, messages, temperature: 0.7 })

    expect(requests[0]?.temperature).toBe(0.7)
  })

  it("drops temperature when the model rejects it", async () => {
    const { registry, requests } = makeRegistry({ temperature: false })

    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })
    await llm.generateObject({ schema, messages, temperature: 0.7 })

    expect(requests[0]?.temperature).toBeUndefined()
  })
})

describe("createLLMModel cancellation", () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it("passes the external signal through to the backend", async () => {
    const { registry, requests } = makeRegistry()

    const controller = new AbortController()
    const llm = createLLMModel({
      modelId: "fake:fake-1",
      registry,
      signal: controller.signal,
      logLevel: "silent",
    })
    await llm.generateObject({ schema, messages })

    expect(requests[0]?.signal).toBe(controller.signal)
    expect(requests[0]?.signal?.aborted).toBe(false)
  })

  it("does not retry when the external signal is aborted", async () => {
    const { registry, generate } = makeRegistry()
    generate.mockRejectedValue(new Error("aborted"))

    const controller = new AbortController()
    controller.abort()
    const llm = createLLMModel({
      modelId: "fake:fake-1",
      registry,
      signal: controller.signal,
      logLevel: "silent",
    })

    await expect(
      llm.generateObject({ schema, messages, maxRetries: 5 }),
    ).rejects.toThrow()
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it("logs a cancelled attempt, since the provider may already have billed it", async () => {
    const { registry, generate } = makeRegistry()
    const controller = new AbortController()
    generate.mockImplementation(async () => {
      controller.abort()
      throw new Error("aborted")
    })
    const entries: LlmLogEntry[] = []
    const llm = createLLMModel({ modelId: "fake:fake-1", registry, signal: controller.signal, onLog: (e) => entries.push(e), logLevel: "silent" })

    await expect(llm.generateObject({ schema, messages, maxRetries: 1, log: { taskType: "test", promptName: "p" } })).rejects.toThrow()
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ success: false, cancelled: true, cacheHit: false, attempt: 0 })
    expect(entries[0]!.validationErrors[0]).toMatch(/^Cancelled: /)
  })

  it("still retries a normal failure when no signal is aborted", async () => {
    const { registry, generate } = makeRegistry()
    generate
      .mockRejectedValueOnce(new Error("transient"))
      .mockResolvedValueOnce({ object: { ok: true }, usage: { inputTokens: 1, outputTokens: 1 } })

    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })
    const result = await llm.generateObject<{ ok: boolean }>({
      schema,
      messages,
      maxRetries: 1,
    })

    expect(result.object).toEqual({ ok: true })
    expect(generate).toHaveBeenCalledTimes(2)
  })
})

describe("createLLMModel timeout budget", () => {
  const reasoningEfforts: ReasoningEffortSupport[] = [
    { models: "fake-1", efforts: ["low", "medium", "high", "xhigh", "max"], default: "low" },
  ]
  const timeoutError = () =>
    new StructuredTextError(
      "The operation was aborted due to timeout",
      { inputTokens: 0, outputTokens: 0 },
      undefined,
      new DOMException("The operation was aborted due to timeout", "TimeoutError"),
    )

  afterEach(() => {
    vi.clearAllMocks()
  })

  it("extends the budget for a high reasoning effort", async () => {
    const { registry, requests } = makeRegistry({ reasoningEfforts })
    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })

    await llm.generateObject({ schema, messages, timeoutMs: 180_000, reasoningEffort: "high" })

    expect(requests[0]?.timeoutMs).toBe(270_000)
  })

  it("drops a reasoning effort the provider has no setting for", async () => {
    const { registry, requests } = makeRegistry()
    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent", reasoningEffort: "high" })

    await llm.generateObject({ schema, messages, timeoutMs: 180_000 })
    await llm.generateObject({ schema, messages, timeoutMs: 180_000, reasoningEffort: "max" })

    expect(requests.map((request) => [request.providerOptions, request.timeoutMs])).toEqual([[undefined, 180_000], [undefined, 180_000]])
  })

  it("keeps the configured budget for a medium reasoning effort", async () => {
    const { registry, requests } = makeRegistry({ reasoningEfforts })
    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })

    await llm.generateObject({ schema, messages, timeoutMs: 180_000, reasoningEffort: "medium" })

    expect(requests[0]?.timeoutMs).toBe(180_000)
  })

  it("retries a timed-out request with a doubled budget", async () => {
    const { registry, requests, generate } = makeRegistry()
    generate
      .mockRejectedValueOnce(timeoutError())
      .mockResolvedValueOnce({ object: { ok: true }, usage: { inputTokens: 1, outputTokens: 1 } })
    const logs: Array<{ params?: Record<string, unknown>; success: boolean }> = []
    const llm = createLLMModel({
      modelId: "fake:fake-1",
      registry,
      logLevel: "silent",
      onLog: (entry) => logs.push(entry),
    })

    const result = await llm.generateObject<{ ok: boolean }>({
      schema,
      messages,
      maxRetries: 5,
      timeoutMs: 180_000,
      log: { taskType: "activity-rendering" },
    })

    expect(result.object).toEqual({ ok: true })
    expect(requests.map((r) => r.timeoutMs)).toEqual([180_000, 360_000])
    expect(logs.map((l) => [l.success, l.params?.timeoutMs])).toEqual([
      [false, 180_000],
      [true, 360_000],
    ])
  })

  it("retries a timeout once when only the provider floor sets the budget", async () => {
    const { registry, requests, generate } = makeRegistry({ minimumRequestTimeoutMs: 180_000 })
    generate
      .mockRejectedValueOnce(timeoutError())
      .mockResolvedValueOnce({ object: { ok: true }, usage: { inputTokens: 1, outputTokens: 1 } })
    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })

    const result = await llm.generateObject<{ ok: boolean }>({ schema, messages, maxRetries: 5 })

    expect(result.object).toEqual({ ok: true })
    expect(requests.map((r) => r.timeoutMs)).toEqual([180_000, 360_000])
  })

  it("gives up after a second timeout even with retries left", async () => {
    const { registry, requests, generate } = makeRegistry()
    generate.mockRejectedValue(timeoutError())
    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })

    await expect(
      llm.generateObject({ schema, messages, maxRetries: 5, timeoutMs: 180_000 }),
    ).rejects.toThrow(/timeout/)
    expect(requests.map((r) => r.timeoutMs)).toEqual([180_000, 360_000])
  })

  it("retries a timeout once at double the default budget when none was requested", async () => {
    const { registry, requests, generate } = makeRegistry()
    generate.mockRejectedValue(timeoutError())
    const llm = createLLMModel({ modelId: "fake:fake-1", registry, logLevel: "silent" })

    await expect(llm.generateObject({ schema, messages, maxRetries: 5 })).rejects.toThrow()
    expect(requests.map((r) => r.timeoutMs)).toEqual([90_000, 180_000])
  })
})

describe("createLLMModel cache v2", () => {
  const cacheDirs: string[] = []
  function tmpCacheDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "llm-client-cache-"))
    cacheDirs.push(dir)
    return dir
  }

  afterEach(() => {
    for (const dir of cacheDirs) fs.rmSync(dir, { recursive: true, force: true })
    cacheDirs.length = 0
    vi.clearAllMocks()
  })

  it("promotes a legacy v1 hit for a fixed-origin provider", async () => {
    const fingerprint: CacheFingerprint = {
      adapterVersion: "openai-1",
      origin: "https://api.openai.com",
    }
    const { registry, generate } = makeRegistry({ id: "openai", fingerprint })
    const cacheDir = tmpCacheDir()

    const legacyHash = computeHash({ modelId: "openai:gpt-4.1", messages, schema })
    writeCache(cacheDir, legacyHash, { ok: false })

    const llm = createLLMModel({ modelId: "openai:gpt-4.1", registry, cacheDir, logLevel: "silent" })
    const result = await llm.generateObject<{ ok: boolean }>({ schema, messages })

    expect(result.cached).toBe(true)
    expect(result.object).toEqual({ ok: false })
    expect(generate).not.toHaveBeenCalled()

    const v2Hash = computeCacheKeyV2({
      providerId: "openai",
      modelId: "gpt-4.1",
      fingerprint,
      operation: "structured-text",
      messages,
      schema,
      structuredOutputStrategy: "native-schema",
    })
    expect(readCache(cacheDir, v2Hash)).toEqual({ ok: false })
  })

  it("promotes a legacy v1 hit written with mode: json when the call site now uses a trait", async () => {
    const fingerprint: CacheFingerprint = {
      adapterVersion: "openai-1",
      origin: "https://api.openai.com",
    }
    const { registry, generate } = makeRegistry({
      id: "openai",
      strategies: ["native-schema", "json-mode"],
      recursiveSchemas: false,
      fingerprint,
    })
    const cacheDir = tmpCacheDir()

    const legacyHash = computeHash({ modelId: "openai:gpt-4.1", mode: "json", messages, schema })
    writeCache(cacheDir, legacyHash, { ok: false })

    const llm = createLLMModel({ modelId: "openai:gpt-4.1", registry, cacheDir, logLevel: "silent" })
    const result = await llm.generateObject<{ ok: boolean }>({
      schema,
      messages,
      recursiveSchema: true,
    })

    expect(result.cached).toBe(true)
    expect(result.object).toEqual({ ok: false })
    expect(generate).not.toHaveBeenCalled()

    const v2Hash = computeCacheKeyV2({
      providerId: "openai",
      modelId: "gpt-4.1",
      fingerprint,
      operation: "structured-text",
      messages,
      schema,
      structuredOutputStrategy: "json-mode",
    })
    expect(readCache(cacheDir, v2Hash)).toEqual({ ok: false })
  })

  it("promotes a legacy v1 hit written without a mode when the provider's default strategy is tool-call", async () => {
    const fingerprint: CacheFingerprint = {
      adapterVersion: "anthropic-1",
      origin: "https://api.anthropic.com",
    }
    const { registry, generate } = makeRegistry({
      id: "anthropic",
      strategies: ["tool-call", "json-mode"],
      fingerprint,
    })
    const cacheDir = tmpCacheDir()

    const legacyHash = computeHash({ modelId: "anthropic:claude-sonnet-4-5", messages, schema })
    writeCache(cacheDir, legacyHash, { ok: false })

    const llm = createLLMModel({
      modelId: "anthropic:claude-sonnet-4-5",
      registry,
      cacheDir,
      logLevel: "silent",
    })
    const result = await llm.generateObject<{ ok: boolean }>({ schema, messages })

    expect(result.cached).toBe(true)
    expect(result.object).toEqual({ ok: false })
    expect(generate).not.toHaveBeenCalled()

    const v2Hash = computeCacheKeyV2({
      providerId: "anthropic",
      modelId: "claude-sonnet-4-5",
      fingerprint,
      operation: "structured-text",
      messages,
      schema,
      structuredOutputStrategy: "tool-call",
    })
    expect(readCache(cacheDir, v2Hash)).toEqual({ ok: false })
  })

  it("never reads a legacy entry for a configurable-origin provider", async () => {
    const { registry, generate } = makeRegistry({
      id: "custom",
      strategies: ["json-mode"],
      fingerprint: {
        adapterVersion: "openai-compatible-1",
        origin: "https://a.local",
        configurableOrigin: true,
      },
    })
    const cacheDir = tmpCacheDir()

    const legacyHash = computeHash({ modelId: "custom:llama", messages, schema })
    writeCache(cacheDir, legacyHash, { ok: false })

    const llm = createLLMModel({ modelId: "custom:llama", registry, cacheDir, logLevel: "silent" })
    const result = await llm.generateObject<{ ok: boolean }>({ schema, messages })

    expect(generate).toHaveBeenCalledTimes(1)
    expect(result.object).toEqual({ ok: true })
  })

  it("does not share cache between two custom endpoints with the same model id", async () => {
    const cacheDir = tmpCacheDir()

    const a = makeRegistry({
      id: "custom",
      strategies: ["json-mode"],
      fingerprint: {
        adapterVersion: "openai-compatible-1",
        origin: "https://a.local",
        configurableOrigin: true,
      },
    })
    const b = makeRegistry({
      id: "custom",
      strategies: ["json-mode"],
      fingerprint: {
        adapterVersion: "openai-compatible-1",
        origin: "https://b.local",
        configurableOrigin: true,
      },
    })

    const llmA = createLLMModel({ modelId: "custom:llama", registry: a.registry, cacheDir, logLevel: "silent" })
    await llmA.generateObject({ schema, messages })

    const llmB = createLLMModel({ modelId: "custom:llama", registry: b.registry, cacheDir, logLevel: "silent" })
    const resultB = await llmB.generateObject({ schema, messages })

    expect(a.generate).toHaveBeenCalledTimes(1)
    expect(b.generate).toHaveBeenCalledTimes(1)
    expect(resultB.cached).toBe(false)
  })
})

describe("createLLMModel validation retries", () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it("feeds validation errors back to the model before retrying", async () => {
    const validationError =
      "Page mode requires exactly one section, but the response contains 2."

    const { registry, requests, generate } = makeRegistry({ id: "openai" })
    generate
      .mockResolvedValueOnce({
        object: { sections: [{ id: 1 }, { id: 2 }] },
        usage: { inputTokens: 1, outputTokens: 1 },
      })
      .mockResolvedValueOnce({
        object: { sections: [{ id: 1 }] },
        usage: { inputTokens: 1, outputTokens: 1 },
      })

    const llm = createLLMModel({ modelId: "openai:gpt-4.1", registry, logLevel: "silent" })
    const result = await llm.generateObject<{ sections: Array<{ id: number }> }>({
      schema: z.object({ sections: z.array(z.object({ id: z.number() })) }),
      messages: [{ role: "user", content: "Section this page" }],
      maxRetries: 1,
      validate: (value) => {
        const sections = (value as { sections?: unknown[] }).sections
        return sections?.length === 1
          ? { valid: true, errors: [] }
          : { valid: false, errors: [validationError] }
      },
    })

    expect(result.object.sections).toEqual([{ id: 1 }])
    expect(generate).toHaveBeenCalledTimes(2)

    expect(requests[1]?.messages).toEqual([
      { role: "user", content: "Section this page" },
      {
        role: "assistant",
        content: JSON.stringify({ sections: [{ id: 1 }, { id: 2 }] }, null, 2),
      },
      {
        role: "user",
        content: expect.stringContaining(validationError),
      },
    ])
  })

  it("logs validation retries as individual attempts without carrying errors or usage forward", async () => {
    const { registry, generate } = makeRegistry({ id: "openai" })
    generate
      .mockResolvedValueOnce({
        object: { value: "invalid" },
        usage: { inputTokens: 10, outputTokens: 2 },
      })
      .mockResolvedValueOnce({
        object: { value: "valid" },
        usage: { inputTokens: 20, outputTokens: 3 },
      })

    const onLog = vi.fn()
    const llm = createLLMModel({
      modelId: "openai:gpt-4.1",
      registry,
      onLog,
      logLevel: "silent",
    })
    const result = await llm.generateObject<{ value: string }>({
      schema: z.object({ value: z.string() }),
      messages: [{ role: "user", content: "Return a value" }],
      maxRetries: 1,
      validate: (value) =>
        value.value === "valid"
          ? { valid: true, errors: [] }
          : { valid: false, errors: ["Value must be valid."] },
      log: {
        taskType: "test-step",
        promptName: "test-prompt",
      },
    })

    expect(result.usage).toEqual({ inputTokens: 30, outputTokens: 5 })
    expect(onLog).toHaveBeenCalledTimes(2)
    expect(onLog.mock.calls[0]?.[0]).toMatchObject({
      success: false,
      errorCount: 1,
      validationErrors: ["Value must be valid."],
      usage: { inputTokens: 10, outputTokens: 2 },
    })
    expect(onLog.mock.calls[1]?.[0]).toMatchObject({
      success: true,
      errorCount: 0,
      usage: { inputTokens: 20, outputTokens: 3 },
    })
    expect(onLog.mock.calls[1]?.[0].validationErrors).toBeUndefined()
  })
})
