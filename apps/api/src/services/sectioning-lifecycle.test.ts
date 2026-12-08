import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Hono } from "hono"
import {
  BookBusyError, createBookStorage, openBookDb, withBookWriter, recoverSectioningTransition,
  readSectioningLifecycle, writeSectioningLifecycle, SECTIONING_JOURNAL,
} from "@adt/storage"
import { PIPELINE } from "@adt/types"
import { readStoryboardProtection, createStoryboardPublication, sectioningInvalidationSteps, loadBookConfig, activeSectioningPages, prepareSectioningRun } from "@adt/pipeline"
import { getBook, getBookConfig, updateBookConfig } from "./book-service.js"
import { createBookRoutes } from "../routes/books.js"
import { errorHandler } from "../middleware/error-handler.js"
import { createTaskService } from "./task-service.js"
import { createBookEventBus } from "./book-event-bus.js"
import { createStageRoutes } from "../routes/stages.js"
import { createStageService } from "./stage-service.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"

let root: string
let dir: string
let globalConfig: string
const label = "sample"
const value = (count = 1) => ({ reasoning: "manual", sections: Array.from({ length: count }, (_, n) => ({ sectionId: `pg002_sec${n + 8}`, sectionType: "text", backgroundColor: "white", textColor: "black", pageNumber: 2, isPruned: false, nodes: [] })) })
const config = (mode: string) => ({ page_sectioning: { mode } })
// These publication/rollback tests intentionally replace protected fixtures;
// obtain real consent and stage valid owned output rather than bypassing A1.
const publicationFor = (s: ReturnType<typeof createBookStorage>) => {
  const state = readStoryboardProtection(s, label, root, globalConfig)
  return createStoryboardPublication(s, label, root, globalConfig, { consent: { action: "stage", inputReceipt: state.inputReceipt, pages: state.pages.filter(p => p.exists), sectionIds: [] } })
}
const generated = (s: ReturnType<typeof createBookStorage>, pageId: string, text: string) => ({ sections: (s.getLatestNodeData("page-sectioning", pageId)!.data as ReturnType<typeof value>).sections.map((section, sectionIndex) => ({ sectionIndex, sectionType: section.sectionType, sectionId: section.sectionId, reasoning: "generated", html: `<section data-section-id="${section.sectionId}">${text}</section>` })) })

const snapshot = () => {
  const db = openBookDb(path.join(dir, `${label}.db`))
  try { return ["pages", "node_data", "node_current", "images", "sign_language_videos"].map((table) => db.all(`SELECT * FROM ${table}`)) } finally { db.close() }
}
const runs = () => { const s = createBookStorage(label, root); try { return s.getStepRuns() } finally { s.close() } }
const seed = () => {
  const s = createBookStorage(label, root)
  s.putNodeData("page-sectioning", "pg002", value(2))
  s.putNodeData("page-sectioning", "pg002", value(1))
  s.setCurrentNodeVersion("page-sectioning", "pg002", 1)
  s.putNodeData("web-rendering", "pg002", { sections: value(2).sections.map((section, sectionIndex) => ({ sectionIndex, sectionType: "text", reasoning: "retained", sectionId: section.sectionId, html: `<section data-section-id="${section.sectionId}">kept</section>` })) })
  for (const stage of PIPELINE) for (const step of stage.steps) s.markStepCompleted(step.name)
  s.close()
  const db = openBookDb(path.join(dir, `${label}.db`))
  db.run("INSERT INTO pages (page_id, page_number, text) VALUES (?, ?, ?)", ["pg002", 2, "book text"])
  db.close()
  fs.writeFileSync(path.join(dir, "images", "retained.png"), "untouched media")
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "sectioning-lifecycle-"))
  dir = path.join(root, label)
  globalConfig = path.join(root, "global.yaml")
  fs.writeFileSync(globalConfig, "structure_types: {}\nrole_types: {}\npage_sectioning:\n  mode: dynamic\n")
  seed()
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

describe("SPEC-0003 configuration publication", () => {
  it.each(["permission", "directory"])("unreadable optional lifecycle (%s) preserves evidence and allows the next preference save", async (kind) => {
    const file = path.join(dir, ".sectioning-lifecycle.json")
    const original = "unreadable legacy bookkeeping"
    if (kind === "permission") fs.writeFileSync(file, original, { mode: 0o000 })
    else { fs.mkdirSync(file); fs.writeFileSync(path.join(file, "evidence"), original) }
    const before = snapshot()
    const app = new Hono().onError(errorHandler).route("/", createBookRoutes(root, undefined, globalConfig))
    try {
      const state = await app.request(`/books/${label}/sectioning-state`)
      expect(state.status).toBe(200)
      expect(await state.json()).toMatchObject({ effectiveMode: "dynamic", preferenceChanged: true })
      const save = await app.request(`/books/${label}/config`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ config: config("page") }) })
      expect(save.status, await save.clone().text()).toBe(200)
      expect(loadBookConfig(label, root, globalConfig).page_sectioning?.mode).toBe("page")
      expect(snapshot()).toEqual(before)
      expect(readSectioningLifecycle(dir)).toBeNull()
    } finally {
      if (kind === "permission") fs.chmodSync(file, 0o600)
    }
    expect(fs.readFileSync(kind === "permission" ? file : path.join(file, "evidence"), "utf8")).toBe(original)
  })

  it("does not announce a task that failed writer admission", async () => {
    const bus = createBookEventBus()
    const events: unknown[] = []
    bus.addListener(label, (event) => events.push(event))
    const tasks = createTaskService(bus, root)
    let release!: () => void
    const held = withBookWriter(dir, () => new Promise<void>((resolve) => { release = resolve }))
    const executor = vi.fn(async () => undefined)
    try {
      expect(() => tasks.submitTask(label, "re-render", "busy task", executor)).toThrow(BookBusyError)
      expect(executor).not.toHaveBeenCalled()
      expect(tasks.getActiveTasks(label)).toEqual([])
      expect(events).toEqual([])
    } finally { release(); await held }
  })
  it("holds admission for a live task after its submitting request returns", async () => {
    const tasks = createTaskService(createBookEventBus(), root)
    let finish!: () => void
    tasks.submitTask(label, "re-render", "test writer", () => new Promise<void>((resolve) => { finish = resolve }))
    await vi.waitFor(() => expect(finish).toBeDefined())
    const before = snapshot()
    try {
      expect(() => updateBookConfig(label, root, config("page"), globalConfig)).toThrow(BookBusyError)
      expect(getBookConfig(label, root)).toBeNull()
      expect(snapshot()).toEqual(before)
    } finally { finish() }
    await vi.waitFor(() => expect(tasks.getActiveTasks(label)[0]?.status).toBe("completed"))
    updateBookConfig(label, root, config("page"), globalConfig)
    expect(readSectioningLifecycle(dir)?.mode).toBe("page")
  })

  it.each([["dynamic", "page"], ["page", "dynamic"]])("changes %s → %s without invalidating saved content, attempts or media", (oldMode, newMode) => {
    fs.writeFileSync(path.join(dir, "config.yaml"), `page_sectioning:\n  mode: ${oldMode}\n`)
    const before = snapshot()
    const extract = runs()
    updateBookConfig(label, root, config(newMode), globalConfig)
    expect(runs()).toEqual(extract)
    expect(snapshot()).toEqual(before)
    expect(fs.readFileSync(path.join(dir, "images", "retained.png"), "utf8")).toBe("untouched media")
    expect(readSectioningLifecycle(dir)).toMatchObject({ mode: newMode, sectioningReady: false })
    expect(fs.existsSync(path.join(dir, SECTIONING_JOURNAL))).toBe(false)
  })

  it("resolves global inheritance, override removal, defaults and unrelated updates", () => {
    fs.writeFileSync(globalConfig, "structure_types: {}\nrole_types: {}\npage_sectioning:\n  mode: page\n")
    const before = runs()
    updateBookConfig(label, root, config("page"), globalConfig)
    updateBookConfig(label, root, {}, globalConfig)
    updateBookConfig(label, root, { concurrency: 3 }, globalConfig)
    expect(runs()).toEqual(before)
    fs.writeFileSync(path.join(dir, "config.yaml"), "structure_types: {}\nrole_types: {}\npage_sectioning:\n  mode: dynamic\n")
    updateBookConfig(label, root, {}, globalConfig)
    expect(runs().some((run) => run.step === "translation")).toBe(true)
    expect(loadBookConfig(label, root, globalConfig).page_sectioning?.mode).toBe("page")
  })

  it("invalid mode and running steps reject before any configuration/status/content write", () => {
    const before = snapshot()
    const beforeRuns = runs()
    expect(() => updateBookConfig(label, root, config("invented"), globalConfig)).toThrow()
    expect(getBookConfig(label, root)).toBeNull()
    expect(runs()).toEqual(beforeRuns)
    const s = createBookStorage(label, root); s.markStepStarted("tts"); s.close()
    const active = runs()
    expect(() => updateBookConfig(label, root, config("page"), globalConfig)).toThrow(BookBusyError)
    expect(getBookConfig(label, root)).toBeNull()
    expect(runs()).toEqual(active)
    expect(snapshot()).toEqual(before)
  })

  it("returns structured HTTP 409 for a held writer from another process", async () => {
    const before = snapshot()
    // An actual child uses the same production admission and config service.
    const code = `import { withBookWriter } from ${JSON.stringify(path.resolve("packages/storage/dist/index.js"))}; import { spawnSync } from 'node:child_process'; withBookWriter(${JSON.stringify(dir)}, () => { const r = spawnSync(process.execPath, ['--input-type=module','-e', ${JSON.stringify(`import { updateBookConfig } from ${JSON.stringify(path.resolve("apps/api/dist/services/book-service.js"))}; try { updateBookConfig(${JSON.stringify(label)}, ${JSON.stringify(root)}, {page_sectioning:{mode:'page'}}, ${JSON.stringify(globalConfig)}) } catch (e) { console.log(e.code); process.exit(23) }`)}], {encoding:'utf8'}); console.log(r.status, r.stdout) });`
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", timeout: 15000 })
    expect(child.status, child.stderr).toBe(0)
    expect(child.stdout).toContain("23 BOOK_BUSY")
    expect(snapshot()).toEqual(before)
    const s = createBookStorage(label, root); s.markStepStarted("web-rendering"); s.close()
    const app = new Hono().onError(errorHandler).route("/", createBookRoutes(root, root, globalConfig))
    const response = await app.request(`/books/${label}/config`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config: config("page") }) })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: "BOOK_BUSY" })
  })

  it.each(["journal", "yaml", "lifecycle"])("recovers an injected %s publication failure", (boundary) => {
    const before = snapshot()
    const oldRuns = runs()
    const rename = fs.renameSync
    const suffix = boundary === "journal" ? SECTIONING_JOURNAL : boundary === "yaml" ? "config.yaml" : ".sectioning-lifecycle.json"
    const spy = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to).endsWith(suffix)) throw new Error("injected disk failure")
      return rename(from, to)
    })
    expect(() => updateBookConfig(label, root, config("page"), globalConfig)).toThrow("injected disk failure")
    spy.mockRestore()
    if (boundary === "lifecycle") {
      expect(() => runs()).toThrow(/recovery is pending/)
      recoverSectioningTransition(dir)
      expect(runs().some((run) => run.step === "page-sectioning")).toBe(true)
      expect(readSectioningLifecycle(dir)?.mode).toBe("page")
    } else {
      recoverSectioningTransition(dir)
      expect(getBookConfig(label, root)).toBeNull()
      expect(runs()).toEqual(oldRuns)
    }
    expect(snapshot()).toEqual(before)
  })
  it("mode preference changes do not execute completion invalidation", () => {
    const db = openBookDb(path.join(dir, `${label}.db`))
    db.exec("CREATE TRIGGER forbid_invalidation BEFORE DELETE ON step_runs BEGIN SELECT RAISE(ABORT, 'unexpected invalidation'); END")
    db.close()
    const before = runs()
    updateBookConfig(label, root, config("page"), globalConfig)
    expect(runs()).toEqual(before)
  })

  it("defaults an omitted effective mode to Dynamic without invalidating", () => {
    fs.writeFileSync(globalConfig, "structure_types: {}\nrole_types: {}\n")
    const before = runs()
    updateBookConfig(label, root, {}, globalConfig)
    expect(runs()).toEqual(before)
  })

  it("recovers an ambiguous YAML rename success without discarding its journal", () => {
    const before = snapshot()
    const rename = fs.renameSync
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      rename(from, to)
      if (String(to).endsWith("config.yaml")) throw new Error("lost rename acknowledgement")
    })
    expect(() => updateBookConfig(label, root, config("page"), globalConfig)).toThrow("lost rename acknowledgement")
    vi.restoreAllMocks()
    expect(fs.existsSync(path.join(dir, SECTIONING_JOURNAL))).toBe(true)
    expect(() => runs()).toThrow(/recovery is pending/)
    recoverSectioningTransition(dir)
    expect(readSectioningLifecycle(dir)).toMatchObject({ mode: "page", sectioningReady: false })
    expect(runs().some((run) => run.step === "page-sectioning")).toBe(true)
    expect(snapshot()).toEqual(before)
  })

  it("keeps a conflicting external config edit and the recovery journal for inspection", () => {
    const before = snapshot()
    const rename = fs.renameSync
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to).endsWith(".sectioning-lifecycle.json")) throw new Error("lifecycle unavailable")
      rename(from, to)
    })
    expect(() => updateBookConfig(label, root, config("page"), globalConfig)).toThrow("lifecycle unavailable")
    vi.restoreAllMocks()
    const proposed = fs.readFileSync(path.join(dir, "config.yaml"), "utf8")
    const journal = fs.readFileSync(path.join(dir, SECTIONING_JOURNAL), "utf8")
    const external = `${proposed}\nconcurrency: 7\n`
    fs.writeFileSync(path.join(dir, "config.yaml"), external)
    expect(() => recoverSectioningTransition(dir)).toThrow(/conflicts with config.yaml/)
    expect(fs.readFileSync(path.join(dir, "config.yaml"), "utf8")).toBe(external)
    expect(fs.readFileSync(path.join(dir, SECTIONING_JOURNAL), "utf8")).toBe(journal)
    expect(() => runs()).toThrow(/recovery is pending/)
    // Explicitly restore the journal's proposed configuration, then retry.
    fs.writeFileSync(path.join(dir, "config.yaml"), proposed)
    recoverSectioningTransition(dir)
    expect(snapshot()).toEqual(before)
    expect(readSectioningLifecycle(dir)?.mode).toBe("page")
  })

  it.each(["journal", "yaml", "db", "lifecycle", "ack"])("recovers or safely refuses an ambiguous mutex after a process crash at the %s boundary", (boundary) => {
    const before = snapshot()
    const oldRuns = runs()
    const code = `
      import fs from 'node:fs';
      import sqlite from ${JSON.stringify(path.resolve("packages/storage/node_modules/node-sqlite3-wasm/dist/node-sqlite3-wasm.js"))};
      import { updateBookConfig } from ${JSON.stringify(path.resolve("apps/api/dist/services/book-service.js"))};
      const boundary = ${JSON.stringify(boundary)};
      const rename = fs.renameSync;
      fs.renameSync = (from, to) => {
        rename(from, to);
        if ((boundary === 'journal' && String(to).endsWith('.sectioning-transition.json')) ||
            (boundary === 'yaml' && String(to).endsWith('config.yaml')) ||
            (boundary === 'lifecycle' && String(to).endsWith('.sectioning-lifecycle.json'))) process.exit(71);
      };
      const run = sqlite.Database.prototype.run;
      sqlite.Database.prototype.run = function(sql, ...args) {
        const result = run.call(this, sql, ...args);
        if (boundary === 'db' && sql.startsWith('DELETE FROM step_runs')) process.exit(71);
        return result;
      };
      updateBookConfig(${JSON.stringify(label)}, ${JSON.stringify(root)}, {page_sectioning:{mode:'page'}}, ${JSON.stringify(globalConfig)});
      process.exit(71);
    `
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", timeout: 15000 })
    expect(child.status, child.stderr).toBe(71)
    if (fs.existsSync(path.join(dir, `${label}.db.lock`))) {
      const evidence = [SECTIONING_JOURNAL, ".book-writer.json", `${label}.db`]
        .map((file) => fs.readFileSync(path.join(dir, file)))
      expect(() => recoverSectioningTransition(dir)).toThrow(/database lock/)
      expect(() => getBookConfig(label, root)).toThrow(/database lock/)
      expect([SECTIONING_JOURNAL, ".book-writer.json", `${label}.db`]
        .map((file) => fs.readFileSync(path.join(dir, file)))).toEqual(evidence)
      expect(fs.existsSync(path.join(dir, `${label}.db.lock`))).toBe(true)
      return
    }
    recoverSectioningTransition(dir)
    if (boundary === "journal") {
      expect(getBookConfig(label, root)).toBeNull()
      expect(runs()).toEqual(oldRuns)
    } else {
      expect(runs().some((run) => run.step === "page-sectioning")).toBe(true)
      expect(loadBookConfig(label, root, globalConfig).page_sectioning?.mode).toBe("page")
    }
    expect(snapshot()).toEqual(before)
    // Duplicate delivery after a lost acknowledgement must not invalidate twice.
    updateBookConfig(label, root, {page_sectioning: {mode: boundary === "journal" ? "dynamic" : "page"}}, globalConfig)
  })

})

describe("SPEC-0003 persisted data and publication", () => {
  it("lifecycle metadata does not revoke usable saved output", async () => {
    writeSectioningLifecycle(dir, "dynamic", false)
    expect(getBook(label, root).completedStages).toContain("storyboard")
    const bus = createBookEventBus()
    const decisions = createPageErrorDecisions(bus)
    const stages = createStageService({ run: vi.fn(async () => undefined) }, bus, decisions)
    const app = new Hono().onError(errorHandler).route("/", createStageRoutes(stages, bus, decisions, root, root, root, globalConfig))
    const response = await app.request(`/books/${label}/step-status`)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.stages.sectioning).toBe("done")
    expect(body.stages.storyboard).toBe("done")
    expect(body.stages.extract).toBe("done")
  })
  it("invalidating Sectioning completion also revokes its lifecycle readiness", () => {
    writeSectioningLifecycle(dir, "dynamic", true)
    const before = snapshot()
    const storage = createBookStorage(label, root)
    try { storage.clearStepRuns(["translation"]) } finally { storage.close() }
    expect(() => prepareSectioningRun(label, root, "storyboard", "storyboard", globalConfig)).not.toThrow()
    expect(snapshot()).toEqual(before)
    expect(readSectioningLifecycle(dir)?.sectioningReady).toBe(false)
  })
  it("uses the persisted part window rather than inferred contiguous PDF pages", () => {
    const db = openBookDb(path.join(dir, `${label}.db`))
    db.run("INSERT INTO pages (page_id, page_number, text) VALUES (?, ?, ?)", ["pg007", 7, "part page"])
    db.close()
    const s = createBookStorage(label, root)
    s.putNodeData("page-sectioning", "pg007", value())
    fs.writeFileSync(path.join(dir, "part.json"), JSON.stringify({
      adtPart: 1, sourceLabel: label, title: null, range: { startPage: 5, endPage: 10 },
      pageCount: 100, fingerprint: {}, identityHash: "id", semanticsHash: "sem",
      createdAt: "2026-01-01T00:00:00.000Z", partLabelSuggestion: "sample-p005-010",
    }))
    const cfg = loadBookConfig(label, root, globalConfig)
    cfg.page_sectioning = { mode: "page" }
    try { expect(activeSectioningPages(s, cfg, dir).map((page) => page.pageId)).toEqual(["pg007"]) } finally { s.close() }
  })

  it("manual section counts never gate rendering or mutate the selected version", () => {
    const s = createBookStorage(label, root)
    const before = snapshot()
    const cfg = loadBookConfig(label, root, globalConfig)
    cfg.page_sectioning = { mode: "page" }
    expect(() => prepareSectioningRun(label, root, "storyboard", "storyboard", globalConfig)).not.toThrow()
    expect(snapshot()).toEqual(before)
    s.close()
  })

  it.each(["config", "sectioning", "rollback", "rendering", "pages"])("rejects an edit to %s after preflight, without publishing any page", (target) => {
    const s = createBookStorage(label, root)
    s.setCurrentNodeVersion("page-sectioning", "pg002", 2)
    writeSectioningLifecycle(dir, "dynamic", true)
    const publication = publicationFor(s)
    publication.storage.putNodeData("web-rendering", "pg002", generated(s, "pg002", "new"))
    if (target === "config") fs.writeFileSync(globalConfig, "structure_types: {}\nrole_types: {}\nediting_language: fr\n")
    else if (target === "sectioning") s.putNodeData("page-sectioning", "pg002", value())
    else if (target === "rollback") s.setCurrentNodeVersion("page-sectioning", "pg002", 1)
    else if (target === "rendering") s.putNodeData("web-rendering", "pg002", { sections: [{ html: "concurrent manual edit" }] })
    else if (target === "lifecycle") writeSectioningLifecycle(dir, "dynamic", false)
    else {
      const db = openBookDb(path.join(dir, `${label}.db`))
      db.run("INSERT INTO pages (page_id, page_number, text) VALUES (?, ?, ?)", ["pg007", 7, "new source page"])
      db.close()
    }
    const old = s.getAllNodeVersions("web-rendering", "pg002")
    expect(() => publication.publish()).toThrow(/changed during rendering/)
    expect(s.getAllNodeVersions("web-rendering", "pg002")).toEqual(old)
    s.close()
  })

  it("rolls back all staged rendering versions when a later page fails to persist", () => {
    const s = createBookStorage(label, root)
    const db = openBookDb(path.join(dir, `${label}.db`))
    db.run("INSERT INTO pages (page_id, page_number, text) VALUES (?, ?, ?)", ["pg007", 7, "second page"])
    s.putNodeData("page-sectioning", "pg007", value())
    s.putNodeData("web-rendering", "pg007", { sections: [{ html: "second retained page" }] })
    writeSectioningLifecycle(dir, "dynamic", true)
    const before = snapshot()
    const oldRuns = runs()
    const publication = publicationFor(s)
    publication.storage.putNodeData("web-rendering", "pg002", generated(s, "pg002", "first staged page"))
    publication.storage.putNodeData("web-rendering", "pg007", generated(s, "pg007", "second staged page"))
    db.exec("CREATE TRIGGER fail_render_publication BEFORE INSERT ON node_data WHEN NEW.node = 'web-rendering' AND NEW.item_id = 'pg007' BEGIN SELECT RAISE(ABORT, 'injected render failure'); END")
    try {
      expect(() => publication.publish()).toThrow("injected render failure")
      expect(snapshot()).toEqual(before)
      expect(runs()).toEqual(oldRuns)
    } finally { db.close(); s.close() }
  })

  it("publishes a successful rendering version while retaining all downstream entities", async () => {
    const s = createBookStorage(label, root)
    s.putNodeData("image-captioning", "book", { manual: "retained" })
    writeSectioningLifecycle(dir, "dynamic", true)
    const { createPackageRoutes } = await import("../routes/package.js")
    const packaged = await createPackageRoutes(root, path.resolve("assets/adt"), globalConfig).request(`/books/${label}/package-adt`, { method: "POST" })
    expect(packaged.status, await packaged.clone().text()).toBe(200)
    expect(getBook(label, root).completedStages).toContain("preview")
    const retainedPackage = fs.readFileSync(path.join(dir, "adt", "pg002_sec8.html"))
    const publication = publicationFor(s)
    publication.storage.putNodeData("web-rendering", "pg002", generated(s, "pg002", "new"))
    publication.publish()
    expect(s.getAllNodeVersions("web-rendering", "pg002")).toHaveLength(2)
    expect(s.getLatestNodeData("image-captioning", "book")?.data).toEqual({ manual: "retained" })
    expect(s.getStepRuns().some((run) => run.step === "image-captioning")).toBe(true)
    // Preview completeness is owned-page membership, separately from freshness.
    // This valid replacement keeps that membership and the retained bundle.
    expect(getBook(label, root).completedStages).toContain("preview")
    expect(fs.readFileSync(path.join(dir, "adt", "pg002_sec8.html"))).toEqual(retainedPackage)
    expect(s.getLatestNodeData("web-rendering", "pg002")?.data).toMatchObject({ sections: [expect.objectContaining({ html: expect.stringContaining(">new</section>") }), expect.anything()] })
    expect(fs.existsSync(path.join(dir, "adt"))).toBe(true)
    s.close()
  })

  it("unknown lifecycle history admits rendering without initialization or content mutation", () => {
    const before = snapshot()
    expect(() => prepareSectioningRun(label, root, "storyboard", "storyboard", globalConfig)).not.toThrow()
    expect(() => prepareSectioningRun(label, root, "sectioning", "storyboard", globalConfig)).not.toThrow()
    expect(snapshot()).toEqual(before)
  })
})

it.each(["page_sectioning:\n  mode: invalid\n", "page_sectioning: [unfinished", "concurrency: -1\n"])(
  "RAC-14: a valid config save repairs invalid prior config while preserving its bytes and output: %s", async original => {
    fs.writeFileSync(path.join(dir, "config.yaml"), original)
    writeSectioningLifecycle(dir, "dynamic", true)
    const before = snapshot(), beforeRuns = runs()
    const app = new Hono().onError(errorHandler).route("/", createBookRoutes(root, undefined, globalConfig))
    const response = await app.request(`/books/${label}/config`, { method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ config: config("dynamic"), includeEffectiveConfig: true }) })
    expect(response.status, await response.clone().text()).toBe(200)
    expect(await response.json()).toMatchObject({ activeConfig: { merged: config("dynamic") } })
    const evidence = fs.readdirSync(dir).filter(file => file.startsWith(".config-recovery-"))
    expect(evidence).toHaveLength(1)
    expect(fs.readFileSync(path.join(dir, evidence[0]))).toEqual(Buffer.from(original))
    expect(snapshot()).toEqual(before)
    expect(runs()).toEqual(beforeRuns)
    expect(readSectioningLifecycle(dir)).toMatchObject({ mode: "dynamic", sectioningReady: false })
  },
)

it("keeps invalid config untouched when the proposed replacement is invalid or a run is active", () => {
  const file = path.join(dir, "config.yaml"), original = "concurrency: -1\n"
  fs.writeFileSync(file, original)
  expect(() => updateBookConfig(label, root, config("invalid"), globalConfig)).toThrow()
  expect(fs.readdirSync(dir).filter(name => name.startsWith(".config-recovery-"))).toHaveLength(0)
  const storage = createBookStorage(label, root)
  storage.markStepStarted("page-sectioning"); storage.close()
  expect(() => updateBookConfig(label, root, config("page"), globalConfig)).toThrow("BOOK_BUSY")
  expect(fs.readFileSync(file, "utf8")).toBe(original)
  expect(fs.readdirSync(dir).filter(name => name.startsWith(".config-recovery-"))).toHaveLength(0)
})

it("permits first extraction after repairing an invalid initial configuration", async () => {
  const { inspectExtractionDestination, extractionHash } = await import("@adt/storage")
  const initialLabel = "initial", initialDir = path.join(root, initialLabel)
  const storage = createBookStorage(initialLabel, root); storage.close()
  fs.writeFileSync(path.join(initialDir, "config.yaml"), "concurrency: -1\n")
  fs.writeFileSync(path.join(initialDir, `${initialLabel}.pdf`), "source")
  updateBookConfig(initialLabel, root, config("dynamic"), globalConfig)
  const inputs = { contractVersion: 1, startPage: 1, endPage: 1, spreadMode: false, spreadPairs: [], vectorTextGrouping: false, keepCoveredRasters: false, removeWatermarks: false, fixedLayout: false }
  expect(withBookWriter(initialDir, () => inspectExtractionDestination(initialDir, extractionHash("source"), inputs))).toBe("initial")
  const evidence = fs.readdirSync(initialDir).find(name => name.startsWith(".config-recovery-"))!
  fs.appendFileSync(path.join(initialDir, evidence), "unknown content")
  expect(() => withBookWriter(initialDir, () => inspectExtractionDestination(initialDir, extractionHash("source"), inputs))).toThrow("EXTRACTION_LEGACY")
})
