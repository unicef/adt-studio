/**
 * SPEC-0011 AC-12 (#1367), image_translation provenance destination (storage + reader).
 *
 * The accepted option stores the operation's captured prompt input as an
 * optional server-owned `promptInput` on the existing versioned
 * `TranslatedImageAsset` manifest (`node_data("image-translation")`), written
 * only by the guarded generated publication and read through the existing
 * debug versions reader. Review clones it with unchanged content; restore moves
 * the pointer, so each version keeps its own record.
 *
 * STORAGE-BOUNDARY FIXTURE ONLY. `RECORD` is a structurally valid
 * `CapturedPromptInput` (it passes the record schema), built literally to test
 * the storage boundary and the HTTP readers. It is NOT producer-issued: the
 * stage-runner test (`services/image-translation-prompt-admission.test.ts`)
 * proves the actual capture → `deriveAdmittedPromptInput` → guarded publication.
 *
 * Each case first ran RED against the production input without the field (via a
 * local intersection type); it now uses the production `TranslatedImageInput.promptInput`.
 *
 * Offline: a temp synthetic book, real storage and the real HTTP routes, with no
 * provider or network.
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it } from "vitest"
import { Hono } from "hono"
import { createBookStorage, openBookDb, type TranslatedImageInput } from "@adt/storage"
import { CapturedPromptInput, type OutputStatus, type TranslatedImageAsset } from "@adt/types"
import { createDebugRoutes } from "./debug.js"
import { createPageRoutes } from "./pages.js"
import { createOutputRoutes } from "./outputs.js"
import { errorHandler } from "../middleware/error-handler.js"

const label = "provenance"
const sourceImageId = "pg001_im001"
const itemId = `${sourceImageId}_tr_fr`
let root: string
let promptsDir: string
let configPath: string

const record = (content: string): CapturedPromptInput => CapturedPromptInput.parse({
  format: 1, name: "image_translation", task: "image-translation",
  model: { effective: "google:gemini-3.1-flash-image", source: { kind: "default" }, promptModelId: null },
  precedence: "legacy", namespace: { status: "not-observed" },
  selection: { kind: "legacy-file", tier: "book", sourceId: "book:image_translation.liquid", resolvedName: "image_translation", version: null },
  revision: `pi1-${content.repeat(64)}`,
  content: { sha256: content.repeat(64), closureDigest: "c".repeat(64) },
  legacyBookObservations: { modelEdit: { status: "not-observed" }, baseEdit: { status: "not-observed" } },
  provenance: { shippedBase: { status: "unknown" } },
  projection: null,
})
const RECORD_A = record("a")
const RECORD_B = record("b")

const store = () => createBookStorage(label, root)
const app = () => new Hono()
  .route("/", createDebugRoutes(root, promptsDir, configPath))
  .route("/", createPageRoutes(root, promptsDir, path.resolve("assets"), configPath))
  .route("/", createOutputRoutes(root, promptsDir, configPath))
  .onError(errorHandler)

/** Every stored version, newest first, through the existing HTTP reader. */
type StoredVersion = { version: number; data: TranslatedImageAsset | null }
async function versions(): Promise<StoredVersion[]> {
  const response = await app().request(`/books/${label}/debug/versions/image-translation/${itemId}?includeData=true`)
  expect(response.status).toBe(200)
  const body = await response.json() as { versions: StoredVersion[] }
  return body.versions
}

/** A generated publication at the storage boundary, as the stage step calls it after its guard. */
function publish(bytes: string, promptInput: CapturedPromptInput, contentHash = "evidence", evidence = true): string {
  const input: TranslatedImageInput = {
    input: evidence ? { signature: "sig", contentHash, references: [] } : undefined,
    sourceImageId, pageId: "pg001", languageCode: "fr",
    buffer: Buffer.from(bytes), width: 4, height: 6, promptInput,
  }
  const db = store()
  try { return db.putTranslatedImage(input) } finally { db.close() }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-image-translation-provenance-"))
  promptsDir = path.join(root, "prompts-root")
  fs.mkdirSync(promptsDir)
  configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, [
    "structure_types: {}", "role_types: {}", "default_model: google:gemini-2.5-flash",
    "default_image_generation_model: google:gemini-3.1-flash-image", "output_languages: [fr]",
    "image_translation:", "  enabled: true", `  selected_image_ids: [${sourceImageId}]`, "",
  ].join("\n"))
  const db = store()
  try {
    db.putExtractedPage({
      pageId: "pg001", pageNumber: 1, text: "Page text",
      positionedText: { drawItems: [], pageWidth: 800, pageHeight: 600, renderWidth: 800, renderHeight: 600 },
      pageImage: { imageId: "pg001_page", pageId: "pg001", buffer: Buffer.from("page"), format: "png", hash: "hash-page", width: 800, height: 600 },
      images: [{ imageId: sourceImageId, pageId: "pg001", buffer: Buffer.from("source"), format: "png", hash: "hash-image", width: 4, height: 6 }],
    })
    db.putNodeData("metadata", "book", { language_code: "en" })
    db.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [{ sectionId: "pg001_sec001", sectionType: "content", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [] }] })
    db.putNodeData("web-rendering", "pg001", { sections: [{ sectionIndex: 0, sectionId: "pg001_sec001", sectionType: "content", reasoning: "", html: `<section><img data-id="${sourceImageId}" src="x" /></section>` }] })
  } finally { db.close() }
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

it("a guarded generated publication keeps its prompt input on the version the debug reader returns", async () => {
  publish("first", RECORD_A)
  const [latest, ...older] = await versions()
  expect(older).toEqual([])
  // Controls: the generated manifest and its output evidence.
  expect(latest.data).toMatchObject({ imageId: itemId, sourceImageId, language: "fr", pageId: "pg001", source: "ai", input: { signature: "sig", contentHash: "evidence", references: [] } })
  // Was RED before the production field: the record survives publication.
  expect(latest.data?.promptInput).toEqual(RECORD_A)
})

it("the record is evidence only: a different record over the same output does not change its status", async () => {
  publish("same", RECORD_A, "unbound")
  const status = async () => {
    const response = await app().request(`/books/${label}/outputs`)
    const listed = await response.json() as { outputs: OutputStatus[] }
    const { signature, contentHash, current, usable, protected: isProtected, excluded } = listed.outputs
      .find((item) => item.identity.kind === "image-translation" && item.identity.language === "fr")!
    return { signature, contentHash, current, usable, protected: isProtected, excluded }
  }
  const before = await status()
  publish("same", RECORD_B, "unbound")
  expect((await versions())[0].data?.promptInput).toEqual(RECORD_B)
  expect(await status()).toEqual(before)
})

it("a publication without output evidence never stamps a record", async () => {
  publish("first", RECORD_A, "evidence", false)
  const [latest] = await versions()
  expect(latest.data).toMatchObject({ imageId: itemId, source: "ai" })
  expect(latest.data && "promptInput" in latest.data).toBe(false)
})

it("restore moves the pointer and the restored version keeps its own prompt input", async () => {
  publish("first", RECORD_A)
  publish("second", RECORD_B)
  const before = await versions()
  const [second, first] = before
  const db = store()
  const files = [first, second].map((entry) => path.join(db.bookDir!, entry.data!.relativePath))
  db.close()
  const restored = await app().request(`/books/${label}/versions/image-translation/${itemId}/restore`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: first.version, baseVersion: second.version }),
  })
  // Controls: a pointer move with no new version and no rewrite.
  expect(restored.status).toBe(200)
  expect(await versions()).toEqual(before)
  const reopened = store()
  const current = reopened.getLatestNodeData("image-translation", itemId)!
  reopened.close()
  expect(current.version).toBe(first.version)
  expect(current.data).toEqual(first.data)
  expect(files.map((file) => fs.readFileSync(file, "utf8"))).toEqual(["first", "second"])
  // Was RED: the restored version carries the record it was published with.
  expect((current.data as TranslatedImageAsset).promptInput).toEqual(RECORD_A)
})

it("review clones the manifest with unchanged content and keeps its prompt input", async () => {
  // Evidence that does not bind the content makes this generated variant protected, so Keep applies.
  publish("first", RECORD_A, "unbound")
  const outputs = await app().request(`/books/${label}/outputs`)
  expect(outputs.status).toBe(200)
  const listed = await outputs.json() as { outputs: OutputStatus[] }
  const status = listed.outputs.find((item) => item.identity.kind === "image-translation" && item.identity.id === sourceImageId && item.identity.language === "fr")!
  expect(status).toMatchObject({ usable: true, protected: true, excluded: false })
  const [published] = await versions()
  const review = (body: object) => app().request(`/books/${label}/outputs/review`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  })
  const accepted = { identity: status.identity, signature: status.signature, contentHash: status.contentHash, action: "keep" }
  // A client cannot supply a record: the strict review body refuses it and writes nothing.
  expect((await review({ ...accepted, promptInput: RECORD_B })).status).toBe(400)
  expect(await versions()).toEqual([published])
  const reviewed = await review(accepted)
  // Controls: one new version, an exact clone plus the review.
  expect(reviewed.status).toBe(200)
  const [latest, previous] = await versions()
  expect(previous).toEqual(published)
  expect(latest.version).toBe(published.version + 1)
  expect(latest.data).toEqual({ ...published.data, review: { signature: status.signature, contentHash: status.contentHash, action: "keep" } })
  // Was RED: the cloned version keeps the stored record.
  expect(latest.data?.promptInput).toEqual(RECORD_A)
})

it("a true legacy variant (an images row and file, no node_data) is snapshotted without a record; restoring it keeps that absence and its bytes", async () => {
  // Seed the pre-versioning shape: a translated images row and its file, with no image-translation node_data.
  const legacyBytes = Buffer.from("legacy-translated-bytes")
  const legacyRelative = `images/${itemId}.png`
  const bookDir = path.join(root, label)
  fs.writeFileSync(path.join(bookDir, legacyRelative), legacyBytes)
  const raw = openBookDb(path.join(bookDir, `${label}.db`))
  try {
    raw.run("INSERT INTO images (image_id, page_id, path, hash, width, height, source) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [itemId, "pg001", legacyRelative, createHash("sha256").update(legacyBytes).digest("hex").slice(0, 16), 4, 6, "translate"])
  } finally { raw.close() }
  expect(await versions()).toEqual([])

  // A generated replacement with real output evidence and a valid record.
  publish("generated", RECORD_A)
  const [generated, snapshot, ...older] = await versions()
  expect(older).toEqual([])
  // The first-publication legacy snapshot: no record and no generated source/evidence.
  expect(snapshot.data).toMatchObject({ imageId: itemId, sourceImageId, language: "fr", pageId: "pg001", width: 4, height: 6 })
  expect(snapshot.data && ["promptInput", "source", "input"].filter((key) => key in snapshot.data!)).toEqual([])
  // The generated version carries the record with its evidence.
  expect(generated.version).toBe(snapshot.version + 1)
  expect(generated.data).toMatchObject({ source: "ai", input: { signature: "sig", contentHash: "evidence", references: [] } })
  expect(generated.data?.promptInput).toEqual(RECORD_A)
  // Asset bytes are retained: the original legacy file, its immutable snapshot and the generated asset.
  const bytes = (relative: string) => fs.readFileSync(path.join(bookDir, relative))
  expect(bytes(legacyRelative)).toEqual(legacyBytes)
  expect(bytes(snapshot.data!.relativePath)).toEqual(legacyBytes)
  expect(bytes(generated.data!.relativePath).toString()).toBe("generated")

  // Restore the legacy snapshot through the existing route.
  const before = await versions()
  const restored = await app().request(`/books/${label}/versions/image-translation/${itemId}/restore`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: snapshot.version, baseVersion: generated.version }),
  })
  expect(restored.status).toBe(200)
  expect(await versions()).toEqual(before)
  const db = store()
  try {
    const current = db.getLatestNodeData("image-translation", itemId)!
    expect(current.version).toBe(snapshot.version)
    expect(current.data).toEqual(snapshot.data)
    expect("promptInput" in (current.data as object)).toBe(false)
    // The projection serves the snapshot's exact bytes.
    expect(db.getImageMeta(itemId)?.relativePath).toBe(snapshot.data!.relativePath)
    expect(Buffer.from(db.getImageBase64(itemId)!, "base64")).toEqual(legacyBytes)
  } finally { db.close() }
  expect(bytes(generated.data!.relativePath).toString()).toBe("generated")
})

it("control: a retired variant has no current record, and its history is retained", async () => {
  publish("first", RECORD_A)
  const db = store()
  try { db.clearTranslatedImages({ languageCodes: ["fr"] }) } finally { db.close() }
  const [retired, published] = await versions()
  expect(retired.data).toBeNull()
  expect(published.data).toMatchObject({ imageId: itemId, source: "ai" })
})
