import { expect, it, vi } from "vitest"
import type { GenerateObjectOptions, LLMModel } from "@adt/llm"
import type { OutputRunScope } from "@adt/types"
import { translateCatalog } from "../catalog-translation.js"

const config = { sourceLanguage: "en", modelId: "fixture", promptName: "translation", maxRetries: 0, batchSize: 2 }
const entries = Array.from({ length: 6 }, (_, i) => ({ id: `t${i}`, text: `Text ${i}` }))
function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}
function result<T>(request: GenerateObjectOptions) {
  const texts = request.context!.texts as Array<{ text: string }>
  return { object: { translations: texts.map(entry => `French ${entry.text}`) } as T, usage: { inputTokens: 1, outputTokens: 1 } }
}

it("#1201: bounds in-flight batches, reports intermediate progress and merges in source order", async () => {
  const gates = entries.map(() => deferred())
  let active = 0, peak = 0
  const requests: string[][] = []
  const llmModel: LLMModel = {
    renderPrompt: vi.fn(),
    async generateObject<T>(request: GenerateObjectOptions) {
      const texts = (request.context!.texts as Array<{ text: string }>).map(entry => entry.text)
      requests.push(texts)
      peak = Math.max(peak, ++active)
      await gates[Number(texts[0].split(" ")[1])].promise
      active--
      return { object: { translations: texts.map(text => `French ${text}`) } as T, usage: { inputTokens: 1, outputTokens: 1 } }
    },
  }
  const progress = vi.fn()
  const options = { entries, language: "fr", config, llmModel, concurrency: 2, onProgress: progress }
  const running = translateCatalog(options)
  try {
    expect(requests).toHaveLength(2)
    expect(progress.mock.calls).toEqual([[0, 3]])
    gates[2].resolve() // The second batch finishes first.
    await vi.waitFor(() => expect(requests).toHaveLength(3))
    expect(progress.mock.calls).toEqual([[0, 3], [1, 3]])
    expect(peak).toBe(2)
    expect(active).toBe(2)
  } finally {
    gates.forEach(gate => gate.resolve())
    await running
  }
  expect((await running).entries.map(entry => entry.id)).toEqual(entries.map(entry => entry.id))
  expect(progress.mock.calls).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]])
})

it.each(["cancel", "failure"])("#1201: %s stops queued windows and drains active work without returning partial output", async reason => {
  const gates = [deferred(), deferred()]
  const abort = new AbortController()
  let calls = 0
  const llmModel: LLMModel = { renderPrompt: vi.fn(), async generateObject<T>(request: GenerateObjectOptions) {
    await gates[calls++].promise
    return result<T>(request)
  } }
  const previous = { entries: [{ id: "protected", text: "Correction", source: "manual" as const }], generatedAt: "old" }
  const snapshot = structuredClone(previous)
  const progress = vi.fn()
  let settled = false
  const running = translateCatalog({ entries: [...entries, { id: "protected", text: "Source" }], previous,
    language: "fr", config, llmModel, concurrency: 2, signal: abort.signal, onProgress: progress,
  }).then(() => { settled = true; return "unexpected success" }, error => { settled = true; return error.message })
  expect(calls).toBe(2)
  if (reason === "cancel") abort.abort(new Error("cancelled"))
  gates[0].reject(new Error(reason === "cancel" ? "cancelled" : "failed"))
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(settled).toBe(false)
  expect(calls).toBe(2)
  gates[1].resolve()
  expect(await running).toBe(reason === "cancel" ? "cancelled" : "failed")
  expect(calls).toBe(2)
  expect(previous).toEqual(snapshot)
  expect(progress.mock.calls).toEqual(reason === "cancel" ? [[0, 3]] : [[0, 3], [1, 3]])
})

it("#1201: empty and protected-only windows require zero batches, while retirement keeps the prior value intact", async () => {
  const generateObject = vi.fn()
  const previous = { entries: entries.map((entry, index) => ({ ...entry, ...(index % 2 ? { source: "manual" as const } : {}) })), generatedAt: "old" }
  const progress = vi.fn()
  const options = { entries, previous, config, language: "fr", llmModel: { generateObject, renderPrompt: vi.fn() }, concurrency: 3, onProgress: progress }
  expect(await translateCatalog(options)).toBe(previous)
  expect(progress.mock.calls).toEqual([[0, 0]])
  progress.mockClear()
  expect((await translateCatalog({ ...options, entries: [] })).entries).toEqual([])
  expect(previous.entries).toHaveLength(6)
  expect(progress.mock.calls).toEqual([[0, 0]])
  expect(generateObject).not.toHaveBeenCalled()
})

it("#1201: count-mismatch splits remain inside the concurrency bound and complete one original window", async () => {
  let active = 0, peak = 0, requests = 0
  const llmModel: LLMModel = { renderPrompt: vi.fn(), async generateObject<T>(request: GenerateObjectOptions) {
    requests++
    peak = Math.max(peak, ++active)
    await new Promise(resolve => setTimeout(resolve, 0))
    active--
    if ((request.context!.texts as unknown[]).length > 1) throw new Error("Expected 2 translations but got 1")
    return result<T>(request)
  } }
  const progress = vi.fn()
  const output = await translateCatalog({ entries, config, language: "fr", llmModel, concurrency: 2, onProgress: progress })
  expect(peak).toBe(2)
  expect(requests).toBe(9) // Three original requests, six sequential split requests.
  expect(progress.mock.calls).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]])
  expect(output.entries.map(entry => entry.id)).toEqual(entries.map(entry => entry.id))
})

it("#1201: live skips remove queued windows from the total and discard in-flight results", async () => {
  const gate = deferred()
  const scope: OutputRunScope = {}
  let requests = 0
  const llmModel: LLMModel = { renderPrompt: vi.fn(), async generateObject<T>(request: GenerateObjectOptions) {
    requests++
    await gate.promise
    return result<T>(request)
  } }
  const progress = vi.fn()
  const running = translateCatalog({ entries, config, language: "fr", llmModel, concurrency: 1, onProgress: progress, scope })
  scope.skip = entries.slice(0, 4).map(entry => ({ kind: "translation", id: entry.id, language: "fr" }))
  gate.resolve()
  const output = await running
  expect(requests).toBe(2)
  expect(progress.mock.calls).toEqual([[0, 3], [1, 3], [1, 2], [2, 2]])
  expect(output.entries.map(entry => entry.id)).toEqual(["t4", "t5"])
})

it("#1201: cancellation during count-mismatch recovery cannot launch split requests", async () => {
  const abort = new AbortController()
  const generateObject = vi.fn(async () => {
    abort.abort(new Error("cancelled"))
    throw new Error("Expected 2 translations but got 1")
  })
  const progress = vi.fn()
  await expect(translateCatalog({ entries, config, language: "fr", llmModel: { generateObject, renderPrompt: vi.fn() }, concurrency: 2, signal: abort.signal, onProgress: progress })).rejects.toThrow("cancelled")
  expect(generateObject).toHaveBeenCalledTimes(1)
  expect(progress.mock.calls).toEqual([[0, 3]])
})
