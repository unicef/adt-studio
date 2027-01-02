import { afterEach, describe, expect, it, vi } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { z } from "zod"
import type { LocalizedText, ProviderManifest, ReasoningEffortSupport, StructuredOutputStrategy } from "@adt/types"
import type { CreateLLMModelOptions } from "../client.js"
import type { PromptEngine } from "../prompt.js"
import { createLLMModel, fingerprintStructuredTextRequest } from "../client.js"
import type { GenerateObjectOptions } from "../types.js"
import { computeHash, computeCacheHash, computeCacheKeyV2, readCache, writeCache } from "../cache.js"
import { createProviderRegistry, type ProviderRegistry } from "../registry.js"
import { AiProviderError } from "../ports/errors.js"
import { createAcceptedCacheSession } from "../accepted-cache.js"
import type { AcceptedLLMCacheEntry } from "@adt/types"
import type { LlmLogEntry } from "../log.js"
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

describe("createLLMModel construction-owned authority", () => {
  const cacheDirs: string[] = []
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    for (const dir of cacheDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
  })
  function cacheDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "llm-authority-"))
    cacheDirs.push(dir)
    return dir
  }
  function pendingPrompt() {
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    const renderPrompt = vi.fn(async () => { await pending; return messages })
    const engine: PromptEngine = {
      fingerprint: () => "held", renderText: async () => "hello", renderPrompt,
      resolvePrompt: name => ({ requestedName: name, resolvedName: name, modelId: null, filePath: "/held/prompt.liquid" }),
    }
    return { engine, renderPrompt, release }
  }

  it("captures the optional callback once and refuses before any prompt or backend entry", async () => {
    const { registry, generate } = makeRegistry()
    const prompt = pendingPrompt(), reason = new Error("revoked attempt")
    const assertActive = vi.fn(() => { throw reason })
    const options: CreateLLMModelOptions = { modelId: "fake:fake-1", registry, promptEngine: prompt.engine, assertActive, logLevel: "silent" }
    const model = createLLMModel(options)
    options.assertActive = () => undefined
    await expect(model.generateObject({ schema, prompt: "initial" })).rejects.toBe(reason)
    await expect(model.renderPrompt("review", {})).rejects.toBe(reason)
    expect(assertActive).toHaveBeenCalledTimes(1)
    expect(prompt.renderPrompt).not.toHaveBeenCalled()
    expect(generate).not.toHaveBeenCalled()
  })

  it.each(["generateObject", "renderPrompt"] as const)("%s rechecks authority after an awaited prompt, including a matching cache entry", async method => {
    const { registry, generate } = makeRegistry(), dir = cacheDir()
    await createLLMModel({ modelId: "fake:fake-1", registry, cacheDir: dir, logLevel: "silent" }).generateObject({ schema, messages })
    const before = fs.readdirSync(dir).map(file => [file, fs.readFileSync(path.join(dir, file), "utf8")])
    const prompt = pendingPrompt(), reason = { code: "ATTEMPT_REVOKED" }
    let active = true
    const onLog = vi.fn()
    const model = createLLMModel({ modelId: "fake:fake-1", registry, cacheDir: dir, promptEngine: prompt.engine, onLog,
      assertActive: () => { if (!active) throw reason }, logLevel: "silent" })
    const pending = method === "generateObject"
      ? model.generateObject({ schema, prompt: "initial", maxRetries: 3, log: { taskType: "test", promptName: "initial" } })
      : model.renderPrompt("review", {})
    expect(prompt.renderPrompt).toHaveBeenCalledOnce()
    active = false
    prompt.release()
    await expect(pending).rejects.toBe(reason)
    expect(generate).toHaveBeenCalledTimes(1) // only the successful cache seed
    expect(onLog).not.toHaveBeenCalled()
    expect(fs.readdirSync(dir).map(file => [file, fs.readFileSync(path.join(dir, file), "utf8")])).toEqual(before)
  })

  it.each([{ reason: new Error("transient provider failure") }, { reason: undefined }])("preserves exact authority refusal after limiter await without provider retries or fake failure logs (%j)", async ({ reason }) => {
    const { registry, generate } = makeRegistry(), dir = cacheDir()
    let active = true, release!: () => void
    const acquire = vi.fn(() => new Promise<void>(resolve => { release = resolve }))
    const onLog = vi.fn()
    const model = createLLMModel({ modelId: "fake:fake-1", registry, cacheDir: dir, rateLimiter: { acquire }, onLog,
      assertActive: () => { if (!active) throw reason }, logLevel: "silent" })
    // Explicit messages are the visual-review path: no prompt engine can guard it.
    const pending = model.generateObject({ schema, messages, maxRetries: 4, log: { taskType: "review", promptName: "review" } })
    expect(acquire).toHaveBeenCalledOnce()
    active = false
    release()
    await expect(pending).rejects.toBe(reason)
    expect(generate).not.toHaveBeenCalled()
    expect(acquire).toHaveBeenCalledOnce()
    expect(onLog).not.toHaveBeenCalled()
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it("rechecks every validation retry before another backend call", async () => {
    const { registry, generate } = makeRegistry(), reason = new Error("revoked between attempts")
    let active = true
    const model = createLLMModel({ modelId: "fake:fake-1", registry,
      assertActive: () => { if (!active) throw reason }, logLevel: "silent" })
    await expect(model.generateObject({ schema, messages, maxRetries: 3, validate: () => {
      active = false
      return { valid: false, errors: ["invalid"] }
    } })).rejects.toBe(reason)
    expect(generate).toHaveBeenCalledOnce()
  })

  it("pins the first undefined refusal even when its callback would subsequently recover", async () => {
    const { registry, generate } = makeRegistry()
    const assertActive = vi.fn().mockImplementationOnce(() => { throw undefined })
    const model = createLLMModel({ modelId: "fake:fake-1", registry, assertActive, logLevel: "silent" })
    await expect(model.generateObject({ schema, messages })).rejects.toBeUndefined()
    await expect(model.generateObject({ schema, messages })).rejects.toBeUndefined()
    await expect(model.renderPrompt("review", {})).rejects.toBeUndefined()
    expect(assertActive).toHaveBeenCalledOnce()
    expect(generate).not.toHaveBeenCalled()
    // Only a freshly constructed checked model can be used for a new attempt.
    expect((await createLLMModel({ modelId: "fake:fake-1", registry, assertActive, logLevel: "silent" }).generateObject({ schema, messages })).object).toEqual({ ok: true })
  })

  it("refuses a pending backend result without cache publication and pins the same reason across concurrent calls", async () => {
    const { registry, generate } = makeRegistry(), dir = cacheDir(), onLog = vi.fn()
    let active = true
    const reason = new Error("attempt ended while provider was pending")
    const releases: Array<() => void> = []
    generate.mockImplementation(() => new Promise(resolve => { releases.push(() => resolve({ object: { ok: true }, usage: { inputTokens: 1, outputTokens: 2 } })) }))
    const assertActive = vi.fn(() => { if (!active) throw reason })
    const model = createLLMModel({ modelId: "fake:fake-1", registry, cacheDir: dir, onLog, assertActive, logLevel: "silent" })
    const first = model.generateObject({ schema, messages, maxRetries: 3, log: { taskType: "test", promptName: "initial" } })
    const second = model.generateObject({ schema, messages, maxRetries: 3, log: { taskType: "test", promptName: "initial" } })
    expect(releases).toHaveLength(2)
    active = false
    releases[0]()
    await expect(first).rejects.toBe(reason)
    const checks = assertActive.mock.calls.length
    active = true // the old attempt cannot be revived by this callback
    releases[1]()
    await expect(second).rejects.toBe(reason)
    expect(assertActive).toHaveBeenCalledTimes(checks)
    expect(generate).toHaveBeenCalledTimes(2)
    expect(onLog).not.toHaveBeenCalled()
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it.each([false, true])("rechecks the outer generate await before result or cache publication (cache=%s)", async cached => {
    const { registry, generate } = makeRegistry(), dir = cacheDir(), onLog = vi.fn()
    const reason = new Error("revoked between nested async continuations")
    let active = true, checks = 0
    const model = createLLMModel({ modelId: "fake:fake-1", registry, cacheDir: cached ? dir : undefined, onLog,
      assertActive: () => {
        if (!active) throw reason
        // Entry, retry entry, backend entry, then the inner post-backend check.
        // Revocation runs before the OUTER await generate continuation resumes.
        if (++checks === 4) queueMicrotask(() => { active = false })
      }, logLevel: "silent" })
    await expect(model.generateObject({ schema, messages, maxRetries: 3,
      log: { taskType: "test", promptName: "initial" }, validate: () => ({ valid: false, errors: ["invalid"] }) })).rejects.toBe(reason)
    expect(checks).toBe(4)
    expect(generate).toHaveBeenCalledOnce()
    expect(onLog).not.toHaveBeenCalled()
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it.each([
    { port: false, abort: false, undefinedReason: false },
    { port: true, abort: false, undefinedReason: false },
    { port: false, abort: true, undefinedReason: false },
    { port: true, abort: true, undefinedReason: false },
    { port: false, abort: false, undefinedReason: true },
    { port: true, abort: true, undefinedReason: true },
  ])("rechecks authority before handling rejected provider work (%j)", async ({ port, abort, undefinedReason }) => {
    vi.useFakeTimers()
    const { registry, generate } = makeRegistry(), dir = cacheDir(), onLog = vi.fn()
    const reason = undefinedReason ? undefined : new Error("original authority refusal")
    const controller = new AbortController()
    let active = true, reject!: (error: Error) => void
    generate.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
    const session = createAcceptedCacheSession({ policy: "fresh", cacheDir: dir, accepted: { read: () => undefined } })
    const invalidate = vi.spyOn(session.cache, "invalidate")
    const model = createLLMModel({ modelId: "fake:fake-1", registry, cacheDir: dir, onLog,
      ...(port ? { cacheAccess: session.cache } : {}), signal: controller.signal,
      assertActive: () => { if (!active) throw reason }, logLevel: "silent" })
    const timers = vi.spyOn(globalThis, "setTimeout")
    const pending = model.generateObject({ schema, messages, maxRetries: 2, log: { taskType: "test", promptName: "initial" } })
      .then(() => ({ succeeded: true }), error => ({ succeeded: false, error }))
    expect(generate).toHaveBeenCalledOnce()
    active = false
    if (abort) controller.abort(new Error("cancelled"))
    reject(new Error(abort ? "aborted by signal" : "transient provider failure"))
    await vi.runAllTimersAsync()
    expect(await pending).toEqual({ succeeded: false, error: reason })
    expect(onLog).not.toHaveBeenCalled()
    expect(invalidate).not.toHaveBeenCalled()
    expect(timers).not.toHaveBeenCalled()
    expect(generate).toHaveBeenCalledOnce()
    expect(fs.readdirSync(dir)).toEqual([])
    expect(session.snapshot().filter(write => write.entry.state === "accepted")).toEqual([])
    active = true
    await expect(model.generateObject({ schema, messages })).rejects.toBe(reason)
  })

  it("active provider failures still log and retry", async () => {
    vi.useFakeTimers()
    const { registry, generate } = makeRegistry(), onLog = vi.fn()
    generate.mockRejectedValueOnce(new Error("transient failure"))
    const model = createLLMModel({ modelId: "fake:fake-1", registry, onLog, assertActive: () => undefined, logLevel: "silent" })
    const pending = model.generateObject({ schema, messages, maxRetries: 2, log: { taskType: "test", promptName: "initial" } })
    await vi.runAllTimersAsync()
    expect((await pending).object).toEqual({ ok: true })
    expect(generate).toHaveBeenCalledTimes(2)
    expect(onLog.mock.calls.map(([row]) => row.success)).toEqual([false, true])
  })

  it("rechecks after provider backoff without retrying a revoked attempt", async () => {
    vi.useFakeTimers()
    const { registry, generate } = makeRegistry(), reason = new Error("revoked during backoff")
    generate.mockRejectedValueOnce(new Error("transient provider failure"))
    let active = true
    const onLog = vi.fn(() => { active = false })
    const model = createLLMModel({ modelId: "fake:fake-1", registry, onLog,
      assertActive: () => { if (!active) throw reason }, logLevel: "silent" })
    const pending = model.generateObject({ schema, messages, maxRetries: 3, log: { taskType: "test", promptName: "initial" } })
    const refusal = expect(pending).rejects.toBe(reason)
    await vi.runAllTimersAsync()
    await refusal
    expect(generate).toHaveBeenCalledOnce()
    expect(onLog).toHaveBeenCalledTimes(1) // the actual first provider failure only
  })

  it("allows active ordinary success and the identical disk cache through guarded and unguarded models", async () => {
    const { registry, generate, requests } = makeRegistry(), dir = cacheDir(), onLog = vi.fn()
    let active = true
    const reason = new Error("revoked cached call")
    const assertActive = vi.fn(() => { if (!active) throw reason })
    const model = createLLMModel({ modelId: "fake:fake-1", registry, cacheDir: dir, assertActive, onLog, logLevel: "silent" })
    const request = { schema, messages, log: { taskType: "test", promptName: "initial" } }
    expect((await model.generateObject(request)).cached).toBe(false)
    expect((await model.generateObject(request)).cached).toBe(true)
    expect((await createLLMModel({ modelId: "fake:fake-1", registry, cacheDir: dir, logLevel: "silent" }).generateObject(request)).cached).toBe(true)
    expect(generate).toHaveBeenCalledOnce()
    expect(requests[0]).not.toHaveProperty("assertActive")
    expect(JSON.stringify(onLog.mock.calls)).not.toContain("assertActive")
    const files = fs.readdirSync(dir)
    active = false
    await expect(model.generateObject(request)).rejects.toBe(reason)
    expect(generate).toHaveBeenCalledOnce()
    expect(onLog).toHaveBeenCalledTimes(2)
    expect(fs.readdirSync(dir)).toEqual(files)
  })
})


describe("resolved request recipes", () => {
  it("AC-18: fingerprints the actual transport identity and effective schema strategy without making a call", () => {
    const fake = makeRegistry({ temperature: false, recursiveSchemas: false })
    const options = { modelId: "fake:fake-1", registry: fake.registry }
    const first = fingerprintStructuredTextRequest(options, { schema, temperature: 0.3, maxTokens: 100 })
    expect(first).toBe(fingerprintStructuredTextRequest(options, { schema, temperature: 0.8, maxTokens: 100 }))
    expect(first).not.toBe(fingerprintStructuredTextRequest(options, { schema, temperature: 0.3, maxTokens: 200 }))
    expect(first).not.toBe(fingerprintStructuredTextRequest(options, { schema, temperature: 0.3, maxTokens: 100, looseSchema: true }))
    expect(first).toBe(computeCacheHash({ identity: computeCacheKeyV2({ providerId: "fake", modelId: "fake-1", fingerprint: { adapterVersion: "fake-1" },
      operation: "structured-text", messages: [], schema, structuredOutputStrategy: "native-schema", maxTokens: 100 }), timeoutMs: 90_000 }))
    expect(fake.generate).not.toHaveBeenCalled()
  })
  it("AC-18: secrets do not enter evidence; configurable endpoint identity does", () => {
    const fake = makeRegistry({ requiredCredential: true })
    const fingerprint = (apiKey: string) => fingerprintStructuredTextRequest({ modelId: "fake:fake-1", registry: fake.registry,
      providerCredentials: { fake: { apiKey } } }, { schema })
    expect(fingerprint("first-secret")).toBe(fingerprint("second-secret"))
    const endpoint = makeRegistry({ fingerprint: { adapterVersion: "fake-1", origin: "http://other.invalid", configurableOrigin: true } })
    expect(fingerprint("first-secret")).not.toBe(fingerprintStructuredTextRequest({ modelId: "fake:fake-1", registry: endpoint.registry }, { schema }))
  })
  it("AC-18: provider-enforced timeout floors are compared as effective inputs", () => {
    const fake = makeRegistry({ minimumRequestTimeoutMs: 60000 })
    const options = { modelId: "fake:fake-1", registry: fake.registry }
    expect(fingerprintStructuredTextRequest(options, { schema, timeoutMs: 1000 })).toBe(fingerprintStructuredTextRequest(options, { schema, timeoutMs: 5000 }))
    expect(fingerprintStructuredTextRequest(options, { schema, timeoutMs: 1000 })).not.toBe(fingerprintStructuredTextRequest(options, { schema, timeoutMs: 90000 }))
  })
  it("leaves only the effective timeout out when asked; the default still binds it", () => {
    const fake = makeRegistry({ minimumRequestTimeoutMs: 60000 })
    const options = { modelId: "fake:fake-1", registry: fake.registry }
    const withoutTimeout = (timeoutMs: number, maxTokens = 100) => fingerprintStructuredTextRequest(options, { schema, timeoutMs, maxTokens }, { timeout: false })
    expect(withoutTimeout(1000)).toBe(withoutTimeout(90000))
    expect(withoutTimeout(1000)).not.toBe(withoutTimeout(1000, 200))
    expect(fingerprintStructuredTextRequest(options, { schema, timeoutMs: 90000 }, {})).toBe(fingerprintStructuredTextRequest(options, { schema, timeoutMs: 90000 }))
    expect(fingerprintStructuredTextRequest(options, { schema, timeoutMs: 1000, maxTokens: 100 })).not.toBe(withoutTimeout(1000))
  })
})

describe("publication-bound cache operations", () => {
  const dirs: string[] = []
  afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
  function setup(options: FakeProviderOptions = {}) {
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-accepted-cache-"))
    dirs.push(cacheDir)
    const fake = makeRegistry(options)
    const accepted = new Map<string, AcceptedLLMCacheEntry>()
    const logs: LlmLogEntry[] = []
    const create = (policy: "ordinary" | "fresh", promptEngine?: PromptEngine) => {
      const session = createAcceptedCacheSession({ policy, cacheDir, accepted: { read: key => accepted.get(key) } })
      const model = createLLMModel({ modelId: "fake:fake-1", registry: fake.registry, cacheDir,
        cacheAccess: session.cache, promptEngine, logLevel: "silent", onLog: entry => logs.push(entry) })
      return { session, model }
    }
    const warm = createLLMModel({ modelId: "fake:fake-1", registry: fake.registry, cacheDir, logLevel: "silent" })
    return { ...fake, cacheDir, accepted, logs, create, warm }
  }

  it("discarding a promoted legacy result prevents a second legacy promotion", async () => {
    const f = setup(), legacy = computeHash({ modelId: "fake:fake-1", messages, schema })
    writeCache(f.cacheDir, legacy, { ok: true })
    const ordinary = f.create("ordinary")
    const hit = await ordinary.model.generateObject({ schema, messages })
    expect(hit.cached).toBe(true)
    expect(f.generate).not.toHaveBeenCalled()
    expect(hit.discardCache).toBeTypeOf("function")
    hit.discardCache!()
    expect(readCache(f.cacheDir, legacy)).toBeNull()
    expect((await f.create("ordinary").model.generateObject({ schema, messages })).cached).toBe(false)
    expect(f.generate).toHaveBeenCalledOnce()
  })

  it("ordinary results without a cache port expose no discard capability", async () => {
    const f = setup()
    expect(await f.warm.generateObject({ schema, messages })).not.toHaveProperty("discardCache")
    expect((await f.warm.generateObject({ schema, messages })).cached).toBe(true)
    expect(f.generate).toHaveBeenCalledOnce()
  })

  it("already aborted cache-port calls do not render prompts or log", async () => {
    const f = setup(), renderPrompt = vi.fn(async () => messages)
    const controller = new AbortController(), reason = new Error("already cancelled")
    controller.abort(reason)
    const session = createAcceptedCacheSession({ policy: "fresh", cacheDir: f.cacheDir, accepted: { read: () => undefined } })
    const promptEngine: PromptEngine = { renderPrompt, renderText: async () => "held", fingerprint: () => "held",
      resolvePrompt: name => ({ requestedName: name, resolvedName: name, modelId: null, filePath: "/held/prompt.liquid" }) }
    const model = createLLMModel({ modelId: "fake:fake-1", registry: f.registry, cacheAccess: session.cache,
      promptEngine, signal: controller.signal, onLog: row => f.logs.push(row), logLevel: "silent" })
    await expect(model.generateObject({ schema, prompt: "initial", log: { taskType: "test", promptName: "initial" } })).rejects.toBe(reason)
    expect(renderPrompt).not.toHaveBeenCalled()
    expect(f.generate).not.toHaveBeenCalled()
    expect(f.logs).toEqual([])
    expect(session.snapshot()).toEqual([])
  })

  it.each(["ordinary", "fresh"] as const)("revoked in-flight %s attempt writes no cache value or accepted candidate", async policy => {
    const f = setup(), reason = new Error("attempt revoked before provider continuation")
    let release!: () => void, entered!: () => void, active = true
    const started = new Promise<void>(resolve => { entered = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    f.generate.mockImplementationOnce(async () => {
      entered(); await gate
      return { object: { ok: true }, usage: { inputTokens: 4, outputTokens: 6 } }
    })
    const session = createAcceptedCacheSession({ policy, cacheDir: f.cacheDir, accepted: { read: key => f.accepted.get(key) } })
    const write = vi.spyOn(session.cache, "write")
    const model = createLLMModel({ modelId: "fake:fake-1", registry: f.registry, cacheDir: f.cacheDir,
      cacheAccess: session.cache, assertActive: () => { if (!active) throw reason }, logLevel: "silent" })
    const pending = model.generateObject({ schema, messages, maxRetries: 3 })
    const refusal = expect(pending).rejects.toBe(reason)
    await started; active = false; release(); await refusal
    expect(f.generate).toHaveBeenCalledOnce()
    expect(write).not.toHaveBeenCalled()
    expect(fs.readdirSync(f.cacheDir)).toEqual([])
    expect(session.snapshot().filter(candidate => candidate.entry.state === "accepted")).toEqual([])
    expect(f.accepted.size).toBe(0)
    session.discard()
    expect((await f.create("ordinary").model.generateObject({ schema, messages })).cached).toBe(false)
    expect((await f.create("ordinary").model.generateObject({ schema, messages })).cached).toBe(true)
    expect(f.generate).toHaveBeenCalledTimes(2)
  })

  it.each(["ordinary", "fresh"] as const)("outer continuation revocation cannot write a %s cache candidate", async policy => {
    const f = setup(), reason = new Error("revoked between provider continuations")
    const session = createAcceptedCacheSession({ policy, cacheDir: f.cacheDir, accepted: { read: key => f.accepted.get(key) } })
    const write = vi.spyOn(session.cache, "write")
    let active = true, checks = 0
    const model = createLLMModel({ modelId: "fake:fake-1", registry: f.registry, cacheDir: f.cacheDir,
      cacheAccess: session.cache, assertActive: () => {
        if (!active) throw reason
        if (++checks === 4) queueMicrotask(() => { active = false })
      }, logLevel: "silent" })
    await expect(model.generateObject({ schema, messages, maxRetries: 3 })).rejects.toBe(reason)
    expect(checks).toBe(4)
    expect(f.generate).toHaveBeenCalledOnce()
    expect(write).not.toHaveBeenCalled()
    expect(fs.readdirSync(f.cacheDir)).toEqual([])
    expect(session.snapshot().filter(candidate => candidate.entry.state === "accepted")).toEqual([])
    expect(f.accepted.size).toBe(0)
    session.discard()
  })

  it("ordinary success completed before attempt revocation remains reusable after session disposal", async () => {
    const f = setup(), session = f.create("ordinary").session
    let active = true
    const model = createLLMModel({ modelId: "fake:fake-1", registry: f.registry, cacheDir: f.cacheDir,
      cacheAccess: session.cache, assertActive: () => { if (!active) throw new Error("revoked") }, logLevel: "silent" })
    expect((await model.generateObject({ schema, messages })).cached).toBe(false)
    active = false; session.discard()
    expect((await f.create("ordinary").model.generateObject({ schema, messages })).cached).toBe(true)
    expect(f.generate).toHaveBeenCalledOnce()
    expect(f.accepted.size).toBe(0)
  })

  it("ordinary cancellation after a valid paid response preserves its immediate cache write", async () => {
    const f = setup(), controller = new AbortController(), ordinary = f.create("ordinary")
    f.generate.mockImplementationOnce(async () => {
      controller.abort(new Error("cancel after response"))
      return { object: { ok: true }, usage: { inputTokens: 4, outputTokens: 6 } }
    })
    await expect(ordinary.model.generateObject({ schema, messages, signal: controller.signal,
      log: { taskType: "render", promptName: "fixture" } })).rejects.toThrow("cancel after response")
    ordinary.session.discard()
    expect(f.logs.at(-1)?.params?.cache).toMatchObject({ disposition: "raw-write", acceptance: "file-cache" })
    expect(f.logs.at(-1)?.messages?.at(-1)).toEqual({ role: "assistant", content: [{ type: "text", text: JSON.stringify({ ok: true }, null, 2) }] })
    expect(f.logs.at(-1)?.usage).toEqual({ inputTokens: 4, outputTokens: 6 })
    expect((await f.create("ordinary").model.generateObject({ schema, messages })).cached).toBe(true)
    expect(f.generate).toHaveBeenCalledTimes(1)
  })

  it("legacy-only promotion survives cancellation with truthful hit/write history", async () => {
    const f = setup(), controller = new AbortController(), ordinary = f.create("ordinary")
    const legacy = computeHash({ modelId: "fake:fake-1", messages, schema })
    writeCache(f.cacheDir, legacy, { ok: true })
    await expect(ordinary.model.generateObject({ schema, messages, signal: controller.signal,
      validate: () => { controller.abort(new Error("cancel promoted hit")); return { valid: true, errors: [] } },
      log: { taskType: "render", promptName: "fixture" } })).rejects.toThrow("cancel promoted hit")
    ordinary.session.discard()
    const cache = f.logs.at(-1)?.params?.cache as { key: string }
    expect(readCache(f.cacheDir, cache.key)).toEqual({ ok: true })
    expect(readCache(f.cacheDir, legacy)).toEqual({ ok: true })
    expect(f.logs.at(-1)).toMatchObject({ cacheHit: true, params: { cache: { disposition: "raw-write", acceptance: "file-cache" } } })
    expect(f.generate).not.toHaveBeenCalled()
  })

  it("cancel during failed validation invalidates the bad entry without starting a retry", async () => {
    const f = setup(), controller = new AbortController(), ordinary = f.create("ordinary")
    await expect(ordinary.model.generateObject({ schema, messages, maxRetries: 1, signal: controller.signal,
      validate: () => { controller.abort(new Error("stop invalid retry")); return { valid: false, errors: ["invalid"] } },
      log: { taskType: "render", promptName: "fixture" } })).rejects.toThrow("stop invalid retry")
    expect(f.generate).toHaveBeenCalledTimes(1)
    expect(f.logs).toHaveLength(1)
    expect(f.logs[0].validationErrors).toEqual(["invalid"])
    expect(f.logs[0].params).toMatchObject({ publication: "cancelled", cache: { disposition: "raw-invalidation", acceptance: "not-cached" } })
    expect(fs.readdirSync(f.cacheDir)).toEqual([])
  })

  it.each(["reject", "grant"])("cancellation at limiter %s prevents provider admission", async outcome => {
    const f = setup(), controller = new AbortController(), session = f.create("ordinary").session
    const acquire = vi.fn(async (signal?: AbortSignal) => {
      expect(signal).toBe(controller.signal)
      controller.abort(new Error("stop queued request"))
      if (outcome === "reject") throw controller.signal.reason
    })
    const model = createLLMModel({ modelId: "fake:fake-1", registry: f.registry, cacheAccess: session.cache,
      rateLimiter: { acquire }, logLevel: "silent" })
    await expect(model.generateObject({ schema, messages, signal: controller.signal })).rejects.toThrow("stop queued request")
    expect(f.generate).not.toHaveBeenCalled()
    expect(acquire).toHaveBeenCalledOnce()
  })

  it("a prior invalid cache hit does not leak into a cancelled retry's cacheHit flag", async () => {
    const f = setup(), controller = new AbortController()
    await f.warm.generateObject({ schema, messages })
    const session = f.create("ordinary").session
    const model = createLLMModel({ modelId: "fake:fake-1", registry: f.registry, cacheAccess: session.cache, logLevel: "silent",
      onLog: entry => f.logs.push(entry), rateLimiter: { acquire: async () => {
        controller.abort(new Error("cancel retry queue")); throw controller.signal.reason
      } } })
    await expect(model.generateObject({ schema, messages, signal: controller.signal, maxRetries: 1,
      validate: () => ({ valid: false, errors: ["invalid cached response"] }),
      log: { taskType: "render", promptName: "fixture" } })).rejects.toThrow("cancel retry queue")
    expect(f.logs.map(entry => entry.cacheHit)).toEqual([true, false])
    expect(f.logs.at(-1)?.params?.publication).toBe("cancelled")
    expect(f.generate).toHaveBeenCalledTimes(1)
  })

  it("backoff cancellation is an inspectable skipped event with no extra calls or cost", async () => {
    const f = setup(), controller = new AbortController(), ordinary = f.create("ordinary")
    f.generate.mockImplementationOnce(async () => {
      setTimeout(() => controller.abort(new Error("stop backoff")), 10)
      throw new Error("transient transport failure")
    })
    await expect(ordinary.model.generateObject({ schema, messages, signal: controller.signal, maxRetries: 1,
      log: { taskType: "render", promptName: "fixture" } })).rejects.toThrow("stop backoff")
    expect(f.generate).toHaveBeenCalledTimes(1)
    expect(f.logs).toHaveLength(2)
    expect(f.logs.filter(entry => !entry.skippedReason)).toHaveLength(1)
    expect(f.logs[0]).toMatchObject({ success: false, validationErrors: [expect.stringContaining("transient transport failure")] })
    expect(f.logs[0].skippedReason).toBeUndefined()
    expect(f.logs.at(-1)).toMatchObject({ skippedReason: "cancelled-before-retry", errorCount: 0, usage: { inputTokens: 0, outputTokens: 0 },
      params: { publication: "cancelled", providerCall: false } })
  })

  it("ordinary cancellation during prompt preparation preserves prior exact and legacy hits", async () => {
    const f = setup(), controller = new AbortController()
    await f.warm.generateObject({ schema, messages })
    const exact = fs.readdirSync(f.cacheDir)[0].replace(/\.json$/, "")
    const legacy = computeHash({ modelId: "fake:fake-1", messages, schema })
    writeCache(f.cacheDir, legacy, { ok: true })
    const engine: PromptEngine = {
      fingerprint: () => "fixture", renderText: async () => "",
      resolvePrompt: requestedName => ({ requestedName, resolvedName: requestedName, modelId: null, filePath: "fixture" }),
      renderPrompt: async () => { controller.abort(new Error("cancel during prompt")); return messages },
    }
    const ordinary = f.create("ordinary", engine)
    await expect(ordinary.model.generateObject({ schema, prompt: "fixture", signal: controller.signal,
      log: { taskType: "render", promptName: "fixture" } })).rejects.toThrow("cancel during prompt")
    ordinary.session.discard()
    expect(readCache(f.cacheDir, exact)).toEqual({ ok: true })
    expect(readCache(f.cacheDir, legacy)).toEqual({ ok: true })
    expect(f.logs.at(-1)?.params?.cache).toMatchObject({ disposition: "raw-hit", acceptance: "file-cache" })
    expect((await f.create("ordinary").model.generateObject({ schema, messages })).cached).toBe(true)
    expect(f.generate).toHaveBeenCalledTimes(1)
  })

  it("a governed v2 miss blocks unprobed legacy variants with the same effective request", async () => {
    const f = setup({ temperature: false }), fresh = f.create("fresh")
    f.generate.mockResolvedValueOnce({ object: { ok: false }, usage: { inputTokens: 1, outputTokens: 1 } })
    await fresh.model.generateObject({ schema, messages, temperature: 0, maxRetries: 1,
      validate: value => ({ valid: (value as { ok: boolean }).ok, errors: ["need ok"] }),
      log: { taskType: "render", promptName: "fixture" } })
    for (const { key, entry } of fresh.session.snapshot()) f.accepted.set(key, entry)
    const original = (f.logs[0].params!.cache as { key: string }).key
    expect(f.accepted.get(original)?.state).toBe("superseded")
    const legacy = computeHash({ modelId: "fake:fake-1", messages, schema, temperature: 1 })
    expect(f.accepted.has(legacy)).toBe(false)
    writeCache(f.cacheDir, legacy, { ok: true, obsolete: true })
    const ordinary = f.create("ordinary")
    f.generate.mockResolvedValueOnce({ object: { ok: true, latest: true }, usage: { inputTokens: 1, outputTokens: 1 } })
    const result = await ordinary.model.generateObject({ schema, messages, temperature: 1 })
    expect(result).toMatchObject({ cached: false, object: { ok: true, latest: true } })
    expect(f.generate).toHaveBeenCalledTimes(3)
    expect(ordinary.session.snapshot()).toEqual([expect.objectContaining({ key: original, entry: expect.objectContaining({ state: "accepted", value: { ok: true, latest: true } }) })])
  })

  it("overlay hits retain their durable disposition even if the new page is discarded", async () => {
    const f = setup(), fresh = f.create("fresh")
    await fresh.model.generateObject({ schema, messages })
    for (const { key, entry } of fresh.session.snapshot()) f.accepted.set(key, entry)
    const ordinary = f.create("ordinary")
    await ordinary.model.generateObject({ schema, messages, log: { taskType: "render", promptName: "fixture" } })
    ordinary.session.discard()
    expect(f.logs.at(-1)?.params?.cache).toMatchObject({ disposition: "overlay-hit", acceptance: "accepted-overlay" })
  })

  it.each(["failure", "cancel"])("ordinary partial successes survive later %s without overlay rows", async failure => {
    const f = setup(), first = f.create("ordinary")
    const log = { taskType: "render", promptName: "fixture" }
    await first.model.generateObject({ schema, messages, log })
    const controller = new AbortController()
    f.generate.mockImplementationOnce(async () => {
      if (failure === "cancel") controller.abort(new Error("later call cancelled"))
      throw new Error("later call failed")
    })
    await expect(first.model.generateObject({ schema, messages: [{ role: "user", content: "later" }],
      signal: controller.signal, maxRetries: 0, log })).rejects.toThrow()
    first.session.discard()
    expect(first.session.snapshot()).toEqual([])
    expect(f.accepted.size).toBe(0)
    expect(f.logs[0].params?.cache).toMatchObject({ policy: "ordinary", acceptance: "file-cache" })
    const retry = f.create("ordinary")
    expect((await retry.model.generateObject({ schema, messages })).cached).toBe(true)
    expect(f.generate).toHaveBeenCalledTimes(2)
    expect(retry.session.snapshot()).toEqual([])
    fs.rmSync(f.cacheDir, { recursive: true })
    const cleared = f.create("ordinary")
    expect((await cleared.model.generateObject({ schema, messages })).cached).toBe(false)
    expect(f.generate).toHaveBeenCalledTimes(3)
    expect(cleared.session.snapshot()).toEqual([])
  })

  it("ordinary validation retries remove invalid raw entries and keep only the exact successful retry", async () => {
    const f = setup(), ordinary = f.create("ordinary")
    f.generate.mockResolvedValueOnce({ object: { ok: false }, usage: { inputTokens: 1, outputTokens: 1 } })
    await ordinary.model.generateObject({ schema, messages, maxRetries: 1,
      validate: value => ({ valid: (value as { ok: boolean }).ok, errors: ["need ok"] }),
      log: { taskType: "render", promptName: "fixture" } })
    const [first, second] = f.logs.map(log => log.params!.cache as { key: string })
    expect(readCache(f.cacheDir, first.key)).toBeNull()
    expect(readCache(f.cacheDir, second.key)).toEqual({ ok: true })
    expect(first.key).not.toBe(second.key)
    expect(f.logs[0].params?.cache).toMatchObject({ disposition: "raw-invalidation" })
    expect(f.logs[1].params?.cache).toMatchObject({ disposition: "raw-write" })
    expect(ordinary.session.snapshot()).toEqual([])
  })

  it("ordinary governed keys stay staged while unrelated exact keys retain immediate caching", async () => {
    const f = setup()
    const fresh = f.create("fresh")
    await fresh.model.generateObject({ schema, messages })
    for (const { key, entry } of fresh.session.snapshot()) f.accepted.set(key, entry)
    const ordinary = f.create("ordinary")
    f.generate.mockResolvedValueOnce({ object: { ok: false }, usage: { inputTokens: 1, outputTokens: 1 } })
    const request = { schema, messages, validate: (value: unknown) => ({ valid: !(value as { ok: boolean }).ok, errors: ["need false"] }), maxRetries: 1 }
    const result = await ordinary.model.generateObject({ ...request, log: { taskType: "render", promptName: "fixture" } })
    expect(result.cached).toBe(false)
    // Original key remains accepted until the page commits its invalidation;
    // the newly successful retry key was never governed by a fresh action.
    const [original, retry] = f.logs.map(log => log.params!.cache as { key: string; acceptance: string })
    expect(original.acceptance).toBe("pending-publication")
    expect(retry.acceptance).toBe("file-cache")
    expect(f.accepted.get(original.key)).toMatchObject({ state: "accepted", value: { ok: true } })
    expect(readCache(f.cacheDir, retry.key)).toEqual({ ok: false })
    const entries = ordinary.session.snapshot()
    expect(entries.every(entry => f.accepted.has(entry.key))).toBe(true)
    expect(entries.some(entry => entry.key === original.key && entry.entry.state === "superseded")).toBe(true)
    expect(entries.some(entry => entry.key === retry.key)).toBe(false)
  })

  it("AC-23: fresh bypasses exact and legacy hits; writes become visible only on acceptance", async () => {
    const f = setup()
    await f.warm.generateObject({ schema, messages })
    const originalKey = fs.readdirSync(f.cacheDir)[0].replace(/\.json$/, "")
    const legacy = computeHash({ modelId: "fake:fake-1", messages, schema })
    writeCache(f.cacheDir, legacy, { ok: true })
    for (let trial = 0; trial < 2; trial++) {
      f.generate.mockResolvedValueOnce({ object: { ok: false, trial }, usage: { inputTokens: 1, outputTokens: 2 } })
      const { model, session } = f.create("fresh")
      const result = await model.generateObject({ schema, messages })
      expect(result.cached).toBe(false)
      expect(result.object).toEqual({ ok: false, trial })
      // Transport success cannot overwrite a shared key before page acceptance.
      expect(readCache(f.cacheDir, originalKey)).toEqual({ ok: true })
      for (const { key, entry } of session.snapshot()) f.accepted.set(key, entry)
      const ordinary = f.create("ordinary")
      expect((await ordinary.model.generateObject({ schema, messages })).object).toEqual({ ok: false, trial })
      expect(f.accepted.get(legacy)?.state).toBe("superseded")
      ordinary.session.discard()
    }
    expect(f.generate).toHaveBeenCalledTimes(3) // warm + two deliberate fresh trials
  })

  it("AC-23: retry responses retain their exact request keys and truthful attempt messages", async () => {
    const f = setup()
    await f.warm.generateObject({ schema, messages })
    const originalKey = fs.readdirSync(f.cacheDir)[0].replace(/\.json$/, "")
    f.generate.mockResolvedValueOnce({ object: { ok: false }, usage: { inputTokens: 2, outputTokens: 3 } })
    f.generate.mockResolvedValueOnce({ object: { ok: true, revised: true }, usage: { inputTokens: 5, outputTokens: 7 } })
    const { model, session } = f.create("fresh")
    const result = await model.generateObject({ schema, messages, maxRetries: 1,
      validate: value => ({ valid: (value as { ok: boolean }).ok, errors: ["need ok"] }),
      log: { taskType: "render", promptName: "fixture", pageId: "p1" } })
    expect(result.usage).toEqual({ inputTokens: 7, outputTokens: 10 })
    const entries = session.snapshot()
    expect(entries.find(x => x.key === originalKey)?.entry.state).toBe("superseded")
    const success = entries.filter(x => x.entry.state === "accepted")
    expect(success).toHaveLength(1)
    const retry = f.requests[2]
    const retryKey = computeCacheKeyV2({ providerId: "fake", modelId: "fake-1", fingerprint: { adapterVersion: "fake-1" },
      operation: "structured-text", system: retry.system, messages: retry.messages, schema, structuredOutputStrategy: retry.strategy })
    expect(success[0].key).toBe(retryKey)
    expect(retryKey).not.toBe(originalKey)
    expect((f.logs[0].params?.cache as { key: string }).key).toBe(originalKey)
    expect(f.logs[0].messages).toHaveLength(2) // actual first user + invalid response, not invented retry request
    expect((f.logs[1].params?.cache as { previousKey: string }).previousKey).toBe(originalKey)
    expect(readCache(f.cacheDir, originalKey)).toEqual({ ok: true })
  })

  it("AC-24: rejected publication can discard successful calls without changing accepted cache", async () => {
    const f = setup()
    await f.warm.generateObject({ schema, messages })
    const key = fs.readdirSync(f.cacheDir)[0].replace(/\.json$/, "")
    const { model, session } = f.create("fresh")
    f.generate.mockResolvedValueOnce({ object: { ok: false }, usage: { inputTokens: 1, outputTokens: 2 } })
    await model.generateObject({ schema, messages })
    session.discard() // owning output failed validation/consent or its transaction rolled back
    expect(f.accepted.size).toBe(0)
    expect(readCache(f.cacheDir, key)).toEqual({ ok: true })
    const ordinary = f.create("ordinary")
    expect((await ordinary.model.generateObject({ schema, messages })).cached).toBe(true)
    expect(f.generate).toHaveBeenCalledTimes(2)
    expect(session.snapshot()).toEqual([])
  })

  it("AC-24: failed validation preserves prior entries and never publishes candidates", async () => {
    const f = setup()
    await f.warm.generateObject({ schema, messages })
    const before = fs.readdirSync(f.cacheDir).map(name => [name, fs.readFileSync(path.join(f.cacheDir, name), "utf8")])
    const { model, session } = f.create("fresh")
    await expect(model.generateObject({ schema, messages, validate: () => ({ valid: false, errors: ["invalid"] }) })).rejects.toThrow("Failed after")
    session.discard()
    expect(fs.readdirSync(f.cacheDir).map(name => [name, fs.readFileSync(path.join(f.cacheDir, name), "utf8")])).toEqual(before)
    expect(f.accepted.size).toBe(0)
  })

  it("AC-22i: AC-24: cancellation after transport retains old cache and records spent usage", async () => {
    const f = setup()
    await f.warm.generateObject({ schema, messages })
    const controller = new AbortController()
    f.generate.mockImplementationOnce(async () => {
      controller.abort(new Error("cancelled by owner"))
      return { object: { ok: false }, usage: { inputTokens: 4, outputTokens: 6 } }
    })
    const { model, session } = f.create("fresh")
    await expect(model.generateObject({ schema, messages, signal: controller.signal,
      log: { taskType: "render", promptName: "fixture" } })).rejects.toThrow("cancelled by owner")
    session.discard()
    expect(f.logs.at(-1)?.usage).toEqual({ inputTokens: 4, outputTokens: 6 })
    expect(f.logs.at(-1)?.params?.publication).toBe("cancelled")
    expect((await f.create("ordinary").model.generateObject({ schema, messages })).object).toEqual({ ok: true })
    expect(f.generate).toHaveBeenCalledTimes(2)
  })

  it("AC-25: downstream structural rejection excludes only its candidate before accepted fallback", async () => {
    const f = setup()
    const { model, session } = f.create("fresh")
    const valid = await model.generateObject({ schema, messages })
    const review = await model.generateObject({ schema, messages: [{ role: "user", content: "review" }] })
    review.discardCache?.()
    const entries = session.snapshot()
    expect(entries.filter(x => x.entry.state === "accepted")).toHaveLength(1)
    expect(valid.object).toEqual({ ok: true })
    expect(() => valid.discardCache?.()).toThrow("closed")
  })

  it("AC-25: governed-scope discard in a fresh session supersedes the candidate like the default", async () => {
    const f = setup()
    const { model, session } = f.create("fresh")
    const review = await model.generateObject({ schema, messages })
    review.discardCache!("governed")
    // The request key and each consulted legacy key: none stays an accepted candidate.
    const states = session.snapshot().map(write => write.entry.state)
    expect(states.length).toBeGreaterThan(0)
    expect(states.every(state => state === "superseded")).toBe(true)
    expect(f.accepted.size).toBe(0)
  })

  it("AC-24a: governed-scope discard keeps ungoverned ordinary raw entries, including a promoted legacy variant", async () => {
    const f = setup(), legacy = computeHash({ modelId: "fake:fake-1", messages, schema })
    writeCache(f.cacheDir, legacy, { ok: true })
    const hit = await f.create("ordinary").model.generateObject({ schema, messages })
    expect(hit.cached).toBe(true)
    const files = fs.readdirSync(f.cacheDir).sort()
    expect(files.length).toBe(2) // legacy + promoted current key
    hit.discardCache!("governed")
    expect(fs.readdirSync(f.cacheDir).sort()).toEqual(files)
    expect(readCache(f.cacheDir, legacy)).toEqual({ ok: true })
    expect((await f.create("ordinary").model.generateObject({ schema, messages })).cached).toBe(true)
    expect(f.generate).not.toHaveBeenCalled()
  })

  it("AC-23: governed-scope discard in an ordinary session supersedes only overlay-governed keys", async () => {
    const f = setup()
    const first = await f.create("ordinary").model.generateObject({ schema, messages })
    expect(first.cached).toBe(false)
    const [file] = fs.readdirSync(f.cacheDir)
    const key = file.replace(/\.json$/, "")
    f.accepted.set(key, { version: 1, operationId: "earlier", state: "superseded" })
    const { model, session } = f.create("ordinary")
    const again = await model.generateObject({ schema, messages })
    expect(again.cached).toBe(false)
    again.discardCache!("governed")
    expect(session.snapshot()).toEqual([{ key, expected: expect.any(String), entry: expect.objectContaining({ state: "superseded" }) }])
    expect(fs.readdirSync(f.cacheDir)).toEqual([file])
    expect(f.accepted.get(key)).toEqual({ version: 1, operationId: "earlier", state: "superseded" })
  })

  it("governed discard uses the original call's cache port after constructor options change", async () => {
    const f = setup()
    const original = f.create("ordinary")
    const options = { modelId: "fake:fake-1", registry: f.registry, cacheDir: f.cacheDir,
      cacheAccess: original.session.cache, logLevel: "silent" as const }
    const model = createLLMModel(options)
    const result = await model.generateObject({ schema, messages })
    const files = fs.readdirSync(f.cacheDir)
    expect(files).toHaveLength(1)
    options.cacheAccess = f.create("fresh").session.cache
    result.discardCache!("governed")
    expect(fs.readdirSync(f.cacheDir)).toEqual(files)
    expect((await f.create("ordinary").model.generateObject({ schema, messages })).cached).toBe(true)
    expect(f.generate).toHaveBeenCalledOnce()
  })

  it("AC-23: malformed durable records fail closed instead of reviving an old exact file", () => {
    const f = setup()
    const key = "a".repeat(64)
    writeCache(f.cacheDir, key, { old: true })
    const session = createAcceptedCacheSession({ policy: "ordinary", cacheDir: f.cacheDir,
      accepted: { read: () => ({ version: 1, operationId: "bad", state: "accepted" }) } })
    expect(session.cache.read(key)).toBeNull()
    expect(() => session.cache.read("../outside")).toThrow("Invalid LLM cache key")
  })
})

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
