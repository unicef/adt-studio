import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import { loadBookConfig, readOutputCatalog } from "@adt/pipeline"
import type { TTSOutput, TTSReadResponse } from "@adt/types"
import { createTTSRoutes } from "../routes/tts.js"
import { createStageRunner } from "./stage-runner.js"

let root: string
const label = "gemini-item"
const transport = vi.fn<typeof fetch>()
const promptsDir = path.resolve("prompts")
const storage = () => createBookStorage(label, root)
const configPath = () => path.join(root, "global.yaml")
function configure(extra = "") {
  fs.writeFileSync(configPath(), `structure_types: {}\nrole_types: {}\nediting_language: en\noutput_languages: [en]\ncore_tts:\n  language_normalization: false\n  latex_to_speech: false\nspeech:\n  default_provider: gemini\n  batch_by_page: true\n  word_highlighting: false\n${extra}`)
}
function source(first = "Hello", neighbor = "Neighbor") {
  const db = storage()
  try { db.putNodeData("text-catalog", "book", { entries: [{ id: "pg001_t001", text: first }, { id: "pg001_t002", text: neighbor }], generatedAt: "fixture" }) }
  finally { db.close() }
}
function audio() {
  const db = storage()
  try { return db.getLatestNodeData("tts", "en") as { version: number; data: TTSOutput } | null }
  finally { db.close() }
}
function statuses() {
  const db = storage()
  try { return readOutputCatalog({ storage: db, config: loadBookConfig(label, root, configPath()), bookDir: db.bookDir!, promptsDir, configDir: path.join(root, "config") }) }
  finally { db.close() }
}
function statusesWith(config: ReturnType<typeof loadBookConfig>) {
  const db = storage()
  try { return readOutputCatalog({ storage: db, config, bookDir: db.bookDir!, promptsDir, configDir: path.join(root, "config") }) }
  finally { db.close() }
}
function generate(options: { voiceSlot?: "primary" | "secondary"; alignment?: boolean; signal?: AbortSignal; replace?: boolean } = {}) {
  const status = statuses().find((item) => item.identity.kind === "audio" && item.identity.id === "pg001_t001" && item.identity.voiceSlot === (options.voiceSlot ?? "primary"))!
  return createTTSRoutes(root, configPath(), undefined, promptsDir).request(`/books/${label}/tts/generate-one`, {
    method: "POST", signal: options.signal,
    headers: { "Content-Type": "application/json", "X-Gemini-API-Key": "fixture", ...(options.alignment ? { "X-OpenAI-Key": "fixture" } : {}) },
    body: JSON.stringify({ textId: "pg001_t001", language: "en", voiceSlot: options.voiceSlot,
      ...(options.replace ? { replacement: { identity: status.identity, signature: status.signature, contentHash: status.contentHash } } : {}) }),
  })
}
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-gemini-item-compat-"))
  configure()
  const db = storage()
  db.putNodeData("metadata", "book", { language_code: "en" })
  db.close()
  source()
  transport.mockReset().mockImplementation(async (url) => {
    if (String(url).includes(":generateContent")) return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;rate=24000", data: Buffer.alloc(96000).toString("base64") } }] } }] })
    if (String(url).includes("/audio/transcriptions")) return Response.json({ text: "Hello Neighbor", duration: 2, words: [{ word: "Hello", start: 0, end: 0.8 }, { word: "Neighbor", start: 1, end: 1.8 }] })
    throw new Error(`Unexpected provider URL: ${url}`)
  })
  vi.stubGlobal("fetch", transport)
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

it("publishes truthful item evidence, remains current across neighbor changes, and reuses through the item route and ordinary stage without alignment", async () => {
  const response = await generate()
  expect(response.status, await response.clone().text()).toBe(200)
  expect(transport).toHaveBeenCalledTimes(1)
  const entry = audio()!.data.entries[0]
  expect(entry.pageBatchFallback).toBe("single-item")
  const item = () => statuses().find((item) => item.identity.kind === "audio" && item.identity.id === entry.textId)!
  expect(item()).toMatchObject({ current: true, updateNeeded: false, signature: entry.speechInputSignature })
  source("Hello", "Changed neighbor")
  expect(item().current).toBe(true)
  expect((await generate()).status).toBe(200)
  expect((await generate({ alignment: true })).status).toBe(200)
  await createStageRunner().run(label, { booksDir: root, promptsDir, configPath: configPath(), fromStage: "speech", toStage: "speech",
    outputScope: { selection: { ids: [entry.textId] } }, credentials: { gemini: { apiKey: "fixture" } } }, { emit: () => {} })
  expect(transport).toHaveBeenCalledTimes(1)
  expect(audio()!.data.entries[0]).toMatchObject(entry)
  // An ordinary whole-stage run also skips this current artifact. The other
  // phrase is explicitly muted, so no missing page work needs alignment.
  configure("  excluded_text_ids: [pg001_t002]\n")
  await createStageRunner().run(label, { booksDir: root, promptsDir, configPath: configPath(), fromStage: "speech", toStage: "speech",
    credentials: { gemini: { apiKey: "fixture" } } }, { emit: () => {} })
  expect(transport).toHaveBeenCalledTimes(1)
  expect(audio()!.data.entries[0]).toMatchObject(entry)
  source("Changed own text", "Changed neighbor")
  expect(item().updateNeeded).toBe(true)
})

it("AC-17: an element-audio entry never takes the page-batch signature", () => {
  const db = storage()
  try {
    db.putNodeData("element-audio", "pg001", {
      entries: [{ nodeId: "pg001_im001", text: "Mago" }],
      generatedAt: "fixture",
    })
    db.putNodeData("text-catalog", "book", {
      entries: [
        { id: "pg001_t001", text: "Hello" },
        { id: "pg001_t002", text: "Neighbor" },
        { id: "pg001_im001_audio", text: "Mago" },
      ],
      generatedAt: "fixture",
    })
  } finally { db.close() }

  const base = loadBookConfig(label, root, configPath())
  const on = statusesWith(base)
  const off = statusesWith({ ...base, speech: { ...(base.speech ?? {}), batch_by_page: false } })
  const signature = (list: ReturnType<typeof statuses>, id: string) =>
    list.find((item) => item.identity.kind === "audio" && item.identity.id === id)?.signature

  expect(signature(on, "pg001_im001_audio")).toBeDefined()
  expect(signature(on, "pg001_im001_audio")).toBe(signature(off, "pg001_im001_audio"))
  expect(signature(on, "pg001_t001")).toBeDefined()
  expect(signature(on, "pg001_t001")).not.toBe(signature(off, "pg001_t001"))
})

it("retains actual page context when alignment is available", async () => {
  expect((await generate({ alignment: true })).status).toBe(200)
  expect(transport).toHaveBeenCalledTimes(2)
  expect(audio()!.data.entries[0].pageBatchFallback).toBeUndefined()
  expect(statuses().find((item) => item.identity.kind === "audio" && item.identity.id === "pg001_t001")!.current).toBe(true)
  source("Hello", "Changed neighbor")
  expect(statuses().find((item) => item.identity.kind === "audio" && item.identity.id === "pg001_t001")!.updateNeeded).toBe(true)
})

it("requires alignment for a new page-batched item with highlighting enabled", async () => {
  fs.writeFileSync(configPath(), fs.readFileSync(configPath(), "utf8").replace("word_highlighting: false", "word_highlighting: true"))
  const response = await generate()
  expect(response.status).toBe(400)
  expect(transport).not.toHaveBeenCalled()
  expect(audio()).toBeNull()
})

it("keeps secondary voice identity and invalidates changed synthesis settings", async () => {
  configure("  secondary_voices:\n    en:\n      provider: gemini\n      model: gemini-2.5-flash-preview-tts\n      voice: Puck\n")
  expect((await generate({ voiceSlot: "secondary" })).status).toBe(200)
  expect(audio()!.data.entries[0]).toMatchObject({ voiceSlot: "secondary", voice: "Puck", pageBatchFallback: "single-item" })
  configure("  secondary_voices:\n    en:\n      provider: gemini\n      model: gemini-2.5-flash-preview-tts\n      voice: Kore\n")
  expect(statuses().find((item) => item.identity.kind === "audio" && item.identity.voiceSlot === "secondary" && item.identity.id === "pg001_t001")!.updateNeeded).toBe(true)
})

it.each(["cancel", "conflict"])("preserves the prior manifest, history and bytes after %s following synthesis", async (failure) => {
  expect((await generate()).status).toBe(200)
  const previous = audio()!
  const asset = path.join(root, label, "audio", "en", previous.data.entries[0].fileName)
  const bytes = fs.readFileSync(asset)
  source("A new phrase")
  const controller = new AbortController()
  const respond = transport.getMockImplementation()!
  transport.mockImplementation(async (...args) => {
    const response = await respond(...args)
    if (failure === "cancel") controller.abort()
    else source("Concurrent phrase")
    return response
  })
  const response = await generate({ signal: controller.signal })
  expect(response.status).toBeGreaterThanOrEqual(400)
  expect(audio()).toEqual(previous)
  expect(fs.readFileSync(asset)).toEqual(bytes)
  const db = storage()
  try { expect(db.getAllNodeVersions("tts", "en")).toHaveLength(previous.version) }
  finally { db.close() }
})

it.each(["model", "instructions"])("marks an item stale when its actual %s changes", async (setting) => {
  expect((await generate()).status).toBe(200)
  if (setting === "model") configure("  providers:\n    gemini:\n      model: gemini-2.5-pro-preview-tts\n")
  else { fs.mkdirSync(path.join(root, "config")); fs.writeFileSync(path.join(root, "config", "speech_instructions.yaml"), "default: Speak gently\n") }
  expect(statuses().find((item) => item.identity.kind === "audio" && item.identity.id === "pg001_t001")!.updateNeeded).toBe(true)
})


it("whole Speech records item fallback without alignment and skips it on an ordinary rerun", async () => {
  const run = () => createStageRunner().run(label, { booksDir: root, promptsDir, configPath: configPath(), fromStage: "speech", toStage: "speech",
    credentials: { gemini: { apiKey: "fixture" } } }, { emit: () => {} })
  await run()
  expect(transport).toHaveBeenCalledTimes(2)
  const before = audio()!
  expect(before.data.entries).toHaveLength(2)
  for (const entry of before.data.entries) {
    expect(entry.pageBatchFallback).toBe("single-item")
    expect(statuses().find(item => item.identity.kind === "audio" && item.identity.id === entry.textId)).toMatchObject({current: true, updateNeeded: false, signature: entry.speechInputSignature})
  }
  await run()
  expect(transport).toHaveBeenCalledTimes(2)
  expect(audio()!.data.entries).toEqual(before.data.entries)
})

it.each(["stage", "retry"])("%s recovers an unavailable legacy recording and preserves manual and usable unknown recordings", async pathKind => {
  source("Hello", "Neighbor")
  const db = storage()
  const entries = [
    {textId: "pg001_t001", language: "en", fileName: "missing.wav", provider: "gemini", voice: "Kore", model: "old-model", cached: false},
    {textId: "pg001_t002", language: "en", fileName: "existing.wav", provider: "gemini", voice: "Kore", model: "old-model", cached: false},
    {textId: "pg001_t003", language: "en", fileName: "manual-missing.wav", provider: "manual", voice: "manual", model: "manual", cached: false},
  ]
  db.putNodeData("text-catalog", "book", {entries: [{id: "pg001_t001", text: "Hello"}, {id: "pg001_t002", text: "Neighbor"}, {id: "pg001_t003", text: "Manual"}], generatedAt: "fixture"})
  db.putNodeData("tts", "en", {entries, generatedAt: "legacy"})
  fs.mkdirSync(path.join(db.bookDir!, "audio", "en"), {recursive: true})
  fs.writeFileSync(path.join(db.bookDir!, "audio", "en", "existing.wav"), "Retained legacy bytes")
  db.close()
  const missing = statuses().find(item => item.identity.kind === "audio" && item.identity.id === "pg001_t001")!
  expect(missing).toMatchObject({missing: true, protected: false})
  if (pathKind === "retry") expect((await generate()).status).toBe(200)
  else await createStageRunner().run(label, {booksDir: root, promptsDir, configPath: configPath(), fromStage: "speech", toStage: "speech", credentials: {gemini: {apiKey: "fixture"}}}, {emit: () => {}})
  expect(transport).toHaveBeenCalledTimes(1)
  const saved = audio()!.data.entries
  expect(saved.find(entry => entry.textId === "pg001_t001")!.fileName).not.toBe("missing.wav")
  const retained = saved.find(entry => entry.textId === "pg001_t002")!
  const { fileName: _legacyName, ...metadata } = entries[1]
  expect(retained).toMatchObject(metadata)
  expect(retained.source).toBeUndefined()
  expect(fs.readFileSync(path.join(root, label, "audio", "en", retained.fileName), "utf8")).toBe("Retained legacy bytes")
  expect(saved.find(entry => entry.textId === "pg001_t003")).toMatchObject(entries[2])
  expect(statuses().find(item => item.identity.kind === "audio" && item.identity.id === "pg001_t001")).toMatchObject({current: true, missing: false})
  expect(statuses().find(item => item.identity.kind === "audio" && item.identity.id === "pg001_t003")).toMatchObject({missing: true, protected: true})
  const reopened = storage()
  try {
    const history = reopened.getAllNodeVersions("tts", "en")
    expect(history.length).toBeGreaterThan(1)
    expect(history.find(row => row.version === 1)?.data).toEqual({entries, generatedAt: "legacy"})
    expect(fs.readFileSync(path.join(reopened.bookDir!, "audio", "en", "existing.wav"), "utf8")).toBe("Retained legacy bytes")
  } finally { reopened.close() }
})

// #846 review. `batch_max_chars` splits a long page into several requests, and
// each entry is stamped with the signature of the request it travelled in. The
// catalog has to expect that same signature, or a split page is never current:
// every run would select and re-publish it, and Studio would always show it as
// needing an update.
it("AC-7: a page split by batch_max_chars is current after the run, and the next run leaves it alone", async () => {
  const first = "The first sentence of this page is deliberately long enough to fill most of one request."
  const second = "The second sentence is just as long, so the two cannot travel together under the cap."
  configure("  batch_max_chars: 120\n")
  source(first, second)
  const runStage = () => createStageRunner().run(label, { booksDir: root, promptsDir, configPath: configPath(), fromStage: "speech", toStage: "speech",
    credentials: { gemini: { apiKey: "fixture" }, openai: { apiKey: "fixture" } } }, { emit: () => {} })

  await runStage()
  const synthesized = () => transport.mock.calls.filter(([url]) => String(url).includes(":generateContent"))
  // Two requests: one per sentence.
  expect(synthesized()).toHaveLength(2)
  const published = audio()!
  expect(published.data.entries.map((entry) => entry.textId).sort()).toEqual(["pg001_t001", "pg001_t002"])
  const audioStatuses = () => statuses().filter((item) => item.identity.kind === "audio")
  expect(audioStatuses().map((item) => [item.identity.id, item.current, item.updateNeeded])).toEqual([
    ["pg001_t001", true, false],
    ["pg001_t002", true, false],
  ])

  await runStage()
  expect(synthesized()).toHaveLength(2)
  // The same files, with the same evidence: nothing was produced again.
  expect(audio()!.data.entries.map((entry) => [entry.textId, entry.fileName, entry.speechInputSignature]))
    .toEqual(published.data.entries.map((entry) => [entry.textId, entry.fileName, entry.speechInputSignature]))

  // Regenerating one entry asks for its own request, not the whole long page.
  // That request was already made by the run, so its recording is reused; the
  // whole page would have been a third, longer request.
  const response = await generate({ alignment: true, replace: true })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(synthesized()).toHaveLength(2)
  for (const [, init] of synthesized()) {
    const body = String(init?.body)
    expect(body.includes("The first sentence") && body.includes("The second sentence")).toBe(false)
  }
  expect(audioStatuses().every((item) => item.current)).toBe(true)
})

// #846 review. A page run can report an entry whose audio could not be located
// in the page recording, and it tells the user to regenerate that entry from
// the Speech view. The page recording is cached, so asking for the page again
// returns the same recording and the same gap. The entry the user asked for is
// therefore narrated on its own, with the voice they chose, and recorded as such.
it("AC-6: regenerating an entry the page recording has no audio for narrates that entry on its own", async () => {
  transport.mockImplementation(async (url) => {
    if (String(url).includes(":generateContent")) return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;rate=24000", data: Buffer.alloc(96000).toString("base64") } }] } }] })
    // The recording holds the second sentence only.
    if (String(url).includes("/audio/transcriptions")) return Response.json({ text: "Neighbor", duration: 2, words: [{ word: "Neighbor", start: 0, end: 1.9 }] })
    throw new Error(`Unexpected provider URL: ${url}`)
  })
  await createStageRunner().run(label, { booksDir: root, promptsDir, configPath: configPath(), fromStage: "speech", toStage: "speech",
    credentials: { gemini: { apiKey: "fixture" }, openai: { apiKey: "fixture" } } }, { emit: () => {} })
  const synthesized = () => transport.mock.calls.filter(([url]) => String(url).includes(":generateContent"))
  expect(synthesized()).toHaveLength(1)
  expect(audio()!.data.failed?.map((item) => item.textId)).toEqual(["pg001_t001"])
  expect(audio()!.data.entries.map((entry) => entry.textId)).toEqual(["pg001_t002"])

  const response = await generate({ alignment: true })
  expect(response.status, await response.clone().text()).toBe(200)
  // One more request, for this entry alone.
  expect(synthesized()).toHaveLength(2)
  const body = String(synthesized()[1][1]?.body)
  expect(body).toContain("Hello")
  expect(body).not.toContain("Neighbor")
  const published = audio()!.data
  expect(published.entries.find((entry) => entry.textId === "pg001_t001")).toMatchObject({ pageBatchFallback: "single-item", voice: "Kore" })
  expect(published.failed ?? []).toEqual([])
  expect(statuses().filter((item) => item.identity.kind === "audio").map((item) => [item.identity.id, item.current])).toEqual([
    ["pg001_t001", true],
    ["pg001_t002", true],
  ])
})

// SPEC-0018 AC-11. The gap repair is one work item: every request it makes is
// for the selected entry, and the page's other entries are left as they are.
const pageAudio = () => Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;rate=24000", data: Buffer.alloc(96000).toString("base64") } }] } }] })
const synthesisCalls = () => transport.mock.calls.filter(([url]) => String(url).includes(":generateContent"))
/** A page run whose recording has no audio for the first entry. `repair`
 *  answers the synthesis requests that follow it, in order. */
async function runWithGap(repair: Array<() => Response>) {
  let synthesis = 0
  transport.mockImplementation(async (url) => {
    if (String(url).includes(":generateContent")) {
      const answer = synthesis++ === 0 ? pageAudio : (repair[synthesis - 2] ?? pageAudio)
      return answer()
    }
    // The recording holds the second sentence only.
    if (String(url).includes("/audio/transcriptions")) return Response.json({ text: "Neighbor", duration: 2, words: [{ word: "Neighbor", start: 0, end: 1.9 }] })
    throw new Error(`Unexpected provider URL: ${url}`)
  })
  await createStageRunner().run(label, { booksDir: root, promptsDir, configPath: configPath(), fromStage: "speech", toStage: "speech",
    credentials: { gemini: { apiKey: "fixture" }, openai: { apiKey: "fixture" } } }, { emit: () => {} })
  expect(synthesisCalls()).toHaveLength(1)
  expect(audio()!.data.failed?.map((item) => item.textId)).toEqual(["pg001_t001"])
}
const neighbourFile = () => {
  const entry = audio()!.data.entries.find((item) => item.textId === "pg001_t002")!
  return { entry, bytes: fs.readFileSync(path.join(root, label, "audio", "en", entry.fileName)) }
}

it("AC-11: repairs a gap with one single-entry call", async () => {
  await runWithGap([])
  const before = neighbourFile()

  const response = await generate({ alignment: true })

  expect(response.status, await response.clone().text()).toBe(200)
  expect(synthesisCalls()).toHaveLength(2)
  const body = JSON.parse(String(synthesisCalls()[1][1]?.body))
  expect(String(synthesisCalls()[1][0])).toContain("gemini-2.5-flash-preview-tts")
  expect(body.contents[0].parts[0].text).toBe("Hello")
  expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe("Kore")
  expect(audio()!.data.entries.find((entry) => entry.textId === "pg001_t001")).toMatchObject({ pageBatchFallback: "single-item", voice: "Kore" })
  // The neighbour's file, metadata and provenance are untouched.
  expect(neighbourFile().entry).toEqual(before.entry)
  expect(neighbourFile().bytes.equals(before.bytes)).toBe(true)
})

it("AC-11: a repair retried after a 503 calls only the selected entry", async () => {
  await runWithGap([
    () => new Response(JSON.stringify({ error: { message: "The model is overloaded." } }), { status: 503 }),
  ])

  const response = await generate({ alignment: true })

  expect(response.status, await response.clone().text()).toBe(200)
  // The page request, the 503 and its retry: three in all, two for the repair.
  expect(synthesisCalls()).toHaveLength(3)
  for (const [, init] of synthesisCalls().slice(1)) {
    expect(JSON.parse(String(init?.body)).contents[0].parts[0].text).toBe("Hello")
  }
  expect(audio()!.data.failed ?? []).toEqual([])
})

it("AC-11: a failed repair leaves neighbours unchanged", async () => {
  await runWithGap([() => Response.json({ candidates: [{ finishReason: "SAFETY" }] })])
  const before = { output: audio()!, neighbour: neighbourFile() }

  const response = await generate({ alignment: true })

  expect(response.status).toBe(502)
  expect(await response.text()).toMatch(/finishReason=SAFETY/)
  // A refusal of this content is final: one request, for this entry.
  expect(synthesisCalls()).toHaveLength(2)
  // Nothing was published: same version, same entries, same failure record.
  expect(audio()).toEqual(before.output)
  expect(neighbourFile().bytes.equals(before.neighbour.bytes)).toBe(true)
})

it("AC-11: a later run keeps the repaired entry", async () => {
  await runWithGap([])
  expect((await generate({ alignment: true })).status).toBe(200)
  const repaired = audio()!.data.entries.find((entry) => entry.textId === "pg001_t001")!
  const calls = synthesisCalls().length

  await createStageRunner().run(label, { booksDir: root, promptsDir, configPath: configPath(), fromStage: "speech", toStage: "speech",
    credentials: { gemini: { apiKey: "fixture" }, openai: { apiKey: "fixture" } } }, { emit: () => {} })

  // No request, and the entry is still the single-entry repair, not a slice of
  // the cached page recording.
  expect(synthesisCalls()).toHaveLength(calls)
  expect(audio()!.data.entries.find((entry) => entry.textId === "pg001_t001")).toMatchObject({
    fileName: repaired.fileName,
    pageBatchFallback: "single-item",
  })
  expect(audio()!.data.failed ?? []).toEqual([])
})

const runSpeech = () => createStageRunner().run(label, { booksDir: root, promptsDir, configPath: configPath(), fromStage: "speech", toStage: "speech",
  credentials: { gemini: { apiKey: "fixture" }, openai: { apiKey: "fixture" } } }, { emit: () => {} })
const readSpeech = async () => (await (await createTTSRoutes(root, configPath(), undefined, promptsDir).request(`/books/${label}/tts`)).json()) as TTSReadResponse

// SPEC-0018 AC-6. When the page recording holds a sentence the transcriber did
// not hear, the sentence's place in the recording is worked out from its
// neighbours. The audio is kept, and it is recorded and shown as estimated: it
// may start late, end early or carry a neighbour's words, and only a listen tells.
it("AC-6: preserves only real audio with truthful alignment", async () => {
  const db = storage()
  try { db.putNodeData("text-catalog", "book", { entries: [{ id: "pg001_t001", text: "Hello world" }, { id: "pg001_t002", text: "mumbled aside" }, { id: "pg001_t003", text: "Goodbye now" }], generatedAt: "fixture" }) }
  finally { db.close() }
  transport.mockImplementation(async (url) => {
    if (String(url).includes(":generateContent")) return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;rate=24000", data: Buffer.alloc(144000).toString("base64") } }] } }] })
    // The middle sentence was narrated but not heard by the transcriber.
    if (String(url).includes("/audio/transcriptions")) return Response.json({ text: "Hello world Goodbye now", duration: 3, words: [{ word: "Hello", start: 0, end: 0.4 }, { word: "world", start: 0.4, end: 0.8 }, { word: "Goodbye", start: 2, end: 2.4 }, { word: "now", start: 2.4, end: 2.8 }] })
    throw new Error(`Unexpected provider URL: ${url}`)
  })

  await runSpeech()

  const stored = audio()!.data
  expect(stored.failed ?? []).toEqual([])
  expect(stored.entries.map((entry) => [entry.textId, entry.alignment])).toEqual([
    ["pg001_t001", undefined],
    ["pg001_t002", "interpolated"],
    ["pg001_t003", undefined],
  ])
  // The Speech view is told, so it can mark the entry.
  const read = await readSpeech()
  expect(read.languages.en.entries.map((entry) => [entry.textId, entry.alignment])).toEqual([
    ["pg001_t001", undefined],
    ["pg001_t002", "interpolated"],
    ["pg001_t003", undefined],
  ])
})

// SPEC-0018 AC-5. A text id that appears twice on a page is narrated once, and
// the repeat is reported to the Speech view as a fault in the book's data
// instead of being dropped without a word.
it("AC-5: a repeated text id is narrated once and reported to the Speech view", async () => {
  await runSpeech()
  expect((await readSpeech()).languages.en.duplicateTextIds).toBeUndefined()

  const db = storage()
  try {
    const catalog = db.getLatestNodeData("core-tts-catalog", "en")!.data as { entries: Array<{ id: string }> }
    db.putNodeData("core-tts-catalog", "en", { ...catalog, entries: [...catalog.entries, catalog.entries[0]] })
  } finally { db.close() }

  const read = await readSpeech()
  expect(read.languages.en.duplicateTextIds).toEqual(["pg001_t001"])
  expect(read.languages.en.entries.map((entry) => entry.textId)).toEqual(["pg001_t001", "pg001_t002"])
})
