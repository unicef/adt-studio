import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { acceptedCacheSignature, createAcceptedCacheSession, writeCache } from "@adt/llm"
import { StoryboardGenerationEvidence, AcceptedLLMCacheWrite, WebRenderingOutput } from "@adt/types"
import { ACCEPTED_LLM_CACHE_NODE, STORYBOARD_GENERATION_EVIDENCE_NODE, readAcceptedLLMCache, readStoryboardGenerationEvidence, writeStoryboardGenerationAcceptance } from "../storyboard-generation-state.js"

let root: string, storage: ReturnType<typeof createBookStorage>, cacheDir: string
const key = "a".repeat(64)
const evidence = (renderingVersion: number): StoryboardGenerationEvidence => StoryboardGenerationEvidence.parse({ version: 1, pageId: "p1", renderingVersion, freshSections: [], page: { recipe: "b".repeat(64), output: "c".repeat(64) } })
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-accepted-"))
  storage = createBookStorage("book", root); cacheDir = path.join(root, "book", ".cache")
  storage.putNodeData("web-rendering", "p1", WebRenderingOutput.parse({ sections: [] }))
  writeCache(cacheDir, key, { previous: true })
})
afterEach(() => { storage.close(); fs.rmSync(root, { recursive: true, force: true }) })
const session = (policy: "ordinary" | "fresh") => createAcceptedCacheSession({ policy, cacheDir, accepted: { read: key => readAcceptedLLMCache(storage, key) } })

it("AC-24a: ordinary successful calls survive a rolled-back page without creating cache history", () => {
  const ordinary = session("ordinary")
  ordinary.cache.write(key, { ordinary: true })
  const writes = ordinary.snapshot()
  expect(writes).toEqual([])
  expect(() => storage.transaction(() => {
    storage.putNodeData("web-rendering", "p1", { sections: [], unaccepted: true })
    writeStoryboardGenerationAcceptance(storage, evidence(2), writes, null)
    throw new Error("page rejected")
  })).toThrow("page rejected")
  storage.close(); storage = createBookStorage("book", root)
  expect(storage.getLatestNodeData("web-rendering", "p1")?.version).toBe(1)
  expect(readStoryboardGenerationEvidence(storage, "p1", 2)).toBeUndefined()
  expect(storage.getNodeItemIds(ACCEPTED_LLM_CACHE_NODE)).toEqual([])
  expect(session("ordinary").cache.read(key)).toEqual({ ordinary: true })
  fs.rmSync(cacheDir, { recursive: true })
  expect(session("ordinary").cache.read(key)).toBeNull()
})

it("AC-22f: ordinary writes cannot overwrite a fresh acceptance that appeared during transport", () => {
  const ordinary = session("ordinary")
  ordinary.cache.read(key) // observed no overlay before transport
  const fresh = session("fresh")
  fresh.cache.read(key); fresh.cache.write(key, { fresh: true })
  writeStoryboardGenerationAcceptance(storage, evidence(1), fresh.snapshot(), null)
  ordinary.cache.write(key, { ordinary: "old operation" })
  const writes = ordinary.snapshot()
  expect(writes).toHaveLength(1)
  expect(writes[0].expected).toBeNull()
  expect(() => writeStoryboardGenerationAcceptance(storage, evidence(1), writes, null)).toThrow("cache changed")
  expect(session("ordinary").cache.read(key)).toEqual({ fresh: true })
})

it("AC-22f: ordinary governed-key updates remain atomic with output across failure and reopen", () => {
  const fresh = session("fresh")
  fresh.cache.read(key) // accepted negative marker blocks the previous raw file
  writeStoryboardGenerationAcceptance(storage, evidence(1), fresh.snapshot(), null)
  fs.rmSync(cacheDir, { recursive: true })
  const ordinary = session("ordinary")
  expect(ordinary.cache.read(key)).toBeNull()
  ordinary.cache.write(key, { replacement: true })
  const writes = ordinary.snapshot()
  expect(() => storage.transaction(() => {
    storage.putNodeData("web-rendering", "p1", { sections: [], replacement: true })
    writeStoryboardGenerationAcceptance(storage, evidence(2), writes, null)
    throw new Error("interrupt")
  })).toThrow("interrupt")
  storage.close(); storage = createBookStorage("book", root)
  expect(session("ordinary").cache.read(key)).toBeNull()
  storage.transaction(() => {
    storage.putNodeData("web-rendering", "p1", { sections: [], replacement: true })
    writeStoryboardGenerationAcceptance(storage, evidence(2), writes, null)
  })
  storage.close(); storage = createBookStorage("book", root)
  expect(session("ordinary").cache.read(key)).toEqual({ replacement: true })
  expect(storage.getAllNodeVersions(ACCEPTED_LLM_CACHE_NODE, key)).toHaveLength(2)
})

it("AC-22f: AC-24: failed output/evidence acceptance rolls back the real SQLite transaction and survives reopen", () => {
  const attempt = session("fresh"); attempt.cache.read(key); attempt.cache.write(key, { accepted: true })
  const writes = attempt.snapshot()
  expect(() => storage.transaction(() => {
    storage.putNodeData("web-rendering", "p1", { sections: [], accepted: true })
    writeStoryboardGenerationAcceptance(storage, evidence(2), writes, null)
    throw new Error("interrupt before commit")
  })).toThrow("interrupt")
  storage.close(); storage = createBookStorage("book", root)
  expect(storage.getLatestNodeData("web-rendering", "p1")?.version).toBe(1)
  expect(readStoryboardGenerationEvidence(storage, "p1", 2)).toBeUndefined()
  expect(readAcceptedLLMCache(storage, key)).toBeUndefined()
  expect(session("ordinary").cache.read(key)).toEqual({ previous: true })
})

it("AC-24: committed accepted cache is visible with output after reopen; replay is idempotent and old files cannot win", () => {
  const attempt = session("fresh"); attempt.cache.read(key); attempt.cache.write(key, { accepted: true })
  const writes = attempt.snapshot()
  storage.transaction(() => {
    storage.putNodeData("web-rendering", "p1", { sections: [], accepted: true })
    writeStoryboardGenerationAcceptance(storage, evidence(2), writes, null)
  })
  storage.close(); storage = createBookStorage("book", root)
  expect(session("ordinary").cache.read(key)).toEqual({ accepted: true })
  expect(storage.getLatestNodeData("web-rendering", "p1")?.version).toBe(2)
  writeStoryboardGenerationAcceptance(storage, evidence(2), writes, null)
  expect(storage.getAllNodeVersions(ACCEPTED_LLM_CACHE_NODE, key)).toHaveLength(1)
  expect(storage.getAllNodeVersions(STORYBOARD_GENERATION_EVIDENCE_NODE, JSON.stringify(["p1", 2]))).toHaveLength(1)
  fs.rmSync(cacheDir, { recursive: true, force: true }); storage.clearStepRuns(["web-rendering"])
  expect(session("ordinary").cache.read(key)).toEqual({ accepted: true })
  expect(readStoryboardGenerationEvidence(storage, "p1", 2)).toEqual(evidence(2))
})

it("AC-23: AC-24: durable supersession blocks raw original-key fallback without aliasing retry success", () => {
  const retryKey = "d".repeat(64), attempt = session("fresh")
  attempt.cache.read(key); attempt.cache.invalidate(key); attempt.cache.write(retryKey, { retry: true })
  storage.transaction(() => {
    storage.putNodeData("web-rendering", "p1", { sections: [], retry: true })
    writeStoryboardGenerationAcceptance(storage, evidence(2), attempt.snapshot(), null)
  })
  storage.close(); storage = createBookStorage("book", root)
  expect(session("ordinary").cache.read(key)).toBeNull()
  expect(session("ordinary").cache.read(retryKey)).toEqual({ retry: true })
  expect(() => writeStoryboardGenerationAcceptance(storage, evidence(1), [], null)).toThrow("version changed")
  expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toBeUndefined()
})

it("AC-24: AC-24b: extraction reset and cache invalidation cannot resurrect superseded raw files", () => {
  const attempt = session("fresh"); attempt.cache.read(key); attempt.cache.write(key, { accepted: true })
  writeStoryboardGenerationAcceptance(storage, evidence(1), attempt.snapshot(), null)
  storage.clearExtractedData()
  storage.close(); storage = createBookStorage("book", root)
  expect(storage.getLatestNodeData("web-rendering", "p1")).toBeNull()
  expect(session("ordinary").cache.read(key)).toEqual({ accepted: true })
  storage.clearNodesByType([ACCEPTED_LLM_CACHE_NODE])
  expect(session("ordinary").cache.read(key)).toBeNull()
})

it("AC-22f: AC-24: stale acceptance cannot overwrite a newer accepted response at the same content version", () => {
  const older = session("fresh"), newer = session("fresh")
  older.cache.read(key); newer.cache.read(key)
  older.cache.write(key, { accepted: "old" }); newer.cache.write(key, { accepted: "new" })
  writeStoryboardGenerationAcceptance(storage, evidence(1), newer.snapshot(), null)
  expect(() => writeStoryboardGenerationAcceptance(storage, evidence(1), older.snapshot(), null)).toThrow("cache changed")
  expect(session("ordinary").cache.read(key)).toEqual({ accepted: "new" })
  const prior = acceptedCacheSignature(readStoryboardGenerationEvidence(storage, "p1", 1))
  const changed = evidence(1); changed.page!.recipe = "e".repeat(64)
  writeStoryboardGenerationAcceptance(storage, changed, [], prior)
  expect(() => writeStoryboardGenerationAcceptance(storage, evidence(1), [], prior)).toThrow("evidence changed")
  expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toEqual(changed)
})

it("AC-26: repeated tombstones and changed evidence do not duplicate content", () => {
  const first = session("fresh"); first.cache.read(key)
  writeStoryboardGenerationAcceptance(storage, evidence(1), first.snapshot(), null)
  const second = session("fresh"); second.cache.read(key)
  writeStoryboardGenerationAcceptance(storage, evidence(1), second.snapshot(), acceptedCacheSignature(evidence(1)))
  expect(storage.getAllNodeVersions(ACCEPTED_LLM_CACHE_NODE, key)).toHaveLength(1)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toHaveLength(1)
})


it("AC-17: AC-24: deleting and recreating a page cannot borrow or collide with its retired recipe versions", () => {
  const putPage = (text: string) => storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text, images: [], positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, pageImage: {
    pageId: "p1", imageId: "p1_page", buffer: Buffer.from(text), hash: text, width: 1, height: 1, format: "png",
  } })
  putPage("original page")
  storage.putNodeData("web-rendering", "p2", WebRenderingOutput.parse({ sections: [] }))
  const neighbor = StoryboardGenerationEvidence.parse({ ...evidence(1), pageId: "p2" })
  writeStoryboardGenerationAcceptance(storage, neighbor, [], null)
  expect(storage.getPages().map(page => page.pageId)).toEqual(["p1"])
  const prior = session("fresh"); prior.cache.read(key); prior.cache.write(key, { accepted: "old life" })
  writeStoryboardGenerationAcceptance(storage, evidence(1), prior.snapshot(), null)
  storage.deletePage("p1")
  expect(storage.getPages()).toEqual([])
  expect(readStoryboardGenerationEvidence(storage, "p2", 1)).toEqual(neighbor)
  expect(storage.getAllNodeVersions(STORYBOARD_GENERATION_EVIDENCE_NODE, JSON.stringify(["p2", 1]))).toHaveLength(1)
  expect(storage.getAllNodeVersions(STORYBOARD_GENERATION_EVIDENCE_NODE, JSON.stringify(["p1", 1]))).toEqual(expect.arrayContaining([expect.objectContaining({ data: evidence(1) })]))
  expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toBeUndefined()
  expect(session("ordinary").cache.read(key)).toEqual({ accepted: "old life" })
  putPage("replacement page")
  expect(storage.getPages().map(page => page.pageId)).toEqual(["p1"])
  expect(storage.putNodeData("web-rendering", "p1", { sections: [], newLife: true })).toBe(1)
  const next = evidence(1); next.page!.recipe = "f".repeat(64)
  writeStoryboardGenerationAcceptance(storage, next, [], null)
  storage.close(); storage = createBookStorage("book", root)
  expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toEqual(next)
})


it("AC-24: concurrent pages accepting an equal exact-request value share it without an operation-ID conflict", () => {
  const a = session("fresh"), b = session("fresh")
  a.cache.read(key); b.cache.read(key)
  a.cache.write(key, { same: "response" }); b.cache.write(key, { same: "response" })
  writeStoryboardGenerationAcceptance(storage, { ...evidence(1), operationId: a.cache.operationId }, a.snapshot(), null)
  storage.putNodeData("web-rendering", "p2", { sections: [] })
  writeStoryboardGenerationAcceptance(storage, { ...evidence(1), pageId: "p2", operationId: b.cache.operationId }, b.snapshot(), null)
  expect(storage.getAllNodeVersions(ACCEPTED_LLM_CACHE_NODE, key)).toHaveLength(1)
  expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toMatchObject({ operationId: a.cache.operationId })
  expect(readStoryboardGenerationEvidence(storage, "p2", 1)).toMatchObject({ operationId: b.cache.operationId })
  expect(session("ordinary").cache.read(key)).toEqual({ same: "response" })
})




it("validates every candidate before any evidence or cache row is written", () => {
  const attempt = session("fresh"); attempt.cache.write(key, { valid: true })
  const valid = AcceptedLLMCacheWrite.parse(attempt.snapshot()[0])
  const malformed = { ...valid, key: "../invalid" }
  const receipt = StoryboardGenerationEvidence.parse(evidence(1))
  expect(() => writeStoryboardGenerationAcceptance(storage, receipt, [valid, malformed], null)).toThrow()
  expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toBeUndefined()
  expect(readAcceptedLLMCache(storage, key)).toBeUndefined()
  writeStoryboardGenerationAcceptance(storage, receipt, [valid], null)
  expect(session("ordinary").cache.read(key)).toEqual({ valid: true })
})

it("a later cache CAS conflict cannot publish earlier candidates or evidence", () => {
  const other = "d".repeat(64)
  const attempt = session("fresh")
  attempt.cache.read(key); attempt.cache.read(other)
  attempt.cache.write(key, { proposed: true }); attempt.cache.write(other, { proposed: true })
  const writes = attempt.snapshot().map(value => AcceptedLLMCacheWrite.parse(value))
  const winner = { version: 1, operationId: "00000000-0000-4000-8000-000000000001", state: "accepted", value: { winner: true } }
  storage.putNodeData(ACCEPTED_LLM_CACHE_NODE, other, winner)
  expect(() => writeStoryboardGenerationAcceptance(storage, evidence(1), writes, null)).toThrow("cache changed")
  expect(readAcceptedLLMCache(storage, key)).toBeUndefined()
  expect(readAcceptedLLMCache(storage, other)).toEqual(winner)
  expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toBeUndefined()
  const corrected = writes.map(write => write.key === other ? { ...write, expected: acceptedCacheSignature(winner) } : write)
  writeStoryboardGenerationAcceptance(storage, evidence(1), corrected, null)
  expect(session("ordinary").cache.read(key)).toEqual({ proposed: true })
  expect(session("ordinary").cache.read(other)).toEqual({ proposed: true })
})

it("refuses changed output or evidence independently before accepting valid candidates", () => {
  const attempt = session("fresh"); attempt.cache.write(key, { valid: true })
  const writes = attempt.snapshot()
  expect(() => writeStoryboardGenerationAcceptance(storage, evidence(2), writes, null)).toThrow("version changed")
  expect(readAcceptedLLMCache(storage, key)).toBeUndefined()
  writeStoryboardGenerationAcceptance(storage, evidence(1), [], null)
  const changed = evidence(1); changed.page!.recipe = "e".repeat(64)
  expect(() => writeStoryboardGenerationAcceptance(storage, changed, writes, null)).toThrow("evidence changed")
  expect(readAcceptedLLMCache(storage, key)).toBeUndefined()
  expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toEqual(evidence(1))
  writeStoryboardGenerationAcceptance(storage, changed, writes, acceptedCacheSignature(evidence(1)))
  expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toEqual(changed)
  expect(session("ordinary").cache.read(key)).toEqual({ valid: true })
})


it("writer transaction rolls back evidence and earlier cache rows if a later write fails", () => {
  const other = "d".repeat(64), attempt = session("fresh")
  attempt.cache.write(key, { accepted: true }); attempt.cache.write(other, { accepted: true })
  const writes = attempt.snapshot(), put = storage.putNodeData.bind(storage)
  const injected = new Error("second cache write failed")
  const spy = vi.spyOn(storage, "putNodeData").mockImplementation((node, id, data) => {
    if (node === ACCEPTED_LLM_CACHE_NODE && id === other) throw injected
    return put(node, id, data)
  })
  try { expect(() => writeStoryboardGenerationAcceptance(storage, evidence(1), writes, null)).toThrow(injected) }
  finally { spy.mockRestore() }
  storage.close(); storage = createBookStorage("book", root)
  expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toBeUndefined()
  expect(readAcceptedLLMCache(storage, key)).toBeUndefined()
  expect(readAcceptedLLMCache(storage, other)).toBeUndefined()
  writeStoryboardGenerationAcceptance(storage, evidence(1), writes, null)
  expect(session("ordinary").cache.read(other)).toEqual({ accepted: true })
})

it("read ports distinguish absence, invalidation and malformed data without hiding operational errors", () => {
  expect(readStoryboardGenerationEvidence(storage, "p1", undefined)).toBeUndefined()
  expect(readAcceptedLLMCache(storage, key)).toBeUndefined()
  storage.putNodeData(ACCEPTED_LLM_CACHE_NODE, key, { malformed: true })
  expect(readAcceptedLLMCache(storage, key)).toEqual({ malformed: true })
  expect(session("ordinary").cache.read(key)).toBeNull()
  storage.clearNodesByType([ACCEPTED_LLM_CACHE_NODE])
  expect(readAcceptedLLMCache(storage, key)).toBeNull()
  expect(() => readAcceptedLLMCache(storage, "../bad")).toThrow("Invalid LLM cache key")
  const spy = vi.spyOn(storage, "getLatestNodeData").mockImplementation(() => { throw new SyntaxError("malformed JSON") })
  try {
    expect(readAcceptedLLMCache(storage, key)).toBeNull()
    expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toBeNull()
    const failure = new Error("storage unavailable")
    spy.mockImplementation(() => { throw failure })
    expect(() => readAcceptedLLMCache(storage, key)).toThrow(failure)
    expect(() => readStoryboardGenerationEvidence(storage, "p1", 1)).toThrow(failure)
  } finally { spy.mockRestore() }
})


it("rejects merged-session duplicate keys before output or evidence publication", () => {
  const a = session("fresh"), b = session("fresh")
  a.cache.write(key, { from: "a" }); b.cache.write(key, { from: "b" })
  const first = a.snapshot(), second = b.snapshot()
  for (const batch of [[...first, ...second], [...first, ...first]]) {
    expect(() => storage.transaction(() => {
      storage.putNodeData("web-rendering", "p1", { sections: [], proposed: true })
      writeStoryboardGenerationAcceptance(storage, evidence(2), batch, null)
    })).toThrow("Duplicate accepted cache key")
    expect(storage.getLatestNodeData("web-rendering", "p1")?.version).toBe(1)
    expect(readStoryboardGenerationEvidence(storage, "p1", 2)).toBeUndefined()
    expect(readAcceptedLLMCache(storage, key)).toBeUndefined()
  }
  const independent = session("fresh"), other = "d".repeat(64)
  independent.cache.write(other, { from: "independent" })
  storage.transaction(() => {
    storage.putNodeData("web-rendering", "p1", { sections: [], accepted: true })
    writeStoryboardGenerationAcceptance(storage, evidence(2), [...first, ...independent.snapshot()], null)
  })
  storage.close(); storage = createBookStorage("book", root)
  expect(session("ordinary").cache.read(key)).toEqual({ from: "a" })
  expect(session("ordinary").cache.read(other)).toEqual({ from: "independent" })
})

it("malformed evidence and entry refuse independently before writing valid-key candidates", () => {
  const attempt = session("fresh"); attempt.cache.write(key, { valid: true })
  const writes = attempt.snapshot()
  for (const [receipt, candidates] of [
    [{ ...evidence(1), version: 2 }, writes],
    [evidence(1), [{ ...writes[0], entry: { ...writes[0].entry, version: 2 } }]],
  ] as const) {
    expect(() => writeStoryboardGenerationAcceptance(storage, receipt as StoryboardGenerationEvidence,
      candidates as Parameters<typeof writeStoryboardGenerationAcceptance>[2], null)).toThrow()
    expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toBeUndefined()
    expect(readAcceptedLLMCache(storage, key)).toBeUndefined()
  }
  writeStoryboardGenerationAcceptance(storage, evidence(1), writes, null)
  expect(session("ordinary").cache.read(key)).toEqual({ valid: true })
})
