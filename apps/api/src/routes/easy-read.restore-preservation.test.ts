import { afterEach, beforeEach, expect, it } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { createBookStorage, openBookDb } from "@adt/storage"
import { createEasyReadRoutes } from "./easy-read.js"
import { createPageRoutes } from "./pages.js"
import { errorHandler } from "../middleware/error-handler.js"

// #1204 / #736 residual: an Easy Read entry of unknown (legacy) authorship, a
// manual save, a version-picker restore, a stale and a successor save, and a
// restore back. No provider calls; a temporary book per test.

const label = "easy-restore"
const A = "pg001_tx001_easy_read"
const B = "pg001_tx002_easy_read"
let root: string
let prompts: string
let app: Hono

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-easy-read-restore-"))
  prompts = fs.mkdtempSync(path.join(os.tmpdir(), "adt-easy-read-restore-prompts-"))
  fs.writeFileSync(path.join(prompts, "easy_read.liquid"), "{{ section_text }}")
  fs.mkdirSync(path.join(root, label, "images"), { recursive: true })
  const db = openBookDb(path.join(root, label, `${label}.db`))
  try {
    const put = (node: string, itemId: string, data: unknown) =>
      db.run("INSERT INTO node_data (node, item_id, version, data) VALUES (?, ?, 1, ?)", [node, itemId, JSON.stringify(data)])
    put("metadata", "book", { title: "T", authors: [], publisher: null, language_code: "en", cover_page_number: null, reasoning: "" })
    db.run("INSERT INTO pages (page_id, page_number, text) VALUES (?, ?, ?)", ["pg001", 1, "Original one Original two"])
    put("page-sectioning", "pg001", { reasoning: "", sections: [{ sectionId: "pg001_sec001", sectionType: "text_only", backgroundColor: "#fff", textColor: "#000", pageNumber: 1, isPruned: false, nodes: [] }] })
    put("web-rendering", "pg001", { sections: [{ sectionId: "pg001_sec001", sectionIndex: 0, sectionType: "text_only", reasoning: "",
      html: '<section><p data-id="pg001_tx001">Original one</p><p data-id="pg001_tx002">Original two</p></section>' }] })
    // v1: A predates authorship tracking (no `source`); B is generated.
    const entry = (id: string, n: string, text: string, extra: object) => ({ sourceId: `pg001_tx00${n}`, easyReadId: id, originalText: `Original ${n === "1" ? "one" : "two"}`,
      text, pageId: "pg001", sectionId: "pg001_sec001", sectionIndex: 0, ...extra })
    put("easy-read", "book", { generatedAt: "2026-01-01T00:00:00.000Z", blocks: [{ pageId: "pg001", pageNumber: 1, sectionId: "pg001_sec001", sectionIndex: 0, sectionType: "text_only",
      entries: [entry(A, "1", "Legacy one", {}), entry(B, "2", "Easy two", { source: "ai" })] }] })
  } finally { db.close() }
  app = new Hono()
  app.onError(errorHandler)
  app.route("/", createEasyReadRoutes(root, prompts))
  app.route("/", createPageRoutes(root, prompts, ""))
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
  fs.rmSync(prompts, { recursive: true, force: true })
})

type Read = { version: number; sourceSignature: string; generatedAt: string; blocks: Array<{ entries: Array<{ easyReadId: string; text: string; source?: string }> }> }
const read = async (): Promise<Read> => {
  const res = await app.request(`/books/${label}/easy-read`)
  expect(res.status, await res.clone().text()).toBe(200)
  return (await res.json()) as Read
}
const entries = (data: { blocks: Read["blocks"] }) => Object.fromEntries(data.blocks.flatMap((b) => b.entries).map((e) => [e.easyReadId, { text: e.text, source: e.source }]))
const guardOf = (data: Read) => ({ baseVersion: data.version, sourceSignature: data.sourceSignature })
const editFrom = (base: Read, texts: Record<string, string>, guard: { baseVersion: number; sourceSignature: string }) => ({
  ...guard, generatedAt: base.generatedAt,
  blocks: base.blocks.map((block) => ({ ...block, entries: block.entries.map((e) => ({ ...e, text: texts[e.easyReadId] ?? e.text })) })),
})
const put = (body: unknown) => app.request(`/books/${label}/easy-read`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
const restore = (version: number, baseVersion: number) => app.request(`/books/${label}/versions/easy-read/book/restore`,
  { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version, baseVersion }) })
const history = () => {
  const storage = createBookStorage(label, root)
  try { return { current: storage.getCurrentNodeVersion("easy-read", "book"), rows: storage.getAllNodeVersionsRaw("easy-read", "book") } }
  finally { storage.close() }
}
const rawEntries = (rows: Array<{ version: number; data: string | null }>, version: number) =>
  JSON.parse(rows.find((row) => row.version === version)!.data!).blocks[0].entries as Array<Record<string, unknown>>

it("keeps unknown authorship, every version and the restored choice across save, restore, stale/successor save and restore back", async () => {
  const v1 = await read()
  expect(v1.version).toBe(1)
  expect(entries(v1)).toEqual({ [A]: { text: "Legacy one", source: undefined }, [B]: { text: "Easy two", source: "ai" } })
  const v1Raw = history().rows.find((row) => row.version === 1)!.data

  // Manual save of B leaves the legacy A untouched: no inferred authorship.
  const saved = await put(editFrom(v1, { [B]: "Mine two" }, guardOf(v1)))
  expect(saved.status, await saved.clone().text()).toBe(200)
  expect(await saved.json()).toEqual({ version: 2 })
  let h = history()
  const [a2, b2] = rawEntries(h.rows, 2)
  expect(a2).toMatchObject({ easyReadId: A, text: "Legacy one" })
  expect(a2).not.toHaveProperty("source")
  expect(b2).toMatchObject({ easyReadId: B, text: "Mine two", source: "manual" })
  const v2Raw = h.rows.find((row) => row.version === 2)!.data

  // A stale picker (base 1) cannot restore over the newer manual save.
  expect((await restore(1, 1)).status).toBe(409)
  expect(history()).toMatchObject({ current: 2 })

  // Picker restore of v1 moves the pointer; no history is lost or rewritten.
  const restored = await restore(1, 2)
  expect(restored.status, await restored.clone().text()).toBe(200)
  expect(await restored.json()).toMatchObject({ node: "easy-read", itemId: "book", version: 1 })
  h = history()
  expect(h.current).toBe(1)
  expect(h.rows.map((row) => [row.version, row.data])).toEqual([[1, v1Raw], [2, v2Raw]])
  const afterRestore = await read()
  expect(afterRestore.version).toBe(1)
  expect(entries(afterRestore)).toEqual({ [A]: { text: "Legacy one", source: undefined }, [B]: { text: "Easy two", source: "ai" } })

  // A draft still guarded by the pre-restore read is refused without a write.
  const stale = await put(editFrom(afterRestore, { [A]: "Stale one" }, { baseVersion: 2, sourceSignature: v1.sourceSignature }))
  expect(stale.status).toBe(409)
  expect(history()).toMatchObject({ current: 1 })
  expect(history().rows).toHaveLength(2)

  // A successor save from the restored read appends v3 and keeps the restored
  // B; it neither resurrects v2's manual B nor overwrites v1/v2.
  const successor = await put(editFrom(afterRestore, { [A]: "Mine one" }, guardOf(afterRestore)))
  expect(successor.status, await successor.clone().text()).toBe(200)
  expect(await successor.json()).toEqual({ version: 3 })
  h = history()
  expect(h.current).toBe(3)
  expect(h.rows.slice(0, 2).map((row) => [row.version, row.data])).toEqual([[1, v1Raw], [2, v2Raw]])
  const [a3, b3] = rawEntries(h.rows, 3)
  expect(a3).toMatchObject({ easyReadId: A, text: "Mine one", source: "manual" })
  expect(b3).toMatchObject({ easyReadId: B, text: "Easy two", source: "ai" })
  expect(entries(await read())).toEqual({ [A]: { text: "Mine one", source: "manual" }, [B]: { text: "Easy two", source: "ai" } })

  // A failed restore (unknown version) changes nothing.
  expect((await restore(9, 3)).status).toBe(404)
  expect(history()).toMatchObject({ current: 3 })

  // Restoring v2 brings back both the manual B and the unknown-authorship A.
  expect((await restore(2, 3)).status).toBe(200)
  const back = await read()
  expect(back.version).toBe(2)
  expect(entries(back)).toEqual({ [A]: { text: "Legacy one", source: undefined }, [B]: { text: "Mine two", source: "manual" } })
  expect(history().rows.map((row) => row.version)).toEqual([1, 2, 3])
})
