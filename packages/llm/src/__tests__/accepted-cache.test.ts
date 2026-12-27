import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it } from "vitest"
import { AcceptedLLMCacheEntry, AcceptedLLMCacheWrite } from "@adt/types"
import { acceptedCacheSignature, createAcceptedCacheSession, reconcileImportedAcceptedCache } from "../accepted-cache.js"
import { readCache, writeCache } from "../cache.js"

const key = "a".repeat(64)
const operationId = "00000000-0000-4000-8000-000000000001"
const entry = (value: unknown) => ({ version: 1 as const, operationId, state: "accepted" as const, value })
let cacheDir: string
let durable: Map<string, unknown>
beforeEach(() => { cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "accepted-session-")); durable = new Map() })
afterEach(() => fs.rmSync(cacheDir, { recursive: true, force: true }))
const session = (policy: "ordinary" | "fresh" = "ordinary") => createAcceptedCacheSession({ policy, cacheDir, accepted: { read: id => durable.get(id) } })

it("owns constructor policy, directory and reader binding despite caller option mutation", () => {
  const original = entry({ original: true })
  const reader = { value: original, read() { return this.value } }
  const options = { policy: "fresh" as "ordinary" | "fresh", cacheDir, accepted: reader }
  const run = createAcceptedCacheSession(options)
  options.policy = "ordinary"
  options.cacheDir = path.join(cacheDir, "changed")
  options.accepted = { value: entry({ replacement: true }), read() { throw new Error("Replacement reader called") } }
  reader.read = () => { throw new Error("Mutated reader called") }
  expect(run.cache.policy).toBe("fresh")
  expect(run.cache.read(key)).toBeNull()
  run.cache.write(key, { fresh: true })
  expect(run.snapshot()[0]).toMatchObject({ expected: acceptedCacheSignature(original), entry: { state: "accepted", value: { fresh: true } } })
  expect(fs.readdirSync(cacheDir)).toEqual([])

  const ordinaryOptions = { policy: "ordinary" as const, cacheDir, accepted: { read: () => undefined } }
  const ordinary = createAcceptedCacheSession(ordinaryOptions)
  ordinaryOptions.cacheDir = path.join(cacheDir, "changed")
  ordinary.cache.write(key, { ordinary: true })
  expect(readCache(cacheDir, key)).toEqual({ ordinary: true })
  expect(fs.existsSync(ordinaryOptions.cacheDir)).toBe(false)
})

it("ordinary ungoverned responses remain file-cached when the owning attempt is discarded", () => {
  const run = session()
  expect(run.cache.read(key)).toBeNull()
  run.cache.write(key, { answer: 1 })
  expect(run.cache.disposition(key)).toBe("raw-write")
  expect(run.snapshot()).toEqual([])
  run.discard()
  expect(readCache(cacheDir, key)).toEqual({ answer: 1 })
})

it("fresh candidates bypass old files and stay private until the owner publishes their snapshot", () => {
  writeCache(cacheDir, key, { old: true })
  const run = session("fresh")
  expect(run.cache.read(key)).toBeNull()
  run.cache.write(key, { fresh: true })
  expect(readCache(cacheDir, key)).toEqual({ old: true })
  const writes = run.snapshot().map(value => AcceptedLLMCacheWrite.parse(value))
  expect(writes).toEqual([{ key, expected: null, entry: { version: 1, operationId: run.cache.operationId, state: "accepted", value: { fresh: true } } }])
  expect(() => run.cache.write(key, {})).toThrow("closed")
  durable.set(key, writes[0].entry)
  expect(session().cache.read(key)).toEqual({ fresh: true })
})

it.each([null, { malformed: true }, { version: 1, operationId, state: "superseded" }])("authoritative %j masks an old file", record => {
  writeCache(cacheDir, key, { stale: true }); durable.set(key, record)
  const run = session()
  expect(run.cache.requiresAcceptance(key)).toBe(true)
  expect(run.cache.read(key)).toBeNull()
  expect(run.cache.disposition(key)).toBe("overlay-miss")
})

it("records the first observed absence when another operation starts governing a key during transport", () => {
  const run = session()
  expect(run.cache.read(key)).toBeNull()
  durable.set(key, entry({ other: true }))
  run.cache.write(key, { ours: true })
  expect(run.snapshot()[0]).toMatchObject({ key, expected: null, entry: { state: "accepted", value: { ours: true } } })
  expect(readCache(cacheDir, key)).toBeNull()
  expect(durable.get(key)).toEqual(entry({ other: true }))
})

it("holds candidate values and repeat snapshots independently without writing the durable reader", () => {
  durable.set(key, entry({ answer: 1 }))
  const run = session(); const read = run.cache.read<{ answer: number }>(key)!
  read.answer = 9
  expect(run.cache.read(key)).toEqual({ answer: 1 })
  run.cache.invalidate(key)
  const first = run.snapshot()
  expect(first[0].expected).toBe(acceptedCacheSignature(entry({ answer: 1 })))
  first[0].entry.operationId = "changed"
  expect(run.snapshot()[0].entry.operationId).toBe(run.cache.operationId)
  run.discard()
  expect(() => run.cache.read(key)).toThrow("closed")
  expect(durable.get(key)).toEqual(entry({ answer: 1 }))
})

it("reconciles equal imported values but masks conflicting or corrupt imported authority", () => {
  expect(reconcileImportedAcceptedCache(undefined, entry(1), operationId)).toEqual(entry(1))
  expect(reconcileImportedAcceptedCache(entry(1), entry(1), operationId)).toEqual(entry(1))
  for (const incoming of [entry(2), null, { broken: true }]) {
    expect(reconcileImportedAcceptedCache(entry(1), incoming, operationId)).toEqual({ version: 1, operationId, state: "superseded" })
  }
})

it("rejects invalid durable writes and invalid cache keys before touching files", () => {
  expect(AcceptedLLMCacheEntry.safeParse(entry(undefined)).success).toBe(false)
  expect(AcceptedLLMCacheWrite.safeParse({ key: "../escape", expected: null, entry: entry(1) }).success).toBe(false)
  const run = session()
  expect(() => run.cache.read("../escape")).toThrow("Invalid LLM cache key")
  expect(fs.readdirSync(cacheDir)).toEqual([])
})


it("fresh v2 writes retain legacy supersession and truthful pending disposition", () => {
  const legacy = "b".repeat(64)
  writeCache(cacheDir, key, { old: "v2" })
  writeCache(cacheDir, legacy, { old: "legacy" })
  const run = session("fresh")
  expect(run.cache.read(key)).toBeNull()
  expect(run.cache.read(legacy)).toBeNull()
  expect(run.cache.disposition(key)).toBe("staged-invalidation")
  run.cache.write(key, { fresh: true })
  expect(run.cache.read(key)).toBeNull() // Fresh never consumes its pending result.
  expect(run.cache.disposition(key)).toBe("staged-write")
  const writes = run.snapshot().map(value => AcceptedLLMCacheWrite.parse(value))
  expect(writes).toEqual([
    { key, expected: null, entry: { version: 1, operationId: run.cache.operationId, state: "accepted", value: { fresh: true } } },
    { key: legacy, expected: null, entry: { version: 1, operationId: run.cache.operationId, state: "superseded" } },
  ])
  expect(readCache(cacheDir, key)).toEqual({ old: "v2" })
  expect(readCache(cacheDir, legacy)).toEqual({ old: "legacy" })
})

it("valid imports cannot revive malformed existing authority", () => {
  const incoming = AcceptedLLMCacheEntry.parse(entry({ valid: true }))
  expect(reconcileImportedAcceptedCache(undefined, incoming, operationId)).toEqual(incoming)
  expect(reconcileImportedAcceptedCache({ malformed: true }, incoming, operationId))
    .toEqual({ version: 1, operationId, state: "superseded" })
})

it("discard clears both accepted and invalidated pending candidates", () => {
  const legacy = "b".repeat(64)
  const run = session("fresh")
  run.cache.read(key)
  run.cache.read(legacy)
  run.cache.write(key, { fresh: true })
  expect(run.snapshot().map(write => write.entry.state)).toEqual(["accepted", "superseded"])
  run.discard()
  expect(run.snapshot()).toEqual([])
  expect(durable.size).toBe(0)
  expect(fs.readdirSync(cacheDir)).toEqual([])
})
