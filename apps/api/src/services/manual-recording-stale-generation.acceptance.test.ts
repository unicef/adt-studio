// #1204 / #747 acceptance: a manual recording uploaded while a Speech run is
// still waiting on the provider must survive that run's late completion and a
// later Speech run. Real stage runner, real upload route, real book storage in
// a temp directory; only the provider transport (global fetch) is stubbed.
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
import type { ProgressEvent, TTSOutput } from "@adt/types"
import { catalogOutputs } from "./catalog-output-service.js"
import { createStageRunner } from "./stage-runner.js"
import { createTTSRoutes } from "../routes/tts.js"

const label = "manual-vs-late-speech"
const promptsDir = path.resolve("prompts")
const HELD = "pg001_t001"
const OTHER = "pg001_t002"
const recording = Buffer.from("RIFF-manual-recording-bytes")
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex")

let root = ""
const transport = vi.fn<typeof fetch>()
let releaseHeld: () => void = () => {}

type TtsRow = { version: number; data: TTSOutput }
function withStorage<T>(read: (db: ReturnType<typeof createBookStorage>) => T): T {
  const db = createBookStorage(label, root)
  try { return read(db) } finally { db.close() }
}
const latestAudio = () => withStorage((db) => db.getLatestNodeData("tts", "en") as TtsRow | null)
const audioHistory = () => withStorage((db) => db.getAllNodeVersions("tts", "en") as TtsRow[])
const audioFile = (fileName: string) => fs.readFileSync(path.join(root, label, "audio", "en", fileName))
const speechCalls = () => transport.mock.calls.filter(([url]) => String(url).endsWith("/audio/speech"))
  .map(([, init]) => (JSON.parse(String(init?.body)) as { input: string }).input)

function runSpeech(events: ProgressEvent[]) {
  return createStageRunner().run(label, { booksDir: root, promptsDir, fromStage: "speech", toStage: "speech",
    credentials: { openai: { apiKey: "stub-openai-key" } } }, { emit: (event) => { events.push(event) } })
}

async function uploadRecording() {
  const form = new FormData()
  form.set("textId", HELD)
  form.set("language", "en")
  form.set("audio", new File([recording], "my-reading.wav", { type: "audio/wav" }))
  const status = withStorage((db) => catalogOutputs(db, label, root, promptsDir)
    .find((output) => output.identity.kind === "audio" && output.identity.id === HELD && output.identity.language === "en" && output.identity.voiceSlot === "primary"))
  expect(status, "the Speech view offers a baseline for the held clip").toBeDefined()
  form.set("baseline", JSON.stringify({ identity: status!.identity, signature: status!.signature, contentHash: status!.contentHash }))
  return createTTSRoutes(root, undefined, undefined, promptsDir).request(`/books/${label}/tts/upload-one`, { method: "POST", body: form })
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-manual-vs-late-speech-"))
  withStorage((db) => {
    db.putNodeData("metadata", "book", { language_code: "en" })
    db.putNodeData("text-catalog", "book", { entries: [
      { id: HELD, text: "Hello", locations: [{ pageId: "pg001", sectionId: "s1" }] },
      { id: OTHER, text: "World", locations: [{ pageId: "pg001", sectionId: "s1" }] },
    ], generatedAt: "seed" })
    fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), "editing_language: en\noutput_languages: [en]\ncore_tts:\n  language_normalization: false\n  latex_to_speech: false\nspeech:\n  default_provider: openai\n  batch_by_page: false\n  word_highlighting: false\n")
  })
  let held = true
  const gate = new Promise<void>((resolve) => { releaseHeld = () => { held = false; resolve() } })
  transport.mockReset().mockImplementation(async (url, init) => {
    if (!String(url).endsWith("/audio/speech")) throw new Error(`Unexpected provider URL: ${String(url)}`)
    const input = (JSON.parse(String(init?.body)) as { input: string }).input
    if (input === "Hello" && held) await gate
    return new Response(Buffer.from(`generated:${input}`), { status: 200, headers: { "Content-Type": "audio/mpeg" } })
  })
  vi.stubGlobal("fetch", transport)
  vi.stubEnv("OPENAI_API_KEY", undefined)
})

afterEach(() => {
  releaseHeld()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

it("keeps a recording uploaded during an in-flight Speech run when the held clip completes late, and a later run reuses it", async () => {
  // 1. Speech run starts; the provider answers "World" but holds "Hello".
  const lateEvents: ProgressEvent[] = []
  const lateRun = runSpeech(lateEvents).then(() => "resolved" as const, (error: unknown) => error)
  await vi.waitFor(() => expect(speechCalls()).toEqual(expect.arrayContaining(["Hello", "World"])))
  expect(latestAudio(), "nothing published while the run is in flight").toBeNull()

  // 2. The user uploads their own recording for the held clip through the real route.
  const response = await uploadRecording()
  expect(response.status, await response.clone().text()).toBe(201)
  const uploaded = await response.json() as { version: number; entry: { fileName: string; audioHash: string } }
  const afterUpload = latestAudio()!
  expect(afterUpload.version).toBe(uploaded.version)
  const manual = afterUpload.data.entries.find((entry) => entry.textId === HELD)!
  expect(manual).toMatchObject({ provider: "manual", source: "manual", fileName: uploaded.entry.fileName, audioHash: sha256(recording) })

  // 3. The provider finally answers the held clip; the stale run must not publish over the upload.
  releaseHeld()
  const outcome = await lateRun
  // Either publication guard may refuse (today the speech version guard fires
  // first; assertOutputPublication backs it up). Both promise preservation.
  const refusal = /changed during generation\. Previous output has been preserved\.$/
  expect(outcome).toBeInstanceOf(Error)
  expect((outcome as Error).message).toMatch(refusal)
  expect(lateEvents).toContainEqual({ type: "stage-error", stage: "speech", error: (outcome as Error).message })
  expect(lateEvents.flatMap((event) => event.type === "llm-log" ? [event.itemId] : []).sort()).toEqual([HELD, OTHER])
  expect(latestAudio(), "current manifest is exactly the upload's version").toEqual(afterUpload)
  expect(audioHistory().map((row) => row.version)).toEqual([uploaded.version])
  expect(audioFile(manual.fileName)).toEqual(recording)
  expect(sha256(audioFile(manual.fileName))).toBe(manual.audioHash)
  expect(manual.fileName).toContain(manual.audioHash!)

  // 4. A later Speech run does not ask the provider for the uploaded clip, keeps its
  //    entry and bytes, and only appends a version; the upload's version stays in history.
  transport.mockClear()
  const laterEvents: ProgressEvent[] = []
  await runSpeech(laterEvents)
  expect(laterEvents.filter((event) => event.type === "step-error")).toEqual([])
  // llm-log is emitted for cache hits too, so this also rules out reusing the
  // late run's cached synthesis of the held clip.
  expect(laterEvents.flatMap((event) => event.type === "llm-log" ? [event.itemId] : [])).not.toContain(HELD)
  expect(speechCalls()).not.toContain("Hello")
  const after = latestAudio()!
  expect(after.version).toBeGreaterThan(uploaded.version)
  expect(after.data.entries.find((entry) => entry.textId === HELD)).toEqual(manual)
  const generated = after.data.entries.find((entry) => entry.textId === OTHER)!
  expect(generated).toMatchObject({ provider: "openai", source: "ai" })
  expect(audioFile(generated.fileName).toString()).toBe("generated:World")
  expect(audioFile(manual.fileName)).toEqual(recording)
  const history = audioHistory()
  expect(history.map((row) => row.version)).toEqual([uploaded.version, after.version])
  expect(history[0]).toEqual(afterUpload)
  for (const row of history) {
    for (const entry of row.data.entries.filter((item) => item.textId === HELD)) {
      expect(audioFile(entry.fileName), `v${row.version} never references generated bytes for the held clip`).toEqual(recording)
    }
  }
})
