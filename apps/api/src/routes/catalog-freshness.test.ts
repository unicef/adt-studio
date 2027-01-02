import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createBookStorage, openBookDb, withBookWriter, storeImmutableAsset, publishSpeechOutput, restoreSpeechOutput } from "@adt/storage"
import { outputEvidence, reconcileTextCatalog, packageAdtWeb, computePackagingInputHash, loadBookConfig, buildTextCatalogSnapshot } from "@adt/pipeline"
import type { OutputStatus, TextCatalogOutput } from "@adt/types"
import { createOutputRoutes } from "./outputs.js"
import { createPageRoutes } from "./pages.js"
import { createTextCatalogRoutes } from "./text-catalog.js"
import { bookWriterMiddleware } from "../middleware/book-writer.js"
import { errorHandler } from "../middleware/error-handler.js"

let root: string
let app: Hono
const label = "freshness"
const prompts = path.resolve("prompts")
const rendering = (text = "Hello", css = "") => ({ sections: [{ sectionIndex: 0, sectionType: "text", reasoning: "", html: `<section data-section-id="pg001_sec001" class="${css}"><p data-id="pg001_t001">${text}</p><p data-id="pg001_t002">Neighbor</p><img data-id="pg001_im001" /></section>` }] })
function storage() { return createBookStorage(label, root) }
async function outputs(): Promise<OutputStatus[]> { const response = await app.request(`/books/${label}/outputs`); expect(response.status).toBe(200); return (await response.json()).outputs }
async function send(url: string, body: unknown, method = "PUT") {
  const page = /^pages\/([^/]+)\/rendering$/.exec(url)
  if (page && method === "PUT" && fs.existsSync(path.join(root, label, `${label}.db`))) {
    const db = storage()
    try { body = { baseVersion: db.getSelectedNodeVersion("web-rendering", page[1]) ?? 0, ...(body as object) } }
    finally { db.close() }
  }
  return app.request(`/books/${label}/${url}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-catalog-freshness-"))
  const db = storage()
  db.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "Hello", pageImage: { imageId: "pg001_page", buffer: Buffer.from("page"), format: "png", hash: "page", width: 100, height: 100 }, images: [{ imageId: "pg001_im001", buffer: Buffer.from("image"), format: "png", hash: "image", width: 20, height: 20 }] })
  db.putNodeData("metadata", "book", { language_code: "en" })
  db.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [{ sectionId: "pg001_sec001", sectionType: "text", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [{ nodeId: "pg001_t001", role: "body_text", text: "Hello", isPruned: false }] }] })
  db.putNodeData("web-rendering", "pg001", rendering())
  db.putNodeData("image-captioning", "pg001", { captions: [{ imageId: "pg001_im001", caption: "A picture", reasoning: "", source: "manual" }] })
  db.putNodeData("text-catalog-translation", "fr", { entries: [{ id: "pg001_t001", text: "Bonjour", source: "manual" }, { id: "pg001_t002", text: "Voisin" }], generatedAt: "before" })
  reconcileTextCatalog(db)
  fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), "output_languages: [en, fr]\neasy_read:\n  enabled: true\n")
  db.close()
  app = new Hono().use("/books/:label/*", bookWriterMiddleware(root))
    .route("/", createOutputRoutes(root, prompts))
    .route("/", createTextCatalogRoutes(root, prompts))
    .route("/", createPageRoutes(root, prompts, path.resolve("assets")))
  app.onError(errorHandler)
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

describe("catalog freshness through real API/storage boundaries", () => {
  it("projects actual page/section pairs for shared text, image outputs and legacy conflicts", async () => {
    const db = storage()
    db.putExtractedPage({ pageId: "pg002", pageNumber: 2, text: "Second", pageImage: { imageId: "pg002_page", buffer: Buffer.from("page2"), format: "png", hash: "page2", width: 100, height: 100 }, images: [] })
    db.putNodeData("page-sectioning", "pg002", { reasoning: "", sections: [{ sectionId: "other-owner", sectionType: "text", backgroundColor: "white", textColor: "black", pageNumber: 2, isPruned: false, nodes: [] }] })
    db.putNodeData("web-rendering", "pg002", { sections: [{ sectionIndex: 0, sectionId: "other-owner", sectionType: "text", reasoning: "", html: '<section data-section-id="other-owner"><p data-id="pg001_t001">Conflicting legacy text</p><img data-id="pg001_im001" /></section>' }] })
    db.close()
    const projection = await (await app.request(`/books/${label}/outputs`)).json()
    const pairs = (item: { locations: { pageId?: string; sectionId?: string }[] }) => item.locations.map(({ pageId, sectionId }) => ({ pageId, sectionId }))
    const expected = [{ pageId: "pg001", sectionId: "pg001_sec001" }, { pageId: "pg002", sectionId: "other-owner" }]
    for (const [kind, id] of [["translation", "pg001_t001"], ["caption", "pg001_im001"], ["image-translation", "pg001_im001"], ["audio", "pg001_t001"]]) {
      const item = projection.outputs.find((output: OutputStatus) => output.identity.kind === kind && output.identity.id === id)
      expect(item, kind).toBeDefined()
      expect(pairs(item)).toEqual(expected)
    }
    expect(pairs(projection.conflicts[0])).toEqual(expected)
  })
  it("AC-24 rejects a new rendered image id ending in _audio", async () => {
    const body = rendering()
    body.sections[0].html = body.sections[0].html.replace("</section>", '<img data-id="pg001_im999_audio" /></section>')
    const response = await send("pages/pg001/rendering", body)
    expect(response.status).toBe(409)
  })

  it("AC-24 preserves a pre-existing legacy image id ending in _audio", async () => {
    const body = rendering()
    body.sections[0].html = body.sections[0].html.replace("</section>", '<img data-id="pg001_im999_audio" /></section>')
    const db = storage()
    try { db.putNodeData("web-rendering", "pg001", body) } finally { db.close() }
    const response = await send("pages/pg001/rendering", body)
    expect(response.status).toBe(200)
  })

  it("AC-11 accepts unchanged image identity after an external same-name edit", () => {
    const db = storage()
    try {
      const image = path.join(db.bookDir!, db.getImageMeta("pg001_im001")!.relativePath)
      const timestamp = new Date("2026-01-01T00:00:00Z")
      fs.utimesSync(image, timestamp, timestamp)
      const hash = () => computePackagingInputHash({ storage: db, bookDir: db.bookDir!, label, language: "en", outputLanguages: ["en"], title: "Test", webAssetsDir: path.resolve("assets/adt"), config: {}, booksRoot: root })
      const before = hash()
      fs.writeFileSync(image, "other")
      fs.utimesSync(image, timestamp, timestamp)
      expect(hash()).toBe(before)
    } finally { db.close() }
  })
  it.each(["ai", "manual"] as const)("AC-2/15 persists only the affected %s translation's attention through Save, review and reopening", async (source) => {
    const initial = await outputs()
    const target = initial.find((item) => item.identity.kind === "translation" && item.identity.id === "pg001_t001" && item.identity.language === "fr")!
    const db = storage()
    const previous = db.getLatestNodeData("text-catalog-translation", "fr")!.data as TextCatalogOutput
    db.putNodeData("text-catalog-translation", "fr", { ...previous, entries: previous.entries.map((entry) => entry.id === target.identity.id ? { ...entry, source, input: outputEvidence(target.signature, entry.text) } : entry) })
    db.markStepCompleted("catalog-translation")
    db.close()
    const read = async () => (await (await app.request(`/books/${label}/outputs`)).json())
    const before = await read()
    const other = before.outputs.filter((item: OutputStatus) => item.identity.kind === "translation" && item.identity.id !== target.identity.id)
    expect((await send("pages/pg001/rendering", rendering("Changed source"))).status).toBe(200)
    const changed = await read()
    expect(changed.outputs.filter((item: OutputStatus) => item.identity.kind === "translation" && item.identity.id !== target.identity.id)).toEqual(other)
    const output = changed.outputs.find((item: OutputStatus) => item.identity.kind === "translation" && item.identity.id === target.identity.id && item.identity.language === "fr")
    expect(output).toMatchObject({ text: "Bonjour", current: false, protected: source === "manual", updateNeeded: source === "ai" })
    const category = source === "manual" ? "reviews" : "updates"
    expect(changed.summaries.stages.translate[category]).toBe(before.summaries.stages.translate[category] + 1)
    expect(changed.summaries.stages.translate.missing).toBe(before.summaries.stages.translate.missing)
    const reopened = storage()
    expect(reopened.getStepRuns().find((step) => step.step === "catalog-translation")?.status).toBe("done")
    reopened.close()
    if (source === "manual") {
      expect((await send("outputs/review", { identity: output.identity, signature: output.signature, contentHash: output.contentHash, action: "keep" }, "POST")).status).toBe(200)
      const reviewed = await read()
      expect(reviewed.summaries.stages.translate).toEqual(before.summaries.stages.translate)
      expect(reviewed.outputs.find((item: OutputStatus) => item.identity.kind === "translation" && item.identity.id === target.identity.id && item.identity.language === "fr")).toMatchObject({ text: "Bonjour", manual: true, protected: true, current: true })
    }
  })
  it("AC-1/15 preserves completed attempts on cosmetic Save and derives attention from actual inputs", async () => {
    const db = storage()
    for (const step of ["web-rendering", "catalog-translation", "core-tts-catalog", "tts", "word-timestamps", "package-web"] as const) db.markStepCompleted(step)
    const attempts = db.getStepRuns()
    db.close()
    const before = await outputs()
    const provider = vi.fn(() => { throw new Error("Save must not call a provider") })
    vi.stubGlobal("fetch", provider)
    expect((await send("pages/pg001/rendering", rendering("Hello", "cosmetic"))).status).toBe(200)
    const reopened = storage()
    expect(reopened.getStepRuns()).toEqual(attempts)
    reopened.close()
    expect(await outputs()).toEqual(before)
    expect(provider).not.toHaveBeenCalled()
  })
  it("uses recorded media identity without reading bytes and notices missing files", async () => {
    const db = storage()
    db.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "Hello", pageImage: { imageId: "pg001_page", buffer: Buffer.from("page"), format: "png", hash: "page", width: 100, height: 100 }, images: [1, 2, 3].map((i) => ({ imageId: `pg001_im00${i}`, buffer: Buffer.from(`image ${i}`), format: "png", hash: `image-${i}`, width: 20, height: 20 })) })
    const next = rendering()
    next.sections[0].html = next.sections[0].html.replace('</section>', '<img data-id="pg001_im002"/><img data-id="pg001_im003"/></section>')
    db.putNodeData("web-rendering", "pg001", next)
    const pageFile = path.join(db.bookDir!, db.getImageMeta("pg001_page")!.relativePath)
    const asset = storeImmutableAsset(db.bookDir!, ["audio", "fr"], "shared", "mp3", Buffer.from("shared recording"))
    const audioFile = path.join(db.bookDir!, "audio", "fr", asset.fileName)
    publishSpeechOutput(db, "fr", { entries: ["pg001_t001", "pg001_t002"].map((textId) => ({ textId, language: "fr", fileName: asset.fileName, audioHash: asset.contentHash, source: "manual", provider: "manual", model: "manual", voice: "manual", cached: false })), generatedAt: "before" })
    db.close()
    const reads = vi.spyOn(fs, "readFileSync")
    try {
      const before = await outputs()
      const caption = (items: OutputStatus[]) => items.find((item) => item.identity.kind === "caption" && item.identity.id === "pg001_im001")!
      const audio = (items: OutputStatus[]) => items.filter((item) => item.identity.kind === "audio" && item.identity.language === "fr" && ["pg001_t001", "pg001_t002"].includes(item.identity.id))
      expect(caption(before)).toBeDefined()
      expect(audio(before)).toHaveLength(2)
      const count = (file: string) => reads.mock.calls.filter(([input]) => String(input) === file || String(input) === fs.realpathSync(file)).length
      expect(count(pageFile)).toBe(0)
      expect(count(audioFile)).toBe(0)
      fs.writeFileSync(pageFile, "changed page")
      fs.writeFileSync(audioFile, "corrupt recording")
      const after = await outputs()
      expect(caption(after).signature).toBe(caption(before).signature)
      expect(audio(after)).toHaveLength(2)
      expect(audio(after).every((item) => item.usable)).toBe(true)
      fs.unlinkSync(audioFile)
      const missing = await outputs()
      expect(audio(missing)).toHaveLength(2)
      expect(audio(missing).every((item) => !item.usable)).toBe(true)
    } finally { reads.mockRestore() }
  })

  it("opens legacy conflicting IDs with one warning, permits an unchanged save and rejects a new conflict atomically", async () => {
    const legacy = rendering()
    legacy.sections.push({ ...legacy.sections[0], sectionIndex: 1, sectionId: "pg001_sec002", html: '<p data-id="pg001_t001">A different legacy copy</p>' })
    const db = storage()
    const source = db.getLatestNodeData("page-sectioning", "pg001")!.data as import("@adt/types").PageSectioningOutput
    db.putNodeData("page-sectioning", "pg001", { ...source, sections: [...source.sections, { ...source.sections[0], sectionId: "pg001_sec002" }] })
    db.putNodeData("web-rendering", "pg001", legacy)
    const retained = db.getLatestNodeData("text-catalog-translation", "fr")
    // SPEC-0002 effective no-op: an unchanged Save returns the existing version
    // and writes nothing, so the exact raw stored rendering, its selected
    // pointer and its history are the oracle (not a GET-hydrated projection).
    const rawSnapshot = (s: ReturnType<typeof storage>) => ({
      latest: s.getLatestNodeData("web-rendering", "pg001"),
      selected: s.getSelectedNodeVersion("web-rendering", "pg001"),
      history: s.getAllNodeVersions("web-rendering", "pg001"),
    })
    const beforeSave = rawSnapshot(db)
    db.close()
    expect((await app.request(`/books/${label}/pages/pg001`)).status).toBe(200)
    const projected = await (await app.request(`/books/${label}/outputs`)).json()
    expect(projected.conflicts).toHaveLength(1)
    expect(projected.conflicts[0].id).toBe("pg001_t001")
    expect((await app.request(`/books/${label}/text-catalog`)).status).toBe(200)
    expect((await send("pages/pg001/rendering", legacy)).status).toBe(200)
    const afterUnchanged = storage()
    expect(rawSnapshot(afterUnchanged)).toEqual(beforeSave)
    expect(afterUnchanged.getLatestNodeData("text-catalog-translation", "fr")).toEqual(retained)
    afterUnchanged.close()
    const changed = structuredClone(legacy)
    changed.sections[1].html = '<p data-id="pg001_t002">New conflicting copy</p>'
    const rejected = await send("pages/pg001/rendering", changed)
    expect(rejected.status).toBe(409)
    expect(await rejected.text()).toContain("pg001_t002")
    const verify = storage()
    expect(rawSnapshot(verify)).toEqual(beforeSave)
    expect(verify.getLatestNodeData("web-rendering", "pg001")?.data).toEqual(legacy)
    expect(verify.getLatestNodeData("text-catalog-translation", "fr")).toEqual(retained)
    verify.close()
  })

  it("a stale save to a deleted book returns 404 without recreating its directory", async () => {
    fs.rmSync(path.join(root, label), { recursive: true })
    const response = await send("pages/pg001/rendering", rendering())
    expect(response.status).toBe(404)
    expect(fs.existsSync(path.join(root, label))).toBe(false)
  })

  it("does not count translation or speech as missing for a decorative image with no caption text", async () => {
    const page = await (await app.request(`/books/${label}/pages/pg001`)).json()
    const response = await send("pages/pg001/image-captioning", { captions: [{ imageId: "pg001_im001", caption: "", decorative: true, reasoning: "" }], baseVersion: page.versions.imageCaptioning, sourceSignature: page.captionSourceSignature })
    expect(response.status, await response.clone().text()).toBe(200)
    const imageOutputs = (await outputs()).filter((output) => output.identity.id === "pg001_im001")
    expect(imageOutputs.find((output) => output.identity.kind === "caption")).toMatchObject({ current: true, usable: true, missing: false })
    expect(imageOutputs.some((output) => ["translation", "preparation", "audio", "timestamps"].includes(output.identity.kind))).toBe(false)
  })

  it("reads Easy Read aloud unless its Read-Aloud Content category is muted, as before this spec", async () => {
    const easyAudio = (items: OutputStatus[]) => items.filter((item) => item.identity.kind === "audio" && item.identity.id.endsWith("_easy_read"))
    const enabled = easyAudio(await outputs())
    expect(enabled.length).toBeGreaterThan(0)
    expect(enabled.every((item) => !item.excluded)).toBe(true)
    const db = storage()
    fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), "output_languages: [en, fr]\neasy_read:\n  enabled: true\nspeech:\n  excluded_categories: [easy-read]\n")
    db.close()
    const muted = easyAudio(await outputs())
    expect(muted.length).toBe(enabled.length)
    expect(muted.every((item) => item.excluded)).toBe(true)
  })

  it("changes only consuming signatures for effective prompt, model and voice edits", async () => {
    const before = await outputs()
    const find = (items: OutputStatus[], kind: string, language?: string) => items.find((output) => output.identity.kind === kind && output.identity.id === (kind === "caption" ? "pg001_im001" : "pg001_t001") && (!language || output.identity.language === language))!
    const db = storage()
    const promptDirectory = path.join(db.bookDir!, "prompts")
    fs.mkdirSync(promptDirectory)
    fs.writeFileSync(path.join(promptDirectory, "translation.liquid"), "A deliberately different effective translation prompt.")
    const promptChanged = await outputs()
    expect(find(promptChanged, "translation", "fr").signature).not.toBe(find(before, "translation", "fr").signature)
    expect(find(promptChanged, "caption").signature).toBe(find(before, "caption").signature)
    expect(find(promptChanged, "audio", "fr").signature).toBe(find(before, "audio", "fr").signature)
    fs.appendFileSync(path.join(db.bookDir!, "config.yaml"), "image_captioning:\n  model: ollama:tinyllama\nspeech:\n  default_provider: openai\n  primary_voices:\n    openai:\n      fr:\n        voice: onyx\n")
    db.close()
    const configured = await outputs()
    expect(find(configured, "caption").signature).not.toBe(find(promptChanged, "caption").signature)
    expect(find(configured, "audio", "fr").signature).not.toBe(find(promptChanged, "audio", "fr").signature)
    expect(find(configured, "audio", "en").signature).toBe(find(promptChanged, "audio", "en").signature)
    expect(find(configured, "translation", "fr").signature).toBe(find(promptChanged, "translation", "fr").signature)
  })

  it("keeps legacy regional-language output visible and reviewable without guessing authorship", async () => {
    const db = storage()
    fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), "output_languages: [en, pt-BR]\n")
    db.putNodeData("text-catalog-translation", "pt_BR", { entries: [{ id: "pg001_t001", text: "Texto legado" }], generatedAt: "old" })
    db.close()
    const status = (await outputs()).find((output) => output.identity.kind === "translation" && output.identity.id === "pg001_t001" && output.identity.language === "pt-BR")!
    expect(status).toMatchObject({ usable: true, protected: true, text: "Texto legado" })
    expect((await send("outputs/review", { identity: status.identity, signature: status.signature, contentHash: status.contentHash, action: "keep" }, "POST")).status).toBe(200)
    const verify = storage()
    const result = verify.getLatestNodeData("text-catalog-translation", "pt_BR")!.data as TextCatalogOutput
    expect(result.entries[0].source).toBeUndefined()
    expect(result.entries[0].review?.action).toBe("keep")
    verify.close()
  })

  it("inherits a neighboring protected translation warning through required preparation context", async () => {
    const first = (await outputs()).find((output) => output.identity.kind === "translation" && output.identity.id === "pg001_t001")!
    expect((await send("outputs/review", { identity: first.identity, signature: first.signature, contentHash: first.contentHash, action: "keep" }, "POST")).status).toBe(200)
    const preparation = (await outputs()).find((output) => output.identity.kind === "preparation" && output.identity.id === "pg001_t001" && output.identity.language === "fr")!
    expect(preparation.warnings).toContainEqual({ reason: "upstream", source: { kind: "translation", id: "pg001_t002", language: "fr" } })
    expect(preparation.current).toBe(false)
  })

  it("edits a legacy locale in place with the normalized source guard and retained history", async () => {
    const db = storage()
    fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), "output_languages: [en, pt-BR]\n")
    db.putNodeData("text-catalog-translation", "pt_BR", { entries: [{ id: "pg001_t001", text: "Texto legado" }], generatedAt: "old" })
    db.close()
    const before = await (await app.request(`/books/${label}/text-catalog`)).json()
    const draft = { entries: [{ id: "pg001_t001", text: "Texto corrigido" }], baseVersion: before.translations.pt_BR.version, sourceVersion: before.version, sourceSignature: before.translations.pt_BR.sourceSignature }
    expect((await send("text-catalog-translation/pt_BR", draft)).status).toBe(200)
    expect((await outputs()).find((output) => output.identity.kind === "translation" && output.identity.id === "pg001_t001" && output.identity.language === "pt-BR")).toMatchObject({ text: "Texto corrigido", manual: true, current: true })
    const current = await (await app.request(`/books/${label}/text-catalog`)).json()
    await send("pages/pg001/rendering", rendering("Changed source"))
    const fresh = await (await app.request(`/books/${label}/text-catalog`)).json()
    expect((await send("text-catalog-translation/pt_BR", { ...draft, baseVersion: current.translations.pt_BR.version, sourceVersion: fresh.version })).status).toBe(409)
    const verify = storage()
    expect(verify.getAllNodeVersions("text-catalog-translation", "pt_BR")).toHaveLength(2)
    expect(verify.getLatestNodeData("text-catalog-translation", "pt-BR")).toBeNull()
    verify.close()
  })

  it("exports usable warnings, omits missing files, respects feature gates, and invalidates packaging after audio publication and restore", async () => {
    const db = storage()
    db.putNodeData("glossary", "book", { items: [
      { id: "gl001", word: "Shared", definition: "Shared picture", variations: [], emojis: [], imageId: "pg001_im001" },
      { id: "gl002", word: "Glossary only", definition: "No caption consumer", variations: [], emojis: [], imageId: "missing_glossary_image" },
    ], pageCount: 1, generatedAt: "now" })
    const bookDir = db.bookDir!
    const config = loadBookConfig(label, root)
    const packageOptions = { bookDir, label, language: "en", outputLanguages: ["en", "fr"], title: "Freshness fixture", webAssetsDir: path.resolve("assets/adt"), config, promptsDir: prompts, configDir: path.resolve("config"), booksRoot: root }
    const firstAsset = storeImmutableAsset(bookDir, ["audio", "fr"], "pg001_t001", "mp3", Buffer.from("first manual audio"))
    const entry = { textId: "pg001_t001", language: "fr", fileName: firstAsset.fileName, audioHash: firstAsset.contentHash, voice: "manual", model: "manual", provider: "manual", source: "manual" as const, cached: false }
    const firstVersion = publishSpeechOutput(db, "fr", { entries: [entry], generatedAt: "before" })
    const before = await outputs()
    const hash = () => computePackagingInputHash({ ...packageOptions, storage: db })
    const firstHash = hash()
    await packageAdtWeb(db, packageOptions)
    const locale = path.join(bookDir, "adt/content/i18n/fr")
    const disclosed = JSON.parse(fs.readFileSync(path.join(locale, "freshness.json"), "utf8")).outputs as OutputStatus[]
    expect(disclosed.find((output) => output.identity.kind === "translation" && output.identity.id === "pg001_t001")).toMatchObject({ included: true, protected: true })
    expect(disclosed.find((output) => output.identity.kind === "audio" && output.identity.id === "pg001_t001")).toMatchObject({ included: true, usable: true })
    expect(disclosed.find((output) => output.identity.kind === "audio" && output.identity.id === "pg001_t002")).toMatchObject({ included: false, missing: true })
    expect(disclosed.some((output) => output.identity.kind === "caption" && output.identity.id === "missing_glossary_image")).toBe(false)
    expect(await outputs()).toEqual(before)
    expect(fs.readFileSync(path.join(locale, "audio", entry.fileName), "utf8")).toBe("first manual audio")
    const secondAsset = storeImmutableAsset(bookDir, ["audio", "fr"], "pg001_t001", "mp3", Buffer.from("second manual audio"))
    publishSpeechOutput(db, "fr", { entries: [{ ...entry, fileName: secondAsset.fileName, audioHash: secondAsset.contentHash }], generatedAt: "after" })
    const secondHash = hash()
    expect(secondHash).not.toBe(firstHash)
    fs.rmSync(path.join(bookDir, ".cache"), { recursive: true, force: true })
    expect(restoreSpeechOutput(db, bookDir, "fr", firstVersion)).toBe(true)
    expect(hash()).not.toBe(secondHash)
    await packageAdtWeb(db, { ...packageOptions, features: { readAloud: false, glossary: false, quizzes: false } })
    const disabled = JSON.parse(fs.readFileSync(path.join(locale, "freshness.json"), "utf8")).outputs as OutputStatus[]
    expect(disabled.some((output) => ["audio", "timestamps", "preparation"].includes(output.identity.kind))).toBe(false)
    expect(disabled.find((output) => output.identity.kind === "caption" && output.identity.id === "pg001_im001")).toMatchObject({ included: true, protected: true })
    expect(JSON.parse(fs.readFileSync(path.join(locale, "audios.json"), "utf8"))).toEqual({})
    db.close()
  // Real export plus audio publication and restore: ~10 s alone, so the project's
  // 20 s budget is exceeded whenever the machine is loaded.
  }, 60_000)

  it("cosmetic Save and opening read models preserve signatures, outputs, history and make no provider calls", async () => {
    const transport = vi.fn(() => { throw new Error("Save must not call a provider") })
    vi.stubGlobal("fetch", transport)
    const before = await outputs()
    const db = storage(); const translation = db.getLatestNodeData("text-catalog-translation", "fr"); const caption = db.getLatestNodeData("image-captioning", "pg001"); const catalog = db.getLatestNodeData("text-catalog", "book"); db.close()
    expect((await send("pages/pg001/rendering", rendering("Hello", "bg-red-500 p-4"))).status).toBe(200)
    const after = await outputs()
    expect(after).toEqual(before)
    await app.request(`/books/${label}/text-catalog`)
    const verify = storage()
    expect(verify.getLatestNodeData("text-catalog-translation", "fr")).toEqual(translation)
    expect(verify.getLatestNodeData("image-captioning", "pg001")).toEqual(caption)
    expect(verify.getLatestNodeData("text-catalog", "book")).toEqual(catalog)
    verify.close()
    expect(transport).not.toHaveBeenCalled()
  })

  it("source edit keeps manual/legacy outputs and rejects review captured before that edit", async () => {
    const before = (await outputs()).find((item) => item.identity.kind === "translation" && item.identity.id === "pg001_t001")!
    expect((await send("pages/pg001/rendering", rendering("Changed"))).status).toBe(200)
    expect((await send("outputs/review", { identity: before.identity, signature: before.signature, contentHash: before.contentHash, action: "keep" }, "POST")).status).toBe(409)
    const after = (await outputs()).find((item) => item.identity.kind === "translation" && item.identity.id === "pg001_t001")!
    expect(after).toMatchObject({ protected: true, manual: true, usable: true, current: false, text: "Bonjour" })
    expect((await send("outputs/review", { identity: after.identity, signature: after.signature, contentHash: after.contentHash, action: "keep" }, "POST")).status).toBe(200)
    const current = (await outputs()).find((item) => item.identity.kind === "translation" && item.identity.id === "pg001_t001")!
    expect(current).toMatchObject({ protected: true, manual: true, current: true, text: "Bonjour" })
    const db = storage(); expect(db.getAllNodeVersions("text-catalog-translation", "fr")).toHaveLength(2); db.close()
  })

  it("manual Save binds to source/settings and target version; a conflict preserves the old entry and draft payload", async () => {
    const catalog = await (await app.request(`/books/${label}/text-catalog`)).json()
    const draft = { entries: catalog.translations.fr.entries.map((entry: { id: string; text: string }) => ({ id: entry.id, text: entry.id === "pg001_t001" ? "Mon texte" : entry.text })), baseVersion: catalog.translations.fr.version, sourceVersion: catalog.version, sourceSignature: catalog.translations.fr.sourceSignature }
    expect((await send("text-catalog-translation/fr", draft)).status).toBe(200)
    expect((await send("text-catalog-translation/fr", { ...draft, entries: [{ id: "pg001_t001", text: "Lost update" }] })).status).toBe(409)
    const db = storage(); const result = db.getLatestNodeData("text-catalog-translation", "fr")!.data as TextCatalogOutput
    expect(result.entries[0]).toMatchObject({ source: "manual", text: "Mon texte" })
    expect(result.entries[1]).toMatchObject({ text: "Voisin" }); expect(result.entries[1].source).toBeUndefined()
    db.close()
    const fresh = await (await app.request(`/books/${label}/text-catalog`)).json()
    expect((await send("pages/pg001/rendering", rendering("Other source"))).status).toBe(200)
    expect((await send("text-catalog-translation/fr", { ...draft, baseVersion: fresh.translations.fr.version, sourceVersion: fresh.version, sourceSignature: fresh.translations.fr.sourceSignature })).status).toBe(409)
  })

  it.each(["output-edit", "disabled-language", "excluded-section"])("a captured Keep cannot accept %s and creates no additional version", async change => {
    const provider = vi.fn(() => { throw new Error("Review must not call a provider") })
    vi.stubGlobal("fetch", provider)
    const before = (await outputs()).find(item => item.identity.kind === "translation" && item.identity.id === "pg001_t001")!
    const db = storage()
    if (change === "output-edit") {
      const prior = db.getLatestNodeData("text-catalog-translation", "fr")!.data as TextCatalogOutput
      db.putNodeData("text-catalog-translation", "fr", { ...prior, entries: prior.entries.map(entry => entry.id === "pg001_t001" ? { ...entry, text: "New manual correction" } : entry) })
    } else if (change === "disabled-language") {
      fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), "output_languages: [en]\n")
    } else {
      const prior = db.getLatestNodeData("page-sectioning", "pg001")!.data as import("@adt/types").PageSectioningOutput
      db.putNodeData("page-sectioning", "pg001", { ...prior, sections: prior.sections.map(section => ({ ...section, isPruned: true })) })
    }
    const fingerprint = db.getNodeVersionFingerprint()
    db.close()
    expect((await send("outputs/review", { identity: before.identity, signature: before.signature, contentHash: before.contentHash, action: "keep" }, "POST")).status).toBe(409)
    const verify = storage()
    expect(verify.getNodeVersionFingerprint()).toEqual(fingerprint)
    verify.close()
    expect(provider).not.toHaveBeenCalled()
  })

  it("glossary-only missing images are counted before captions exist; shared references retain one authoritative caption", async () => {
    const db = storage()
    db.putNodeData("glossary", "book", { items: [{ id: "gl001", word: "Term", definition: "Meaning", variations: [], emojis: [], imageId: "missing_image" }, { id: "gl002", word: "Picture", definition: "Meaning", variations: [], emojis: [], imageId: "pg001_im001" }], pageCount: 1, generatedAt: "now" })
    reconcileTextCatalog(db)
    const catalog = db.getLatestNodeData("text-catalog", "book")!.data as TextCatalogOutput
    expect(catalog.entries.filter((entry) => entry.id === "pg001_im001")).toHaveLength(1)
    expect(catalog.entries.find((entry) => entry.id === "pg001_im001")!.locations).toEqual([expect.objectContaining({ pageId: "pg001", sectionId: "pg001_sec001" })])
    db.close()
    const all = await outputs()
    expect(all.find((item) => item.identity.kind === "caption" && item.identity.id === "missing_image")).toMatchObject({ group: "glossary", missing: true })
    expect(all.filter((item) => item.identity.id === "missing_image").every((item) => ["caption", "image-translation"].includes(item.identity.kind))).toBe(true)
    expect(all.filter((item) => item.identity.kind === "caption" && item.identity.id === "pg001_im001")).toHaveLength(1)
  })

  it("a competing writer gets BOOK_BUSY before saving; it cannot overwrite a running writer", async () => {
    let release!: () => void
    const db = storage(); const dir = db.bookDir!; db.close()
    const run = withBookWriter(dir, () => new Promise<void>((resolve) => { release = resolve }))
    const response = await send("pages/pg001/rendering", rendering("Conflicting"))
    expect(response.status).toBe(409); expect(await response.json()).toMatchObject({ code: "BOOK_BUSY" })
    release(); await run
    const verify = storage(); expect(verify.getLatestNodeData("web-rendering", "pg001")!.data).toEqual(rendering()); verify.close()
  })
})

it("retires removed membership, discovers new text and image work, and restores the original identities without losing corrections (Example 4)", async () => {
  const provider = vi.fn(() => { throw new Error("Save called a provider") })
  vi.stubGlobal("fetch", provider)
  const before = await outputs()
  const db = storage()
  const correction = db.getLatestNodeData("text-catalog-translation", "fr")
  const oldRender = db.getLatestNodeData("web-rendering", "pg001")
  db.close()
  const changed = rendering()
  changed.sections[0].html = changed.sections[0].html.replace('<p data-id="pg001_t001">Hello</p>', '<p data-id="new-stable-text">New phrase</p><img data-id="new-image" />')
  expect((await send("pages/pg001/rendering", changed)).status).toBe(200)
  const after = await outputs()
  expect(after.some((output) => output.identity.id === "pg001_t001")).toBe(false)
  expect(after.find((output) => output.identity.id === "new-stable-text" && output.identity.kind === "translation")).toMatchObject({ missing: true, usable: false })
  expect(after.find((output) => output.identity.id === "new-image" && output.identity.kind === "caption")).toMatchObject({ missing: true })
  const neighbor = (items: OutputStatus[]) => items.find((output) => output.identity.kind === "translation" && output.identity.id === "pg001_t002")
  expect(neighbor(after)).toEqual(neighbor(before))
  expect((await send("pages/pg001/rendering", oldRender!.data)).status).toBe(200)
  const restored = await outputs()
  expect(restored.find((output) => output.identity.id === "pg001_t001" && output.identity.kind === "translation")).toMatchObject({ text: "Bonjour", manual: true, protected: true })
  expect(restored.some((output) => output.identity.id === "new-stable-text")).toBe(false)
  const verify = storage(); expect(verify.getLatestNodeData("text-catalog-translation", "fr")).toEqual(correction); verify.close()
  expect(provider).not.toHaveBeenCalled()
})

it("checking a declared fallback resolves only that warning and reappears after relevant input changes", async () => {
  const before = (await outputs()).find((output) => output.identity.kind === "preparation" && output.identity.id === "pg001_t001" && output.identity.language === "fr")!
  expect(before.warnings.some((warning) => warning.reason.startsWith("preparation-"))).toBe(true)
  expect((await send("outputs/review", { identity: before.identity, signature: before.signature, contentHash: before.contentHash, action: "checked" }, "POST")).status).toBe(200)
  const checked = (await outputs()).find((output) => output.identity.kind === "preparation" && output.identity.id === "pg001_t001" && output.identity.language === "fr")!
  expect(checked.warnings.some((warning) => warning.reason.startsWith("preparation-"))).toBe(false)
  expect(checked.warnings.some((warning) => warning.reason === "upstream")).toBe(true)
  const db = storage(); db.putNodeData("text-catalog-translation", "fr", { entries: [{ id: "pg001_t001", text: "Bonjour encore", source: "manual" }], generatedAt: "changed" }); db.close()
  const changed = (await outputs()).find((output) => output.identity.kind === "preparation" && output.identity.id === "pg001_t001" && output.identity.language === "fr")!
  expect(changed.warnings.some((warning) => warning.reason.startsWith("preparation-"))).toBe(true)
})

it("projects editor source guards identically without reading unrelated retained audio", async () => {
  const { readOutputCatalog } = await import("@adt/pipeline")
  const db = storage()
  try {
    const options = { storage: db, config: loadBookConfig(label, root), bookDir: db.bookDir!, promptsDir: prompts, configDir: path.resolve("config"), booksRoot: root }
    const before = db.getNodeVersionFingerprint()
    const full = readOutputCatalog(options)
    for (const kinds of [["caption"], ["easy-read"], ["translation", "preparation"]] as const) {
      expect(readOutputCatalog({ ...options, kinds: [...kinds] })).toEqual(full.filter((output) => (kinds as readonly string[]).includes(output.identity.kind)))
    }
    expect(db.getNodeVersionFingerprint()).toEqual(before)
    // No projection-local memo can outlive the call, even inside an outer writer.
    db.transaction(() => {
      const previous = readOutputCatalog(options)
      db.putNodeData("web-rendering", "pg001", rendering("Changed source"))
      const changed = readOutputCatalog(options)
      expect(changed.find((output) => output.identity.kind === "translation" && output.identity.id === "pg001_t001")?.signature)
        .not.toBe(previous.find((output) => output.identity.kind === "translation" && output.identity.id === "pg001_t001")?.signature)
    })
  } finally { db.close() }
})

it("shows Missing as stage attention only after that stage's first attempt", async () => {
  // Model an actual first empty translation, not removal of a previously
  // authored version whose active stable IDs SPEC-0002 correctly recovers.
  const fixtureDb = openBookDb(path.join(root, label, `${label}.db`))
  fixtureDb.run("DELETE FROM node_current WHERE node = ?", ["text-catalog-translation"])
  fixtureDb.run("DELETE FROM node_data WHERE node = ?", ["text-catalog-translation"])
  fixtureDb.close()
  const summary = async () => { const response = await app.request(`/books/${label}/outputs/summary`); expect(response.status).toBe(200); return response.json() }
  const db = storage()
  db.putNodeData("image-captioning", "pg001", { captions: [] })
  db.putNodeData("text-catalog-translation", "fr", { entries: [], generatedAt: "before" })
  db.close()
  const before = await summary()
  // Never run: the expected work stays in the read model but isn't attention,
  // and deterministic speech-text preparation doesn't count as Language output.
  expect(before.stages.captions.missing).toBe(1)
  expect(before.stages["easy-read"].missing).toBeGreaterThan(0)
  expect(before.stages.translate.missing).toBeGreaterThan(0)
  expect((await outputs()).some((output) => output.identity.kind === "preparation" && output.usable)).toBe(true)
  expect(before.missingStages).toEqual([])
  for (const stage of ["captions", "easy-read", "translate"]) expect(before.stagesWithoutMissing[stage], stage).toBeUndefined()
  const runs = storage(); runs.recordStepError("image-captioning", "Provider timed out"); runs.markStepCompleted("easy-read"); runs.close()
  expect((await summary()).missingStages).toEqual(["captions", "easy-read"])
  const translated = storage(); translated.putNodeData("text-catalog-translation", "fr", { entries: [{ id: "pg001_t001", text: "Bonjour" }], generatedAt: "after" }); translated.close()
  expect((await summary()).missingStages).toEqual(["captions", "easy-read", "translate"])
  const listed = await (await app.request(`/books/${label}/outputs`)).json()
  expect(listed.missingStages).toEqual(["captions", "easy-read", "translate"])
})


it("rejects a new Storyboard leaf using a retired glossary identity before it can inherit a correction", async () => {
  const db = storage()
  db.putNodeData("glossary", "book", { items: [{ id: "gl001", word: "Apple", definition: "A fruit", variations: [], emojis: [] }], pageCount: 1, generatedAt: "old" })
  db.putNodeData("glossary", "book", { items: [], pageCount: 1, generatedAt: "retired" })
  db.putNodeData("text-catalog-translation", "fr", { entries: [{ id: "gl001_def", text: "Un fruit", source: "manual" }], generatedAt: "old" })
  const before = db.getNodeVersionFingerprint()
  db.close()
  const next = rendering()
  next.sections[0].html = next.sections[0].html.replace("</section>", '<p data-id="gl001_def">Unrelated instruction</p></section>')
  const response = await send("pages/pg001/rendering", next)
  expect(response.status).toBe(409)
  expect(await response.text()).toContain("gl001_def")
  const after = storage()
  expect(after.getNodeVersionFingerprint()).toEqual(before)
  after.close()
  await app.request(`/books/${label}/outputs/summary`)
  expect((await outputs()).some(output => output.identity.id === "gl001_def")).toBe(false)
})


it("rejects a same-draft source/derived ID collision without losing the existing rendering", async () => {
  const db = storage()
  const before = db.getNodeVersionFingerprint()
  db.close()
  const next = rendering()
  next.sections[0].html = next.sections[0].html.replace("</section>", '<p data-id="fresh">New source</p><p data-id="fresh_easy_read">Different source</p></section>')
  const response = await send("pages/pg001/rendering", next)
  expect(response.status).toBe(409)
  expect(await response.text()).toContain("fresh_easy_read")
  const after = storage()
  expect(after.getNodeVersionFingerprint()).toEqual(before)
  after.close()
})

it.each(["", " ", "\t"])("rejects newly introduced blank data ID %j without attaching old output", async (id) => {
  const db = storage()
  db.putNodeData("text-catalog-translation", "fr", { entries: [{ id, text: "Retired manual correction", source: "manual" }], generatedAt: "old" })
  const before = db.getNodeVersionFingerprint()
  db.close()
  const next = rendering()
  next.sections[0].html = next.sections[0].html.replace("</section>", `<p data-id="${id}">Unrelated source</p></section>`)
  const response = await send("pages/pg001/rendering", next)
  expect(response.status).toBe(409)
  expect(await response.text()).toContain("nonblank data ID")
  const after = storage()
  expect(after.getNodeVersionFingerprint()).toEqual(before)
  expect(buildTextCatalogSnapshot(after, after.getPages()).entries.some(entry => entry.id === id)).toBe(false)
  after.close()
})

it.each(["retired", "duplicate"])("saves an unrelated translation with unchanged %s rows in the full legacy payload", async kind => {
  const db = storage()
  const base = db.getLatestNodeData("text-catalog-translation", "fr")!.data as TextCatalogOutput
  const extra = kind === "retired" ? { id: "retired_id", text: "Retained retired correction", source: "manual" as const }
    : { id: "pg001_t002", text: "Different legacy correction", source: "manual" as const }
  db.putNodeData("text-catalog-translation", "fr", { ...base, entries: [...base.entries, extra] })
  const before = db.getLatestNodeData("text-catalog-translation", "fr")!
  db.close()
  const read = await (await app.request(`/books/${label}/text-catalog`)).json()
  const entries = read.translations.fr.entries.map((entry: {id: string; text: string}) => ({ id: entry.id, text: entry.id === "pg001_t001" ? "A new correction" : entry.text }))
  const response = await send("text-catalog-translation/fr", { entries, baseVersion: read.translations.fr.version, sourceVersion: read.version, sourceSignature: read.translations.fr.sourceSignature })
  expect(response.status, await response.clone().text()).toBe(200)
  const check = storage()
  expect(check.getLatestNodeData("text-catalog-translation", "fr")!.data).toMatchObject({ entries: [{ id: "pg001_t001", text: "A new correction", source: "manual" }, base.entries[1], extra] })
  expect(check.getAllNodeVersions("text-catalog-translation", "fr")).toContainEqual(before)
  check.close()
})

it("provides a guarded first-save receipt for a configured language without a translation entity", async () => {
  const db = storage()
  fs.writeFileSync(path.join(db.bookDir!, "config.yaml"), "output_languages: [en, fr, es]\n")
  db.close()
  const read = await (await app.request(`/books/${label}/text-catalog`)).json()
  expect(read.translations.es).toBeUndefined()
  expect(read.translationSourceSignatures?.es).toEqual(expect.any(String))
  const response = await send("text-catalog-translation/es", { entries: [{ id: "pg001_t001", text: "Hola" }], baseVersion: 0, sourceVersion: read.version, sourceSignature: read.translationSourceSignatures?.es ?? "" })
  expect(response.status, await response.clone().text()).toBe(200)
  const check = storage()
  expect(check.getLatestNodeData("text-catalog-translation", "es")).toMatchObject({ version: 1, data: { entries: [{ id: "pg001_t001", text: "Hola", source: "manual" }] } })
  check.close()
})

it("edits an owned caption while carrying an unchanged foreign legacy caption", async () => {
  const db = storage()
  db.putExtractedPage({ pageId: "pg002", pageNumber: 2, text: "Second", pageImage: { imageId: "pg002_page", buffer: Buffer.from("page2"), format: "png", hash: "page2", width: 100, height: 100 }, images: [{ imageId: "pg002_im001", buffer: Buffer.from("image2"), format: "png", hash: "image2", width: 20, height: 20 }] })
  const foreign = { imageId: "pg002_im001", caption: "Legacy foreign caption", reasoning: "retain", source: "manual" as const }
  db.putNodeData("image-captioning", "pg001", { captions: [{ imageId: "pg001_im001", caption: "A picture", reasoning: "", source: "manual" }, foreign] })
  const before = db.getLatestNodeData("image-captioning", "pg001")!
  db.close()
  const page = await (await app.request(`/books/${label}/pages/pg001`)).json()
  const payload = { captions: [{ imageId: "pg001_im001", caption: "Edited own caption", reasoning: "" }, foreign], baseVersion: before.version, sourceSignature: page.captionSourceSignature }
  const response = await send("pages/pg001/image-captioning", payload)
  expect(response.status, await response.clone().text()).toBe(200)
  const check = storage()
  expect(check.getLatestNodeData("image-captioning", "pg001")!.data).toMatchObject({ captions: [{ caption: "Edited own caption" }, foreign] })
  expect(check.getAllNodeVersions("image-captioning", "pg001")).toContainEqual(before)
  check.close()
  const fresh = await (await app.request(`/books/${label}/pages/pg001`)).json()
  const bad = await send("pages/pg001/image-captioning", { ...payload, baseVersion: before.version + 1, sourceSignature: fresh.captionSourceSignature, captions: [{ ...foreign, caption: "Wrong page edit" }] })
  expect(bad.status).toBe(409)
})


it.each(["new-duplicate", "divergent-edit", "retired-edit"])("rejects %s in a legacy translation payload without creating a version", async kind => {
  const db = storage()
  const entries = [{id: "pg001_t001", text: "First", source: "manual"}, {id: "pg001_t001", text: "Other correction"}, {id: "retired", text: "Historical correction"}]
  db.putNodeData("text-catalog-translation", "fr", {entries, generatedAt: "legacy"})
  const fingerprint = db.getNodeVersionFingerprint()
  db.close()
  const read = await (await app.request(`/books/${label}/text-catalog`)).json()
  const submitted = kind === "new-duplicate" ? [{id: "pg001_t002", text: "New"}, {id: "pg001_t002", text: "New"}]
    : kind === "divergent-edit" ? [{id: "pg001_t001", text: "Changed first"}, {id: "pg001_t001", text: "Changed second"}]
    : [{id: "retired", text: "Changed retired"}]
  const response = await send("text-catalog-translation/fr", {entries: submitted, baseVersion: read.translations.fr.version, sourceVersion: read.version, sourceSignature: read.translations.fr.sourceSignature})
  expect(response.status).toBe(kind === "retired-edit" ? 409 : 400)
  const check = storage()
  expect(check.getNodeVersionFingerprint()).toEqual(fingerprint)
  check.close()
})

it("resolves an active duplicate through the editor's equal-copy replacement without losing history", async () => {
  const db = storage()
  db.putNodeData("text-catalog-translation", "fr", {entries: [{id: "pg001_t001", text: "First"}, {id: "pg001_t001", text: "Second", source: "manual"}], generatedAt: "legacy"})
  const previous = db.getLatestNodeData("text-catalog-translation", "fr")!
  db.close()
  const read = await (await app.request(`/books/${label}/text-catalog`)).json()
  const response = await send("text-catalog-translation/fr", {entries: [{id: "pg001_t001", text: "Resolved"}, {id: "pg001_t001", text: "Resolved"}], baseVersion: read.translations.fr.version, sourceVersion: read.version, sourceSignature: read.translations.fr.sourceSignature})
  expect(response.status).toBe(200)
  const check = storage()
  const next = check.getLatestNodeData("text-catalog-translation", "fr")!.data as TextCatalogOutput
  expect(next.entries).toHaveLength(1)
  expect(next.entries[0]).toMatchObject({id: "pg001_t001", text: "Resolved", source: "manual"})
  expect(check.getAllNodeVersions("text-catalog-translation", "fr")).toContainEqual(previous)
  check.close()
})
