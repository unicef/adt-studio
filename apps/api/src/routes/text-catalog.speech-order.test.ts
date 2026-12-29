import { describe, it, expect, beforeEach, afterEach } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createBookStorage } from "@adt/storage"
import type { CoreTtsCatalogEntry } from "@adt/types"
import { createTextCatalogRoutes } from "./text-catalog.js"

// #1204 / #747: a pending display translation and its speech-text edit are
// saved separately (and race in the aggregate Save). Neither order may
// silently replace the manual speech edit or another writer's entry.

let tmpDir: string
beforeEach(() => { tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-speech-order-")) })
afterEach(() => { fs.rmSync(tmpDir, { recursive: true, force: true }) })

const ID = "pg001_t001"
const OTHER = "pg001_t002"

type Read = {
  version: number
  translations: Record<string, { version: number; sourceSignature: string }>
  speechTexts: Record<string, { version: number; sourceSignature: string; entries: CoreTtsCatalogEntry[] }>
}

const speechEntry = (id: string, text: string): CoreTtsCatalogEntry => ({
  id, displayText: text, speechText: text, changed: false, transformations: [], status: "ready",
  generation: { mode: "unchanged", generatedAt: "2026-08-05T00:00:00.000Z", enabledTransformations: [], sourceTextHash: "s", contextHash: "c" },
})

function seed(label: string) {
  const storage = createBookStorage(label, tmpDir)
  try {
    storage.putExtractedPage({
      pageId: "pg001", pageNumber: 1, text: "Page text", positionedText: { drawItems: [], pageWidth: 8, pageHeight: 6, renderWidth: 8, renderHeight: 6 },
      pageImage: { pageId: "pg001", imageId: "pg001_page", buffer: Buffer.from("fake"), format: "png", hash: "h", width: 8, height: 6 },
      images: [],
    })
    storage.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [{ sectionId: "pg001_sec001", sectionType: "content", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [] }] })
    storage.putNodeData("web-rendering", "pg001", { sections: [{ sectionIndex: 0, sectionId: "pg001_sec001", sectionType: "content", reasoning: "", html: `<p data-id="${ID}">Hello world</p><p data-id="${OTHER}">Goodbye</p>` }] })
    storage.putNodeData("text-catalog-translation", "es", { entries: [{ id: ID, text: "Hola mundo" }, { id: OTHER, text: "Adiós" }], generatedAt: "2026-08-05T00:00:00.000Z" })
    storage.putNodeData("core-tts-catalog", "es", {
      language: "es", generatedAt: "2026-08-05T00:00:00.000Z",
      entries: [speechEntry(ID, "Hola mundo"), speechEntry(OTHER, "Adiós")],
    })
    storage.putNodeData("tts", "es", { entries: [{ textId: ID, language: "es", fileName: "uploaded.mp3", voice: "uploaded", model: "uploaded", cached: false, provider: "manual" }], generatedAt: "2026-08-05T00:00:00.000Z" })
  } finally { storage.close() }
  fs.writeFileSync(path.join(tmpDir, label, "config.yaml"), "output_languages: [en, es]\n")
}

function client(label: string) {
  const app = createTextCatalogRoutes(tmpDir)
  const read = async () => await (await app.request(`/books/${label}/text-catalog`)).json() as Read
  // Each editor captures its own guards from the GET when editing starts
  // (LanguageView `pendingVersions`, CoreTtsSpeechEditor `baseline`).
  const translationGuard = (r: Read) => ({ baseVersion: r.translations.es.version, sourceVersion: r.version, sourceSignature: r.translations.es.sourceSignature })
  const speechGuard = (r: Read) => ({ baseVersion: r.speechTexts.es.version, sourceSignature: r.speechTexts.es.sourceSignature })
  const saveTranslation = (text: string, g: ReturnType<typeof translationGuard>) =>
    app.request(`/books/${label}/text-catalog-translation/es`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries: [{ id: ID, text }, { id: OTHER, text: "Adiós" }], ...g }),
    })
  const saveSpeech = (id: string, speechText: string, g: ReturnType<typeof speechGuard>) =>
    app.request(`/books/${label}/core-tts-catalog/es/${id}`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ speechText, ...g }),
    })
  return { read, translationGuard, speechGuard, saveTranslation, saveSpeech }
}

function snapshot(label: string) {
  const storage = createBookStorage(label, tmpDir)
  try {
    const speech = storage.getLatestNodeData("core-tts-catalog", "es")
    return {
      translation: storage.getLatestNodeData("text-catalog-translation", "es"),
      speech,
      entry: (id: string) => (speech?.data as { entries: CoreTtsCatalogEntry[] }).entries.find(entry => entry.id === id),
      speechHistory: storage.getAllNodeVersions("core-tts-catalog", "es").map(row => row.version),
      tts: storage.getLatestNodeData("tts", "es"),
    }
  } finally { storage.close() }
}

/** Another writer marks this entry reviewed: same speech text, new version. */
function markReviewed(label: string, id: string) {
  const storage = createBookStorage(label, tmpDir)
  try {
    const current = storage.getLatestNodeData("core-tts-catalog", "es")!.data as { entries: CoreTtsCatalogEntry[] }
    storage.putNodeData("core-tts-catalog", "es", { ...current, entries: current.entries.map(entry => entry.id === id ? { ...entry, review: { signature: "sig", contentHash: "hash", action: "checked" } } : entry) })
  } finally { storage.close() }
}

describe("#747 pending translation and speech-text save ordering", () => {
  it("speech first, then translation: the manual speech edit survives as ready/manual with history", async () => {
    const label = "speech-then-translation"
    seed(label)
    const { read, translationGuard, speechGuard, saveTranslation, saveSpeech } = client(label)
    const opened = await read()

    expect((await saveSpeech(ID, "Hola, mundo entero", speechGuard(opened))).status).toBe(200)
    expect((await saveTranslation("Hola mundo entero", translationGuard(opened))).status).toBe(200)

    const after = snapshot(label)
    expect(after.translation?.data).toMatchObject({ entries: [{ id: ID, text: "Hola mundo entero", source: "manual" }, { id: OTHER, text: "Adiós" }] })
    expect(after.entry(ID)).toMatchObject({ speechText: "Hola, mundo entero", status: "ready", source: "manual", generation: { mode: "manual" } })
    expect(after.speechHistory).toEqual([1, 2])
    expect(after.tts).toMatchObject({ version: 1, data: { entries: [{ textId: ID, provider: "manual" }] } })
  })

  it("translation first, then speech: the stale source is refused exactly, nothing is published, and the refreshed source accepts the draft", async () => {
    const label = "translation-then-speech"
    seed(label)
    const { read, translationGuard, speechGuard, saveTranslation, saveSpeech } = client(label)
    const opened = await read()

    expect((await saveTranslation("Hola mundo entero", translationGuard(opened))).status).toBe(200)
    const refused = await saveSpeech(ID, "Hola, mundo entero", speechGuard(opened))
    expect(refused.status).toBe(409)
    expect(await refused.text()).toBe("Source or settings changed. Your draft has not been saved. Refresh before retrying.")
    expect(snapshot(label).speechHistory).toEqual([1])

    // The Studio retry: the draft's own base version, the refreshed source receipt.
    const refreshed = await read()
    expect(refreshed.speechTexts.es.sourceSignature).not.toBe(opened.speechTexts.es.sourceSignature)
    const retry = await saveSpeech(ID, "Hola, mundo entero", { ...speechGuard(opened), sourceSignature: refreshed.speechTexts.es.sourceSignature })
    expect(retry.status).toBe(200)
    const after = snapshot(label)
    expect(after.entry(ID)).toMatchObject({ speechText: "Hola, mundo entero", status: "ready", generation: { mode: "manual" } })
    expect(after.speechHistory).toEqual([1, 2])
    expect(after.translation?.data).toMatchObject({ entries: [{ id: ID, text: "Hola mundo entero" }, { id: OTHER, text: "Adiós" }] })
    expect(after.tts).toMatchObject({ version: 1, data: { entries: [{ textId: ID, provider: "manual" }] } })
  })

  it("refuses the retry when another writer changed this entry's metadata but not its speech text", async () => {
    const label = "same-text-review"
    seed(label)
    const { read, translationGuard, speechGuard, saveTranslation, saveSpeech } = client(label)
    const opened = await read()

    expect((await saveTranslation("Hola mundo entero", translationGuard(opened))).status).toBe(200)
    expect((await saveSpeech(ID, "Mine", speechGuard(opened))).status).toBe(409)
    markReviewed(label, ID)
    const refreshed = await read()
    expect(refreshed.speechTexts.es.entries.find(entry => entry.id === ID)?.speechText).toBe("Hola mundo")

    const retry = await saveSpeech(ID, "Mine", { ...speechGuard(opened), sourceSignature: refreshed.speechTexts.es.sourceSignature })
    expect(retry.status).toBe(409)
    expect(await retry.text()).toBe("Speech text changed. Refresh before saving.")
    const after = snapshot(label)
    expect(after.speechHistory).toEqual([1, 2])
    expect(after.entry(ID)).toMatchObject({ speechText: "Hola mundo", review: { action: "checked" } })
  })

  it("merges the retry when another writer changed only a different entry", async () => {
    const label = "other-entry"
    seed(label)
    const { read, translationGuard, speechGuard, saveTranslation, saveSpeech } = client(label)
    const opened = await read()

    expect((await saveSpeech(OTHER, "Adiós, amigo", speechGuard(opened))).status).toBe(200)
    expect((await saveTranslation("Hola mundo entero", translationGuard(opened))).status).toBe(200)
    expect((await saveSpeech(ID, "Mine", speechGuard(opened))).status).toBe(409)
    const refreshed = await read()

    const retry = await saveSpeech(ID, "Mine", { ...speechGuard(opened), sourceSignature: refreshed.speechTexts.es.sourceSignature })
    expect(retry.status).toBe(200)
    const after = snapshot(label)
    expect(after.speechHistory).toEqual([1, 2, 3])
    expect(after.entry(ID)).toMatchObject({ speechText: "Mine", generation: { mode: "manual" } })
    expect(after.entry(OTHER)).toMatchObject({ speechText: "Adiós, amigo", generation: { mode: "manual" } })
  })
})
