import { PageSectioningOutput, WebRenderingOutput, StoryboardClassification } from "@adt/types"
import { randomUUID } from "node:crypto"
import * as pipelineModule from "@adt/pipeline"
import { storyboardInputSources } from "../services/storyboard-input-sources.js"
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import { Hono } from "hono"
import { createBookStorage, openBookDb, writeSectioningLifecycle } from "@adt/storage"
import * as storageModule from "@adt/storage"
import { errorHandler } from "../middleware/error-handler.js"
import { createPageRoutes, parseScreenshotThumbWidth } from "./pages.js"
import type { TaskExecutor, TaskService } from "../services/task-service.js"
import { resolveReadingOrder, storyboardCoverage, renderingOwnershipWarnings, readStoryboardProtection } from "@adt/pipeline"
import { aiEditSection, reRenderPages } from "../services/page-edit-service.js"
import { writeSkippedPageIds } from "../services/page-skips.js"

// CLIENT-BRIDGE only: the reviewed test-only Lingui macro initialization of the settings client bridge
// (the Studio client imports `msg`; the server routes do not use Lingui).
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ id: strings.reduce((out, text, i) => out + text + (values[i] ?? ""), "") }) }))

vi.mock("../services/page-edit-service.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/page-edit-service.js")>()
  return { ...actual, aiEditSection: vi.fn(actual.aiEditSection), reRenderPages: vi.fn(actual.reRenderPages) }
})

describe("Page routes", () => {
  let tmpDir: string
  let globalConfigPath: string
  let app: Hono
  const label = "test-book"

  it.each(["latest", "restored", "legacy", "dangling", "SQL-null", "JSON-null", "malformed", "raw-update"])(
    "keeps page summaries identical to historical bulk selection for %s rows", async state => {
      const pageId = `${label}_p1`
      const storage = createBookStorage(label, tmpDir)
      storage.putNodeData("image-captioning", pageId, { captions: [] })
      storage.putNodeData("image-filtering", pageId, { images: [] })
      storage.close()
      const db = openBookDb(path.join(tmpDir, label, `${label}.db`))
      const nodes = ["web-rendering", "page-sectioning", "image-captioning", "image-filtering"]
      try {
        for (const node of nodes) {
          const row = db.get("SELECT version,data FROM node_data WHERE node=? AND item_id=? ORDER BY version DESC LIMIT 1", [node, pageId]) as { version: number; data: string }
          const version = row.version + 1
          const data = state === "SQL-null" ? null : state === "JSON-null" ? " \nnull " : state === "malformed" ? "{broken" : row.data
          db.run("INSERT INTO node_data (node,item_id,version,data) VALUES (?,?,?,?)", [node, pageId, version, data])
          db.run("DELETE FROM node_current WHERE node=? AND item_id=?", [node, pageId])
          if (state !== "legacy") db.run("INSERT INTO node_current (node,item_id,version) VALUES (?,?,?)", [node, pageId, state === "restored" ? row.version : state === "dangling" ? version + 10 : version])
          if (state === "raw-update") db.run("UPDATE node_data SET data=? WHERE node=? AND item_id=? AND version=?", [row.data + " ", node, pageId, version])
        }
        const before = db.all("SELECT * FROM node_data ORDER BY node,item_id,version")
        const optimized = await app.request(`/api/books/${label}/pages`)
        const actual = await optimized.json()
        const spy = vi.spyOn(storageModule, "readCurrentNodeRows").mockImplementation((raw, node) => raw.all(
          `SELECT nd.item_id,nd.version,nd.data FROM node_data nd
           LEFT JOIN node_current nc ON nc.node=nd.node AND nc.item_id=nd.item_id
           WHERE nd.node=? ORDER BY nd.item_id, ${storageModule.CURRENT_VERSION_ORDER}`, [node],
        ) as ReturnType<typeof storageModule.readCurrentNodeRows>)
        try {
          const legacy = await app.request(`/api/books/${label}/pages`)
          expect(optimized.status).toBe(legacy.status)
          expect(actual).toEqual(await legacy.json())
          expect(spy).toHaveBeenCalled()
          expect(db.all("SELECT * FROM node_data ORDER BY node,item_id,version")).toEqual(before)
        } finally { spy.mockRestore() }
      } finally { db.close() }
    },
  )

  it.each(["storyboard", "rendering", "ai-edit", "ai-instruction"])("returns a localizable 400 for invalid %s requests without changing history or starting work", async kind => {
    const pageId = `${label}_p1`
    const storage = createBookStorage(label, tmpDir)
    const before = ["page-sectioning", "web-rendering"].map(node => storage.getAllNodeVersions(node, pageId))
    const rendering = storage.getLatestNodeData("web-rendering", pageId)!
    storage.close()
    const tasks = { submitTask: vi.fn(), getActiveTasks: () => [] } as unknown as TaskService
    const guarded = new Hono().route("/api", createPageRoutes(tmpDir, "", "", globalConfigPath, tasks)).onError(errorHandler)
    const endpoint = kind.startsWith("ai-") ? "sections/0/ai-edit" : kind
    const body = kind === "storyboard" ? { rendering: rendering.data } : kind === "rendering" ? rendering.data
      : kind === "ai-edit" ? { baseVersion: 1, instruction: "Edit" } : { baseVersion: 1, renderingBaseVersion: rendering.version, instruction: " " }
    const response = await guarded.request(`/api/books/${label}/pages/${pageId}/${endpoint}`, { method: kind.startsWith("ai-") ? "POST" : "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: "STORYBOARD_REQUEST_INVALID" })
    expect(tasks.submitTask).not.toHaveBeenCalled()
    const after = createBookStorage(label, tmpDir)
    expect(["page-sectioning", "web-rendering"].map(node => after.getAllNodeVersions(node, pageId))).toEqual(before)
    after.close()
  })

  it.each([false, true])("rejects a second page claiming an existing public ID and omits ambiguous imported owners (case alias=%s)", async caseAlias => {
    const s = createBookStorage(label, tmpDir)
    const source = s.getLatestNodeData("page-sectioning", `${label}_p1`)!
    const rendering = s.getLatestNodeData("web-rendering", `${label}_p1`)!
    const claim = structuredClone(source.data) as import("@adt/types").PageSectioningOutput
    const claimedRendering = structuredClone(rendering.data) as import("@adt/types").WebRenderingOutput
    if (caseAlias) for (const section of claim.sections) {
      const previous = section.sectionId
      section.sectionId = previous.toUpperCase()
      for (const rendered of claimedRendering.sections) {
        if (rendered.sectionId === previous) rendered.sectionId = section.sectionId
        rendered.html = rendered.html.replaceAll(previous, section.sectionId)
      }
    }
    const id = `${label}_p2`
    const before = s.getAllNodeVersions("page-sectioning", id)
    const version = s.getSelectedNodeVersion("page-sectioning", id) ?? 0
    s.close()
    const request = await app.request(`/api/books/${label}/pages/${id}/sectioning`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...claim, baseVersion: version }) })
    expect(request.status).toBe(409)
    const after = createBookStorage(label, tmpDir)
    expect(after.getAllNodeVersions("page-sectioning", id)).toEqual(before)
    // An imported book can bypass HTTP validation. Both public claims must be
    // omitted and disclosed, never silently picked by Map insertion order.
    after.putNodeData("page-sectioning", id, claim)
    after.putNodeData("web-rendering", id, claimedRendering)
    expect(storyboardCoverage(after).complete).toBe(false)
    expect(resolveReadingOrder(after).items).toHaveLength(0)
    expect(renderingOwnershipWarnings(after).map(warning => warning.pageId)).toEqual(expect.arrayContaining([`${label}_p1`, id]))
    expect(after.getLatestNodeData("web-rendering", `${label}_p1`)).toEqual(rendering)
    after.close()
  })

  it.each(["full", "sparse", "null-id"])("reserves readable legacy quiz IDs without document metadata (%s)", async shape => {
    const storage = createBookStorage(label, tmpDir)
    storage.putNodeData("quiz-generation", "book", { quizzes: [{ ...(shape === "full" ? { quizIndex: 0, reasoning: "" } : {}), ...(shape === "null-id" ? { quizId: null } : {}), afterPageId: `${label}_p1`, pageIds: [`${label}_p1`], question: "Saved quiz", answerIndex: 0, options: ["A", "B", "C"].map(text => ({ text, explanation: text })) }] })
    const priorQuiz = storage.getAllNodeVersions("quiz-generation", "book")
    expect(resolveReadingOrder(storage).items.map(item => item.id)).toContain("qz001")
    const row = storage.getLatestNodeData("page-sectioning", `${label}_p1`)!
    const prior = structuredClone(row)
    const tree = row.data as import("@adt/types").PageSectioningOutput
    tree.sections[0].sectionId = "qz001"
    storage.close()
    const response = await app.request(`/api/books/${label}/pages/${label}_p1/sectioning`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...tree, baseVersion: row.version }) })
    expect(response.status).toBe(409)
    const after = createBookStorage(label, tmpDir)
    expect(after.getLatestNodeData("page-sectioning", `${label}_p1`)).toEqual(prior)
    expect(after.getAllNodeVersions("quiz-generation", "book")).toEqual(priorQuiz)
    after.close()
  })

  it.each(["page-sectioning", "fixed-layout-sectioning"])("isolates an unreadable %s page from healthy page list/detail reads", async node => {
    const bad = `${label}_p2`
    const db = openBookDb(path.join(tmpDir, label, `${label}.db`))
    db.run("INSERT INTO node_data (node,item_id,version,data) VALUES (?,?,99,?)", [node, bad, "{broken"])
    db.run("INSERT OR REPLACE INTO node_current (node,item_id,version) VALUES (?,?,99)", [node, bad])
    const before = db.all("SELECT * FROM node_data ORDER BY node,item_id,version")
    db.close()
    const response = await app.request(`/api/books/${label}/pages`)
    expect(response.status, await response.clone().text()).toBe(200)
    const pages = await response.json()
    expect(pages.find((page: { pageId: string }) => page.pageId === `${label}_p1`)).toMatchObject({ hasRendering: true })
    expect(pages.find((page: { pageId: string }) => page.pageId === bad)).toMatchObject({ hasRendering: false })
    const detail = await app.request(`/api/books/${label}/pages/${label}_p1`)
    expect(detail.status, await detail.clone().text()).toBe(200)
    const verify = openBookDb(path.join(tmpDir, label, `${label}.db`))
    expect(verify.all("SELECT * FROM node_data ORDER BY node,item_id,version")).toEqual(before)
    verify.close()
  })

  it("keeps healthy saved page reads available when an unrelated quiz record is unreadable", async () => {
    const sql = openBookDb(path.join(tmpDir, label, `${label}.db`))
    sql.run("INSERT INTO node_data (node, item_id, version, data) VALUES (?, ?, ?, ?)", ["quiz-generation", "book", 1, "{broken"])
    sql.close()
    const response = await app.request(`/api/books/${label}/pages`)
    expect(response.status).toBe(200)
    expect((await response.json()).find((page: { pageId: string }) => page.pageId === `${label}_p1`)).toMatchObject({ hasRendering: true })
    const verify = openBookDb(path.join(tmpDir, label, `${label}.db`))
    expect(verify.get("SELECT data FROM node_data WHERE node=? AND item_id=?", ["quiz-generation", "book"])).toMatchObject({ data: "{broken" })
    verify.close()
  })

  it.each(["storyboard", "rendering"])("rejects a stale %s draft after reset, preserves history, then accepts a fresh save", async endpoint => {
    const pageId = `${label}_p1`
    const storage = createBookStorage(label, tmpDir)
    const original = storage.getLatestNodeData("web-rendering", pageId)!
    const source = storage.getLatestNodeData("page-sectioning", pageId)!
    const reset = storage.putNodeData("web-rendering", pageId, null)
    const history = storage.getAllNodeVersions("web-rendering", pageId)
    storage.close()
    const save = (version?: number) => app.request(`/api/books/${label}/pages/${pageId}/${endpoint}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(endpoint === "storyboard"
        ? { rendering: original.data, baseVersion: source.version, renderingBaseVersion: version }
        : { ...(original.data as object), baseVersion: version }),
    })
    expect((await save()).status).toBe(400)
    expect((await save(original.version)).status).toBe(409)
    const after = createBookStorage(label, tmpDir)
    expect(after.getAllNodeVersions("web-rendering", pageId)).toEqual(history)
    expect(after.getLatestNodeData("page-sectioning", pageId)).toEqual(source)
    after.close()
    expect((await save(reset)).status).toBe(200)
  })

  it.each(["../outside", "..\\outside", "index", "CON", "NUL.txt", "trailing.", "%2e%2e%2foutside"])("rejects unsafe public section identity %s without changing saved versions", async unsafe => {
    const pageId = `${label}_p1`
    const storage = createBookStorage(label, tmpDir)
    const row = storage.getLatestNodeData("page-sectioning", pageId)!
    const original = structuredClone(row)
    storage.close()
    const data = row.data as { sections: Array<{ sectionId: string }> }
    data.sections[0].sectionId = unsafe
    const response = await app.request(`/api/books/${label}/pages/${pageId}/sectioning`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...data, baseVersion: row.version }) })
    expect(response.status).toBe(409)
    const after = createBookStorage(label, tmpDir)
    expect(after.getLatestNodeData("page-sectioning", pageId)).toEqual(original)
    after.close()
  })

  // These regression cases test structural/restore semantics. Emulate the
  // editor's version read; missing/stale/racing guards are exercised without
  // this helper in manual-edit-survival.test.ts.
  function requestPageEdit(url: string, init?: RequestInit) {
    const method = init?.method ?? "GET"
    if (!["POST", "PUT", "DELETE"].includes(method)) return app.request(url, init)
    let body: Record<string, unknown>
    try { body = init?.body ? JSON.parse(String(init.body)) : {} } catch { return app.request(url, init) }
    const restore = url.match(/\/versions\/([^/]+)\/([^/]+)\/restore/)
    const page = url.match(/\/pages\/([^/]+)\/(sectioning|rendering|storyboard|sections\/\d+(?:\/(?:clone|split|merge|merge-cross-page|ai-edit))?)(?:\?|$)/)
    if (!restore && !page) return app.request(url, init)
    const requestLabel = url.match(/\/books\/([^/]+)/)?.[1] ?? label
    const exists = fs.existsSync(path.join(tmpDir, requestLabel, `${requestLabel}.db`))
    const storage = exists ? createBookStorage(requestLabel, tmpDir) : null
    try {
      const node = restore?.[1] ?? (page?.[2] === "rendering" ? "web-rendering" : "page-sectioning"), id = restore?.[2] ?? page![1]
      body.baseVersion ??= storage?.getSelectedNodeVersion(node, id) ?? 0
      if ((page?.[2] === "storyboard" && body.rendering) || url.includes("/ai-edit")) body.renderingBaseVersion ??= storage?.getSelectedNodeVersion("web-rendering", id) ?? 0
      if (storage && restore?.[1] === "web-rendering" && body.storyboardConsent === undefined) {
        const state = readStoryboardProtection(storage, requestLabel, tmpDir, globalConfigPath, storyboardInputSources(path.join(tmpDir, "prompts"), globalConfigPath, tmpDir, requestLabel), undefined, [id])
        body.storyboardConsent = { action: "restore", inputReceipt: state.inputReceipt, pages: state.pages, sectionIds: [] }
      }
      if (url.includes("merge-cross-page") && storage) {
        const pages = storage.getPages()
        const index = pages.findIndex((p) => p.pageId === id)
        const target = pages[index + (url.includes("direction=prev") ? -1 : 1)]
        body.targetBaseVersion ??= target ? storage.getCurrentNodeVersion(node, target.pageId) ?? 0 : 0
      }
    } finally { storage?.close() }
    return app.request(url, { ...init, headers: { "Content-Type": "application/json", ...init?.headers }, body: JSON.stringify(body) })
  }

  // Explicitly emulate the current merge confirmation, separately from the
  // version-only editor helper. Negative guard tests keep their original path.
  function requestMerge(url: string, init: RequestInit) {
    const match = /\/pages\/([^/]+)\/sections\/(\d+)\/(merge-cross-page|merge)/.exec(url)
    if (!match) throw new Error("Expected a merge fixture request")
    const storage = createBookStorage(label, tmpDir)
    let storyboardConsent
    try {
      const source = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", match[1])!.data)
      const index = Number(match[2]), previous = url.includes("direction=prev")
      let pageIds = [match[1]], sectionIds: string[]
      if (match[3] === "merge-cross-page") {
        const pages = storage.getPages(), position = pages.findIndex(page => page.pageId === match[1]), target = pages[position + (previous ? -1 : 1)]
        const targetSource = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", target.pageId)!.data)
        pageIds.push(target.pageId)
        sectionIds = [source.sections[index].sectionId, targetSource.sections[previous ? targetSource.sections.length - 1 : 0].sectionId]
      } else sectionIds = source.sections.slice(previous ? index - 1 : index, previous ? index + 1 : index + 2).map(section => section.sectionId)
      const snapshot = readStoryboardProtection(storage, label, tmpDir, globalConfigPath, storyboardInputSources(tmpDir, globalConfigPath, tmpDir, label))
      storyboardConsent = { action: "merge", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(page => pageIds.includes(page.pageId)), sectionIds }
    } finally { storage.close() }
    return requestPageEdit(url, { ...init, body: JSON.stringify({ ...JSON.parse(String(init.body ?? "{}")), storyboardConsent }) })
  }
  function batchConsent(pageIds: string[]) {
    const storage = createBookStorage(label, tmpDir)
    try {
      const snapshot = readStoryboardProtection(storage, label, tmpDir, globalConfigPath, storyboardInputSources(tmpDir, globalConfigPath, tmpDir, label))
      return { action: "stage", inputReceipt: snapshot.inputReceipt, pages: snapshot.pages.filter(page => pageIds.includes(page.pageId)), sectionIds: [] }
    } finally { storage.close() }
  }

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pages-routes-"))
    // Isolated global config: routes must never fall back to the repo's live
    // config.yaml, which the Studio rewrites when users change settings.
    globalConfigPath = path.join(tmpDir, "global-config.yaml")
    fs.writeFileSync(globalConfigPath, "structure_types: {}\nrole_types: {}\n")

    // Create a book with extracted pages and pipeline data
    const storage = createBookStorage(label, tmpDir)
    try {
      // Simulate extracted pages
      const fakeImage = {
        imageId: `${label}_p1_page`,
        buffer: Buffer.from("fake-png-data"),
        format: "png" as const,
        hash: "abc123",
        width: 800,
        height: 600,
      }
      storage.putExtractedPage({
        pageId: `${label}_p1`,
        pageNumber: 1,
        text: "Page one text content",
        pageImage: fakeImage,
        images: [],
      })

      const fakeImage2 = {
        imageId: `${label}_p2_page`,
        buffer: Buffer.from("fake-png-data-2"),
        format: "png" as const,
        hash: "def456",
        width: 800,
        height: 600,
      }
      storage.putExtractedPage({
        pageId: `${label}_p2`,
        pageNumber: 2,
        text: "Page two text content",
        pageImage: fakeImage2,
        images: [],
      })

      // Simulate pipeline output for page 1
      storage.putNodeData("image-filtering", `${label}_p1`, {
        images: [],
      })
      storage.putNodeData("page-sectioning", `${label}_p1`, {
        reasoning: "sectioned",
        sections: [
          {
            sectionId: `${label}_p1_sec001`,
            sectionType: "content",
            backgroundColor: "#ffffff",
            textColor: "#000000",
            pageNumber: 1,
            isPruned: false,
            nodes: [
              {
                nodeId: `${label}_p1_n001`,
                isPruned: false,
                role: "text",
                text: "Hello world",
              },
            ],
          },
        ],
      })
      storage.putNodeData("web-rendering", `${label}_p1`, {
        sections: [
          {
            sectionIndex: 0,
            sectionId: `${label}_p1_sec001`,
            sectionType: "content",
            reasoning: "rendered",
            sectionId: `${label}_p1_sec001`,
            html: "<div>Hello world</div>",
          },
        ],
      })
    } finally {
      storage.close()
    }

    const routes = createPageRoutes(tmpDir, tmpDir, tmpDir, globalConfigPath)
    app = new Hono()
    app.onError(errorHandler)
    app.route("/api", routes)
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  describe("GET /api/books/:label/pages", () => {
    // SPEC-0002 SB-AC-1/12: read-only projection of the selected rendering's
    // canonical classification for the page-list thumbnail marker.
    describe("storyboardClassification", () => {
      const p1 = `${label}_p1`
      const p2 = `${label}_p2`
      const dbFile = () => path.join(tmpDir, label, `${label}.db`)
      const rendering = (extra: Partial<WebRenderingOutput> = {}) => WebRenderingOutput.parse({
        sections: [{ sectionIndex: 0, sectionId: `${label}_p1_sec001`, sectionType: "content", reasoning: "rendered", html: "<div>Hello world</div>" }],
        ...extra,
      })
      const pageMerge = (pageIds: string[]) => WebRenderingOutput.parse({ sections: [], source: "ai", mergeState: { operationId: randomUUID(), pageIds, scope: "page", sectionIds: [] } })
      const write = (data: WebRenderingOutput | null, id = p1) => {
        const storage = createBookStorage(label, tmpDir)
        try { return storage.putNodeData("web-rendering", id, data) } finally { storage.close() }
      }
      const select = (version: number, id = p1) => {
        const storage = createBookStorage(label, tmpDir)
        try { expect(storage.setCurrentNodeVersion("web-rendering", id, version)).toBe(true) } finally { storage.close() }
      }
      /** Raw SQL only for rows Storage cannot write: SQL NULL and damaged JSON. */
      const writeRaw = (data: string | null, id = p1) => {
        const db = openBookDb(dbFile())
        try {
          const { version } = db.get("SELECT MAX(version) AS version FROM node_data WHERE node='web-rendering' AND item_id=?", [id]) as { version: number }
          db.run("INSERT INTO node_data (node,item_id,version,data) VALUES ('web-rendering',?,?,?)", [id, version + 1, data])
          db.run("INSERT OR REPLACE INTO node_current (node,item_id,version) VALUES ('web-rendering',?,?)", [id, version + 1])
          return version + 1
        } finally { db.close() }
      }
      const state = () => {
        const db = openBookDb(dbFile())
        try { return { data: db.all("SELECT * FROM node_data ORDER BY node,item_id,version"), current: db.all("SELECT * FROM node_current ORDER BY node,item_id") } }
        finally { db.close() }
      }
      async function listPages() {
        const before = state()
        const response = await app.request(`/api/books/${label}/pages`)
        expect(response.status, await response.clone().text()).toBe(200)
        const pages = await response.json() as Array<{ pageId: string; storyboardClassification: unknown; renderingVersion: number | null; hasRendering: boolean; sectionCount: number }>
        expect(pages.map(page => page.pageId)).toEqual([p1, p2])
        for (const page of pages) expect(StoryboardClassification.parse(page.storyboardClassification)).toBe(page.storyboardClassification)
        expect(state()).toEqual(before)
        return Object.fromEntries(pages.map(page => [page.pageId, page]))
      }

      it.each([
        { name: "selected manual", seed: () => write(rendering({ source: "manual" })), expected: "manual" },
        { name: "selected AI", seed: () => write(rendering({ source: "ai" })), expected: "ai" },
        { name: "legacy (no source)", seed: () => 1, expected: "unknown" },
        { name: "imported AI", seed: () => write(rendering({ source: "ai", imported: true })), expected: "unknown" },
        { name: "imported manual", seed: () => write(rendering({ source: "manual", imported: true })), expected: "manual" },
        { name: "manual with empty output", seed: () => write(rendering({ source: "manual", sections: [] })), expected: "manual" },
        { name: "page-bound merge-invalidated", seed: () => write(pageMerge([p1, p2])), expected: "merge-invalidated" },
        { name: "merge state bound to other pages", seed: () => write(pageMerge([p2, `${label}_p3`])), expected: "unknown" },
      ] as const)("emits the canonical classification for a $name selected rendering", async ({ seed, expected }) => {
        const version = seed()
        const pages = await listPages()
        expect(pages[p1]).toMatchObject({ storyboardClassification: expected, renderingVersion: version, sectionCount: 1 })
        // A page without any rendering row has no classification to project.
        expect(pages[p2]).toMatchObject({ storyboardClassification: "unknown", renderingVersion: null, hasRendering: false })
      })

      it("classifies from the selected rendering, not a manual Sectioning source tree", async () => {
        const storage = createBookStorage(label, tmpDir)
        try {
          const source = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", p1)!.data)
          storage.putNodeData("page-sectioning", p1, PageSectioningOutput.parse({ ...source, source: "manual" }))
          storage.putNodeData("web-rendering", p1, rendering({ source: "ai" }))
        } finally { storage.close() }
        expect((await listPages())[p1]).toMatchObject({ storyboardClassification: "ai", hasRendering: true })
      })

      it("keeps a manual page manual when its Sectioning output is pruned", async () => {
        const storage = createBookStorage(label, tmpDir)
        try {
          const source = PageSectioningOutput.parse(storage.getLatestNodeData("page-sectioning", p1)!.data)
          storage.putNodeData("page-sectioning", p1, PageSectioningOutput.parse({ ...source, sections: source.sections.map(section => ({ ...section, isPruned: true })) }))
          storage.putNodeData("web-rendering", p1, rendering({ source: "manual" }))
        } finally { storage.close() }
        expect((await listPages())[p1]).toMatchObject({ storyboardClassification: "manual" })
      })

      it.each([
        { name: "SQL NULL", seed: () => writeRaw(null) },
        { name: "JSON null", seed: () => write(null) },
        { name: "malformed JSON", seed: () => writeRaw("{broken") },
      ])("emits unknown for a selected $name row without falling back to earlier manual history", async ({ seed }) => {
        const manual = write(rendering({ source: "manual" }))
        const selected = seed()
        expect(selected).toBe(manual + 1)
        const pages = await listPages()
        expect(pages[p1].storyboardClassification).toBe("unknown")
      })

      it("follows the selected pointer: a restored older AI row beats newer manual history until manual is selected again", async () => {
        const ai = write(rendering({ source: "ai" }))
        const manual = write(rendering({ source: "manual" }))
        select(ai)
        expect((await listPages())[p1]).toMatchObject({ storyboardClassification: "ai", renderingVersion: ai })
        const history = state().data
        select(manual)
        expect(state().data).toEqual(history)
        expect((await listPages())[p1]).toMatchObject({ storyboardClassification: "manual", renderingVersion: manual })
      })

      it("projects the existing selected web-rendering bulk rows without a planner read", async () => {
        write(rendering({ source: "ai" }))
        const original = storageModule.readCurrentNodeRows
        // Pass the real selected rows through, rewriting only p1's selected JSON:
        // the classification must come from this bulk result, not another read.
        const reader = vi.spyOn(storageModule, "readCurrentNodeRows").mockImplementation((raw, node, ...rest) => {
          const rows = original(raw, node, ...rest)
          return node === "web-rendering"
            ? rows.map(row => row.item_id === p1 ? { ...row, data: JSON.stringify(rendering({ source: "manual" })) } : row)
            : rows
        })
        const planner = vi.spyOn(pipelineModule, "readStoryboardProtection")
        try {
          const pages = await listPages()
          expect(pages[p1].storyboardClassification).toBe("manual")
          expect(reader.mock.calls.filter(([, node]) => node === "web-rendering")).toHaveLength(1)
          expect(planner).not.toHaveBeenCalled()
        } finally { reader.mockRestore(); planner.mockRestore() }
        // The stored selected row is still AI; nothing was written by the read.
        expect((await listPages())[p1].storyboardClassification).toBe("ai")
      })

      it("CLIENT-BRIDGE: the real Studio client getPages receives the selected classification from this route without discovery, credentials or writes", async () => {
        const ai = write(rendering({ source: "ai" }))
        const manual = write(rendering({ source: "manual" }))
        // The fetch shim sends only the client's /api requests to this mounted Hono app and records them; anything else fails.
        const sent: Array<{ method: string; path: string; headers: Record<string, string>; body: unknown; status: number; response: string }> = []
        vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
          const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost")
          if (url.hostname !== "localhost" || !url.pathname.startsWith("/api/")) throw new Error(`Unexpected request ${url.href}`)
          const response = await app.request(`${url.pathname}${url.search}`, init)
          sent.push({ method: init?.method ?? "GET", path: url.pathname, headers: Object.fromEntries(new Headers(init?.headers).entries()), body: init?.body, status: response.status, response: await response.clone().text() })
          return response
        })
        try {
          const { api } = await import("../../../studio/src/api/client.js")
          const viaClient = async () => {
            const before = state()
            const pages = await api.getPages(label)
            // The client returns the server's actual response unchanged, and the read writes nothing.
            expect(pages).toEqual(JSON.parse(sent.at(-1)!.response))
            for (const page of pages) expect(StoryboardClassification.parse(page.storyboardClassification)).toBe(page.storyboardClassification)
            expect(state()).toEqual(before)
            return pages.map(page => [page.pageId, page.storyboardClassification, page.renderingVersion])
          }
          // Selected manual (newest) and a page without rendering.
          expect(await viaClient()).toEqual([[p1, "manual", manual], [p2, "unknown", null]])
          // Restored older AI row is selected: the client receives ai, not the newer manual history.
          select(ai)
          expect(await viaClient()).toEqual([[p1, "ai", ai], [p2, "unknown", null]])
          select(manual)
          const reselected = await api.getPages(label)
          expect(reselected.filter(page => page.storyboardClassification === "manual").map(page => page.pageId)).toEqual([p1])
          // Three plain GETs of this route only: 200, no body, no headers at all (no provider manifest discovery or credential header).
          expect(sent.map(request => [request.method, request.path, request.status, request.body, request.headers])).toEqual(
            Array.from({ length: 3 }, () => ["GET", `/api/books/${label}/pages`, 200, undefined, {}]))
        } finally { vi.unstubAllGlobals() }
      })
    })

    it("includes referenced glossary images before captions exist without double counting extraction images", async () => {
      const storage = createBookStorage(label, tmpDir)
      const pageId = `${label}_p1`
      storage.putExtractedPage({
        pageId, pageNumber: 1, text: "Page one text content",
        pageImage: { imageId: `${pageId}_page`, buffer: Buffer.from("page"), format: "png", hash: "page", width: 800, height: 600 },
        images: ["kept", "glossary-only"].map(imageId => ({ imageId, buffer: Buffer.from(imageId), format: "png" as const, hash: imageId, width: 50, height: 50 })),
      })
      storage.putNodeData("image-filtering", pageId, { images: [{ imageId: "kept" }] })
      storage.putNodeData("glossary", "book", { items: [
        { id: "gl001", word: "Apple", definition: "Fruit", variations: [], emojis: [], imageId: "glossary-only" },
        { id: "gl002", word: "Tree", definition: "Plant", variations: [], emojis: [], imageId: "kept" },
      ] })
      storage.close()

      const pages = await (await app.request(`/api/books/${label}/pages`)).json()
      expect(pages[0]).toMatchObject({ imageCount: 2, hasCaptioning: false })
      expect(pages[1].imageCount).toBe(0)

      const reopened = createBookStorage(label, tmpDir)
      expect(reopened.getLatestNodeData("image-captioning", pageId)).toBeNull()
      const glossary = reopened.getLatestNodeData("glossary", "book")!
      reopened.putNodeData("glossary", "book", { items: (glossary.data as { items: Array<Record<string, unknown>> }).items.map(item => ({ ...item, pruned: true })) })
      reopened.close()
      const pruned = await (await app.request(`/api/books/${label}/pages`)).json()
      expect(pruned[0].imageCount).toBe(1)
    })

    it("returns empty pages for a PDF-only new book without creating its database", async () => {
      const dir = path.join(tmpDir, "new-book")
      fs.mkdirSync(dir)
      fs.writeFileSync(path.join(dir, "new-book.pdf"), "PDF fixture")
      const response = await app.request("/api/books/new-book/pages")
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual([])
      expect(fs.existsSync(path.join(dir, "new-book.db"))).toBe(false)
      expect((await app.request("/api/books/missing-book/pages")).status).toBe(404)
      expect(fs.existsSync(path.join(tmpDir, "missing-book"))).toBe(false)
    })

    it("distinguishes a saved blank Storyboard result from absent output in page summaries", async () => {
      const storage = createBookStorage(label, tmpDir)
      const pageId = `${label}_p1`
      const tree = storage.getLatestNodeData("page-sectioning", pageId)!.data as import("@adt/types").PageSectioningOutput
      for (const section of tree.sections) {
        for (const node of section.nodes) node.isPruned = true
      }
      storage.putNodeData("page-sectioning", pageId, tree)
      const version = storage.putNodeData("web-rendering", pageId, { sections: [] })
      const before = storage.getAllNodeVersions("web-rendering", pageId)
      const coverage = storyboardCoverage(storage)
      storage.close()

      const response = await app.request(`/api/books/${label}/pages`)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(expect.arrayContaining([
        expect.objectContaining({ pageId, hasRendering: false, renderingVersion: version }),
        expect.objectContaining({ pageId: `${label}_p2`, hasRendering: false, renderingVersion: null }),
      ]))
      const after = createBookStorage(label, tmpDir)
      expect(after.getAllNodeVersions("web-rendering", pageId)).toEqual(before)
      expect(storyboardCoverage(after)).toEqual(coverage)
      after.close()
    })

    it.each(["SQL", "JSON"])("does not resurrect %s NULL rendering or its activity flags, and respects a restored pointer", async (kind) => {
      const storage = createBookStorage(label, tmpDir)
      const pageId = `${label}_p1`
      const version = storage.putNodeData("web-rendering", pageId, { sections: [{ sectionIndex: 0, sectionId: `${pageId}_sec001`, sectionType: "content", reasoning: "rendered", html: "<p>Old activity</p>", activityAnswers: { answer: "old" } }] })
      if (kind === "SQL") storage.clearNodesByType(["web-rendering"])
      else storage.putNodeData("web-rendering", pageId, null)
      storage.close()
      const pages = await (await app.request(`/api/books/${label}/pages`)).json()
      expect(pages[0].hasRendering).toBe(false)
      expect(pages[0].renderingVersion).toBeNull()
      expect(pages[0].sections[0].isActivity).toBe(false)
      const restore = createBookStorage(label, tmpDir)
      restore.setCurrentNodeVersion("web-rendering", pageId, version)
      restore.close()
      const restored = await (await app.request(`/api/books/${label}/pages`)).json()
      expect(restored[0].hasRendering).toBe(true)
      expect(restored[0].renderingVersion).toBe(version)
      expect(restored[0].sections[0].isActivity).toBe(true)
    })

    it.each(["SQL", "JSON"])("uses selected caption output rather than historical rows after %s NULL invalidation", async (kind) => {
      const storage = createBookStorage(label, tmpDir)
      const pageId = `${label}_p1`
      const version = storage.putNodeData("image-captioning", pageId, { captions: [{ imageId: "image", caption: "Saved manual caption", source: "manual" }] })
      const invalidVersion = storage.putNodeData("image-captioning", pageId, null)
      storage.close()
      if (kind === "SQL") {
        // Legacy invalidation can be a SQL NULL; current writers also store
        // JSON null. Ordinary catalog clearing intentionally retains captions.
        const legacy = openBookDb(path.join(tmpDir, label, `${label}.db`))
        legacy.run("UPDATE node_data SET data = NULL WHERE node = ? AND item_id = ? AND version = ?", ["image-captioning", pageId, invalidVersion])
        legacy.close()
      }
      const pages = await (await app.request(`/api/books/${label}/pages`)).json()
      expect(pages[0].hasCaptioning).toBe(false)
      const restore = createBookStorage(label, tmpDir)
      restore.setCurrentNodeVersion("image-captioning", pageId, version)
      restore.close()
      const restored = await (await app.request(`/api/books/${label}/pages`)).json()
      expect(restored[0].hasCaptioning).toBe(true)
    })

    it("returns list of pages", async () => {
      const res = await requestPageEdit(`/api/books/${label}/pages`)

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body).toHaveLength(2)
      expect(body[0].pageId).toBe(`${label}_p1`)
      expect(body[0].pageNumber).toBe(1)
      expect(body[0].hasRendering).toBe(true)
      expect(body[0].textPreview).toBe("Hello world")
      expect(body[1].pageId).toBe(`${label}_p2`)
      expect(body[1].pageNumber).toBe(2)
      expect(body[1].hasRendering).toBe(false)
    })

    it("includes each page's image size so the UI can show its orientation", async () => {
      const res = await app.request(`/api/books/${label}/pages`)
      const body = await res.json()
      expect(body[0].pageWidth).toBe(800)
      expect(body[0].pageHeight).toBe(600)
      expect(body[1].pageWidth).toBe(800)
      expect(body[1].pageHeight).toBe(600)
    })

    it("counts captions, decorative images and images still to describe from the current captioning", async () => {
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putNodeData("image-captioning", `${label}_p1`, {
          captions: [{ imageId: "a", reasoning: "", caption: "old" }],
        })
        storage.putNodeData("image-captioning", `${label}_p1`, {
          captions: [
            { imageId: "a", reasoning: "", caption: "A boat", source: "manual" },
            { imageId: "b", reasoning: "", caption: "", decorative: true, source: "ai" },
            { imageId: "c", reasoning: "", caption: "  " },
          ],
        })
      } finally {
        storage.close()
      }
      const res = await app.request(`/api/books/${label}/pages`)
      const body = await res.json()
      expect(body[0]).toMatchObject({ hasCaptioning: true, captionCount: 3, decorativeCount: 1, uncaptionedCount: 1, editedCaptionCount: 1 })
      expect(body[1]).toMatchObject({ hasCaptioning: false, captionCount: 0, decorativeCount: 0, uncaptionedCount: 0, editedCaptionCount: 0 })
    })

    it("splits the current image filtering into kept, filtered and page-element counts", async () => {
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putNodeData("image-filtering", `${label}_p1`, {
          images: [{ imageId: "old", isPruned: true, reason: "auto figure filter: stale" }],
        })
        storage.putNodeData("image-filtering", `${label}_p1`, {
          images: [
            { imageId: `${label}_p1_page`, isPruned: true, reason: "full-page render" },
            { imageId: "a", isPruned: false },
            { imageId: "b", isPruned: false, reason: "auto guard kept: large photo" },
            { imageId: "c", isPruned: true, reason: "auto figure filter: a simple two-column table" },
            { imageId: "d", isPruned: true, reason: "shortest side 13px < min_side 150px" },
            { imageId: "e", isPruned: true, reason: "manual" },
          ],
        })
      } finally {
        storage.close()
      }
      const res = await app.request(`/api/books/${label}/pages`)
      const body = await res.json()
      expect(body[0]).toMatchObject({ imageCount: 5, keptImageCount: 2, filteredImageCount: 3, htmlImageCount: 1 })
      expect(body[1].imageCount).toBe(0)
      expect(body[1].keptImageCount).toBeUndefined()
    })

    it("returns 404 for nonexistent book", async () => {
      const res = await requestPageEdit("/api/books/no-such-book/pages")
      expect(res.status).toBe(404)
    })
  })

  describe("GET /api/books/:label/pages/:pageId", () => {
    it("returns full page data with pipeline outputs", async () => {
      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1`
      )

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.pageId).toBe(`${label}_p1`)
      expect(body.pageNumber).toBe(1)
      expect(body.text).toBe("Page one text content")
      expect(body.imageClassification).toBeTruthy()
      expect(body.sectioningTree).toBeTruthy()
      expect(body.sectioningTree.sections).toHaveLength(1)
      expect(body.sectioningTree.sections[0].nodes).toHaveLength(1)
      expect(body.sectioningTree.sections[0].nodes[0].role).toBe("text")
      expect(body.sectioningTree.sections[0].nodes[0].text).toBe("Hello world")
      expect(body.rendering).toBeTruthy()
      expect(body.rendering.sections[0].html).toBe(
        "<div>Hello world</div>"
      )
    })

    it("returns page without pipeline data if not processed", async () => {
      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p2`
      )

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.pageId).toBe(`${label}_p2`)
      expect(body.sectioningTree).toBeNull()
      expect(body.rendering).toBeNull()
    })

    it("returns 404 for nonexistent page", async () => {
      const res = await requestPageEdit(
        `/api/books/${label}/pages/fake-page`
      )
      expect(res.status).toBe(404)
    })
  })

  describe("GET /api/books/:label/pages/:pageId/image", () => {
    it("returns page image as base64 JSON", async () => {
      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/image`
      )

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.imageBase64).toBeTruthy()
      expect(typeof body.imageBase64).toBe("string")
    })

    it("serves the raw image when requested", async () => {
      const res = await app.request(
        `/api/books/${label}/pages/${label}_p1/image?raw=1`
      )

      expect(res.status).toBe(200)
      expect(res.headers.get("content-type")).toBe("image/png")
      expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0)
    })

    it("returns 404 for nonexistent page image", async () => {
      const res = await requestPageEdit(
        `/api/books/${label}/pages/fake-page/image`
      )
      expect(res.status).toBe(404)
    })
  })

  describe("PUT /api/books/:label/pages/:pageId/sectioning", () => {
    it("saves page sectioning and returns version", async () => {
      const data = {
        reasoning: "updated reasoning",
        sections: [
          {
            sectionId: `${label}_p1_sec001`,
            sectionType: "content",
            backgroundColor: "#ffffff",
            textColor: "#000000",
            pageNumber: 1,
            isPruned: false,
            nodes: [
              {
                nodeId: `${label}_p1_g001`,
                isPruned: false,
                structure: "paragraph",
                children: [
                  {
                    nodeId: `${label}_p1_n001`,
                    isPruned: false,
                    role: "text",
                    text: "Updated text",
                  },
                ],
              },
            ],
          },
        ],
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sectioning`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      )

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.version).toBe(2) // version 1 was set in beforeEach
    })

    it("returns 400 for invalid body", async () => {
      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sectioning`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bad: "data" }),
        }
      )

      expect(res.status).toBe(400)
    })

    it("returns 404 for nonexistent page", async () => {
      const data = {
        reasoning: "test",
        sections: [],
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/fake-page/sectioning`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      )

      expect(res.status).toBe(404)
    })

    it("resets obsolete Storyboard and separate source generators while retaining catalog attempts and saved content", async () => {
      // Sectioning still guards obsolete rendering. Downstream content freshness
      // comes from the catalog; historical attempts and output survive.
      const seed = createBookStorage(label, tmpDir)
      try {
        seed.markStepCompleted("web-rendering")
        seed.markStepCompleted("quiz-generation")
        seed.markStepCompleted("toc-generation")
        seed.putNodeData("web-rendering", `${label}_p1`, { sections: [] })
      } finally {
        seed.close()
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sectioning`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reasoning: "r", sections: [] }),
        }
      )
      expect(res.status).toBe(200)

      const after = createBookStorage(label, tmpDir)
      try {
        const steps = after.getStepRuns().map((r) => r.step)
        expect(steps).not.toContain("web-rendering")
        expect(steps).not.toContain("quiz-generation")
        // No TOC heading or rendered section existed, so its input is unchanged.
        expect(steps).toContain("toc-generation")
        // Non-destructive: the rendering itself is untouched.
        expect(after.getLatestNodeData("web-rendering", `${label}_p1`)).toBeTruthy()
      } finally {
        after.close()
      }
    })

    it("keeps separate generation attempts on cosmetic saves, resets them on source restore, and preserves every saved version", async () => {
      const seed = createBookStorage(label, tmpDir)
      const original = seed.getLatestNodeData("page-sectioning", `${label}_p1`)!.data as { sections: Array<{ backgroundColor: string; nodes: Array<{ text?: string; role?: string }> }> }
      const sourceSteps = ["quiz-generation", "glossary", "toc-generation"]
      for (const step of [...sourceSteps, "tts", "catalog-translation", "web-rendering"]) seed.markStepCompleted(step)
      for (const node of sourceSteps) { seed.putNodeData(node, "book", { manual: "first" }); seed.putNodeData(node, "book", { manual: "second" }) }
      seed.close()
      const cosmetic = structuredClone(original)
      cosmetic.sections[0].backgroundColor = "#ff0000"
      const save = (body: unknown) => requestPageEdit(`/api/books/${label}/pages/${label}_p1/sectioning`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      expect((await save(cosmetic)).status).toBe(200)
      const afterCosmetic = createBookStorage(label, tmpDir)
      expect(afterCosmetic.getStepRuns().map((run) => run.step)).toEqual(expect.arrayContaining([...sourceSteps, "tts"]))
      // This was a Sectioning-only save: the old HTML does not yet reflect the
      // palette. Storyboard's separate rendering policy remains unchanged.
      expect(afterCosmetic.getStepRuns().map((run) => run.step)).not.toContain("web-rendering")
      const changed = structuredClone(original)
      changed.sections[0].nodes[0].text = "Changed source"
      changed.sections[0].nodes[0].role = "heading"
      afterCosmetic.putNodeData("page-sectioning", `${label}_p1`, changed)
      afterCosmetic.close()
      const restored = await requestPageEdit(`/api/books/${label}/versions/page-sectioning/${label}_p1/restore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: 1 }) })
      expect(restored.status).toBe(200)
      const after = createBookStorage(label, tmpDir)
      try {
        const steps = after.getStepRuns().map((run) => run.step)
        // Restoring the source heading affects TOC; rendered Quiz/Glossary text did not change.
        expect(steps).not.toContain("toc-generation")
        expect(steps).toEqual(expect.arrayContaining(["quiz-generation", "glossary", "tts", "catalog-translation"]))
        for (const node of sourceSteps) expect(after.getAllNodeVersions(node, "book").map((row) => row.data)).toEqual([{ manual: "first" }, { manual: "second" }])
        expect(after.getAllNodeVersions("page-sectioning", `${label}_p1`)).toHaveLength(3)
        expect(after.getCurrentNodeVersion("page-sectioning", `${label}_p1`)).toBe(1)
      } finally { after.close() }
    })

    it("rejects sectioning changes while a pipeline step is running", async () => {
      const seed = createBookStorage(label, tmpDir)
      try {
        seed.markStepStarted("web-rendering")
      } finally {
        seed.close()
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sectioning`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reasoning: "r", sections: [] }),
        }
      )
      expect(res.status).toBe(409)

      const after = createBookStorage(label, tmpDir)
      try {
        expect(
          after.getLatestNodeData("page-sectioning", `${label}_p1`)?.version
        ).toBe(1)
        expect(after.getStepRuns()).toContainEqual(
          expect.objectContaining({ step: "web-rendering", status: "running" })
        )
      } finally {
        after.close()
      }
    })

    it("does not mark storyboard stale when only the rendering is saved", async () => {
      const seed = createBookStorage(label, tmpDir)
      try {
        seed.markStepCompleted("web-rendering")
      } finally {
        seed.close()
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/rendering`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sections: [] }),
        }
      )
      expect(res.status).toBe(200)

      const after = createBookStorage(label, tmpDir)
      try {
        // Saving the storyboard's own output must not invalidate itself.
        expect(after.getStepRuns().map((r) => r.step)).toContain("web-rendering")
      } finally {
        after.close()
      }
    })
  })

  describe("PUT /api/books/:label/pages/:pageId/storyboard", () => {
    const seedCompletedChain = () => {
      const seed = createBookStorage(label, tmpDir)
      try {
        seed.markStepCompleted("web-rendering")
        seed.markStepCompleted("quiz-generation")
        seed.markStepCompleted("toc-generation")
      } finally {
        seed.close()
      }
    }

    const save = (body: unknown) =>
      requestPageEdit(`/api/books/${label}/pages/${label}_p1/storyboard`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })

    it("keeps the storyboard complete when the rendering is saved in sync", async () => {
      // The Storyboard editor mirrors text/prune/delete edits into the HTML it
      // sends, so the rendering is not stale and the stage must stay done —
      // otherwise every save ejects the user from the editor.
      seedCompletedChain()

      const res = await save({
        sectioning: { reasoning: "r", sections: [] },
        rendering: { sections: [] },
        renderingInSync: true,
      })
      expect(res.status).toBe(200)
      // Both fixtures are at v1, so one save advances each exactly once.
      expect(await res.json()).toMatchObject({ sectioningVersion: 2, renderingVersion: 2 })

      const after = createBookStorage(label, tmpDir)
      try {
        const steps = after.getStepRuns().map((r) => r.step)
        expect(steps).toContain("web-rendering")
        // The separate source generators reset; catalog-managed attempts survive.
        expect(steps).not.toContain("quiz-generation")
        expect(steps).not.toContain("toc-generation")
      } finally {
        after.close()
      }
    })

    it("marks the storyboard stale when the change needs an LLM re-render", async () => {
      seedCompletedChain()

      const res = await save({
        sectioning: { reasoning: "r", sections: [] },
        rendering: { sections: [] },
        renderingInSync: false,
      })
      expect(res.status).toBe(200)

      const after = createBookStorage(label, tmpDir)
      try {
        expect(after.getStepRuns().map((r) => r.step)).not.toContain("web-rendering")
      } finally {
        after.close()
      }
    })

    it("defaults to marking the storyboard stale", async () => {
      seedCompletedChain()

      const res = await save({ sectioning: { reasoning: "r", sections: [] } })
      expect(res.status).toBe(200)

      const after = createBookStorage(label, tmpDir)
      try {
        expect(after.getStepRuns().map((r) => r.step)).not.toContain("web-rendering")
      } finally {
        after.close()
      }
    })

    it("writes neither node when a pipeline step is running", async () => {
      const seed = createBookStorage(label, tmpDir)
      try {
        seed.markStepStarted("quiz-generation")
      } finally {
        seed.close()
      }

      const res = await save({
        sectioning: { reasoning: "r", sections: [] },
        rendering: { sections: [] },
        renderingInSync: true,
      })
      expect(res.status).toBe(409)

      const after = createBookStorage(label, tmpDir)
      try {
        // The guard runs before either write, so neither node advanced past
        // the seeded version — the rejected save is a true no-op.
        expect(after.getLatestNodeData("web-rendering", `${label}_p1`)?.version).toBe(1)
        expect(after.getLatestNodeData("page-sectioning", `${label}_p1`)?.version).toBe(1)
      } finally {
        after.close()
      }
    })

    it("rolls back the rendering when the sectioning write fails", async () => {
      // Force the second node write to fail after rendering has been inserted.
      // The route must leave both version histories and pointers unchanged.
      const db = openBookDb(path.join(tmpDir, label, `${label}.db`))
      db.exec(`
        CREATE TRIGGER reject_storyboard_sectioning
        BEFORE INSERT ON node_data
        WHEN NEW.node = 'page-sectioning'
        BEGIN
          SELECT RAISE(ABORT, 'forced sectioning failure');
        END
      `)
      db.close()

      const res = await save({
        sectioning: { reasoning: "r", sections: [] },
        rendering: { sections: [] },
        renderingInSync: true,
      })
      expect(res.status).toBe(500)

      const after = createBookStorage(label, tmpDir)
      try {
        expect(after.getLatestNodeData("web-rendering", `${label}_p1`)?.version).toBe(1)
        expect(after.getLatestNodeData("page-sectioning", `${label}_p1`)?.version).toBe(1)
      } finally {
        after.close()
      }
    })

    it("keeps the stage complete for a per-section edit that queues a re-render", async () => {
      // Storyboard editing is incremental: change a section's type or pruning,
      // re-render that one section, carry on. The rest of the stage must survive
      // untouched or the editor is taken away for a book that is fine.
      seedCompletedChain()

      const res = await save({
        sectioning: { reasoning: "r", sections: [] },
        renderingInSync: true,
      })
      expect(res.status).toBe(200)

      const after = createBookStorage(label, tmpDir)
      try {
        const steps = after.getStepRuns().map((r) => r.step)
        expect(steps).toContain("web-rendering")
        expect(steps).not.toContain("quiz-generation")
      } finally {
        after.close()
      }
    })

    it("rejects an empty save and a rendering-only in-sync claim", async () => {
      expect((await save({})).status).toBe(400)
      expect(
        (await save({ rendering: { sections: [] }, renderingInSync: true })).status
      ).toBe(400)
    })

    it("returns 404 for nonexistent page", async () => {
      const res = await requestPageEdit(`/api/books/${label}/pages/fake-page/storyboard`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rendering: { sections: [] } }),
      })
      expect(res.status).toBe(404)
    })
  })

  describe("PUT /api/books/:label/pages/:pageId/image-filtering", () => {
    it("saves image classification and returns version", async () => {
      const data = {
        images: [
          { imageId: "img1", isPruned: false, reason: "kept" },
        ],
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/image-filtering`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      )

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.version).toBe(2) // version 1 was set in beforeEach
    })

    it("returns 400 for invalid body", async () => {
      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/image-filtering`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bad: "data" }),
        }
      )

      expect(res.status).toBe(400)
    })
  })

  describe("section ops that rebuild the rendering themselves", () => {
    // Delete and clone rewrite `web-rendering` in the same request — dropping or
    // copying the HTML entry, shifting indexes, rewriting section ids. Nothing is
    // left for the LLM, so invalidating the stage would only cost the user a
    // full-book re-render for an edit that is already complete. Split and
    // cross-page merge are the ops that genuinely drop HTML; they still mark it.
    const seedCompletedChain = () => {
      const seed = createBookStorage(label, tmpDir)
      try {
        seed.markStepCompleted("web-rendering")
        seed.markStepCompleted("toc-generation")
      } finally {
        seed.close()
      }
    }

    const stepsAfter = () => {
      const after = createBookStorage(label, tmpDir)
      try {
        return after.getStepRuns().map((r) => r.step)
      } finally {
        after.close()
      }
    }

    it("keeps the storyboard complete when a section is deleted", async () => {
      seedCompletedChain()

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0`,
        { method: "DELETE" }
      )
      expect(res.status).toBe(200)

      const steps = stepsAfter()
      expect(steps).toContain("web-rendering")
      // Source membership resets TOC without clearing its saved content.
      expect(steps).not.toContain("toc-generation")
    })

    it("keeps the storyboard complete when a section is cloned", async () => {
      seedCompletedChain()

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/clone`,
        { method: "POST" }
      )
      expect(res.status).toBe(200)

      const steps = stepsAfter()
      expect(steps).toContain("web-rendering")
      expect(steps).not.toContain("toc-generation")
    })

    // Split's own staleness is covered by "marks the storyboard chain stale,
    // since both halves lose their HTML" in the split suite below.
  })

  describe("POST /api/books/:label/pages/:pageId/sections/:sectionIndex/clone", () => {
    it("assigns fresh identities to cloned containers and text leaves", async () => {
      const sourceContainerId = `${label}_p1_n0001`
      const sourceLeafId = `${label}_p1_n0002`

      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putNodeData("page-sectioning", `${label}_p1`, {
          reasoning: "nested",
          sections: [
            {
              sectionId: `${label}_p1_sec001`,
              sectionType: "content",
              backgroundColor: "#ffffff",
              textColor: "#000000",
              pageNumber: 1,
              isPruned: false,
              nodes: [
                {
                  nodeId: sourceContainerId,
                  isPruned: false,
                  structure: "group",
                  children: [
                    {
                      nodeId: sourceLeafId,
                      isPruned: false,
                      role: "text",
                      text: "Hello world",
                    },
                  ],
                },
              ],
            },
          ],
        })
        storage.putNodeData("web-rendering", `${label}_p1`, {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "rendered",
              html:
                `<section data-section-id="${label}_p1_sec001">` +
                `<div data-id="${sourceContainerId}">` +
                `<p data-id="${sourceLeafId}">Hello world</p>` +
                "</div></section>",
            },
          ],
        })
      } finally {
        storage.close()
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/clone`,
        { method: "POST" }
      )

      expect(res.status).toBe(200)

      const verify = createBookStorage(label, tmpDir)
      try {
        const sectioningRow = verify.getLatestNodeData("page-sectioning", `${label}_p1`)
        const sectioning = sectioningRow?.data as {
          sections: Array<{
            sectionId: string
            nodes: Array<{
              nodeId: string
              children?: Array<{ nodeId: string }>
            }>
          }>
        }
        expect(sectioning.sections).toHaveLength(2)

        const original = sectioning.sections[0]
        const cloned = sectioning.sections[1]
        expect(cloned.sectionId).toBe(`${label}_p1_sec002`)
        expect(cloned.nodes[0]?.nodeId).not.toBe(original.nodes[0]?.nodeId)
        expect(cloned.nodes[0]?.children?.[0]?.nodeId).not.toBe(sourceLeafId)

        const renderingRow = verify.getLatestNodeData("web-rendering", `${label}_p1`)
        const rendering = renderingRow?.data as {
          sections: Array<{ sectionIndex: number; html: string }>
        }
        const clonedRendering = rendering.sections.find((section) => section.sectionIndex === 1)
        expect(clonedRendering?.html).toContain(`data-section-id="${label}_p1_sec002"`)
        expect(clonedRendering?.html).toContain(`data-id="${cloned.nodes[0]?.nodeId}"`)
        expect(clonedRendering?.html).toContain(`data-id="${cloned.nodes[0]?.children?.[0]?.nodeId}"`)
        expect(clonedRendering?.html).not.toContain(`data-id="${sourceContainerId}"`)
      } finally {
        verify.close()
      }
    })
  })

  describe("editable-activity migration on section operations", () => {
    // Minimal schema-valid multiple-choice activity — an invalid stored
    // entity would silently skip migration (readEditableActivities bails).
    const mcActivity = (title: string) => ({
      kind: "multiple-choice",
      sectionType: "activity_multiple_choice",
      enabled: true,
      title: { text: title },
      steps: [
        {
          id: `${title}-q1`,
          prompt: { text: "Which one?" },
          options: [
            { itemId: "item-1", correct: true, text: { text: "Right" } },
            { itemId: "item-2", correct: false, text: { text: "Wrong" } },
          ],
        },
      ],
    })

    const section = (n: number) => ({
      sectionId: `${label}_p1_sec${String(n).padStart(3, "0")}`,
      sectionType: "activity_multiple_choice",
      backgroundColor: "#ffffff",
      textColor: "#000000",
      pageNumber: 1,
      isPruned: false,
      nodes: [
        {
          nodeId: `${label}_p1_n${String(n).padStart(3, "0")}`,
          isPruned: false,
          role: "text",
          text: `Activity ${n}`,
        },
      ],
    })

    it("reordering sections through a sectioning save moves step-by-step activities with their sections", async () => {
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putNodeData("page-sectioning", `${label}_p1`, {
          reasoning: "two same-type activities",
          sections: [section(1), section(2)],
        })
        storage.putNodeData("editable-activity", `${label}_p1`, {
          activities: { "0": mcActivity("first"), "1": mcActivity("second") },
        })
      } finally {
        storage.close()
      }
      // The Sectioning view saves a reordered tree through the plain PUT; the
      // storyboard route carries the same payload. Both must remap (K2).
      const res = await requestPageEdit(`/api/books/${label}/pages/${label}_p1/sectioning`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reasoning: "reordered", sections: [section(2), section(1)] }),
      })
      expect(res.status).toBe(200)
      const verify = createBookStorage(label, tmpDir)
      try {
        const activities = (verify.getLatestNodeData("editable-activity", `${label}_p1`)?.data as {
          activities: Record<string, { title?: { text: string } }>
        }).activities
        expect(activities["0"]?.title?.text).toBe("second")
        expect(activities["1"]?.title?.text).toBe("first")
      } finally {
        verify.close()
      }
    })

    it("deleting a section drops its entry and shifts the rest down", async () => {
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putNodeData("page-sectioning", `${label}_p1`, {
          reasoning: "two same-type activities",
          sections: [section(1), section(2)],
        })
        storage.putNodeData("editable-activity", `${label}_p1`, {
          activities: { "0": mcActivity("first"), "1": mcActivity("second") },
        })
      } finally {
        storage.close()
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0`,
        { method: "DELETE" }
      )
      expect(res.status).toBe(200)

      const verify = createBookStorage(label, tmpDir)
      try {
        const row = verify.getLatestNodeData("editable-activity", `${label}_p1`)
        const activities = (row?.data as {
          activities: Record<string, { title?: { text: string } }>
        }).activities
        // The deleted section's entry is gone; the surviving activity moved to
        // index 0 with the section it belongs to — it must NOT keep key "1",
        // and the stale key "0" must not point at the first activity anymore.
        expect(Object.keys(activities)).toEqual(["0"])
        expect(activities["0"]?.title?.text).toBe("second")
      } finally {
        verify.close()
      }
    })

    it("cloning a section copies its entry and shifts later entries up", async () => {
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putNodeData("page-sectioning", `${label}_p1`, {
          reasoning: "activity then activity",
          sections: [section(1), section(2)],
        })
        storage.putNodeData("editable-activity", `${label}_p1`, {
          activities: { "0": mcActivity("first"), "1": mcActivity("second") },
        })
      } finally {
        storage.close()
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/clone`,
        { method: "POST" }
      )
      expect(res.status).toBe(200)

      const verify = createBookStorage(label, tmpDir)
      try {
        const row = verify.getLatestNodeData("editable-activity", `${label}_p1`)
        const activities = (row?.data as {
          activities: Record<string, { title?: { text: string } }>
        }).activities
        expect(activities["0"]?.title?.text).toBe("first")
        expect(activities["1"]?.title?.text).toBe("first")
        expect(activities["2"]?.title?.text).toBe("second")
      } finally {
        verify.close()
      }
    })
  })

  describe("POST /api/books/:label/pages/:pageId/sections/:sectionIndex/split", () => {
    /** Seed page 1 with one section of three top-level nodes (last one nested). */
    function seedThreeNodeSection(options?: { placement?: boolean; rendering?: boolean }) {
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putNodeData("page-sectioning", `${label}_p1`, {
          reasoning: "sectioned",
          sections: [
            {
              sectionId: `${label}_p1_sec001`,
              sectionType: "activity_multiple_choice",
              backgroundColor: "#ffffff",
              textColor: "#000000",
              pageNumber: 1,
              isPruned: false,
              nodes: [
                { nodeId: `${label}_p1_n0001`, isPruned: false, role: "text", text: "Instructions" },
                { nodeId: `${label}_p1_n0002`, isPruned: false, role: "text", text: "Question 1" },
                {
                  nodeId: `${label}_p1_n0003`,
                  isPruned: false,
                  structure: "group",
                  children: [
                    { nodeId: `${label}_p1_n0004`, isPruned: false, role: "text", text: "Question 2" },
                  ],
                },
              ],
              ...(options?.placement
                ? {
                    viewport: { width: 595, height: 842 },
                    placement: {
                      [`${label}_p1_n0001`]: { textAlign: "center" },
                      [`${label}_p1_n0002`]: { textAlign: "right" },
                      [`${label}_p1_n0004`]: { textAlign: "center" },
                    },
                  }
                : {}),
            },
            {
              sectionId: `${label}_p1_sec002`,
              sectionType: "content",
              backgroundColor: "#ffffff",
              textColor: "#000000",
              pageNumber: 1,
              isPruned: false,
              nodes: [
                { nodeId: `${label}_p1_n0005`, isPruned: false, role: "text", text: "Other section" },
              ],
            },
          ],
        })
        if (options?.rendering) {
          storage.putNodeData("web-rendering", `${label}_p1`, {
            sections: [
              {
                sectionIndex: 0,
                sectionType: "activity_multiple_choice",
                reasoning: "rendered",
                html: `<section data-section-id="${label}_p1_sec001"><p>Activity</p></section>`,
              },
              {
                sectionIndex: 1,
                sectionType: "content",
                reasoning: "rendered",
                html: `<section data-section-id="${label}_p1_sec002"><p>Other</p></section>`,
              },
            ],
          })
        }
      } finally {
        storage.close()
      }
    }

    it("marks Storyboard stale after a split while retaining downstream attempt history", async () => {
      seedThreeNodeSection({ rendering: true })
      const seed = createBookStorage(label, tmpDir)
      try {
        seed.markStepCompleted("web-rendering")
        seed.markStepCompleted("package-web")
      } finally {
        seed.close()
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/split`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ beforeNodeIndex: 1 }),
        }
      )
      expect(res.status).toBe(200)

      const after = createBookStorage(label, tmpDir)
      try {
        // Without this the split sections would silently vanish from the
        // packaged book while the storyboard still reported "done".
        const steps = after.getStepRuns().map((r) => r.step)
        expect(steps).not.toContain("web-rendering")
        expect(steps).toContain("package-web")
      } finally {
        after.close()
      }
    })

    it("does not split while a pipeline step is running", async () => {
      seedThreeNodeSection({ rendering: true })
      const seed = createBookStorage(label, tmpDir)
      try {
        seed.markStepStarted("web-rendering")
      } finally {
        seed.close()
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/split`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ beforeNodeIndex: 1 }),
        }
      )
      expect(res.status).toBe(409)

      const after = createBookStorage(label, tmpDir)
      try {
        const sectioning = after.getLatestNodeData("page-sectioning", `${label}_p1`)
          ?.data as { sections: unknown[] }
        expect(sectioning.sections).toHaveLength(2)
        expect(after.getStepRuns()).toContainEqual(
          expect.objectContaining({ step: "web-rendering", status: "running" })
        )
      } finally {
        after.close()
      }
    })

    it("splits a section, keeping the first half's id and leaving the untouched section alone", async () => {
      seedThreeNodeSection({ rendering: true })

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/split`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ beforeNodeIndex: 1 }),
        }
      )

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.splitSectionIndex).toBe(1)

      const verify = createBookStorage(label, tmpDir)
      try {
        const sectioningRow = verify.getLatestNodeData("page-sectioning", `${label}_p1`)
        const sectioning = sectioningRow?.data as {
          sections: Array<{
            sectionId: string
            sectionType: string
            nodes: Array<{ nodeId: string }>
          }>
        }
        expect(sectioning.sections).toHaveLength(3)
        // The first half keeps `_sec001`; the new second half mints `_sec003`;
        // the pre-existing `_sec002` keeps its id even though it moved to index
        // 2. Renumbering it would silently hand its TOC entry, sign-language
        // video and answer-text catalog keys to the newly created half.
        expect(sectioning.sections.map((s) => s.sectionId)).toEqual([
          `${label}_p1_sec001`,
          `${label}_p1_sec003`,
          `${label}_p1_sec002`,
        ])
        expect(sectioning.sections[0].nodes.map((n) => n.nodeId)).toEqual([
          `${label}_p1_n0001`,
        ])
        expect(sectioning.sections[1].nodes.map((n) => n.nodeId)).toEqual([
          `${label}_p1_n0002`,
          `${label}_p1_n0003`,
        ])
        // Both halves inherit the original section type.
        expect(sectioning.sections[0].sectionType).toBe("activity_multiple_choice")
        expect(sectioning.sections[1].sectionType).toBe("activity_multiple_choice")
        // The untouched section shifts to index 2.
        expect(sectioning.sections[2].nodes.map((n) => n.nodeId)).toEqual([
          `${label}_p1_n0005`,
        ])

        // Rendering: the split section's entry is dropped and the untouched
        // section's index shifts +1, but its HTML keeps its own section id —
        // the split must not rewrite another section's markup.
        const renderingRow = verify.getLatestNodeData("web-rendering", `${label}_p1`)
        const rendering = renderingRow?.data as {
          sections: Array<{ sectionIndex: number; html: string }>
        }
        expect(rendering.sections).toHaveLength(1)
        expect(rendering.sections[0].sectionIndex).toBe(2)
        expect(rendering.sections[0].html).toContain(
          `data-section-id="${label}_p1_sec002"`
        )
      } finally {
        verify.close()
      }
    })

    it("partitions the fixed-layout placement sidecar by subtree", async () => {
      seedThreeNodeSection({ placement: true })

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/split`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ beforeNodeIndex: 1 }),
        }
      )

      expect(res.status).toBe(200)

      const verify = createBookStorage(label, tmpDir)
      try {
        const sectioningRow = verify.getLatestNodeData("page-sectioning", `${label}_p1`)
        const sectioning = sectioningRow?.data as {
          sections: Array<{
            viewport?: { width: number; height: number }
            placement?: Record<string, unknown>
          }>
        }
        expect(Object.keys(sectioning.sections[0].placement ?? {})).toEqual([
          `${label}_p1_n0001`,
        ])
        // Placement for the nested leaf n0004 follows its moved parent n0003.
        expect(Object.keys(sectioning.sections[1].placement ?? {}).sort()).toEqual([
          `${label}_p1_n0002`,
          `${label}_p1_n0004`,
        ])
        expect(sectioning.sections[0].viewport).toEqual({ width: 595, height: 842 })
        expect(sectioning.sections[1].viewport).toEqual({ width: 595, height: 842 })
      } finally {
        verify.close()
      }
    })

    it("splits before a nested node, splitting ancestor containers", async () => {
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putNodeData("page-sectioning", `${label}_p1`, {
          reasoning: "sectioned",
          sections: [
            {
              sectionId: `${label}_p1_sec001`,
              sectionType: "activity_multiple_choice",
              backgroundColor: "#ffffff",
              textColor: "#000000",
              pageNumber: 1,
              isPruned: false,
              nodes: [
                { nodeId: `${label}_p1_n0001`, isPruned: false, role: "text", text: "Intro" },
                {
                  nodeId: `${label}_p1_n0002`,
                  isPruned: false,
                  structure: "group",
                  children: [
                    { nodeId: `${label}_p1_n0003`, isPruned: false, role: "text", text: "Q1" },
                    { nodeId: `${label}_p1_n0004`, isPruned: false, role: "text", text: "Q2" },
                    { nodeId: `${label}_p1_n0005`, isPruned: false, role: "text", text: "Q3" },
                  ],
                },
              ],
              placement: {
                [`${label}_p1_n0001`]: { textAlign: "center" },
                [`${label}_p1_n0002`]: { textAlign: "right" },
                [`${label}_p1_n0004`]: { textAlign: "center" },
              },
            },
          ],
        })
      } finally {
        storage.close()
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/split`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ beforeNodeId: `${label}_p1_n0004` }),
        }
      )

      expect(res.status).toBe(200)

      const verify = createBookStorage(label, tmpDir)
      try {
        const sectioningRow = verify.getLatestNodeData("page-sectioning", `${label}_p1`)
        const sectioning = sectioningRow?.data as {
          sections: Array<{
            sectionId: string
            nodes: Array<{
              nodeId: string
              structure?: string
              children?: Array<{ nodeId: string }>
            }>
            placement?: Record<string, unknown>
          }>
        }
        expect(sectioning.sections).toHaveLength(2)

        // Kept half: intro leaf + the original group trimmed to Q1.
        const kept = sectioning.sections[0]
        expect(kept.nodes.map((n) => n.nodeId)).toEqual([
          `${label}_p1_n0001`,
          `${label}_p1_n0002`,
        ])
        expect(kept.nodes[1].children?.map((c) => c.nodeId)).toEqual([
          `${label}_p1_n0003`,
        ])

        // Moved half: a fresh-id group shell carrying Q2 and Q3.
        const moved = sectioning.sections[1]
        expect(moved.nodes).toHaveLength(1)
        const shell = moved.nodes[0]
        expect(shell.structure).toBe("group")
        expect(shell.nodeId).not.toBe(`${label}_p1_n0002`)
        expect(shell.nodeId).toMatch(new RegExp(`^${label}_p1_n\\d{4}$`))
        expect(shell.children?.map((c) => c.nodeId)).toEqual([
          `${label}_p1_n0004`,
          `${label}_p1_n0005`,
        ])

        // Placement follows the nodes; the original group shell's entry
        // stays with the kept half.
        expect(Object.keys(kept.placement ?? {}).sort()).toEqual([
          `${label}_p1_n0001`,
          `${label}_p1_n0002`,
        ])
        expect(Object.keys(moved.placement ?? {})).toEqual([
          `${label}_p1_n0004`,
        ])
      } finally {
        verify.close()
      }
    })

    it("narrows sourcePageIds to the half that still contains foreign content", async () => {
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putNodeData("page-sectioning", `${label}_p1`, {
          reasoning: "sectioned",
          sections: [
            {
              sectionId: `${label}_p1_sec001`,
              sectionType: "activity_multiple_choice",
              backgroundColor: "#ffffff",
              textColor: "#000000",
              pageNumber: 1,
              isPruned: false,
              nodes: [
                { nodeId: `${label}_p1_n0001`, isPruned: false, role: "text", text: "Local" },
                { nodeId: `${label}_p9_n0001`, isPruned: false, role: "text", text: "Merged in" },
              ],
              sourcePageIds: [`${label}_p9`],
            },
          ],
        })
      } finally {
        storage.close()
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/split`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ beforeNodeIndex: 1 }),
        }
      )
      expect(res.status).toBe(200)

      const verify = createBookStorage(label, tmpDir)
      try {
        const row = verify.getLatestNodeData("page-sectioning", `${label}_p1`)
        const sectioning = row?.data as {
          sections: Array<{ sourcePageIds?: string[] }>
        }
        // Only the half holding the merged-in nodes keeps the provenance.
        expect(sectioning.sections[0].sourcePageIds).toBeUndefined()
        expect(sectioning.sections[1].sourcePageIds).toEqual([`${label}_p9`])
      } finally {
        verify.close()
      }
    })

    it("returns 400 when splitting before the first node of the section", async () => {
      seedThreeNodeSection()

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/split`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ beforeNodeId: `${label}_p1_n0001` }),
        }
      )
      expect(res.status).toBe(400)
    })

    it("returns 400 unless exactly one of beforeNodeIndex/beforeNodeId is given", async () => {
      seedThreeNodeSection()

      const neither = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/split`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        }
      )
      expect(neither.status).toBe(400)

      const both = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/split`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            beforeNodeIndex: 1,
            beforeNodeId: `${label}_p1_n0002`,
          }),
        }
      )
      expect(both.status).toBe(400)
    })

    it("returns 400 when beforeNodeIndex is out of range or zero", async () => {
      seedThreeNodeSection()

      const outOfRange = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/split`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ beforeNodeIndex: 3 }),
        }
      )
      expect(outOfRange.status).toBe(400)

      const zero = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/split`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ beforeNodeIndex: 0 }),
        }
      )
      expect(zero.status).toBe(400)
    })
  })

  describe("POST /api/books/:label/pages/:pageId/sections/:sectionIndex/merge", () => {
    it("preserves dollar signs in the merged section's saved HTML", async () => {
      const pageId = `${label}_p1`
      const firstId = `${pageId}_sec001`
      const secondId = `${pageId}_sec002`
      const removedHtml = "<p>R$&#xa0;5,00 y $$x^2$$</p>"
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putNodeData("page-sectioning", pageId, {
          reasoning: "sectioned",
          sections: [firstId, secondId].map((sectionId, sectionIndex) => ({
            sectionId,
            sectionType: "content",
            backgroundColor: "#ffffff",
            textColor: "#000000",
            pageNumber: 1,
            isPruned: false,
            nodes: [{ nodeId: `${pageId}_n000${sectionIndex + 1}`, isPruned: false, role: "text", text: "Text" }],
          })),
        })
        storage.putNodeData("web-rendering", pageId, {
          sections: [
            { sectionIndex: 0, sectionType: "content", reasoning: "rendered", sectionId: firstId,
              html: `<section data-section-id="${firstId}"><p>First</p></section>` },
            { sectionIndex: 1, sectionType: "content", reasoning: "rendered", sectionId: secondId,
              html: `<section data-section-id="${secondId}">${removedHtml}</section>` },
          ],
        })
      } finally {
        storage.close()
      }

      const res = await requestMerge(
        `/api/books/${label}/pages/${pageId}/sections/0/merge?direction=next`,
        { method: "POST" }
      )
      expect(res.status).toBe(200)

      const verify = createBookStorage(label, tmpDir)
      try {
        const rendering = verify.getLatestNodeData("web-rendering", pageId)?.data as {
          sections: Array<{ html: string }>
        }
        expect(rendering.sections).toHaveLength(1)
        expect(rendering.sections[0].html).toBe(
          `<section data-section-id="${firstId}"><p>First</p>${removedHtml}</section>`
        )
      } finally {
        verify.close()
      }
    })

    it("merges adjacent sections and unions the placement sidecar", async () => {
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putNodeData("page-sectioning", `${label}_p1`, {
          reasoning: "sectioned",
          sections: [
            {
              sectionId: `${label}_p1_sec001`,
              sectionType: "content",
              backgroundColor: "#ffffff",
              textColor: "#000000",
              pageNumber: 1,
              isPruned: false,
              nodes: [
                { nodeId: `${label}_p1_n0001`, isPruned: false, role: "text", text: "First" },
              ],
              viewport: { width: 595, height: 842 },
              placement: { [`${label}_p1_n0001`]: { textAlign: "center" } },
            },
            {
              sectionId: `${label}_p1_sec002`,
              sectionType: "content",
              backgroundColor: "#ffffff",
              textColor: "#000000",
              pageNumber: 1,
              isPruned: false,
              nodes: [
                { nodeId: `${label}_p1_n0002`, isPruned: false, role: "text", text: "Second" },
              ],
              placement: { [`${label}_p1_n0002`]: { textAlign: "right" } },
            },
          ],
        })
      } finally {
        storage.close()
      }

      const res = await requestMerge(
        `/api/books/${label}/pages/${label}_p1/sections/0/merge?direction=next`,
        { method: "POST" }
      )

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.mergedSectionIndex).toBe(0)

      const verify = createBookStorage(label, tmpDir)
      try {
        const sectioningRow = verify.getLatestNodeData("page-sectioning", `${label}_p1`)
        const sectioning = sectioningRow?.data as {
          sections: Array<{
            sectionId: string
            nodes: Array<{ nodeId: string }>
            viewport?: { width: number; height: number }
            placement?: Record<string, unknown>
          }>
        }
        expect(sectioning.sections).toHaveLength(1)
        expect(sectioning.sections[0].sectionId).toBe(`${label}_p1_sec001`)
        expect(sectioning.sections[0].nodes.map((n) => n.nodeId)).toEqual([
          `${label}_p1_n0001`,
          `${label}_p1_n0002`,
        ])
        expect(Object.keys(sectioning.sections[0].placement ?? {}).sort()).toEqual([
          `${label}_p1_n0001`,
          `${label}_p1_n0002`,
        ])
        expect(sectioning.sections[0].viewport).toEqual({ width: 595, height: 842 })
      } finally {
        verify.close()
      }
    })
  })

  describe("sectionId stability across structural ops", () => {
    /**
     * Seed a page with sections carrying exactly these id sequence numbers.
     * A gap in `seqs` models a page that has already been edited, which is the
     * only state where a renumbering bug is visible: renumbering a *dense*
     * sequence is the identity, so a test seeded densely can pass against the
     * very bug it is meant to catch. Returns the version written.
     */
    function seedSectionSeqs(seqs: number[], pageId = `${label}_p1`): number {
      const storage = createBookStorage(label, tmpDir)
      try {
        const version = storage.putNodeData("page-sectioning", pageId, {
          reasoning: "sectioned",
          sections: seqs.map((seq) => ({
            sectionId: `${pageId}_sec${String(seq).padStart(3, "0")}`,
            sectionType: "content",
            backgroundColor: "#ffffff",
            textColor: "#000000",
            pageNumber: 1,
            isPruned: false,
            nodes: [
              {
                nodeId: `${pageId}_n000${seq}`,
                isPruned: false,
                role: "text",
                text: `Section ${seq}`,
              },
            ],
          })),
        })
        storage.putNodeData("web-rendering", pageId, { sections: seqs.map((seq, sectionIndex) => ({
          sectionId: `${pageId}_sec${String(seq).padStart(3, "0")}`, sectionIndex, sectionType: "content", reasoning: "fixture",
          html: `<section data-section-id="${pageId}_sec${String(seq).padStart(3, "0")}"><p>Section ${seq}</p></section>`,
        })) })
        return version
      } finally {
        storage.close()
      }
    }

    /** Seed page 1 with `count` sections, ids `_sec001.._secNNN`. Returns the
     *  version written, so a test can restore back to it. */
    function seedSections(count: number, pageId = `${label}_p1`): number {
      return seedSectionSeqs(
        Array.from({ length: count }, (_, i) => i + 1),
        pageId
      )
    }

    function readSectionIds(pageId = `${label}_p1`): string[] {
      const verify = createBookStorage(label, tmpDir)
      try {
        const row = verify.getLatestNodeData("page-sectioning", pageId)
        const data = row?.data as { sections: Array<{ sectionId: string }> }
        return data.sections.map((s) => s.sectionId)
      } finally {
        verify.close()
      }
    }

    it("keeps every surviving id when a middle section is deleted", async () => {
      seedSections(4)

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/1`,
        { method: "DELETE" }
      )
      expect(res.status).toBe(200)

      // `_sec002` is retired and leaves a gap; nothing is renumbered into it.
      expect(readSectionIds()).toEqual([
        `${label}_p1_sec001`,
        `${label}_p1_sec003`,
        `${label}_p1_sec004`,
      ])
    })

    it("keeps every surviving id when a middle section is cloned", async () => {
      seedSections(3)

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/clone`,
        { method: "POST" }
      )
      expect(res.status).toBe(200)

      // The clone lands after its original with a fresh id; the sections it
      // pushed down keep theirs.
      expect(readSectionIds()).toEqual([
        `${label}_p1_sec001`,
        `${label}_p1_sec004`,
        `${label}_p1_sec002`,
        `${label}_p1_sec003`,
      ])
    })

    it("never reissues a retired id, even after the deletion is no longer visible", async () => {
      seedSections(3)

      const del = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/2`,
        { method: "DELETE" }
      )
      expect(del.status).toBe(200)
      expect(readSectionIds()).toEqual([`${label}_p1_sec001`, `${label}_p1_sec002`])

      // A max-of-current counter would hand out `_sec003` again here, silently
      // adopting the deleted section's TOC entry, sign-language video and
      // answer-text catalog keys. The id space is tracked across all versions.
      const clone = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/clone`,
        { method: "POST" }
      )
      expect(clone.status).toBe(200)

      const ids = readSectionIds()
      expect(ids).not.toContain(`${label}_p1_sec003`)
      expect(ids).toEqual([
        `${label}_p1_sec001`,
        `${label}_p1_sec004`,
        `${label}_p1_sec002`,
      ])
    })

    it("keeps the surviving ids on BOTH pages across a cross-page merge", async () => {
      // Both pages start with gaps, so wholesale renumbering would be visible
      // on each of them. Seeding densely hides the bug: removing the last
      // section of a dense page and renumbering the rest is a no-op.
      seedSectionSeqs([1, 4, 5], `${label}_p1`)
      seedSectionSeqs([1, 3], `${label}_p2`)

      // Move p2's first section back into p1's last. This is the op that used
      // to renumber both pages wholesale — reassigning every later section's
      // TOC entry, sign-language video and answer-text catalog keys on two
      // pages at once. The existing tests for this endpoint use single-section
      // pages, so nothing there could have caught it.
      const res = await requestMerge(
        `/api/books/${label}/pages/${label}_p2/sections/0/merge-cross-page?direction=prev`,
        { method: "POST" }
      )
      expect(res.status).toBe(200)

      // Target: every id untouched. The receiving section absorbed nodes, not a
      // new identity, and its neighbours kept their own.
      expect(readSectionIds(`${label}_p1`)).toEqual([
        `${label}_p1_sec001`,
        `${label}_p1_sec004`,
        `${label}_p1_sec005`,
      ])
      // Source: only the moved section's id retires; the survivor keeps `_sec003`
      // rather than sliding down into the vacated `_sec001`.
      expect(readSectionIds(`${label}_p2`)).toEqual([`${label}_p2_sec003`])

      // The content really did move — otherwise the ids above would be stable
      // for the trivial reason that nothing happened.
      const verify = createBookStorage(label, tmpDir)
      try {
        const tgt = verify.getLatestNodeData("page-sectioning", `${label}_p1`)
          ?.data as { sections: Array<{ nodes: Array<{ nodeId: string }> }> }
        expect(tgt.sections[2].nodes.map((n) => n.nodeId)).toContain(
          `${label}_p2_n0001`
        )
      } finally {
        verify.close()
      }
    })

    it("does not reissue a spent id after an earlier sectioning version is restored", async () => {
      const seededVersion = seedSections(3)

      const clone = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/clone`,
        { method: "POST" }
      )
      expect(clone.status).toBe(200)
      expect(readSectionIds()).toContain(`${label}_p1_sec004`)

      // Roll the node back to before `_sec004` existed. Restoring only moves
      // the current-version pointer, so `_sec004` remains in history and must
      // stay spent. A counter stored on the entity would have been rewound
      // along with it and reissued `_sec004` to different content.
      const restore = await requestPageEdit(
        `/api/books/${label}/versions/page-sectioning/${label}_p1/restore`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: seededVersion }),
        }
      )
      expect(restore.status).toBe(200)
      // Source-only restore deliberately leaves newer HTML active. Restore the
      // matching rendering too before a positional structural operation.
      const restored = createBookStorage(label, tmpDir)
      const matching = restored.getAllNodeVersions("web-rendering", `${label}_p1`).find((row) => (row.data as { sections?: unknown[] })?.sections?.length === 3)
      expect(matching).toBeDefined()
      restored.setCurrentNodeVersion("web-rendering", `${label}_p1`, matching!.version)
      restored.close()

      const second = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/clone`,
        { method: "POST" }
      )
      expect(second.status).toBe(200)

      // Allocation still reserves the ID spent after the restored version.
      expect(readSectionIds()).toContain(`${label}_p1_sec005`)
    })

    it("counts ids from history versions that no longer satisfy the schema", async () => {
      const storage = createBookStorage(label, tmpDir)
      try {
        // A stored version that fails `PageSectioningOutput` today — a legacy
        // row, or a shape from before a migration. It still spent `_sec005`.
        // Reading the high-water mark off parsed rows only would skip it and
        // reissue that id onto unrelated content.
        storage.putNodeData("page-sectioning", `${label}_p1`, {
          sections: [{ sectionId: `${label}_p1_sec005`, legacyShape: true }],
        })
      } finally {
        storage.close()
      }
      seedSections(1)

      const clone = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/0/clone`,
        { method: "POST" }
      )
      expect(clone.status).toBe(200)

      expect(readSectionIds()).toEqual([
        `${label}_p1_sec001`,
        `${label}_p1_sec006`,
      ])
    })

    it("keeps a sign-language video attached to its section across a merge, and unassigns the retired one", async () => {
      seedSections(3)

      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putSignLanguageVideo("vid-keep", Buffer.from("a"), "keep.mp4", "video/mp4")
        storage.putSignLanguageVideo("vid-gone", Buffer.from("b"), "gone.mp4", "video/mp4")
        storage.assignSignLanguageVideo("vid-keep", `${label}_p1_sec003`)
        storage.assignSignLanguageVideo("vid-gone", `${label}_p1_sec002`)
      } finally {
        storage.close()
      }

      // Merge sections 0 and 1: `_sec001` survives, `_sec002` is retired.
      const res = await requestMerge(
        `/api/books/${label}/pages/${label}_p1/sections/0/merge?direction=next`,
        { method: "POST" }
      )
      expect(res.status).toBe(200)

      const verify = createBookStorage(label, tmpDir)
      try {
        const byId = new Map(
          verify.getSignLanguageVideos().map((v) => [v.videoId, v.sectionId])
        )
        // The untouched section kept its id, so its video is still attached —
        // renumbering used to slide this video onto a different section.
        expect(byId.get("vid-keep")).toBe(`${label}_p1_sec003`)
        // The merged-away section's video is unassigned, not deleted, so the
        // user can reattach the upload they made.
        expect(byId.get("vid-gone")).toBeNull()
        expect(verify.getSignLanguageVideoPath("vid-gone")).not.toBeNull()
      } finally {
        verify.close()
      }
    })

    it.each([false, true])("backs up a removed page's recording (retry after failure: %s)", async (failFirst) => {
      // `spreads/apply` is the structural path that clears no manifests, so the
      // prune is load-bearing here — and because `deletePage` drops the page's
      // sectioning history, un-applying the spread re-creates it under the same
      // id starting at `_sec001` and regenerates straight over any recording
      // left at `audio/<lang>/${sectionId}_ans_*`. Once the entry is pruned
      // nothing knows the file is orphaned, so parking has to happen here.
      //
      // Pinned to `end_page: 1` so the only desired page already exists: that
      // makes `toAdd` empty and skips real PDF extraction, leaving the fixture
      // pages as the ones to remove.
      fs.writeFileSync(
        path.join(tmpDir, label, "config.yaml"),
        "start_page: 1\nend_page: 1\n"
      )
      fs.copyFileSync(
        path.resolve(import.meta.dirname, "../../../../tests/fixtures/raven.pdf"),
        path.join(tmpDir, label, `${label}.pdf`)
      )

      const audioDir = path.join(tmpDir, label, "audio", "en")
      fs.mkdirSync(audioDir, { recursive: true })
      const fileName = `${label}_p1_sec001_ans_a.mp3`
      fs.writeFileSync(path.join(audioDir, fileName), "uploaded-audio")

      const storage = createBookStorage(label, tmpDir)
      const sourceSteps = ["quiz-generation", "glossary", "toc-generation"]
      try {
        for (const step of [...sourceSteps, "tts"]) storage.markStepCompleted(step)
        for (const node of sourceSteps) storage.putNodeData(node, "book", { manual: "retained" })
        storage.putExtractedPage({
          pageId: "pg001",
          pageNumber: 1,
          text: "Kept page",
          pageImage: {
            imageId: "pg001_page",
            buffer: Buffer.from("fake-png-data"),
            format: "png" as const,
            hash: "keep123",
            width: 800,
            height: 600,
          },
          images: [],
        })
        storage.putNodeData("tts", "en", {
          entries: [
            {
              textId: `${label}_p1_sec001_ans_a`,
              language: "en",
              fileName,
              voice: "uploaded",
              model: "uploaded",
              cached: false,
              provider: "manual",
              voiceSlot: "primary" as const,
            },
          ],
          generatedAt: "2026-01-01T00:00:00.000Z",
        })
      } finally {
        storage.close()
      }

      const request = () => requestPageEdit(`/api/books/${label}/spreads/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ spreadPairs: [] }),
      })
      if (failFirst) {
        const copy = vi.spyOn(fs, "copyFileSync").mockImplementationOnce(() => {
          throw Object.assign(new Error("disk full"), { code: "ENOSPC" })
        })
        try {
          expect((await request()).status).toBe(500)
        } finally {
          copy.mockRestore()
        }
        const failed = createBookStorage(label, tmpDir)
        try {
          expect(failed.getStepRuns().map((run) => run.step)).toEqual(expect.arrayContaining(sourceSteps))
          expect(failed.getPages().some((page) => page.pageId === `${label}_p1`)).toBe(true)
          expect(failed.getLatestNodeData("tts", "en")?.data).toMatchObject({
            entries: [{ textId: `${label}_p1_sec001_ans_a`, provider: "manual" }],
          })
        } finally {
          failed.close()
        }
        expect(fs.readFileSync(path.join(audioDir, fileName), "utf8")).toBe("uploaded-audio")
      }
      const res = await request()
      expect(res.status).toBe(200)

      const verify = createBookStorage(label, tmpDir)
      try {
        const tts = verify.getLatestNodeData("tts", "en")?.data as {
          entries: Array<{ textId: string }>
        }
        expect(tts.entries).toEqual([])
        const steps = verify.getStepRuns().map((run) => run.step)
        for (const step of sourceSteps) expect(steps).not.toContain(step)
        expect(steps).toContain("tts")
        for (const node of sourceSteps) { expect(verify.getAllNodeVersions(node, "book").some((row) => (row.data as { manual?: string }).manual === "retained")).toBe(true); verify.markStepCompleted(node) }
      } finally {
        verify.close()
      }
      expect((await request()).status).toBe(200)
      const noOp = createBookStorage(label, tmpDir)
      try { expect(noOp.getStepRuns().map((run) => run.step)).toEqual(expect.arrayContaining(sourceSteps)) }
      finally { noOp.close() }
      // Keep the original as well as the backup, so transaction rollback never
      // leaves the old manifest pointing to a missing upload.
      expect(fs.existsSync(path.join(audioDir, fileName))).toBe(true)
      const parked = path.join(tmpDir, label, "audio", ".detached")
      expect(
        fs.readdirSync(parked).flatMap((stamp) => fs.readdirSync(path.join(parked, stamp, "en")))
      ).toEqual([fileName])
    })

    it("retains unrelated speech and retired speech history", async () => {
      seedSections(3)

      const audioDir = path.join(tmpDir, label, "audio", "en")
      fs.mkdirSync(audioDir, { recursive: true })
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putNodeData("tts", "en", {
          entries: [`${label}_p1_sec002_ans_a`, `${label}_p1_sec003_ans_a`].map((textId) => {
            fs.writeFileSync(path.join(audioDir, `${textId}.mp3`), "fake-audio")
            return {
              textId,
              language: "en",
              fileName: `${textId}.mp3`,
              voice: "uploaded",
              model: "uploaded",
              cached: false,
              provider: "manual",
              voiceSlot: "primary" as const,
            }
          }),
          generatedAt: "2026-01-01T00:00:00.000Z",
        })
      } finally {
        storage.close()
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/1`,
        { method: "DELETE" }
      )
      expect(res.status).toBe(200)

      const verify = createBookStorage(label, tmpDir)
      try {
        expect(verify.getNodeItemIds("tts")).toEqual(["en"])
        expect((verify.getLatestNodeData("tts", "en")!.data as { entries: Array<{ textId: string }> }).entries.map((entry) => entry.textId)).toEqual([`${label}_p1_sec003_ans_a`])
        expect(verify.getAllNodeVersions("tts", "en")[0].data).toMatchObject({ entries: [{ textId: `${label}_p1_sec002_ans_a` }, { textId: `${label}_p1_sec003_ans_a` }] })
        expect(verify.getNodeItemIds("tts-timestamps")).toEqual([])
      } finally {
        verify.close()
      }
      // Physical recordings remain restorable.
      for (const textId of [`${label}_p1_sec002_ans_a`, `${label}_p1_sec003_ans_a`]) {
        expect(fs.existsSync(path.join(audioDir, `${textId}.mp3`))).toBe(true)
      }
    })

    it("drops toc entries for retired sections and keeps the rest", async () => {
      seedSections(3)

      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putNodeData("toc-generation", "book", {
          pageCount: 3,
          generatedAt: "2026-01-01T00:00:00.000Z",
          entries: [1, 2, 3].map((n) => ({
            id: `toc_00${n}`,
            title: `Section ${n}`,
            sectionId: `${label}_p1_sec00${n}`,
            href: `${label}_p1_sec00${n}.html`,
            chapterId: "ch1",
            level: 1,
          })),
        })
      } finally {
        storage.close()
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sections/1`,
        { method: "DELETE" }
      )
      expect(res.status).toBe(200)

      const verify = createBookStorage(label, tmpDir)
      try {
        const row = verify.getLatestNodeData("toc-generation", "book")
        const toc = row?.data as { entries: Array<{ sectionId: string }> }
        expect(toc.entries.map((e) => e.sectionId)).toEqual([
          `${label}_p1_sec001`,
          `${label}_p1_sec003`,
        ])
      } finally {
        verify.close()
      }
    })
  })

  describe("POST /api/books/:label/pages/:pageId/sections/:sectionIndex/merge-cross-page", () => {
    function seedBothPages(sourceExtra?: Partial<{ sourcePageIds: string[] }>) {
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putNodeData("page-sectioning", `${label}_p1`, {
          reasoning: "sectioned",
          sections: [
            {
              sectionId: `${label}_p1_sec001`,
              sectionType: "activity_multiple_choice",
              backgroundColor: "#ffffff",
              textColor: "#000000",
              pageNumber: 1,
              isPruned: false,
              nodes: [
                { nodeId: `${label}_p1_n0001`, isPruned: false, role: "text", text: "Continued activity" },
              ],
              ...sourceExtra,
            },
          ],
        })
        storage.putNodeData("page-sectioning", `${label}_p2`, {
          reasoning: "sectioned",
          sections: [
            {
              sectionId: `${label}_p2_sec001`,
              sectionType: "activity_multiple_choice",
              backgroundColor: "#ffffff",
              textColor: "#000000",
              pageNumber: 2,
              isPruned: false,
              nodes: [
                { nodeId: `${label}_p2_n0001`, isPruned: false, role: "text", text: "Question 4" },
              ],
            },
          ],
        })
      } finally {
        storage.close()
      }
    }

    it("preserves an unchanged legacy source/derived ID pair in an explicit cross-page move", async () => {
      seedBothPages()
      const db = createBookStorage(label, tmpDir)
      const original = db.getLatestNodeData("page-sectioning", `${label}_p1`)!
      const historyBefore = structuredClone(original)
      const data = original.data as { sections: Array<{ nodes: Array<{ nodeId: string; role: string; text: string; isPruned: boolean }> }> }
      const source = data.sections[0].nodes[0]
      data.sections[0].nodes.push({ ...source, nodeId: `${source.nodeId}_easy_read`, text: "Legacy second source" })
      db.putNodeData("page-sectioning", `${label}_p1`, data)
      db.close()
      const response = await requestMerge(`/api/books/${label}/pages/${label}_p1/sections/0/merge-cross-page?direction=next`, { method: "POST" })
      expect(response.status).toBe(200)
      const after = createBookStorage(label, tmpDir)
      try {
        const moved = after.getLatestNodeData("page-sectioning", `${label}_p2`)!.data as typeof data
        expect(moved.sections[0].nodes.slice(0, 2).map(node => node.nodeId)).toEqual([source.nodeId, `${source.nodeId}_easy_read`])
        expect(after.getAllNodeVersions("page-sectioning", `${label}_p1`)).toContainEqual(historyBefore)
      } finally { after.close() }
    })

    it("records the source page in the target section's sourcePageIds", async () => {
      seedBothPages()

      const res = await requestMerge(
        `/api/books/${label}/pages/${label}_p1/sections/0/merge-cross-page?direction=next`,
        { method: "POST" }
      )

      expect(res.status).toBe(200)

      const verify = createBookStorage(label, tmpDir)
      try {
        const tgtRow = verify.getLatestNodeData("page-sectioning", `${label}_p2`)
        const tgt = tgtRow?.data as {
          sections: Array<{
            nodes: Array<{ nodeId: string }>
            sourcePageIds?: string[]
          }>
        }
        expect(tgt.sections).toHaveLength(1)
        // Moved nodes prepended, provenance recorded.
        expect(tgt.sections[0].nodes.map((n) => n.nodeId)).toEqual([
          `${label}_p1_n0001`,
          `${label}_p2_n0001`,
        ])
        expect(tgt.sections[0].sourcePageIds).toEqual([`${label}_p1`])
      } finally {
        verify.close()
      }
    })

    it("carries prior provenance from the moved section", async () => {
      seedBothPages({ sourcePageIds: [`${label}_p0`] })

      const res = await requestMerge(
        `/api/books/${label}/pages/${label}_p1/sections/0/merge-cross-page?direction=next`,
        { method: "POST" }
      )
      expect(res.status).toBe(200)

      const verify = createBookStorage(label, tmpDir)
      try {
        const tgtRow = verify.getLatestNodeData("page-sectioning", `${label}_p2`)
        const tgt = tgtRow?.data as {
          sections: Array<{ sourcePageIds?: string[] }>
        }
        expect(tgt.sections[0].sourcePageIds?.sort()).toEqual([
          `${label}_p0`,
          `${label}_p1`,
        ])
      } finally {
        verify.close()
      }
    })

    it("AC-24: preserves a legacy image id ending _audio across a cross-page merge", async () => {
      seedBothPages()
      const storage = createBookStorage(label, tmpDir)
      try {
        const row = storage.getLatestNodeData("page-sectioning", `${label}_p1`)!
        const data = row.data as { sections: Array<{ nodes: Array<Record<string, unknown>> }> }
        data.sections[0].nodes.push({
          nodeId: `${label}_p1_im999_audio`,
          isPruned: false,
          role: "image",
          text: "",
        })
        storage.putNodeData("page-sectioning", `${label}_p1`, data)
      } finally {
        storage.close()
      }

      const res = await requestMerge(
        `/api/books/${label}/pages/${label}_p1/sections/0/merge-cross-page?direction=next`,
        { method: "POST" }
      )
      expect(res.status).toBe(200)
    })

    it("AC-24: preserves an extracted legacy image id ending _audio on a page save", async () => {
      seedBothPages()
      const targetId = `${label}_p1_im999_audio`
      const seed = createBookStorage(label, tmpDir)
      try {
        seed.putExtractedPage({
          pageId: `${label}_p1`,
          pageNumber: 1,
          text: "Page one",
          pageImage: {
            imageId: `${label}_p1_page`,
            buffer: Buffer.from("page"),
            format: "png",
            hash: "page",
            width: 1,
            height: 1,
          },
          images: [
            {
              imageId: targetId,
              buffer: Buffer.from("image"),
              format: "png",
              hash: "image",
              width: 1,
              height: 1,
            },
          ],
        })
      } finally {
        seed.close()
      }

      const storage = createBookStorage(label, tmpDir)
      let data: { sections: Array<{ nodes: Array<Record<string, unknown>> }> }
      try {
        data = storage.getLatestNodeData("page-sectioning", `${label}_p1`)!.data as typeof data
        data.sections[0].nodes.push({ nodeId: targetId, isPruned: false, role: "image", text: "" })
      } finally {
        storage.close()
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sectioning`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      )
      expect(res.status).toBe(200)
    })

    it("cannot claim the Storyboard is complete while both renderings are empty", async () => {
      seedBothPages()
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.markStepCompleted("web-rendering")
      } finally {
        storage.close()
      }

      const res = await requestMerge(
        `/api/books/${label}/pages/${label}_p1/sections/0/merge-cross-page?direction=next&renderingInSync=1`,
        { method: "POST" }
      )
      expect(res.status).toBe(200)

      const verify = createBookStorage(label, tmpDir)
      try {
        expect(verify.getStepRuns().map((run) => run.step)).not.toContain("web-rendering")
      } finally {
        verify.close()
      }
    })
  })

  describe("POST /api/books/:label/pages/:pageId/sections/:sectionIndex/ai-edit", () => {
    async function submitAiEdit(instruction: string) {
      let submittedExecutor: TaskExecutor | undefined
      const taskService: TaskService = {
        submitTask(_label, kind, _description, executor) {
          expect(kind).toBe("ai-edit")
          submittedExecutor = executor
          return { taskId: "task-ai-edit" }
        },
        getActiveTasks: () => [],
      }
      const routes = createPageRoutes(tmpDir, tmpDir, tmpDir, globalConfigPath, taskService)
      const taskApp = new Hono()
      taskApp.onError(errorHandler)
      taskApp.route("/api", routes)

      const storage = createBookStorage(label, tmpDir)
      const { baseVersion, renderingBaseVersion } = (() => {
        try {
          return {
            baseVersion: storage.getCurrentNodeVersion("page-sectioning", `${label}_p1`) ?? 0,
            renderingBaseVersion: storage.getSelectedNodeVersion("web-rendering", `${label}_p1`) ?? 0,
          }
        } finally { storage.close() }
      })()
      const res = await taskApp.request(
        `/api/books/${label}/pages/${label}_p1/sections/0/ai-edit`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-OpenAI-Key": "sk-test" },
          body: JSON.stringify({ instruction, baseVersion, renderingBaseVersion }),
        }
      )
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ taskId: "task-ai-edit", status: "submitted" })
      return submittedExecutor!(() => {})
    }

    function latestRendering() {
      const storage = createBookStorage(label, tmpDir)
      try {
        return storage.getLatestNodeData("web-rendering", `${label}_p1`)
      } finally {
        storage.close()
      }
    }

    it("does not save a new rendering version when the edit is not possible", async () => {
      const before = latestRendering()
      vi.mocked(aiEditSection).mockResolvedValueOnce({
        status: "unsupported",
        reason: "AI editing cannot change images. Use the image tools instead.",
        reasoning: "The instruction asks to redraw every image.",
      })

      const result = await submitAiEdit("Modify all the images on this page")

      expect(result).toEqual({
        status: "unsupported",
        reason: "AI editing cannot change images. Use the image tools instead.",
        reasoning: "The instruction asks to redraw every image.",
        sectionIndex: 0,
      })
      expect(latestRendering()?.version).toBe(before?.version)
    })

    it("saves the edited section and reports the verification outcome", async () => {
      const before = latestRendering()
      vi.mocked(aiEditSection).mockResolvedValueOnce({
        status: "applied",
        html: `<section data-id="edited">Edited</section>`,
        reasoning: "Made the text blue.",
        verification: { applied: false, reason: "The text color did not change." },
      })

      const result = await submitAiEdit("Make the text blue")

      expect(result).toMatchObject({
        status: "applied",
        sectionIndex: 0,
        verification: { applied: false, reason: "The text color did not change." },
      })
      const after = latestRendering()
      expect(after?.version).toBe((before?.version ?? 0) + 1)
      expect(JSON.stringify(after?.data)).toContain("Edited")
    })
  })

  describe("GET /api/books/:label/pages/:pageId/sections/:sectionIndex/ai-edit-history", () => {
    const text = (value: unknown) => [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }]
    const edit = (feasible: boolean, reasoning: string, unsupported_reason = "") => ({ reasoning, feasible, unsupported_reason, content: feasible ? "<section></section>" : "" })

    function logEditTurn(attempts: unknown[], verify?: { applied: boolean; reason: string }) {
      const db = openBookDb(path.join(tmpDir, label, `${label}.db`))
      const insert = (promptName: string, messages: unknown[], timestamp: string) =>
        db.run("INSERT INTO llm_log (timestamp, step, item_id, success, data) VALUES (?, ?, ?, 1, ?)", [
          timestamp, "ai-edit", `${label}_p1`, JSON.stringify({ correlationId: "turn-1", sectionIndex: 0, promptName, cacheHit: false, messages }),
        ])
      try {
        insert("html_edit", [
          { role: "user", content: text("## Edit instruction\nReplace the photos\n") },
          ...attempts.flatMap((attempt, i) => [
            { role: "assistant", content: text(attempt) },
            ...(i < attempts.length - 1 ? [{ role: "user", content: text("Fix these validation errors") }] : []),
          ]),
        ], "2026-01-01T00:00:00.000Z")
        if (verify) insert("html_edit_verify", [{ role: "user", content: text("Verify") }, { role: "assistant", content: text(verify) }], "2026-01-01T00:00:01.000Z")
      } finally {
        db.close()
      }
    }

    async function history() {
      const res = await app.request(`/api/books/${label}/pages/${label}_p1/sections/0/ai-edit-history`)
      expect(res.status).toBe(200)
      return ((await res.json()) as { history: Array<Record<string, unknown>> }).history
    }

    it("labels the turn from the final attempt when a rejected attempt says it is not possible", async () => {
      logEditTurn([edit(true, "Swapped in new photos"), edit(false, "Needs new images", "AI editing can't change images.")])

      expect(await history()).toEqual([expect.objectContaining({
        instruction: "Replace the photos",
        attempts: [expect.objectContaining({ reasoning: "Needs new images" })],
        unsupported: { reason: "AI editing can't change images." },
      })])
    })

    it("keeps an applied turn and its verification when a rejected attempt was not feasible", async () => {
      logEditTurn([edit(false, "Not possible"), edit(true, "Made the text blue")], { applied: true, reason: "The text is blue." })

      const [turn] = await history()
      expect(turn).toMatchObject({ attempts: [{ reasoning: "Made the text blue" }], verify: { applied: true, reason: "The text is blue." } })
      expect(turn).not.toHaveProperty("unsupported")
    })
  })

  describe("POST /api/books/:label/pages/re-render", () => {
    beforeEach(() => writeSectioningLifecycle(path.join(tmpDir, label), "dynamic", true))
    it("marks the Storyboard running before submitting one task for all pages", async () => {
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.putNodeData("page-sectioning", `${label}_p2`, {
          reasoning: "sectioned",
          sections: [{ sectionId: `${label}_p2_sec001`, sectionType: "text", pageNumber: 2, isPruned: false, backgroundColor: "white", textColor: "black",
            nodes: [{ nodeId: `${label}_p2_text`, role: "text", text: "Affected second page", isPruned: false }] }],
        })
        storage.markStepCompleted("web-rendering")
      } finally {
        storage.close()
      }

      let submittedExecutor: TaskExecutor | undefined
      const taskService: TaskService = {
        submitTask(_label, kind, _description, executor) {
          expect(kind).toBe("re-render")
          submittedExecutor = executor
          return { taskId: "task-batch" }
        },
        getActiveTasks: () => [],
      }
      const routes = createPageRoutes(tmpDir, tmpDir, tmpDir, globalConfigPath, taskService)
      const taskApp = new Hono()
      taskApp.onError(errorHandler)
      taskApp.route("/api", routes)

      const res = await taskApp.request(`/api/books/${label}/pages/re-render`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OpenAI-Key": "sk-test",
        },
        body: JSON.stringify({ pageIds: [`${label}_p1`, `${label}_p2`], consent: batchConsent([`${label}_p1`, `${label}_p2`]) }),
      })

      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ taskId: "task-batch", status: "submitted" })
      expect(submittedExecutor).toBeTypeOf("function")

      const verify = createBookStorage(label, tmpDir)
      try {
        expect(verify.getStepRuns()).toContainEqual(
          expect.objectContaining({ step: "web-rendering", status: "running" })
        )
      } finally {
        verify.close()
      }
    })

    // The batch completes the whole step for a few pages. It must not wipe the
    // warning for pages that are still skipped (AC-30).
    it("AC-30: completes the Storyboard step still naming the saved skipped pages", async () => {
      const storage = createBookStorage(label, tmpDir)
      try {
        writeSkippedPageIds(storage, [`${label}_p2`, "gone_p9"])
      } finally {
        storage.close()
      }
      vi.mocked(reRenderPages).mockResolvedValueOnce([{ version: 2, rendering: { sections: [] } }])

      const res = await requestPageEdit(`/api/books/${label}/pages/re-render`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-OpenAI-Key": "sk-test" },
        body: JSON.stringify({ pageIds: [`${label}_p1`], consent: batchConsent([`${label}_p1`]) }),
      })

      expect(res.status).toBe(200)
      const verify = createBookStorage(label, tmpDir)
      try {
        expect(verify.getStepRuns()).toContainEqual(expect.objectContaining({
          step: "web-rendering",
          status: "done",
          message: `Completed with 1 page(s) skipped: ${label}_p2.`,
          warnings: [{ kind: "pages-skipped", count: 1, pageIds: [`${label}_p2`] }],
          warningSource: "recorded",
        }))
      } finally {
        verify.close()
      }
    })

    it("completes the Storyboard step without a warning when no page is skipped", async () => {
      vi.mocked(reRenderPages).mockResolvedValueOnce([{ version: 2, rendering: { sections: [] } }])

      const res = await requestPageEdit(`/api/books/${label}/pages/re-render`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-OpenAI-Key": "sk-test" },
        body: JSON.stringify({ pageIds: [`${label}_p1`], consent: batchConsent([`${label}_p1`]) }),
      })

      expect(res.status).toBe(200)
      const verify = createBookStorage(label, tmpDir)
      try {
        const run = verify.getStepRuns().find((row) => row.step === "web-rendering")
        expect(run).toEqual(expect.objectContaining({ status: "done", message: null, warningSource: "recorded" }))
        expect(run?.warnings ?? []).toEqual([])
      } finally {
        verify.close()
      }
    })

    it("requires an API key", async () => {
      const res = await requestPageEdit(`/api/books/${label}/pages/re-render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pageIds: [`${label}_p1`] }),
      })
      expect(res.status).toBe(400)
    })
  })

  describe("POST /api/books/:label/pages/:pageId/re-render", () => {
    beforeEach(() => writeSectioningLifecycle(path.join(tmpDir, label), "dynamic", true))
    it("validates the request without requiring an unconditional OpenAI key", async () => {
      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/re-render?sectionIndex=99`,
        { method: "POST" }
      )

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toContain("out of range")
    })

    it("returns 400 when sectionIndex query is out of range", async () => {
      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/re-render?sectionIndex=99`,
        {
          method: "POST",
          headers: { "X-OpenAI-Key": "sk-test" },
        }
      )

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toContain("out of range")
    })
  })

  describe("POST /api/books/:label/images/ai-generate", () => {
    const pageId = "test-book_p1"
    const endpoint = `/api/books/${label}/images/ai-generate?pageId=${pageId}`
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAGCAYAAADkOT91AAAAH0lEQVR4AV3BwREAMAiAMMr+O1ufHsmbxSEhISEh8QGPSwQIxMxWxQAAAABJRU5ErkJggg=="
    const googleHeaders = { "Content-Type": "application/json", "X-Google-API-Key": "google-test" }

    function mockGoogleImage(data = png, mimeType = "image/png") {
      fs.appendFileSync(globalConfigPath, 'default_image_generation_model: "google:gemini-3.1-flash-image"\n')
      const fetchMock = vi.fn(async () => Response.json({ status: "completed", steps: [
        { type: "model_output", content: [{ type: "image", mime_type: mimeType, data }] },
      ] }))
      vi.stubGlobal("fetch", fetchMock)
      return fetchMock
    }

    afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

    it.each([false, true])("passes the target ratio for generation (style reference: %s)", async (withStyle) => {
      const fetchMock = mockGoogleImage()
      const response = await requestPageEdit(endpoint, {
        method: "POST", headers: googleHeaders,
        body: JSON.stringify({ prompt: "a diagram", targetImageId: `${pageId}_page`,
          ...(withStyle ? { styleImageId: "test-book_p2_page" } : {}) }),
      })
      expect(response.status).toBe(200)
      const request = JSON.parse(fetchMock.mock.calls[0][1].body)
      expect(request.response_format.aspect_ratio).toBe("4:3")
      expect(request.input.length).toBe(withStyle ? 2 : 1)
    })

    it("rejects image publication after the selected owner changes during provider work", async () => {
      const transport = mockGoogleImage()
      const original = transport.getMockImplementation()!
      const storage = createBookStorage(label, tmpDir)
      const before = storage.getLatestNodeData("web-rendering", pageId)!
      transport.mockImplementation(async (...args) => {
        const source = storage.getLatestNodeData("page-sectioning", pageId)!.data
        storage.putNodeData("page-sectioning", pageId, source)
        return original(...args)
      })
      try {
        const response = await app.request(endpoint, { method: "POST", headers: googleHeaders,
          body: JSON.stringify({ prompt: "a diagram", sectionIndex: 0, mode: "add" }) })
        expect(response.status).toBe(409)
        expect(transport).toHaveBeenCalledTimes(1)
        expect(storage.getLatestNodeData("web-rendering", pageId)).toEqual(before)
        expect(storage.getPageImages(pageId).some(image => image.imageId.includes("_ai"))).toBe(false)
      } finally { storage.close() }
    })

    it("does not force source edits into a size or ratio bucket", async () => {
      const fetchMock = mockGoogleImage()
      const response = await requestPageEdit(endpoint, {
        method: "POST", headers: googleHeaders,
        body: JSON.stringify({ prompt: "translate the labels", targetImageId: `${pageId}_page`, referenceImageId: `${pageId}_page` }),
      })
      expect(response.status).toBe(200)
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty("response_format")
    })

    it.each(['style="object-fit:fill;color:red"', "style='object-fit:cover'", ""])(
      "contains differently proportioned replacements without stretching: %s", async (style) => {
        mockGoogleImage()
        const storage = createBookStorage(label, tmpDir)
        try {
          storage.putNodeData("web-rendering", pageId, { sections: [{
            sectionIndex: 0, sectionId: `${pageId}_sec001`, sectionType: "content", reasoning: "test",
            html: `<section><img data-id="${pageId}_page" src="/api/books/${label}/images/${pageId}_page" width="800" height="600" ${style}></section>`,
          }] })
          const response = await requestPageEdit(endpoint, {
            method: "POST", headers: googleHeaders,
            body: JSON.stringify({ prompt: "a diagram", targetImageId: `${pageId}_page`, sectionIndex: 0, mode: "swap" }),
          })
          expect(response.status).toBe(200)
          const result = await response.json()
          expect(result).toMatchObject({ width: 4, height: 6, originalWidth: 800, originalHeight: 600 })
          const rendering = storage.getLatestNodeData("web-rendering", pageId)!.data as { sections: Array<{ html: string }> }
          expect(rendering.sections[0].html).toContain(`data-id="${result.imageId}"`)
          expect(rendering.sections[0].html).toContain("object-fit:contain!important")
          expect(rendering.sections[0].html).not.toMatch(/object-fit:(fill|cover)/)
          expect(rendering.sections[0].html).toContain('width="800" height="600"')
        } finally { storage.close() }
      },
    )

    it("rejects undecodable output without saving, swapping, or poisoning the cache", async () => {
      mockGoogleImage(Buffer.from("ffd8ffd9", "hex").toString("base64"), "image/jpeg")
      const storage = createBookStorage(label, tmpDir)
      try {
        const beforeImages = storage.getPageImages(pageId)
        const beforeRendering = storage.getLatestNodeData("web-rendering", pageId)
        const response = await requestPageEdit(endpoint, {
          method: "POST", headers: googleHeaders,
          body: JSON.stringify({ prompt: "a diagram", targetImageId: `${pageId}_page`, sectionIndex: 0, mode: "swap" }),
        })
        expect(response.status).toBe(500)
        expect(storage.getPageImages(pageId)).toEqual(beforeImages)
        expect(storage.getLatestNodeData("web-rendering", pageId)).toEqual(beforeRendering)
        const cache = path.join(tmpDir, label, ".cache")
        expect(fs.existsSync(cache) ? fs.readdirSync(cache) : []).toEqual([])
      } finally { storage.close() }
    })

    it("uses the Google default with no OpenAI key and saves actual returned dimensions", async () => {
      const png = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAGCAYAAADkOT91AAAAH0lEQVR4AV3BwREAMAiAMMr+O1ufHsmbxSEhISEh8QGPSwQIxMxWxQAAAABJRU5ErkJggg=="
      fs.appendFileSync(globalConfigPath, 'default_image_generation_model: "google:gemini-3.1-flash-image"\n')
      vi.stubEnv("OPENAI_API_KEY", "")
      const fetchMock = vi.fn(async () => Response.json({ status: "completed", steps: [
        { type: "model_output", content: [{ type: "image", mime_type: "image/png", data: png }] },
      ] }))
      vi.stubGlobal("fetch", fetchMock)
      try {
        const response = await requestPageEdit(endpoint, {
          method: "POST", headers: { "Content-Type": "application/json", "X-Google-API-Key": "google-test" },
          body: JSON.stringify({ prompt: "a labelled diagram" }),
        })
        expect(response.status).toBe(200)
        const result = await response.json()
        expect(result).toMatchObject({ width: 4, height: 6 })
        const storage = createBookStorage(label, tmpDir)
        try {
          const meta = storage.getImageMeta(result.imageId)!
          expect(storage.getImageDimensions(result.imageId)).toEqual({ width: 4, height: 6 })
          expect(fs.readFileSync(path.join(tmpDir, label, meta.relativePath)).toString("base64")).toBe(png)
        } finally { storage.close() }
        expect(fetchMock).toHaveBeenCalledTimes(1)
      } finally {
        vi.unstubAllGlobals()
        vi.unstubAllEnvs()
      }
    })

    it("returns 400 when the selected image provider credential is missing", async () => {
      const res = await requestPageEdit(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "a cat" }),
      })

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toContain('Provider "openai" requires API key')
    })

    it("returns 400 when pageId query param is missing", async () => {
      const res = await requestPageEdit(`/api/books/${label}/images/ai-generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OpenAI-Key": "sk-test",
        },
        body: JSON.stringify({ prompt: "a cat" }),
      })

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toContain("pageId")
    })

    it("returns 400 when prompt is missing", async () => {
      const res = await requestPageEdit(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OpenAI-Key": "sk-test",
        },
        body: JSON.stringify({}),
      })

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toContain("prompt")
    })

    it("returns 404 for nonexistent book", async () => {
      const res = await requestPageEdit(
        `/api/books/no-such-book/images/ai-generate?pageId=pg001`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-OpenAI-Key": "sk-test",
          },
          body: JSON.stringify({ prompt: "a cat" }),
        }
      )

      expect(res.status).toBe(404)
    })

    it("rejects referenceImageId with path traversal characters", async () => {
      const res = await requestPageEdit(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OpenAI-Key": "sk-test",
        },
        body: JSON.stringify({
          prompt: "a cat",
          referenceImageId: "../../../etc/passwd",
        }),
      })

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toContain("Invalid image ID")
    })

    it("rejects targetImageId with path traversal characters", async () => {
      const res = await requestPageEdit(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OpenAI-Key": "sk-test",
        },
        body: JSON.stringify({
          prompt: "a cat",
          targetImageId: "../../secret",
        }),
      })

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toContain("Invalid image ID")
    })

    it("returns 404 when reference image file does not exist", async () => {
      const res = await requestPageEdit(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OpenAI-Key": "sk-test",
        },
        body: JSON.stringify({
          prompt: "make it brighter",
          referenceImageId: "nonexistent-image",
        }),
      })

      expect(res.status).toBe(404)
      const body = await res.json()
      expect(body.error).toContain("Reference image not found")
    })
  })

  describe("POST /api/books/:label/images (crop upload)", () => {
    it("uploads a cropped image and returns new imageId", async () => {
      // Create a minimal valid PNG (1x1 pixel)
      const pngHeader = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // PNG signature
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, // IHDR chunk
        0x00, 0x00, 0x00, 0x01, // width: 1
        0x00, 0x00, 0x00, 0x01, // height: 1
        0x08, 0x02, 0x00, 0x00, 0x00, // bit depth, color type, etc.
        0x90, 0x77, 0x53, 0xde, // CRC
      ])

      const formData = new FormData()
      formData.append("image", new Blob([pngHeader], { type: "image/png" }), "crop.png")
      formData.append("pageId", `${label}_p1`)
      formData.append("sourceImageId", `${label}_p1_page`)

      const res = await requestPageEdit(`/api/books/${label}/images`, {
        method: "POST",
        body: formData,
      })

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.imageId).toBe(`${label}_p1_page_crop1`)
      expect(body.width).toBe(1)
      expect(body.height).toBe(1)
    })

    it("increments crop suffix for duplicate uploads", async () => {
      const pngHeader = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x02,
        0x00, 0x00, 0x00, 0x02,
        0x08, 0x02, 0x00, 0x00, 0x00,
        0xfd, 0xd4, 0x9a, 0x73,
      ])

      // First upload
      const form1 = new FormData()
      form1.append("image", new Blob([pngHeader], { type: "image/png" }), "crop.png")
      form1.append("pageId", `${label}_p1`)
      form1.append("sourceImageId", `${label}_p1_page`)
      await requestPageEdit(`/api/books/${label}/images`, { method: "POST", body: form1 })

      // Second upload
      const form2 = new FormData()
      form2.append("image", new Blob([pngHeader], { type: "image/png" }), "crop.png")
      form2.append("pageId", `${label}_p1`)
      form2.append("sourceImageId", `${label}_p1_page`)
      const res = await requestPageEdit(`/api/books/${label}/images`, { method: "POST", body: form2 })

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.imageId).toBe(`${label}_p1_page_crop2`)
    })

    it("returns 400 when image file is missing", async () => {
      const formData = new FormData()
      formData.append("pageId", `${label}_p1`)
      formData.append("sourceImageId", `${label}_p1_page`)

      const res = await requestPageEdit(`/api/books/${label}/images`, {
        method: "POST",
        body: formData,
      })

      expect(res.status).toBe(400)
    })

    it("returns 400 when pageId is missing", async () => {
      const formData = new FormData()
      formData.append("image", new Blob([Buffer.alloc(10)], { type: "image/png" }), "crop.png")
      formData.append("sourceImageId", `${label}_p1_page`)

      const res = await requestPageEdit(`/api/books/${label}/images`, {
        method: "POST",
        body: formData,
      })

      expect(res.status).toBe(400)
    })

    it("returns 400 when sourceImageId is missing", async () => {
      const formData = new FormData()
      formData.append("image", new Blob([Buffer.alloc(10)], { type: "image/png" }), "crop.png")
      formData.append("pageId", `${label}_p1`)

      const res = await requestPageEdit(`/api/books/${label}/images`, {
        method: "POST",
        body: formData,
      })

      expect(res.status).toBe(400)
    })

    it("rejects sourceImageId with path traversal characters", async () => {
      const formData = new FormData()
      formData.append("image", new Blob([Buffer.alloc(10)], { type: "image/png" }), "crop.png")
      formData.append("pageId", `${label}_p1`)
      formData.append("sourceImageId", "../../../etc/passwd")

      const res = await requestPageEdit(`/api/books/${label}/images`, {
        method: "POST",
        body: formData,
      })

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toContain("Invalid image ID")
    })

    it("returns 404 for nonexistent book", async () => {
      const formData = new FormData()
      formData.append("image", new Blob([Buffer.alloc(10)], { type: "image/png" }), "crop.png")
      formData.append("pageId", "pg001")
      formData.append("sourceImageId", "img001")

      const res = await requestPageEdit(`/api/books/no-such-book/images`, {
        method: "POST",
        body: formData,
      })

      expect(res.status).toBe(404)
    })
  })

  // ---------------------------------------------------------------------------
  // Downstream data clearing tests
  // ---------------------------------------------------------------------------

  /**
   * Seed downstream pipeline data and step_runs so we can verify they get
   * cleared after storyboard/image edits.
   */
  function seedDownstreamData(dir: string, bookLabel: string) {
    const s = createBookStorage(bookLabel, dir)
    try {
      s.putNodeData("image-captioning", `${bookLabel}_p1`, {
        captions: [{ imageId: "img1", reasoning: "test", caption: "A cat" }],
      })
      s.putNodeData("text-catalog", `${bookLabel}_p1`, {
        entries: [{ id: "t1", text: "Hello" }],
      })
      s.putNodeData("text-catalog-translation", `${bookLabel}_p1`, {
        locale: "es", entries: [{ id: "t1", text: "Hola" }],
      })
      s.putNodeData("core-tts-catalog", "en", {
        language: "en",
        entries: [],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      s.putNodeData("easy-read", "book", {
        blocks: [{
          pageId: `${bookLabel}_p1`,
          pageNumber: 1,
          sectionId: `${bookLabel}_p1_sec001`,
          sectionIndex: 0,
          sectionType: "content",
          entries: [{
            sourceId: "t1",
            easyReadId: "t1_easy_read",
            originalText: "Hello",
            text: "Easy hello",
            pageId: `${bookLabel}_p1`,
            sectionId: `${bookLabel}_p1_sec001`,
            sectionIndex: 0,
          }],
        }],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      s.putNodeData("tts", `${bookLabel}_p1`, {
        entries: [{ id: "t1", url: "audio.mp3" }],
      })
      s.putNodeData("tts-timestamps", "en", {
        entries: { t1: { words: [{ text: "Hello", start: 0, end: 1 }] } },
      })
      s.putNodeData("accessibility-assessment", "book", {
        summary: { violations: 0 },
        pages: [],
      })
      // Mark corresponding steps as completed
      s.markStepCompleted("image-captioning")
      s.markStepCompleted("text-catalog")
      s.markStepCompleted("easy-read")
      s.markStepCompleted("catalog-translation")
      s.markStepCompleted("core-tts-catalog")
      s.markStepCompleted("image-translation")
      s.markStepCompleted("tts")
      s.markStepCompleted("word-timestamps")
      s.markStepCompleted("package-web")
      s.markStepCompleted("accessibility-assessment")
    } finally {
      s.close()
    }
  }

  /** Assert retained catalog versions and attempt history. */
  function expectCatalogOutputsPreserved(dir: string, bookLabel: string) {
    const s = createBookStorage(bookLabel, dir)
    try {
      // Catalog content and history remain unchanged; assessment is invalidated.
      expect(s.getLatestNodeData("image-captioning", `${bookLabel}_p1`)).toMatchObject({ version: 1 })
      expect(s.getLatestNodeData("text-catalog", `${bookLabel}_p1`)).toMatchObject({ version: 1 })
      expect(s.getLatestNodeData("text-catalog-translation", `${bookLabel}_p1`)).toMatchObject({ version: 1 })
      expect(s.getLatestNodeData("core-tts-catalog", "en")).toMatchObject({ version: 1 })
      expect(s.getLatestNodeData("easy-read", "book")).toMatchObject({ version: 1 })
      expect(s.getLatestNodeData("tts", `${bookLabel}_p1`)).toMatchObject({ version: 1 })
      expect(s.getLatestNodeData("tts-timestamps", "en")).toMatchObject({ version: 1 })
      expect(s.getLatestNodeData("accessibility-assessment", "book")).toBeNull()
      // Completion rows describe attempts; content freshness is derived separately.
      const runs = s.getStepRuns()
      const retainedSteps = [
        "image-captioning",
        "text-catalog",
        "easy-read",
        "catalog-translation",
        "core-tts-catalog",
        "image-translation",
        "tts",
        "word-timestamps",
        "package-web",
        "accessibility-assessment",
      ]
      for (const step of retainedSteps) {
        expect(runs.find((r) => r.step === step)).toMatchObject({ status: "done" })
      }
    } finally {
      s.close()
    }
  }

  /** Assert that caption changes preserve downstream output and attempt history. */
  function expectTextAndSpeechPreserved(dir: string, bookLabel: string) {
    const s = createBookStorage(bookLabel, dir)
    try {
      // image-captioning should still exist
      expect(s.getLatestNodeData("image-captioning", `${bookLabel}_p1`)).not.toBeNull()
      expect(s.getLatestNodeData("easy-read", "book")).not.toBeNull()
      // Content remains available while its freshness is derived.
      expect(s.getLatestNodeData("text-catalog", `${bookLabel}_p1`)).toMatchObject({ version: 1 })
      expect(s.getLatestNodeData("text-catalog-translation", `${bookLabel}_p1`)).toMatchObject({ version: 1 })
      expect(s.getLatestNodeData("core-tts-catalog", "en")).toMatchObject({ version: 1 })
      expect(s.getLatestNodeData("tts", `${bookLabel}_p1`)).toMatchObject({ version: 1 })
      expect(s.getLatestNodeData("tts-timestamps", "en")).toMatchObject({ version: 1 })
      expect(s.getLatestNodeData("accessibility-assessment", "book")).toBeNull()
      // All attempt records remain available.
      const runs = s.getStepRuns()
      expect(runs.find((r) => r.step === "image-captioning")).toBeDefined()
      expect(runs.find((r) => r.step === "easy-read")).toBeDefined()
      for (const step of [
        "text-catalog",
        "catalog-translation",
        "core-tts-catalog",
        "image-translation",
        "tts",
        "word-timestamps",
        "package-web",
        "accessibility-assessment",
      ]) {
        expect(runs.find((r) => r.step === step)).toMatchObject({ status: "done" })
      }
    } finally {
      s.close()
    }
  }

  describe("PUT /api/books/:label/pages/:pageId/sectioning preserves downstream", () => {
    it("preserves caption, translation and speech output/history on sectioning save", async () => {
      seedDownstreamData(tmpDir, label)

      const data = {
        reasoning: "updated",
        sections: [{
          sectionId: `${label}_p1_sec001`,
          sectionType: "content",
          backgroundColor: "#ffffff",
          textColor: "#000000",
          pageNumber: 1,
          isPruned: false,
          nodes: [
            {
              nodeId: `${label}_p1_g001`,
              isPruned: false,
              structure: "paragraph",
              children: [
                {
                  nodeId: `${label}_p1_n002`,
                  isPruned: false,
                  role: "text",
                  text: "Updated text",
                },
              ],
            },
          ],
        }],
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/sectioning`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      )

      expect(res.status).toBe(200)
      expectCatalogOutputsPreserved(tmpDir, label)
    })
  })

  describe("PUT /api/books/:label/pages/:pageId/rendering preserves downstream", () => {
    it("preserves caption, translation and speech output/history on rendering save", async () => {
      seedDownstreamData(tmpDir, label)

      const data = {
        sections: [{
          sectionIndex: 0,
          sectionType: "content",
          reasoning: "updated render",
          html: "<div>Updated</div>",
        }],
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/rendering`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      )

      expect(res.status).toBe(200)
      expectCatalogOutputsPreserved(tmpDir, label)
    })
  })

  describe("POST crop (images) preserves downstream", () => {
    it("preserves caption, translation and speech output/history on image crop", async () => {
      seedDownstreamData(tmpDir, label)

      // Minimal valid PNG (1x1 pixel)
      const pngHeader = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x01,
        0x00, 0x00, 0x00, 0x01,
        0x08, 0x02, 0x00, 0x00, 0x00,
        0x90, 0x77, 0x53, 0xde,
      ])

      const formData = new FormData()
      formData.append("image", new Blob([pngHeader], { type: "image/png" }), "crop.png")
      formData.append("pageId", `${label}_p1`)
      formData.append("sourceImageId", `${label}_p1_page`)

      const res = await requestPageEdit(`/api/books/${label}/images`, {
        method: "POST",
        body: formData,
      })

      expect(res.status).toBe(200)
      expectCatalogOutputsPreserved(tmpDir, label)
    })
  })

  describe("PUT image-captioning preserves translation/speech downstream", () => {
    it("keeps downstream catalog output and history after saving a caption", async () => {
      seedDownstreamData(tmpDir, label)

      const data = {
        captions: [{ imageId: "img1", reasoning: "updated", caption: "A dog" }],
        baseVersion: 1, sourceSignature: (await (await requestPageEdit(`/api/books/${label}/pages/${label}_p1`)).json()).captionSourceSignature,
      }

      const res = await requestPageEdit(
        `/api/books/${label}/pages/${label}_p1/image-captioning`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      )

      expect(res.status).toBe(200)
      // image-captioning was just saved (new version), so it should exist
      // and downstream output plus attempt records remain available
      expectTextAndSpeechPreserved(tmpDir, label)
    })
  })

  describe("POST /api/books/:label/versions/:node/:itemId/restore", () => {
    it("rolls the current pointer back to an existing version without adding one", async () => {
      const storage = createBookStorage(label, tmpDir)
      storage.putNodeData("web-rendering", `${label}_p1`, {
        sections: [{ sectionIndex: 0, sectionType: "content", reasoning: "v2", html: "<div>v2</div>" }],
      })
      storage.close()
      seedDownstreamData(tmpDir, label)

      const res = await requestPageEdit(
        `/api/books/${label}/versions/web-rendering/${label}_p1/restore`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: 1 }),
        }
      )
      expect(res.status).toBe(200)

      const check = createBookStorage(label, tmpDir)
      // Pointer moved back to v1, and no new version was created (max still 2).
      expect(check.getCurrentNodeVersion("web-rendering", `${label}_p1`)).toBe(1)
      expect(check.getLatestNodeData("web-rendering", `${label}_p1`)?.version).toBe(1)
      check.close()
      expectCatalogOutputsPreserved(tmpDir, label)
    })

    it("restores Core TTS text while preserving uploaded recordings", async () => {
      const coreEntry = (id: string, speechText: string) => ({
        id,
        displayText: id,
        speechText,
        changed: true,
        transformations: ["language-normalization"],
        status: "ready",
        generation: {
          mode: "generated",
          generatedAt: "2026-08-05T00:00:00.000Z",
          enabledTransformations: ["language-normalization"],
          sourceTextHash: "source",
          contextHash: "context",
        },
      })
      const storage = createBookStorage(label, tmpDir)
      storage.putNodeData("core-tts-catalog", "en", {
        language: "en",
        entries: [coreEntry("pg001_t001", "version one"), coreEntry("pg001_t002", "manual one")],
        generatedAt: "2026-08-05T00:00:00.000Z",
      })
      storage.putNodeData("core-tts-catalog", "en", {
        language: "en",
        entries: [coreEntry("pg001_t001", "version two"), coreEntry("pg001_t002", "manual two")],
        generatedAt: "2026-08-05T01:00:00.000Z",
      })
      storage.putNodeData("tts", "en", {
        entries: [
          {
            textId: "pg001_t001",
            language: "en",
            fileName: "generated.mp3",
            voice: "alloy",
            model: "gpt-4o-mini-tts",
            cached: false,
            provider: "openai",
          },
          {
            textId: "pg001_t002",
            language: "en",
            fileName: "uploaded.mp3",
            voice: "uploaded",
            model: "uploaded",
            cached: false,
            provider: "manual",
          },
        ],
        generatedAt: "2026-08-05T01:00:00.000Z",
      })
      storage.close()

      const response = await requestPageEdit(
        `/api/books/${label}/versions/core-tts-catalog/en/restore`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: 1 }),
        },
      )
      expect(response.status).toBe(200)

      const check = createBookStorage(label, tmpDir)
      expect(check.getCurrentNodeVersion("core-tts-catalog", "en")).toBe(1)
      expect(
        (check.getLatestNodeData("tts", "en")?.data as { entries: Array<{ textId: string }> }).entries,
      ).toEqual([expect.objectContaining({ textId: "pg001_t001" }), expect.objectContaining({ textId: "pg001_t002" })])
      check.close()
    })

    it("rejects nodes that are not exposed by the version picker", async () => {
      const res = await requestPageEdit(
        `/api/books/${label}/versions/metadata/book/restore`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: 1 }) }
      )
      expect(res.status).toBe(400)
    })

    it("returns 400 for an invalid version", async () => {
      const res = await requestPageEdit(
        `/api/books/${label}/versions/web-rendering/${label}_p1/restore`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: 0 }) }
      )
      expect(res.status).toBe(400)
    })

    it("returns 404 for a nonexistent version", async () => {
      const res = await requestPageEdit(
        `/api/books/${label}/versions/web-rendering/${label}_p1/restore`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: 99 }) }
      )
      expect(res.status).toBe(404)
    })

    it("returns 404 for a nonexistent book without creating it", async () => {
      const res = await requestPageEdit(
        `/api/books/ghost-book/versions/web-rendering/x/restore`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: 1 }) }
      )
      expect(res.status).toBe(404)
      expect(fs.existsSync(path.join(tmpDir, "ghost-book"))).toBe(false)
    })
  })
})

describe("parseScreenshotThumbWidth", () => {
  it("returns null when no width is asked for", () => {
    expect(parseScreenshotThumbWidth(undefined)).toBeNull()
    expect(parseScreenshotThumbWidth("")).toBeNull()
  })

  it("snaps to the next cached size and caps at the largest", () => {
    expect(parseScreenshotThumbWidth("40")).toBe(96)
    expect(parseScreenshotThumbWidth("176")).toBe(192)
    expect(parseScreenshotThumbWidth("200")).toBe(384)
    expect(parseScreenshotThumbWidth("5000")).toBe(384)
  })

  it("rejects widths that are not positive numbers", () => {
    expect(() => parseScreenshotThumbWidth("abc")).toThrow()
    expect(() => parseScreenshotThumbWidth("0")).toThrow()
  })
})
