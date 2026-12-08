import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it } from "vitest"
import { createBookStorage } from "@adt/storage"
import { acceptedCacheSignature, createAcceptedCacheSession, writeCache } from "@adt/llm"
import { PageSectioningOutput, type StoryboardGenerationEvidence } from "@adt/types"
import { ACCEPTED_LLM_CACHE_NODE, STORYBOARD_GENERATION_EVIDENCE_NODE, readAcceptedLLMCache, readStoryboardGenerationEvidence, writeStoryboardGenerationAcceptance } from "../storyboard-generation-state.js"
import { createStoryboardGenerationRun } from "../storyboard-generation-run.js"
import { readStoryboardProtection } from "../storyboard-admission.js"
import { computePackagingInputHash } from "../packaging/web.js"

let root: string, storage: ReturnType<typeof createBookStorage>, cacheDir: string
const key = "a".repeat(64)
const evidence = (renderingVersion: number): StoryboardGenerationEvidence => ({ version: 1, pageId: "p1", renderingVersion, freshSections: [], page: { recipe: "b".repeat(64), output: "c".repeat(64) } })
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storyboard-accepted-"))
  storage = createBookStorage("book", root); cacheDir = path.join(root, "book", ".cache")
  storage.putNodeData("web-rendering", "p1", { sections: [], previous: true })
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

it("AC-26: repeated tombstones and changed evidence do not duplicate content or invalidate packaging", () => {
  const bookDir = path.join(root, "book")
  const webAssetsDir = path.join(root, "assets"); fs.mkdirSync(webAssetsDir)
  const options = { storage, bookDir, label: "book", language: "en", outputLanguages: ["en"], title: "Book", webAssetsDir, config: {} }
  const before = computePackagingInputHash(options)
  const first = session("fresh"); first.cache.read(key)
  writeStoryboardGenerationAcceptance(storage, evidence(1), first.snapshot(), null)
  const second = session("fresh"); second.cache.read(key)
  writeStoryboardGenerationAcceptance(storage, evidence(1), second.snapshot(), acceptedCacheSignature(evidence(1)))
  expect(storage.getAllNodeVersions(ACCEPTED_LLM_CACHE_NODE, key)).toHaveLength(1)
  expect(storage.getAllNodeVersions("web-rendering", "p1")).toHaveLength(1)
  expect(computePackagingInputHash(options)).toBe(before)
})


it("AC-17: AC-24: deleting and recreating a page cannot borrow or collide with its retired recipe versions", () => {
  const prior = session("fresh"); prior.cache.read(key); prior.cache.write(key, { accepted: "old life" })
  writeStoryboardGenerationAcceptance(storage, evidence(1), prior.snapshot(), null)
  storage.deletePage("p1")
  expect(storage.getAllNodeVersions(STORYBOARD_GENERATION_EVIDENCE_NODE, JSON.stringify(["p1", 1]))).toEqual(expect.arrayContaining([expect.objectContaining({ data: evidence(1) })]))
  expect(readStoryboardGenerationEvidence(storage, "p1", 1)).toBeUndefined()
  expect(session("ordinary").cache.read(key)).toEqual({ accepted: "old life" })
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


it("AC-18: AC-24: planning shares asset digests only within a synchronous phase; prepare and accept re-read", async () => {
  const promptsDir = path.join(root, "prompts"), webAssetsDir = path.join(root, "assets"), configPath = path.join(root, "config.yaml")
  fs.mkdirSync(promptsDir); fs.mkdirSync(webAssetsDir)
  fs.writeFileSync(configPath, "role_types: {}\nstructure_types: {}\ndefault_model: openai:gpt-4o\ndefault_render_strategy: llm\nrender_strategies:\n  llm:\n    render_type: llm\n    config:\n      prompt: render\n      visual_refinement:\n        enabled: true\n        prompt: review\n")
  for (const name of ["render", "review"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "fixture")
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "text", images: [], pageImage: {
    imageId: "p1_page", buffer: Buffer.from("pixels"), hash: "pixels", width: 1, height: 1, format: "png" } })
  storage.putNodeData("page-sectioning", "p1", PageSectioningOutput.parse({ reasoning: "", sections: [{ sectionId: "s1", sectionType: "text",
    pageNumber: 1, backgroundColor: "white", textColor: "black", isPruned: false, nodes: [{ nodeId: "t1", role: "text", text: "text", isPruned: false }] }] }))
  storage.putNodeData("web-rendering", "p1", { source: "ai", sections: [] })
  const bundle = path.join(webAssetsDir, "base.bundle.min.js"); fs.writeFileSync(bundle, "one")
  const options = { storage, label: "book", booksDir: root, promptsDir, webAssetsDir, configPath,
    credentials: { openai: { apiKey: "disposable-never-sent" } }, snapshot: readStoryboardProtection(storage, "book", root, configPath, promptsDir) }
  const run = createStoryboardGenerationRun(options), page = options.snapshot.pages[0]
  const originalRead = fs.readFileSync; let reads = 0
  fs.readFileSync = ((...args: Parameters<typeof fs.readFileSync>) => {
    if (String(args[0]) === bundle) reads++
    return originalRead(...args)
  }) as typeof fs.readFileSync
  try {
    run.eligibleAi(page); run.eligibleAi(page); expect(reads).toBe(1)
    await Promise.resolve()
    run.eligibleAi(page); expect(reads).toBe(2)
    const prepared = run.prepare("p1"); expect(reads).toBe(3)
    fs.writeFileSync(bundle, "two")
    expect(() => run.accept(storage, { pageId: "p1", renderingVersion: prepared.renderingVersion!, sectionIds: ["s1"], contentChanged: false }))
      .toThrow("Generation inputs changed")
    expect(reads).toBe(4)
    run.discard()
    expect(run.prepare("p1").recipe.signature).not.toBe(prepared.recipe.signature)
    const next = createStoryboardGenerationRun(options)
    expect(next.prepare("p1").recipe).toEqual(run.prepare("p1").recipe)
    next.discard()
    expect(storage.getNodeItemIds(STORYBOARD_GENERATION_EVIDENCE_NODE)).toEqual([])
  } finally { run.discard(); fs.readFileSync = originalRead }
})
