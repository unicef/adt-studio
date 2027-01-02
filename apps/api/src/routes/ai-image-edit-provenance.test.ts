// SPEC-0011 AC-12 (#1367), image edit provenance: the actual image edit route
// (POST /books/:label/images/ai-generate with a reference image and an optional
// style image) through the TaskService admission boundary, with the image
// provider transport replaced offline and a temp book. The route publishes, in
// the same storage transaction as the new image row, a server-owned record of
// the admitted edit prompt input, the reference and style bytes the edit sent,
// and the edited bytes, readable through the existing debug versions reader.
// Real: page routes, prompt capture and rendering, image cache, storage and the
// debug reader. Isolated: provider transport (fetch).
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import zlib from "node:zlib"
import { Hono } from "hono"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage, openBookDb, storeImmutableAsset } from "@adt/storage"
import { errorHandler } from "../middleware/error-handler.js"
import type { TaskExecutor, TaskService } from "../services/task-service.js"
import { createDebugRoutes } from "./debug.js"
import { createPageRoutes } from "./pages.js"

const NODE = "edited-image-provenance"
const GEN_NODE = "generated-image-provenance"
const MODEL = "google:gemini-3.1-flash-image"
/** A valid RGBA PNG of one colour, so inputs and outputs carry distinct bytes. */
function solidPng(width: number, height: number, rgba: [number, number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data])
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(zlib.crc32(body), 8 + data.length)
    return out
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6
  const rows = Buffer.concat(Array.from({ length: height }, () => Buffer.concat([Buffer.from([0]), ...Array.from({ length: width }, () => Buffer.from(rgba))])))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))])
}
const PAGE = solidPng(4, 6, [255, 255, 255, 255])
const STYLE = solidPng(2, 3, [10, 10, 10, 255])
const GENERATED = solidPng(2, 2, [0, 0, 255, 255])
const EDITED = solidPng(3, 3, [0, 255, 0, 255])
const EDITED_AGAIN = solidPng(3, 4, [0, 128, 0, 255])
const LATER_PAGE = solidPng(4, 6, [255, 0, 0, 255])
const LATER_STYLE = solidPng(2, 3, [200, 200, 0, 255])
const headers = { "content-type": "application/json", "X-Google-API-Key": "google-test" }
const repo = process.cwd()
let root: string, books: string, prompts: string, configPath: string
interface SentBody { input?: Array<{ type: string; text?: string; data?: string; mime_type?: string }> }
let bodies: SentBody[]
let queued: TaskExecutor[]
let answer: Buffer
let onProvider: () => void

const putPage = () => {
  const storage = createBookStorage("book", books)
  try {
    storage.putExtractedPage({ pageId: "pg001", pageNumber: 1, text: "", positionedText: { drawItems: [], pageWidth: 4, pageHeight: 6, renderWidth: 4, renderHeight: 6 },
      pageImage: { imageId: "pg001_page", pageId: "pg001", buffer: PAGE, format: "png", hash: "page", width: 4, height: 6 },
      images: [{ imageId: "pg001_im001", pageId: "pg001", buffer: STYLE, format: "png", hash: "style", width: 2, height: 3 }] })
  } finally { storage.close() }
}
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-image-edit-provenance-"))
  books = path.join(root, "books")
  prompts = path.join(root, "prompts")
  fs.cpSync(path.join(repo, "prompts"), prompts, { recursive: true })
  configPath = path.join(root, "config.yaml")
  fs.writeFileSync(configPath, `structure_types: {}\nrole_types: {}\ndefault_image_generation_model: "${MODEL}"\n`)
  putPage()
  bodies = []; queued = []; answer = EDITED; onProvider = () => {}
  vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: { body?: string }) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")) as SentBody)
    onProvider()
    return Response.json({ status: "completed", steps: [{ type: "model_output", content: [{ type: "image", mime_type: "image/png", data: answer.toString("base64") }] }] })
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  fs.rmSync(root, { recursive: true, force: true })
})

const tasks: TaskService = { submitTask: (_label, _kind, _description, fn) => { queued.push(fn); return { taskId: `t${queued.length}` } }, getActiveTasks: () => [] }
const pages = (taskService: TaskService | null = tasks) => new Hono().route("/", createPageRoutes(books, prompts, path.join(root, "assets"), configPath, taskService ?? undefined)).onError(errorHandler)
const bookPrompt = (name: string) => path.join(books, "book", "prompts", `${name}.liquid`)
const writeBookPrompt = (name: string, content: string) => { fs.mkdirSync(path.dirname(bookPrompt(name)), { recursive: true }); fs.writeFileSync(bookPrompt(name), content) }
const post = (userPrompt: string, extra: Record<string, unknown> = {}) =>
  pages().request("/books/book/images/ai-generate?pageId=pg001", { method: "POST", headers, body: JSON.stringify({ prompt: userPrompt, ...extra }) })
async function admit(userPrompt: string, extra: Record<string, unknown> = {}) {
  const response = await post(userPrompt, extra)
  expect(response.status, await response.clone().text()).toBe(200)
  expect(await response.json()).toMatchObject({ status: "submitted" })
  return queued.at(-1)!
}
const editPage = (userPrompt: string, extra: Record<string, unknown> = {}) => admit(userPrompt, { referenceImageId: "pg001_page", ...extra })
/** The existing version reader for one node/item. */
async function versions(node: string, itemId: string) {
  const response = await createDebugRoutes(books, prompts, configPath).request(`/books/book/debug/versions/${node}/${itemId}?includeData=true`)
  expect(response.status).toBe(200)
  return (await response.json() as { versions: Array<{ version: number; data: Record<string, any> }> }).versions
}
const db = <T>(fn: (handle: ReturnType<typeof openBookDb>) => T): T => { const handle = openBookDb(path.join(books, "book", "book.db")); try { return fn(handle) } finally { handle.close() } }
const imageRow = (imageId: string) => (db(handle => handle.get("SELECT image_id, page_id, path, hash, width, height, source FROM images WHERE image_id = ?", [imageId])) as { path: string; hash: string; width: number; height: number; source: string } | null) ?? undefined
const rawRows = (imageId: string) => db(handle => handle.all("SELECT node, version, data FROM node_data WHERE item_id = ? ORDER BY node, version", [imageId]))
const fileOf = (imageId: string) => path.join(books, "book", imageRow(imageId)!.path)
const sha256 = (bytes: string | Buffer) => crypto.createHash("sha256").update(bytes).digest("hex")
const text = (body: SentBody) => (body.input ?? []).filter(part => part.type === "text").map(part => part.text).join("\n")
const images = (body: SentBody) => (body.input ?? []).filter(part => part.type === "image").map(part => Buffer.from(part.data!, "base64"))
const extractOnly = () => { const storage = createBookStorage("book", books); try { return storage.inspectExtractOnly?.() } finally { storage.close() } }
const imageFiles = (prefix: string) => fs.readdirSync(path.join(books, "book", "images")).filter(name => name.startsWith(prefix)).sort()

it("an admitted edit publishes, with its new image row, a record of the admitted edit prompt input and the exact reference and style bytes it sent", async () => {
  const ADMITTED = "  EDIT-V1 {{ user_prompt }}  \n"
  writeBookPrompt("ai_image_edit", ADMITTED)
  const run = await editPage("make it green", { styleImageId: "pg001_im001", promptInput: { forged: true }, inputs: { reference: { imageId: "x", sha256: "0".repeat(64) } } })
  // After admission, before execution, the reference and style files change; during the provider call the prompt is saved again.
  fs.writeFileSync(fileOf("pg001_page"), LATER_PAGE)
  fs.writeFileSync(fileOf("pg001_im001"), LATER_STYLE)
  onProvider = () => writeBookPrompt("ai_image_edit", "EDIT-EDITED {{ user_prompt }}")
  const result = await run(() => {}) as { imageId: string }

  const call = bodies.at(-1)!
  expect(text(call)).toBe("EDIT-V1 make it green")
  const sent = images(call).map(sha256)
  expect(sent).toEqual([sha256(LATER_PAGE), sha256(LATER_STYLE)])
  expect(result.imageId).toBe("pg001_page_ai1")
  const row = imageRow(result.imageId)!
  expect(row).toMatchObject({ page_id: "pg001", source: "crop" })
  const listed = await versions(NODE, result.imageId)
  expect(listed).toHaveLength(1)
  const record = listed[0].data
  expect(record).toEqual({
    format: 1, imageId: "pg001_page_ai1", pageId: "pg001",
    asset: { relativePath: `images/pg001_page_ai1--${sha256(EDITED)}.png`, sha256: sha256(EDITED), width: 3, height: 3, mimeType: "image/png" },
    inputs: { reference: { imageId: "pg001_page", sha256: sent[0] }, style: { imageId: "pg001_im001", sha256: sent[1] } },
    promptInput: expect.objectContaining({
      format: 1, name: "ai_image_edit", task: "image-generation", precedence: "legacy", namespace: { status: "not-observed" }, projection: null,
      model: expect.objectContaining({ effective: MODEL, source: { kind: "default" } }),
      selection: { kind: "legacy-file", tier: "book", sourceId: "0:ai_image_edit.liquid", resolvedName: "ai_image_edit", version: null },
    }),
  })
  // The untrimmed admitted source, not the rendering and not the saved edit.
  expect(record.promptInput.content.sha256).toBe(sha256(ADMITTED))
  expect(row.path).toBe(record.asset.relativePath)
  expect(row.hash).toBe(record.asset.sha256.slice(0, 16))
  expect(sha256(fs.readFileSync(fileOf(result.imageId)))).toBe(record.asset.sha256)
  expect(await versions(GEN_NODE, result.imageId)).toEqual([])

  // The next edit is admitted with the saved prompt, on a new id with its own record and asset.
  answer = EDITED_AGAIN
  const next = await (await editPage("make it darker"))(() => {}) as { imageId: string }
  expect(text(bodies.at(-1)!)).toBe("EDIT-EDITED make it darker")
  expect(next.imageId).toBe("pg001_page_ai2")
  const nextRecord = (await versions(NODE, next.imageId))[0].data
  expect(nextRecord.promptInput.content.sha256).toBe(sha256("EDIT-EDITED {{ user_prompt }}"))
  expect(nextRecord.inputs).toEqual({ reference: { imageId: "pg001_page", sha256: sha256(LATER_PAGE) } })
  expect(nextRecord.asset.sha256).toBe(sha256(EDITED_AGAIN))
  expect(await versions(NODE, result.imageId)).toEqual(listed)
  expect(sha256(fs.readFileSync(path.join(books, "book", record.asset.relativePath)))).toBe(sha256(EDITED))
}, 30_000)

it("editing with a certified generated image as style, or editing that image itself, binds its sent bytes without inheriting or changing its generation record", async () => {
  writeBookPrompt("ai_image_generation", "GEN-V1 {{ user_prompt }}")
  answer = GENERATED
  const generated = await (await admit("a kite"))(() => {}) as { imageId: string }
  expect(generated.imageId).toBe("pg001_ai1")
  const before = { rows: rawRows(generated.imageId), row: imageRow(generated.imageId), sha: sha256(fs.readFileSync(fileOf(generated.imageId))) }
  const genRecord = (await versions(GEN_NODE, generated.imageId))[0].data

  answer = EDITED
  const styled = await (await editPage("make it green", { styleImageId: generated.imageId }))(() => {}) as { imageId: string }
  const styledRecord = (await versions(NODE, styled.imageId))[0].data
  expect(styledRecord.inputs.style).toEqual({ imageId: generated.imageId, sha256: genRecord.asset.sha256 })
  expect(styledRecord.promptInput.name).toBe("ai_image_edit")
  expect(styledRecord.promptInput.content).not.toEqual(genRecord.promptInput.content)
  expect(await versions(GEN_NODE, styled.imageId)).toEqual([])

  answer = EDITED_AGAIN
  const edited = await (await admit("make it brighter", { referenceImageId: generated.imageId }))(() => {}) as { imageId: string }
  expect(edited.imageId).toBe("pg001_ai1_ai1")
  const editedRecord = (await versions(NODE, edited.imageId))[0].data
  expect(editedRecord.inputs).toEqual({ reference: { imageId: generated.imageId, sha256: genRecord.asset.sha256 } })
  expect(editedRecord.asset.relativePath).toBe(`images/pg001_ai1_ai1--${sha256(EDITED_AGAIN)}.png`)
  expect(await versions(GEN_NODE, edited.imageId)).toEqual([])
  // The original generation record, row and asset are unchanged.
  expect(rawRows(generated.imageId)).toEqual(before.rows)
  expect(imageRow(generated.imageId)).toEqual(before.row)
  expect(sha256(fs.readFileSync(fileOf(generated.imageId)))).toBe(before.sha)
}, 30_000)

it("an edit record makes the book later output under the existing Extract-only rule; it survives page deletion and its id is never minted again", async () => {
  writeBookPrompt("ai_image_edit", "EDIT-V1 {{ user_prompt }}")
  expect(extractOnly()).toEqual({ extractOnly: true })
  const first = await (await editPage("make it green"))(() => {}) as { imageId: string }
  expect(extractOnly()).toEqual({ extractOnly: false, reason: "downstream-output", detail: `node:${NODE}` })
  const history = await versions(NODE, first.imageId)
  const storage = createBookStorage("book", books)
  try { storage.deletePage("pg001") } finally { storage.close() }
  expect(imageRow(first.imageId)).toBeUndefined()
  expect(await versions(NODE, first.imageId)).toEqual(history)
  expect(extractOnly()).toEqual({ extractOnly: false, reason: "downstream-output", detail: `node:${NODE}` })
  putPage()
  answer = EDITED_AGAIN
  const second = await (await editPage("make it green"))(() => {}) as { imageId: string }
  expect(second.imageId).toBe("pg001_page_ai2")
  expect(await versions(NODE, first.imageId)).toEqual(history)
}, 30_000)

it("a failed record publication rolls back the image row too; a retry reuses the content-named residue", async () => {
  writeBookPrompt("ai_image_edit", "EDIT-V1 {{ user_prompt }}")
  db(handle => handle.exec(`CREATE TRIGGER fail_record BEFORE INSERT ON node_data WHEN NEW.node = '${NODE}' BEGIN SELECT RAISE(ABORT, 'record write failed'); END`))
  await expect((await editPage("make it green"))(() => {})).rejects.toThrow(/record write failed/)
  expect(bodies).toHaveLength(1)
  expect(imageRow("pg001_page_ai1")).toBeUndefined()
  expect(await versions(NODE, "pg001_page_ai1")).toEqual([])
  const residue = imageFiles("pg001_page_ai1")
  expect(residue).toEqual([`pg001_page_ai1--${sha256(EDITED)}.png`])
  db(handle => handle.exec("DROP TRIGGER fail_record"))
  const retried = await (await editPage("make it green"))(() => {}) as { imageId: string }
  expect(retried.imageId).toBe("pg001_page_ai1")
  expect(imageRow(retried.imageId)!.path).toBe(`images/${residue[0]}`)
  expect(imageFiles("pg001_page_ai1")).toEqual(residue)
  expect((await versions(NODE, retried.imageId))[0].data.asset.relativePath).toBe(`images/${residue[0]}`)
}, 30_000)

it("placement: a page change during the edit refuses after the provider with no row, record or file; an accepted swap is an authored edit without the record", async () => {
  writeBookPrompt("ai_image_edit", "EDIT-V1 {{ user_prompt }}")
  const storage = createBookStorage("book", books)
  try {
    storage.putNodeData("page-sectioning", "pg001", { reasoning: "fixture", sections: [{ sectionId: "pg001_sec001", sectionType: "text", pageNumber: 1, isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: "pg001_t001", role: "text", text: "Words", isPruned: false }] }] })
    storage.putNodeData("web-rendering", "pg001", { source: "manual", sections: [{ sectionId: "pg001_sec001", sectionIndex: 0, sectionType: "text", reasoning: "kept", html: '<section data-section-id="pg001_sec001"><img data-id="pg001_im001" src="/api/books/book/images/pg001_im001" /></section>' }] })
  } finally { storage.close() }
  const refused = await admit("make it green", { referenceImageId: "pg001_im001", sectionIndex: 0, mode: "swap" })
  onProvider = () => { const s = createBookStorage("book", books); try { s.putNodeData("web-rendering", "pg001", { ...s.getLatestNodeData("web-rendering", "pg001")!.data as object, changed: true }) } finally { s.close() } }
  await expect(refused(() => {})).rejects.toThrow(/Page changed during image generation/)
  expect(imageRow("pg001_im001_ai1")).toBeUndefined()
  expect(await versions(NODE, "pg001_im001_ai1")).toEqual([])
  expect(imageFiles("pg001_im001_ai")).toEqual([])
  onProvider = () => {}
  const placed = await (await admit("make it green", { referenceImageId: "pg001_im001", sectionIndex: 0, mode: "swap" }))(() => {}) as { imageId: string }
  expect(placed.imageId).toBe("pg001_im001_ai1")
  expect((await versions(NODE, placed.imageId))[0].data.inputs.reference).toEqual({ imageId: "pg001_im001", sha256: sha256(STYLE) })
  const rendering = (await versions("web-rendering", "pg001"))[0].data
  expect(rendering.sections[0].html).toContain(`data-id="${placed.imageId}"`)
  expect(JSON.stringify(rendering)).not.toContain("ai_image_edit")
  expect(rendering.sections[0].promptInputs).toBeUndefined()
}, 30_000)

it("prompt shapes: a blank template is recorded as served while the user's prompt is sent as written; a missing include fails before the provider; a dynamic include or no template anywhere keeps execution with no record", async () => {
  writeBookPrompt("ai_image_edit", "")
  const blank = await (await editPage("make it green"))(() => {}) as { imageId: string }
  expect(text(bodies.at(-1)!)).toBe("make it green")
  const blankRecord = (await versions(NODE, blank.imageId))[0].data
  expect(blankRecord.promptInput.content.sha256).toBe(sha256(""))
  expect(blankRecord.promptInput.selection).toMatchObject({ tier: "book", sourceId: "0:ai_image_edit.liquid" })

  writeBookPrompt("ai_image_edit", 'EDIT {% include "no_such_partial" %} {{ user_prompt }}')
  const missing = await post("make it green", { referenceImageId: "pg001_page" })
  expect(missing.status).toBe(404)
  expect(await missing.json()).toMatchObject({ code: "PROMPT_INPUT_UNAVAILABLE", prompt: "no_such_partial", reason: "missing" })
  expect(queued).toHaveLength(1)
  expect(bodies).toHaveLength(1)

  writeBookPrompt("edit_part", "PART")
  writeBookPrompt("ai_image_edit", "EDIT {% include image_type %} {{ user_prompt }}")
  // The producer does not certify a dynamic include: the edit runs as before, with no record.
  const dynamic = await (await editPage("make it green", { imageType: "edit_part" }))(() => {}) as { imageId: string }
  expect(text(bodies.at(-1)!)).toBe("EDIT PART make it green")
  expect(imageRow(dynamic.imageId)).toMatchObject({ source: "crop", path: `images/${dynamic.imageId}.png` })
  expect(await versions(NODE, dynamic.imageId)).toEqual([])
  expect(db(handle => handle.all("SELECT item_id FROM node_data WHERE node = ? ORDER BY item_id", [NODE]))).toEqual([{ item_id: blank.imageId }])

  fs.rmSync(bookPrompt("ai_image_edit"))
  for (const entry of fs.readdirSync(prompts, { recursive: true }) as string[]) if (path.basename(entry).startsWith("ai_image_edit")) fs.rmSync(path.join(prompts, entry), { recursive: true, force: true })
  const plain = await (await editPage("  make it plain  "))(() => {}) as { imageId: string }
  expect(text(bodies.at(-1)!)).toBe("  make it plain  ")
  expect(imageRow(plain.imageId)).toMatchObject({ source: "crop", path: `images/${plain.imageId}.png` })
  expect(await versions(NODE, plain.imageId)).toEqual([])
}, 30_000)

it("sync (no TaskService): an edit publishes the same record", async () => {
  writeBookPrompt("ai_image_edit", "EDIT-V1 {{ user_prompt }}")
  const response = await pages(null).request("/books/book/images/ai-generate?pageId=pg001", { method: "POST", headers, body: JSON.stringify({ prompt: "make it green", referenceImageId: "pg001_page", styleImageId: "pg001_im001" }) })
  expect(response.status).toBe(200)
  const { imageId } = await response.json() as { imageId: string }
  expect(queued).toEqual([])
  expect(imageId).toBe("pg001_page_ai1")
  const record = (await versions(NODE, imageId))[0].data
  expect(record.inputs).toEqual({ reference: { imageId: "pg001_page", sha256: sha256(PAGE) }, style: { imageId: "pg001_im001", sha256: sha256(STYLE) } })
  expect(record.promptInput.content.sha256).toBe(sha256("EDIT-V1 {{ user_prompt }}"))
  expect(imageRow(imageId)!.path).toBe(record.asset.relativePath)
}, 30_000)

it("an input image the execution no longer reads is omitted from the call as before, and that edit gets no record", async () => {
  writeBookPrompt("ai_image_edit", "EDIT-V1 {{ user_prompt }}")
  const noStyle = await editPage("make it green", { styleImageId: "pg001_im001" })
  fs.rmSync(fileOf("pg001_im001"))
  const styleless = await noStyle(() => {}) as { imageId: string }
  expect(images(bodies.at(-1)!).map(sha256)).toEqual([sha256(PAGE)])
  expect(imageRow(styleless.imageId)).toMatchObject({ source: "crop", path: `images/${styleless.imageId}.png` })
  expect(await versions(NODE, styleless.imageId)).toEqual([])

  const noReference = await editPage("make it green")
  fs.rmSync(fileOf("pg001_page"))
  answer = EDITED_AGAIN
  const unreferenced = await noReference(() => {}) as { imageId: string }
  expect(images(bodies.at(-1)!)).toEqual([])
  expect(imageRow(unreferenced.imageId)).toMatchObject({ source: "crop", path: `images/${unreferenced.imageId}.png` })
  expect(await versions(NODE, unreferenced.imageId)).toEqual([])
}, 30_000)

it("the edit publication refuses a reused id across both record nodes, bytes that differ, a forged identity or binding and unknown fields, writing nothing", async () => {
  writeBookPrompt("ai_image_generation", "GEN-V1 {{ user_prompt }}")
  writeBookPrompt("ai_image_edit", "EDIT-V1 {{ user_prompt }}")
  answer = GENERATED
  const generated = await (await admit("a kite"))(() => {}) as { imageId: string }
  answer = EDITED
  const result = await (await editPage("make it green"))(() => {}) as { imageId: string }
  const record = (await versions(NODE, result.imageId))[0].data
  const genRecord = (await versions(GEN_NODE, generated.imageId))[0].data
  const contentFile = (id: string, bytes: Buffer) => { const stored = storeImmutableAsset(path.join(books, "book"), ["images"], id, "png", bytes); return { relativePath: `images/${stored.fileName}`, sha256: stored.contentHash } }
  const fresh: Record<string, any> = { ...record, imageId: "pg001_page_ai9", asset: { ...record.asset, ...contentFile("pg001_page_ai9", EDITED) } }
  const before = db(handle => handle.all("SELECT node, item_id, version FROM node_data ORDER BY node, item_id, version"))
  const storage = createBookStorage("book", books)
  try {
    expect(() => storage.putEditedImage(record as never)).toThrow(/already used/)
    // An id with generation-record history is refused for an edit record, and an edit-record id for a generation record.
    db(handle => handle.run("DELETE FROM images WHERE image_id = ?", [generated.imageId]))
    expect(() => storage.putEditedImage({ ...fresh, imageId: "pg001_ai1", inputs: { reference: { imageId: "pg001", sha256: record.inputs.reference.sha256 } }, asset: { ...fresh.asset, ...contentFile("pg001_ai1", EDITED) } } as never)).toThrow(/already used/)
    db(handle => handle.run("DELETE FROM images WHERE image_id = ?", [result.imageId]))
    expect(() => storage.putGeneratedImage({ ...genRecord, imageId: result.imageId, pageId: "pg001", asset: { ...genRecord.asset, ...contentFile(result.imageId, GENERATED) } } as never)).toThrow(/already used/)
    // A file under the content name whose bytes are not that content.
    const fake = "0".repeat(64)
    fs.writeFileSync(path.join(books, "book", "images", `pg001_page_ai9--${fake}.png`), "not those bytes")
    expect(() => storage.putEditedImage({ ...fresh, asset: { ...fresh.asset, sha256: fake, relativePath: `images/pg001_page_ai9--${fake}.png` } } as never)).toThrow(/do not match/)
    expect(() => storage.putEditedImage({ ...fresh, asset: { ...fresh.asset, relativePath: "images/pg001_page_ai9.png" } } as never)).toThrow(/content name/)
    expect(() => storage.putEditedImage({ ...fresh, promptInput: genRecord.promptInput } as never)).toThrow(/ai_image_edit/)
    expect(() => storage.putEditedImage({ ...fresh, inputs: { reference: { imageId: "pg001_im001", sha256: record.inputs.reference.sha256 } } } as never)).toThrow(/reference/)
    expect(() => storage.putEditedImage({ ...fresh, forged: true } as never)).toThrow()
    expect(() => storage.putEditedImage({ ...fresh, inputs: { ...fresh.inputs, forged: true } } as never)).toThrow()
  } finally { storage.close() }
  expect(imageRow("pg001_page_ai9")).toBeUndefined()
  expect(db(handle => handle.all("SELECT node, item_id, version FROM node_data ORDER BY node, item_id, version"))).toEqual(before)
}, 30_000)

it("a same-id contender with different bytes cannot replace or re-certify the first edited asset", async () => {
  writeBookPrompt("ai_image_edit", "EDIT-V1 {{ user_prompt }}")
  const first = await (await editPage("make it green"))(() => {}) as { imageId: string }
  const row = imageRow(first.imageId)!
  const before = { sha: sha256(fs.readFileSync(fileOf(first.imageId))), row, rows: rawRows(first.imageId) }
  const record = (await versions(NODE, first.imageId))[0].data
  const contender = storeImmutableAsset(path.join(books, "book"), ["images"], first.imageId, "png", EDITED_AGAIN)
  expect(`images/${contender.fileName}`).not.toBe(row.path)
  const storage = createBookStorage("book", books)
  try {
    expect(() => storage.putEditedImage({ ...record, asset: { ...record.asset, relativePath: `images/${contender.fileName}`, sha256: contender.contentHash } } as never)).toThrow(/already used/)
  } finally { storage.close() }
  // A write under the legacy name of the same id does not touch the certified file.
  fs.writeFileSync(path.join(books, "book", "images", `${first.imageId}.png`), EDITED_AGAIN)
  expect(sha256(fs.readFileSync(fileOf(first.imageId)))).toBe(before.sha)
  expect(before.sha).toBe(record.asset.sha256)
  expect(imageRow(first.imageId)).toEqual(before.row)
  expect(rawRows(first.imageId)).toEqual(before.rows)
}, 30_000)
