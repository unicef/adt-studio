// Image translations of an imported project (SPEC-0011 AC-17, I01/I02/I04).
// Real project export, project import into another books root, and the shared
// output catalog, on two hosts whose global prompt and image model differ.
// Synthetic book and image bytes; no provider and no network.
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate"
import { createBookStorage, inspectExtractOnly, openBookDb } from "@adt/storage"
import { needsOutputGeneration, outputEvidence } from "@adt/pipeline"
import type { OutputStatus, TranslatedImageAsset } from "@adt/types"
import { createBookRoutes } from "../routes/books.js"
import { catalogOutputs } from "./catalog-output-service.js"
import { exportProject } from "./export-service.js"
import { importProject } from "./import-service.js"
import { acceptLegacyOutputBaseline } from "./legacy-output-baseline.js"

const label = "book"
const CARRIER = "output-evidence.json"
const ids = { current: "pg001_im001", stale: "pg001_im002", unknown: "pg001_im003", kept: "pg001_im004" }
type Name = keyof typeof ids
const names = Object.keys(ids) as Name[]

interface Host { books: string; promptsDir: string; configPath: string }
let tmp: string
let sender: Host
let receiver: Host

function writeGlobals(host: Host, prompt: string, model: string) {
  fs.writeFileSync(path.join(host.promptsDir, "image_translation.liquid"), `{% chat role: "user" %}${prompt}{% endchat %}`)
  fs.writeFileSync(host.configPath, `role_types: {}\nstructure_types: {}\ndefault_image_generation_model: ${model}\n`)
}
function host(name: string, prompt: string, model: string): Host {
  const root = path.join(tmp, name)
  const made = { books: path.join(root, "books"), promptsDir: path.join(root, "prompts"), configPath: path.join(root, "config.yaml") }
  fs.mkdirSync(made.books, { recursive: true })
  fs.mkdirSync(made.promptsDir)
  writeGlobals(made, prompt, model)
  return made
}

const open = <T>(h: Host, book: string, use: (storage: ReturnType<typeof createBookStorage>) => T): T => {
  const storage = createBookStorage(book, h.books)
  try { return use(storage) } finally { storage.close() }
}
const statuses = (h: Host, book = label) => open(h, book, (storage) => {
  const all = catalogOutputs(storage, book, h.books, h.promptsDir, h.configPath, { kinds: ["image-translation"] })
  return Object.fromEntries(names.map((name) => [name, all.find((item) => item.identity.id === ids[name])!])) as Record<Name, OutputStatus>
})
const versions = (h: Host, name: Name, book = label) => open(h, book, (storage) => storage.getAllNodeVersions("image-translation", `${ids[name]}_tr_fr`))

/** What the guarded generated publication stores for an image. */
function generate(h: Host, name: Name, bytes: string, signature: string | null, book = label) {
  const buffer = Buffer.from(bytes)
  open(h, book, (storage) => storage.putTranslatedImage({
    sourceImageId: ids[name], pageId: "pg001", languageCode: "fr", buffer, mimeType: "image/png", width: 4, height: 6,
    input: signature === null ? undefined : outputEvidence(signature, createHash("sha256").update(buffer).digest("hex")),
  }))
}
function keep(h: Host, name: Name, book = label) {
  const { signature, contentHash } = statuses(h, book)[name]
  open(h, book, (storage) => {
    const data = storage.getLatestNodeData("image-translation", `${ids[name]}_tr_fr`)!.data as TranslatedImageAsset
    storage.putNodeData("image-translation", `${ids[name]}_tr_fr`, { ...data, review: { signature, contentHash, action: "keep" } })
  })
}

async function exported(h: Host, book = label): Promise<Buffer> {
  const { stream } = await exportProject(book, h.books, h)
  return Buffer.from(await new Response(stream).arrayBuffer())
}
const imported = async (zip: Buffer, h: Host) => (await importProject(zip, h.books, h)).label
function rewritten(zip: Buffer, edit: (entries: Record<string, Uint8Array>) => void): Buffer {
  const entries = unzipSync(zip)
  edit(entries)
  return Buffer.from(zipSync(entries))
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "image-receiver-"))
  sender = host("sender", "SENDER_GLOBAL", "google:sender-image")
  receiver = host("receiver", "RECEIVER_GLOBAL", "google:receiver-image")
  const png = { format: "png" as const, width: 4, height: 6 }
  open(sender, label, (storage) => {
    storage.putExtractedPage({
      pageId: "pg001", pageNumber: 1, text: "Page text",
      positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 },
      pageImage: { ...png, imageId: "pg001_page", pageId: "pg001", buffer: Buffer.from("page"), hash: "page" },
      images: names.map((name) => ({ ...png, imageId: ids[name], pageId: "pg001", buffer: Buffer.from(name), hash: name })),
    })
    storage.putNodeData("metadata", "book", { language_code: "en" })
    storage.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [{ sectionId: "pg001_sec001", sectionType: "content", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [] }] })
    storage.putNodeData("web-rendering", "pg001", { sections: [{ sectionIndex: 0, sectionId: "pg001_sec001", sectionType: "content", reasoning: "",
      html: `<section>${names.map((name) => `<img data-id="${ids[name]}" src="x" />`).join("")}</section>` }] })
  })
  const bookDir = path.join(sender.books, label)
  fs.writeFileSync(path.join(bookDir, `${label}.pdf`), "%PDF-1.0 synthetic")
  fs.writeFileSync(path.join(bookDir, "config.yaml"), `output_languages: [fr]\nimage_translation:\n  enabled: true\n  selected_image_ids: [${Object.values(ids).join(", ")}]\n`)
  const live = statuses(sender).current.signature
  generate(sender, "current", "current-fr", live)
  generate(sender, "stale", "stale-fr", "earlier inputs")
  generate(sender, "unknown", "unknown-fr", null)
  generate(sender, "kept", "kept-fr", "earlier inputs")
  keep(sender, "kept")
})
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }) })

const verdicts = (all: Record<Name, OutputStatus>) => Object.fromEntries(names.map((name) => [name, { current: all[name].current, generate: needsOutputGeneration(all[name]) }]))
const SENDER_VERDICTS = {
  current: { current: true, generate: false }, stale: { current: false, generate: true },
  unknown: { current: false, generate: false }, kept: { current: true, generate: false },
}

describe("imported image translations", () => {
  it("keeps what the sender proved current, and nothing else, despite different receiver globals", async () => {
    expect(verdicts(statuses(sender))).toEqual(SENDER_VERDICTS)
    const before = names.map((name) => versions(sender, name))
    const book = await imported(await exported(sender), receiver)
    const received = statuses(receiver, book)
    // The hosts really differ: the comparison inputs are the receiver's own.
    expect(received.current.signature).not.toBe(statuses(sender).current.signature)
    expect(verdicts(received)).toEqual(SENDER_VERDICTS)
    expect(received.unknown.warnings).toEqual([{ reason: "legacy" }])
    // Provenance, reviews and history arrive as the sender stored them.
    expect(names.map((name) => versions(receiver, name, book))).toEqual(before)
  })

  it("travels through the project export and import routes without the sender's globals", async () => {
    const routes = (h: Host) => createBookRoutes(h.books, undefined, h.configPath, undefined, undefined, h.promptsDir)
    const download = await routes(sender).request(`/books/${label}/export-project`)
    expect(download.status).toBe(200)
    const zip = Buffer.from(await download.arrayBuffer())
    const carried = strFromU8(unzipSync(zip)[CARRIER])
    expect(carried).not.toMatch(/SENDER_GLOBAL|sender-image/)
    const form = new FormData()
    form.set("zip", new File([zip], "book.zip"))
    const upload = await routes(receiver).request("/books/import", { method: "POST", body: form })
    expect(upload.status, await upload.clone().text()).toBe(201)
    const { label: book } = await upload.json() as { label: string }
    expect(verdicts(statuses(receiver, book))).toEqual(SENDER_VERDICTS)
    expect(fs.existsSync(path.join(receiver.books, book, CARRIER))).toBe(false)
    expect(fs.existsSync(path.join(sender.books, label, CARRIER))).toBe(false)
  })

  it("later receiver changes still count: globals, a book prompt, and a regeneration", async () => {
    const book = await imported(await exported(sender), receiver)
    writeGlobals(receiver, "RECEIVER_GLOBAL_EDITED", "google:receiver-image")
    expect(verdicts(statuses(receiver, book))).toMatchObject({ current: { current: false, generate: true }, kept: { current: false, generate: true } })
    writeGlobals(receiver, "RECEIVER_GLOBAL", "google:receiver-image")
    expect(verdicts(statuses(receiver, book))).toEqual(SENDER_VERDICTS)
    // Regenerating the stale image with identical bytes makes it current here.
    generate(receiver, "stale", "stale-fr", statuses(receiver, book).stale.signature, book)
    expect(statuses(receiver, book).stale.current).toBe(true)
    // Restoring the imported version restores the sender's verdict on it.
    open(receiver, book, (storage) => storage.setCurrentNodeVersion("image-translation", `${ids.stale}_tr_fr`, 1))
    expect(statuses(receiver, book).stale.current).toBe(false)
    const prompts = path.join(receiver.books, book, "prompts")
    fs.mkdirSync(prompts, { recursive: true })
    fs.writeFileSync(path.join(prompts, "image_translation.liquid"), `{% chat role: "user" %}BOOK_EDIT{% endchat %}`)
    expect(verdicts(statuses(receiver, book))).toMatchObject({ current: { current: false, generate: true }, kept: { current: false, generate: true } })
  })

  it("sender-stale stays stale on a receiver whose globals match the generation", async () => {
    writeGlobals(receiver, "SENDER_GLOBAL", "google:sender-image")
    writeGlobals(sender, "SENDER_GLOBAL_EDITED", "google:sender-image")
    expect(statuses(sender).current).toMatchObject({ current: false, updateNeeded: true })
    const book = await imported(await exported(sender), receiver)
    expect(statuses(receiver, book).current).toMatchObject({ current: false, updateNeeded: true })
  })

  const tamper = (edit: (evidence: any) => void) => (entries: Record<string, Uint8Array>) => {
    const evidence = JSON.parse(strFromU8(entries[CARRIER]))
    edit(evidence)
    entries[CARRIER] = strToU8(JSON.stringify(evidence))
  }
  const entry = (evidence: any, name: Name) => evidence.outputs.find((item: any) => item.identity.id === ids[name])
  it.each<[string, (entries: Record<string, Uint8Array>) => void]>([
    ["missing", (entries) => { delete entries[CARRIER] }],
    ["malformed", (entries) => { entries[CARRIER] = strToU8("{") }],
    ["of an unknown format", tamper((evidence) => { evidence.format = 2 })],
    ["duplicated", tamper((evidence) => { evidence.outputs.push({ ...entry(evidence, "current"), current: false }) })],
    ["contradicting the stored evidence", tamper((evidence) => { entry(evidence, "current").signature = "other" })],
    ["whose verdict contradicts its signature", tamper((evidence) => { entry(evidence, "current").current = false })],
    ["for another version", tamper((evidence) => { entry(evidence, "current").version = 2 })],
    ["for other content", tamper((evidence) => { entry(evidence, "current").contentHash = "other" })],
  ])("sender evidence %s proves nothing", async (_case, edit) => {
    const book = await imported(rewritten(await exported(sender), edit), receiver)
    expect(statuses(receiver, book).current).toMatchObject({ current: false, updateNeeded: true })
  })

  it("a claim that a stale or unproved output is current is refused", async () => {
    const zip = rewritten(await exported(sender), tamper((evidence) => { entry(evidence, "stale").current = true; entry(evidence, "unknown").current = true }))
    const received = statuses(receiver, await imported(zip, receiver))
    expect([received.stale.current, received.unknown.current, received.current.current]).toEqual([false, false, true])
  })

  it("image bytes that differ from the recorded hash prove nothing", async () => {
    const file = (versions(sender, "current")[0].data as TranslatedImageAsset).relativePath
    const book = await imported(rewritten(await exported(sender), (entries) => { entries[file] = strToU8("other bytes") }), receiver)
    expect(statuses(receiver, book).current.current).toBe(false)
  })

  it("first open on the receiver does not accept an imported output without evidence", async () => {
    const book = await imported(await exported(sender), receiver)
    open(receiver, book, (storage) => acceptLegacyOutputBaseline(storage, () =>
      catalogOutputs(storage, book, receiver.books, receiver.promptsDir, receiver.configPath)))
    expect(verdicts(statuses(receiver, book))).toEqual(SENDER_VERDICTS)
    expect(versions(receiver, "unknown", book)).toHaveLength(1)
  })

  it("carries the verdict on through a second host, which adds its own later changes", async () => {
    const book = await imported(await exported(sender), receiver)
    const third = host("third", "THIRD_GLOBAL", "google:third-image")
    expect(verdicts(statuses(third, await imported(await exported(receiver, book), third)))).toEqual(SENDER_VERDICTS)
    writeGlobals(receiver, "RECEIVER_GLOBAL_EDITED", "google:receiver-image")
    const again = await imported(await exported(receiver, book), third)
    expect(statuses(third, again).current.current).toBe(false)
    // Without evidence the baseline recorded on the earlier host does not apply.
    writeGlobals(receiver, "RECEIVER_GLOBAL", "google:receiver-image")
    const sameInputs = host("fourth", "RECEIVER_GLOBAL", "google:receiver-image")
    const bare = rewritten(await exported(receiver, book), (entries) => { delete entries[CARRIER] })
    expect(statuses(sameInputs, await imported(bare, sameInputs)).current.current).toBe(false)
  })

  it("a book without image translations carries and records nothing", async () => {
    open(sender, label, (storage) => storage.clearTranslatedImages())
    const zip = await exported(sender)
    expect(Object.keys(unzipSync(zip))).not.toContain(CARRIER)
    const book = await imported(zip, receiver)
    expect(open(receiver, book, (storage) => storage.getNodeItemIds("receiver-output-baseline"))).toEqual([])
  })

  const firstOpen = (h: Host, book: string) => open(h, book, (storage) => acceptLegacyOutputBaseline(storage, () =>
    catalogOutputs(storage, book, h.books, h.promptsDir, h.configPath)))
  const setEnabled = (h: Host, book: string, enabled: boolean) => {
    const file = path.join(h.books, book, "config.yaml")
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/enabled: \w+/, `enabled: ${enabled}`))
  }
  const sql = (h: Host, book: string, statement: string) => {
    const db = openBookDb(path.join(h.books, book, `${book}.db`))
    try { db.exec(statement) } finally { db.close() }
  }
  const baselines = (h: Host, book: string) => open(h, book, (storage) => storage.getAllNodeVersions("receiver-output-baseline", "book").map((row) => row.data))

  it("an earlier host's baseline does not survive an archive that carries no evidence", async () => {
    const book = await imported(await exported(sender), receiver)
    const third = host("third", "RECEIVER_GLOBAL", "google:receiver-image")
    setEnabled(receiver, book, false)
    writeGlobals(receiver, "RECEIVER_GLOBAL_EDITED", "google:receiver-image")
    const zip = await exported(receiver, book)
    expect(Object.keys(unzipSync(zip))).not.toContain(CARRIER)
    const last = await imported(zip, third)
    setEnabled(receiver, book, true)
    setEnabled(third, last, true)
    const none = { current: false, stale: false, unknown: false, kept: false }
    const current = (all: Record<Name, OutputStatus>) => Object.fromEntries(names.map((name) => [name, all[name].current]))
    expect(current(statuses(receiver, book))).toEqual(none)
    expect(current(statuses(third, last))).toEqual(none)
  })

  it.each(["with a manifest", "only in the image inventory", "in the inventory as an ordinary image"])("an import that could not read the host's settings proves nothing after repair: %s", async (kind) => {
    const legacy = kind !== "with a manifest"
    if (legacy) sql(sender, label, "DELETE FROM node_current WHERE node = 'image-translation'; DELETE FROM node_data WHERE node = 'image-translation'")
    if (kind.endsWith("ordinary image")) sql(sender, label, "UPDATE images SET source = 'extract' WHERE source = 'translate'")
    const zip = await exported(sender)
    const settings = fs.readFileSync(receiver.configPath)
    fs.writeFileSync(receiver.configPath, "default_image_generation_model: [")
    const book = await imported(zip, receiver)
    fs.writeFileSync(receiver.configPath, settings)
    expect(statuses(receiver, book).unknown).toMatchObject({ usable: true, current: false })
    firstOpen(receiver, book)
    expect(statuses(receiver, book).unknown.current).toBe(false)
    expect(versions(receiver, "unknown", book)).toHaveLength(legacy ? 0 : 1)
  })

  it("an import that cannot record the baseline fails and leaves no book", async () => {
    sql(sender, label, "CREATE TRIGGER refuse BEFORE INSERT ON node_data WHEN NEW.node = 'receiver-output-baseline' BEGIN SELECT RAISE(ABORT, 'refused'); END")
    const zip = await exported(sender)
    await expect(imported(zip, receiver)).rejects.toThrow("refused")
    expect(fs.readdirSync(receiver.books)).toEqual([])
  })

  it("an imported book with Extract output only stays Extract-only", async () => {
    const png = { format: "png" as const, width: 4, height: 6, pageId: "pg001" }
    open(sender, "plain", (storage) => storage.putExtractedPage({
      pageId: "pg001", pageNumber: 1, text: "Page text",
      positionedText: { drawItems: [], pageWidth: 100, pageHeight: 100, renderWidth: 100, renderHeight: 100 },
      pageImage: { ...png, imageId: "pg001_page", buffer: Buffer.from("page"), hash: "page" }, images: [],
    }))
    fs.writeFileSync(path.join(sender.books, "plain", "plain.pdf"), "%PDF-1.0 synthetic")
    const book = await imported(await exported(sender, "plain"), receiver)
    expect(baselines(receiver, book)).toEqual([])
    const bookDir = path.join(receiver.books, book)
    const db = openBookDb(path.join(bookDir, `${book}.db`))
    try { expect(inspectExtractOnly(bookDir, db)).toEqual({ extractOnly: true }) } finally { db.close() }
  })

  /** A host whose build predates the carrier: it extracts every archive entry as
   * an ordinary book file, and its export ships them all again. */
  const throughOlderHost = (zip: Buffer, edit: (h: Host) => void): Buffer => {
    const older = host("older", "OLDER_GLOBAL", "google:older-image")
    const bookDir = path.join(older.books, label)
    for (const [name, data] of Object.entries(unzipSync(zip))) {
      fs.mkdirSync(path.dirname(path.join(bookDir, name)), { recursive: true })
      fs.writeFileSync(path.join(bookDir, name), data)
    }
    edit(older)
    return Buffer.from(zipSync(Object.fromEntries(fs.readdirSync(bookDir, { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).map((file) => {
      const full = path.join(file.parentPath, file.name)
      return [path.relative(bookDir, full).split(path.sep).join("/"), new Uint8Array(fs.readFileSync(full))]
    }))))
  }
  const writeBookPrompt = (h: Host, text: string) => {
    const prompts = path.join(h.books, label, "prompts")
    fs.mkdirSync(prompts, { recursive: true })
    fs.writeFileSync(path.join(prompts, "image_translation.liquid"), `{% chat role: "user" %}${text}{% endchat %}`)
  }

  it.each<[string, (h: Host) => void]>([
    ["image prompt", (h) => writeBookPrompt(h, "BOOK_EDIT")],
    ["image model", (h) => fs.appendFileSync(path.join(h.books, label, "config.yaml"), "  image_model: google:book-image\n")],
    ["language", (h) => { open(h, label, (storage) => storage.putNodeData("metadata", "book", { language_code: "es" })) }],
  ])("evidence written before the book's own %s changed does not vouch for the changed book", async (_input, edit) => {
    const zip = throughOlderHost(await exported(sender), edit)
    expect(Object.keys(unzipSync(zip))).toContain(CARRIER)
    edit(sender)
    expect(statuses(sender).current).toMatchObject({ current: false, updateNeeded: true })
    const book = await imported(zip, receiver)
    expect(statuses(receiver, book).current).toMatchObject({ current: false, updateNeeded: true })
    expect(statuses(receiver, book).kept.current).toBe(false)
  })

  it("evidence survives an older host that left the book's own inputs alone", async () => {
    writeBookPrompt(sender, "BOOK_PROMPT")
    generate(sender, "current", "current-book-prompt", statuses(sender).current.signature)
    keep(sender, "kept")
    expect(verdicts(statuses(sender))).toEqual(SENDER_VERDICTS)
    // An interrupted prompt store publication stays out of the archive and the evidence.
    const staging = path.join(sender.books, label, "prompts", ".prompt-store", ".staging-1")
    fs.mkdirSync(staging, { recursive: true })
    fs.writeFileSync(path.join(staging, "current.json"), "{}")
    const zip = throughOlderHost(await exported(sender), () => {})
    expect(strFromU8(unzipSync(zip)[CARRIER])).not.toContain("BOOK_PROMPT")
    expect(verdicts(statuses(receiver, await imported(zip, receiver)))).toEqual(SENDER_VERDICTS)
  })
})
