import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it } from "vitest"
import { configHash, createBookStorage, openBookDb, SECTIONING_JOURNAL, type Storage } from "@adt/storage"
import type { LlmLogEntry } from "@adt/llm"
import { SCHEMA_VERSION } from "@adt/types"
import { diffExtractReports, extractReportCsv, formatExtractReport, formatExtractReportDiff, hasExtractFindings, reportExtract, reportExtracts, runExtractReport } from "../extract-report.js"

let root: string
const image = (imageId: string, pageId: string, hash: string, renderMethod: "vector" | "raster" = "vector") =>
  ({ imageId, pageId, buffer: Buffer.from(hash), format: "png" as const, hash, width: 200, height: 200, renderMethod })
const page = (pageId: string, pageNumber: number, text: string, images: ReturnType<typeof image>[] = []) =>
  ({ pageId, pageNumber, text, pageImage: { imageId: `${pageId}_page`, buffer: Buffer.from("page"), format: "png" as const, hash: `page-${pageId}`, width: 100, height: 100 }, images })
const text = (role: string, body: string) => ({ role, content: [{ type: "text" as const, text: body }] })
const imagePart = (hash: string) => ({ type: "image" as const, hash, byteLength: 10, width: 200, height: 200 })
function meaningfulness(pageId: string, timestamp: string, system: string, hashes: string[], verdicts: Array<[string, boolean]>, extra: Partial<LlmLogEntry> = {}): LlmLogEntry {
  return {
    requestId: `${pageId}-${timestamp}`, timestamp, taskType: "image-meaningfulness", pageId, promptName: "image_meaningfulness", modelId: "openai:gpt-5.4",
    cacheHit: false, success: true, errorCount: 0, attempt: 0, durationMs: 1500, usage: { inputTokens: 1000, outputTokens: 50 },
    messages: [text("system", system), { role: "user", content: [imagePart(`page-${pageId}`), ...hashes.map(imagePart)] },
      text("assistant", JSON.stringify({ images: verdicts.map(([image_id, is_meaningful]) => ({ image_id, reasoning: "fixture", is_meaningful })) }))],
    ...extra,
  }
}
function seed(label: string, build: (db: Storage) => void) {
  const db = createBookStorage(label, root)
  try { build(db) } finally { db.close() }
}
const TEXT = "A page with a real text layer behind it."
const CHUNK = "book_outline_chunk"
const SYNTHESIS = "book_outline_synthesis"
/** A book-outline call: like metadata and book-summary, it is logged without a page id. */
function outline(promptName: string, timestamp: string, system: string, hashes: string[], extra: Partial<LlmLogEntry> = {}): LlmLogEntry {
  return {
    requestId: `${promptName}-${timestamp}`, timestamp, taskType: "book-outline", promptName, modelId: "openai:gpt-5.4",
    cacheHit: false, success: true, errorCount: 0, attempt: 0, durationMs: 1000, usage: { inputTokens: 500, outputTokens: 100 },
    messages: [text("system", system), { role: "user", content: hashes.map(imagePart) }],
    ...extra,
  }
}
function sql(label: string, statement: string, params: Array<string | number>) {
  const db = openBookDb(path.join(root, label, `${label}.db`))
  try { db.run(statement, params) } finally { db.close() }
}
/** Records when a step's latest run started, as both runners do on `step-start`. */
const startStep = (label: string, step: string, startedAt: string, status = "done") =>
  sql(label, "INSERT INTO step_runs (step, status, started_at) VALUES (?, ?, ?) ON CONFLICT (step) DO UPDATE SET status = excluded.status, started_at = excluded.started_at", [step, status, startedAt])
/** Every file under a directory with a hash of its bytes. */
function snapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {}
  for (const entry of fs.readdirSync(dir, { recursive: true }) as string[]) {
    const file = path.join(dir, entry)
    if (fs.statSync(file).isFile()) files[entry] = createHash("sha256").update(fs.readFileSync(file)).digest("hex")
  }
  return files
}
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-extract-report-")) })
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

it("reports a text-rich book with no images or model calls as having no findings", () => {
  seed("clean", (db) => {
    db.putExtractedPage(page("pg001", 1, "A page with a real text layer behind it."))
    db.markStepCompleted("extract", "page 1/1")
  })
  const report = reportExtract(root, "clean")
  expect(report).toMatchObject({ schemaVersion: SCHEMA_VERSION, schemaStatus: "current", pages: { count: 1, withoutText: 0, textProfile: "text-rich" }, images: { extracted: 0, duplicates: 0 }, tasks: [], findings: [] })
  expect(report.settings?.defaultModel).toMatch(/^[a-z]+:/)
  expect(hasExtractFindings(report)).toBe(false)
  expect(formatExtractReport(report)).toContain(`clean: schema ${SCHEMA_VERSION} · 1 pages · text-rich · no findings`)
  expect(formatExtractReport(report)).toContain("step extract: done — page 1/1")
})

it("measures the text layer, duplicate images, pruning, verdicts and attributes cache misses across two runs", () => {
  seed("scanned", (db) => {
    db.putExtractedPage(page("pg001", 1, "", [image("pg001_im001", "pg001", "logo"), image("pg001_im002", "pg001", "figure-a", "raster")]))
    db.putExtractedPage(page("pg002", 2, "   ", [image("pg002_im001", "pg002", "logo"), image("pg002_im002", "pg002", "tiny")]))
    db.putNodeData("image-filtering", "pg001", { images: [{ imageId: "pg001_page", isPruned: true, reason: "full-page render" }, { imageId: "pg001_im001", isPruned: true, reason: "not meaningful: a logo" }, { imageId: "pg001_im002", isPruned: false }] })
    db.putNodeData("image-filtering", "pg002", { images: [{ imageId: "pg002_page", isPruned: true, reason: "full-page render" }, { imageId: "pg002_im001", isPruned: true, reason: "not meaningful: a logo" }, { imageId: "pg002_im002", isPruned: true, reason: "shortest side 20px < min_side 100px" }] })
    db.putNodeData("extraction-debug", "pg001", { pageId: "pg001", groupsBeforeMerge: 5, groupsAfterMerge: 2, textOnlyGroupsSkipped: 1, groups: [] })
    db.putExtractedPage(page("pg003", 3, ""))
    db.putNodeData("image-filtering", "pg003", "{\"images\": [truncated")
    // First run: both pages classified. Second run: pg001 hit the cache, pg002 missed because the prompt changed.
    db.appendLlmLog(meaningfulness("pg001", "2026-05-01T10:00:00.000Z", "old prompt", ["logo", "figure-a"], [["pg001_im001", false], ["pg001_im002", true]]))
    db.appendLlmLog(meaningfulness("pg002", "2026-05-01T10:00:01.000Z", "old prompt", ["logo"], [["pg002_im001", false]]))
    db.appendLlmLog(meaningfulness("pg001", "2026-06-01T10:00:00.000Z", "old prompt", ["logo", "figure-a"], [["pg001_im001", false], ["pg001_im002", true]], { cacheHit: true, durationMs: 5 }))
    db.appendLlmLog(meaningfulness("pg002", "2026-06-01T10:00:01.000Z", "new prompt", ["logo"], [["pg002_im001", false]], { durationMs: 2500 }))
    db.appendLlmLog(meaningfulness("pg002", "2026-06-01T10:00:02.000Z", "new prompt", ["logo"], [], { success: false, error: "boom", durationMs: 100, usage: undefined }))
    db.markStepCompleted("extract", "page 2/2")
    db.markStepCompleted("image-meaningfulness", "2/2")
  })
  startStep("scanned", "image-meaningfulness", "2026-06-01T09:59:59.000Z")
  const report = reportExtract(root, "scanned")
  expect(report.pages).toMatchObject({ count: 3, withoutText: 3, textProfile: "image-only", totalChars: 0 })
  expect(report.images).toMatchObject({ extracted: 4, distinctHashes: 3, duplicates: 1, samePageRepeats: 0, perPageMean: 1.3, perPageMax: 2, bySource: { "extract/vector": 3, "extract/raster": 1 }, debug: { groupsBeforeMerge: 5, groupsAfterMerge: 2, textOnlyGroupsSkipped: 1 } })
  expect(report.filtering).toMatchObject({ classified: 6, pruned: 5, byReason: { "full-page render": 2, "not meaningful": 2, min_side: 1 }, sentToLlm: 3, meaningful: 1, notMeaningful: 2, maxImagesPerCall: 2, unreadablePages: 1 })
  expect(report.verdicts).toEqual({ pg001_im001: false, pg001_im002: true, pg002_im001: false })
  expect(report.tasks).toHaveLength(1)
  expect(report.tasks[0]).toMatchObject({ task: "image-meaningfulness", model: "openai:gpt-5.4", calls: 5, cacheHits: 1, misses: { firstRun: 2, promptChanged: 2, unknown: 0, unattributed: 0 }, failures: 1, inputTokens: 4000, outputTokens: 200, maxDurationMs: 2500 })
  expect(report.tasks[0].estimatedCostUsd).toBeCloseTo((4000 * 2.5 + 200 * 15) / 1_000_000, 6)
  expect(report.pageRows.map((row) => [row.pageId, row.extractedImages, row.duplicateImages, row.pruned, row.sentToLlm, row.meaningful, row.notMeaningful])).toEqual([["pg001", 2, 0, 2, 2, 1, 1], ["pg002", 2, 1, 3, 1, 0, 1], ["pg003", 0, 0, 0, 0, 0, 0]])
  expect(report.findings).toEqual([
    "image-only source: 3/3 pages have no text layer, so metadata, book summary and book outline run without text",
    "1 of 4 extracted images are byte-identical copies of an image on another page",
    "image-meaningfulness completed but 1 call(s) failed in the log",
    "2 image-meaningfulness call(s) missed the cache because the prompt changed since the previous run",
    "1 page(s) have an image-filtering row that cannot be read; their pruning is not counted",
    "the meaningfulness model rejected 2 of 3 images it was sent",
  ])
  const formatted = formatExtractReport(report)
  expect(formatted).toContain("scanned: schema")
  expect(formatted).toContain("text layer: 0/3 pages with text")
  expect(formatted).toContain("images: 4 extracted (3 distinct, 1 copies of an image on another page, 0 repeats within a page)")
  expect(formatted).toContain("image-meaningfulness (openai:gpt-5.4): 5 calls, 1 cached (20%), misses: firstRun 2, promptChanged 2; 1 failed")
  expect(formatted).toContain("! image-only source")
  expect(extractReportCsv([report], "pages").split("\n")[1]).toBe("scanned,pg001,1,0,2,0,0,2,2,1,1,1000,5")
  expect(extractReportCsv([report], "tasks").split("\n")[1]).toMatch(/^scanned,image-meaningfulness,openai:gpt-5\.4,5,1,2,2,0,0,0,0,0,1,0,4000,200,/)
})

it("diffs two reports of the same PDF: changed metrics and flipped verdicts", () => {
  for (const [label, verdict, tokens] of [["before", true, 1000], ["after", false, 700]] as const) {
    seed(label, (db) => {
      db.putExtractedPage(page("pg001", 1, "Enough text to count as a text layer here.", [image("pg001_im001", "pg001", "figure")]))
      // Each book also has a verdict for an image the other lacks: that is not a flip.
      db.appendLlmLog(meaningfulness("pg001", "2026-05-01T10:00:00.000Z", "prompt", ["figure"], [["pg001_im001", verdict], [`pg001_only_${label}`, true]], { usage: { inputTokens: tokens, outputTokens: 10 } }))
    })
  }
  const diff = diffExtractReports(reportExtract(root, "before"), reportExtract(root, "after"))
  expect(diff.verdictFlips).toEqual([{ imageId: "pg001_im001", a: true, b: false }])
  expect(diff.deltas).toContainEqual({ metric: "tasks.image-meaningfulness[openai:gpt-5.4].inputTokens", a: 1000, b: 700, delta: -300 })
  expect(diff.deltas.map((delta) => delta.metric)).toContain("filtering.meaningful")
  expect(formatExtractReportDiff(diff)).toContain("before → after:")
  expect(formatExtractReportDiff(diff)).toContain("verdict pg001_im001: meaningful → not meaningful")
})

it("reports a missing database as an error and lists every book under the directory", () => {
  seed("one", (db) => db.putExtractedPage(page("pg001", 1, "Some text layer content on the page.")))
  fs.mkdirSync(path.join(root, "two"))
  fs.mkdirSync(path.join(root, "one", "one.db.lock"))
  const locked = reportExtract(root, "one")
  expect(locked.error).toBe("database mutex one.db.lock has unverified ownership; retain it and check for active processes before recovery")
  expect(formatExtractReport(locked)).toBe("one: schema unknown · ERROR database mutex one.db.lock has unverified ownership; retain it and check for active processes before recovery")
  fs.rmdirSync(path.join(root, "one", "one.db.lock"))
  expect(reportExtract(root, "two")).toMatchObject({ error: "no database file", pages: { count: 0 } })
  expect(hasExtractFindings(reportExtract(root, "two"))).toBe(true)
  expect(reportExtracts(root).map((report) => report.label)).toEqual(["one"])
  expect(formatExtractReport(reportExtract(root, "two"))).toBe("two: schema unknown · ERROR no database file")
})

it("counts a repeat within a page apart from a copy of an image on another page", () => {
  seed("repeats", (db) => {
    db.putExtractedPage(page("pg001", 1, TEXT, [image("pg001_im001", "pg001", "tile"), image("pg001_im002", "pg001", "tile"), image("pg001_im003", "pg001", "logo")]))
    db.putExtractedPage(page("pg002", 2, TEXT, [image("pg002_im001", "pg002", "logo"), image("pg002_im002", "pg002", "logo"), image("pg002_im003", "pg002", "tile")]))
  })
  const report = reportExtract(root, "repeats")
  // 6 extracted = 2 distinct + 3 copies of an image on an earlier page + 1 repeat within pg001.
  expect(report.images).toMatchObject({ extracted: 6, distinctHashes: 2, duplicates: 3, samePageRepeats: 1 })
  expect(report.pageRows.map((row) => [row.pageId, row.duplicateImages, row.samePageRepeats])).toEqual([["pg001", 0, 1], ["pg002", 3, 0]])
  expect(report.findings).toEqual(["3 of 6 extracted images are byte-identical copies of an image on another page"])
  expect(formatExtractReport(report)).toContain("images: 6 extracted (2 distinct, 3 copies of an image on another page, 1 repeats within a page)")
  expect(extractReportCsv([report], "pages").split("\n").slice(0, 2)).toEqual([
    "label,pageId,pageNumber,textChars,extractedImages,duplicateImages,samePageRepeats,pruned,sentToLlm,meaningful,notMeaningful,meaningfulnessInputTokens,meaningfulnessMs",
    "repeats,pg001,1,32,3,0,1,0,0,0,0,0,0",
  ])
})

it("leaves an unfinished Sectioning change untouched and still reads the book's settings", () => {
  seed("midchange", (db) => {
    db.putExtractedPage(page("pg001", 1, TEXT))
    db.markStepCompleted("page-sectioning")
  })
  const bookDir = path.join(root, "midchange")
  const config = "default_model: openai:gpt-6.1-sol\n"
  fs.writeFileSync(path.join(bookDir, "config.yaml"), config)
  // What a Sectioning mode change leaves when it stops after publishing config.yaml:
  // loading the config through the recovering reader would finish the change.
  fs.writeFileSync(path.join(bookDir, SECTIONING_JOURNAL), JSON.stringify({ version: 1, oldHash: configHash(null), newHash: configHash(config), newMode: "page", affectedSteps: ["page-sectioning"], previousStepRuns: [] }))
  const before = snapshot(bookDir)
  const report = reportExtract(root, "midchange")
  expect(snapshot(bookDir)).toEqual(before)
  expect(report.settings?.defaultModel).toBe("openai:gpt-6.1-sol")
  expect(report.unfinishedSectioningChange).toBe(true)
  expect(formatExtractReport(report)).toContain("  note: an unfinished Sectioning change is waiting (.sectioning-transition.json); open the book in Studio to finish it. This report left it as it is.")
  expect(hasExtractFindings(report)).toBe(false)
})

it("attributes every call of a chunked outline's first run to the first run", () => {
  seed("outline", (db) => {
    db.putExtractedPage(page("pg001", 1, TEXT))
    for (let chunk = 0; chunk < 8; chunk++) db.appendLlmLog(outline(CHUNK, `2026-05-01T10:00:0${chunk}.000Z`, "chunk prompt", [`sheet-${chunk}`]))
    db.appendLlmLog(outline(SYNTHESIS, "2026-05-01T10:00:09.000Z", "synthesis prompt", []))
  })
  // Without a recorded start, only the first call of each prompt is certain to be a first run.
  expect(reportExtract(root, "outline").tasks[0].misses).toMatchObject({ firstRun: 2, unattributed: 7 })
  startStep("outline", "book-outline", "2026-05-01T09:59:59.000Z")
  const report = reportExtract(root, "outline")
  expect(report.tasks[0]).toMatchObject({ task: "book-outline", calls: 9, cacheHits: 0, misses: { firstRun: 9, promptChanged: 0, imagesChanged: 0, modelChanged: 0, retry: 0, unknown: 0, unattributed: 0 } })
  expect(report.findings).toEqual([])
  expect(hasExtractFindings(report)).toBe(false)
})

it("compares a missed call with the matching call from before the step's latest start", () => {
  seed("rerun", (db) => {
    db.putExtractedPage(page("pg001", 1, TEXT, [image("pg001_im001", "pg001", "figure")]))
    // Run 1. Its second chunk follows a call of the same prompt, and nothing records where that run began.
    db.appendLlmLog(outline(CHUNK, "2026-05-01T10:00:00.000Z", "chunk prompt", ["sheet-a"]))
    db.appendLlmLog(outline(CHUNK, "2026-05-01T10:00:01.000Z", "chunk prompt", ["sheet-b"]))
    db.appendLlmLog(outline(SYNTHESIS, "2026-05-01T10:00:02.000Z", "synthesis v1", []))
    db.appendLlmLog(meaningfulness("pg001", "2026-05-01T10:00:03.000Z", "prompt", ["figure"], [["pg001_im001", true]]))
    // Run 2.
    db.appendLlmLog(outline(CHUNK, "2026-06-01T10:00:00.000Z", "chunk prompt", ["sheet-a"])) // same model, prompt and images as run 1's sheet-a, which is not run 1's last chunk
    db.appendLlmLog(outline(CHUNK, "2026-06-01T10:00:01.000Z", "chunk prompt", ["sheet-b"], { cacheHit: true }))
    db.appendLlmLog(outline(CHUNK, "2026-06-01T10:00:02.000Z", "chunk prompt", ["sheet-c"])) // no earlier call had this sheet
    db.appendLlmLog(outline(SYNTHESIS, "2026-06-01T10:00:03.000Z", "synthesis v2", [], { success: false, error: "timeout" }))
    db.appendLlmLog(outline(SYNTHESIS, "2026-06-01T10:00:04.000Z", "synthesis v2", [], { attempt: 1 }))
    db.appendLlmLog(meaningfulness("pg001", "2026-06-01T10:00:05.000Z", "prompt", ["figure"], [["pg001_im001", true]], { modelId: "openai:gpt-6.1-sol" }))
  })
  startStep("rerun", "book-outline", "2026-06-01T09:59:59.000Z", "running")
  startStep("rerun", "image-meaningfulness", "2026-06-01T09:59:59.000Z")
  const report = reportExtract(root, "rerun")
  expect(report.tasks.map((task) => [task.task, task.model, task.calls, task.cacheHits, task.misses])).toEqual([
    ["book-outline", "openai:gpt-5.4", 8, 1, { firstRun: 2, promptChanged: 1, imagesChanged: 1, modelChanged: 0, retry: 1, unknown: 1, unattributed: 1 }],
    ["image-meaningfulness", "openai:gpt-5.4", 1, 0, { firstRun: 1, promptChanged: 0, imagesChanged: 0, modelChanged: 0, retry: 0, unknown: 0, unattributed: 0 }],
    ["image-meaningfulness", "openai:gpt-6.1-sol", 1, 0, { firstRun: 0, promptChanged: 0, imagesChanged: 0, modelChanged: 1, retry: 0, unknown: 0, unattributed: 0 }],
  ])
  // The failed synthesis call is not reported as a failure of a completed step: book-outline is still running.
  expect(report.findings).toEqual([
    "1 book-outline call(s) missed the cache because the prompt changed since the previous run",
    "1 image-meaningfulness call(s) missed the cache because the model changed since the previous run",
  ])
  expect(formatExtractReport(report)).toContain("book-outline (openai:gpt-5.4): 8 calls, 1 cached (13%), misses: firstRun 2, promptChanged 1, imagesChanged 1, retry 1, unknown 1, unattributed 1; 1 failed")
})

it("counts only what extraction produced as extracted images, not crops or uploads", () => {
  seed("derived", (db) => db.putExtractedPage(page("pg001", 1, TEXT, [image("pg001_im001", "pg001", "figure")])))
  for (const [imageId, source] of [["pg001_im001_crop_v1", "crop"], ["pg001_upload1", "upload"]]) {
    sql("derived", "INSERT INTO images (image_id, page_id, path, hash, width, height, source) VALUES (?, 'pg001', ?, 'figure', 200, 200, ?)", [imageId, `images/${imageId}.png`, source])
  }
  expect(reportExtract(root, "derived").images).toMatchObject({ extracted: 1, distinctHashes: 1, duplicates: 0, samePageRepeats: 0, perPageMax: 1, bySource: { "extract/vector": 1, crop: 1, upload: 1 } })
})

it.each([[1, "text-rich"], [2, "text-rich"], [3, "weak"], [7, "weak"], [8, "image-only"]] as const)("profiles a book with %i of 10 pages without a text layer as %s", (empty, profile) => {
  seed("profile", (db) => { for (let n = 1; n <= 10; n++) db.putExtractedPage(page(`pg${String(n).padStart(3, "0")}`, n, n <= empty ? "only 19 characters..." : TEXT)) })
  const report = reportExtract(root, "profile")
  expect(report.pages).toMatchObject({ count: 10, withoutText: empty, textProfile: profile })
  expect(report.findings).toEqual(profile === "text-rich" ? [] : [`${profile} source: ${empty}/10 pages have no text layer, so metadata, book summary and book outline run without text`])
})

it("counts a cancelled call as a call, not a failure", () => {
  seed("cancelled", (db) => {
    db.putExtractedPage(page("pg001", 1, TEXT))
    db.appendLlmLog(outline(CHUNK, "2026-05-01T10:00:00.000Z", "chunk prompt", [], { success: false, cancelled: true, validationErrors: ["Cancelled: aborted"] }))
  })
  expect(reportExtract(root, "cancelled").tasks[0]).toMatchObject({ calls: 1, failures: 0 })
})

it("ignores skipped log rows, keeps a failure of an unfinished step out of the findings, and reports a long book-summary input", () => {
  seed("long", (db) => {
    db.putExtractedPage(page("pg001", 1, "x".repeat(30_000)))
    db.putExtractedPage(page("pg002", 2, "y ".repeat(30_001)))
    db.appendLlmLog(outline(CHUNK, "2026-05-01T10:00:00.000Z", "chunk prompt", [], { skippedReason: "nothing to outline" }))
    db.appendLlmLog(outline(CHUNK, "2026-05-01T10:00:01.000Z", "chunk prompt", [], { success: false, error: "boom", modelId: 'local:odd "model", v1' }))
    db.recordStepError("book-outline", "boom")
  })
  const report = reportExtract(root, "long")
  expect(report.tasks).toHaveLength(1)
  expect(report.tasks[0]).toMatchObject({ calls: 1, failures: 1, misses: { firstRun: 1 }, estimatedCostUsd: null })
  expect(report.findings).toEqual(["book-summary input is about 60001 characters in one call (this report's threshold is 60000; the pipeline sets no limit)"])
  expect(extractReportCsv([report], "tasks").split("\n")[1]).toMatch(/^long,book-outline,"local:odd ""model"", v1",1,0,1,/)
})

it.each([["older", SCHEMA_VERSION - 1], ["newer", SCHEMA_VERSION + 1]] as const)("stops at the schema line of a book with an %s schema, reports it as a finding and leaves the book as it is", (status, version) => {
  seed("other", (db) => db.putExtractedPage(page("pg001", 1, "", [image("pg001_im001", "pg001", "figure")])))
  sql("other", "UPDATE schema_version SET version = ?", [version])
  const before = snapshot(path.join(root, "other"))
  const report = reportExtract(root, "other")
  expect(snapshot(path.join(root, "other"))).toEqual(before)
  expect(report).toMatchObject({ schemaVersion: version, schemaStatus: status, settings: null, pages: { count: 0 }, images: { extracted: 0 }, findings: [] })
  expect(report.error).toBeUndefined()
  expect(hasExtractFindings(report)).toBe(true)
  expect(formatExtractReport(report)).toBe(`other: schema ${version} (${status} than this version's ${SCHEMA_VERSION}; skipped)`)
  expect(runExtractReport([root], () => {})).toBe(1)
})

it("runs as a command: exit code 0 without findings, 1 with findings, 2 when a book cannot be read", () => {
  const run = (...args: string[]) => {
    let out = ""
    const code = runExtractReport([root, ...args], (text) => { out += text })
    return { code, out }
  }
  expect(run()).toEqual({ code: 0, out: `No books found under ${root}\n` })
  seed("clean", (db) => db.putExtractedPage(page("pg001", 1, TEXT)))
  expect(run()).toMatchObject({ code: 0, out: expect.stringMatching(/^clean: schema \d+ · 1 pages · text-rich · no findings\n/) })
  seed("scanned", (db) => db.putExtractedPage(page("pg001", 1, "")))
  expect(run("--label", "clean").code).toBe(0)
  expect(run("--label", "scanned")).toMatchObject({ code: 1, out: expect.stringContaining("! image-only source: 1/1 pages") })
  expect(run().code).toBe(1)
  // A book that cannot be read outranks findings.
  expect(run("--label", "scanned", "--compare", "missing")).toMatchObject({ code: 2, out: expect.stringContaining("missing: schema unknown · ERROR no database file") })
  expect(run("--label", "clean", "--compare", "scanned").out).toContain("clean → scanned: ")
  expect(run("--csv", "pages").out.split("\n")).toEqual([expect.stringMatching(/^label,pageId,/), "clean,pg001,1,32,0,0,0,0,0,0,0,0,0", "scanned,pg001,1,0,0,0,0,0,0,0,0,0,0", ""])
  expect(run("--csv", "tasks").out).toMatch(/^label,task,model,calls,cacheHits,miss_firstRun,.*miss_unattributed,failures,/)
  expect((JSON.parse(run("--json").out) as Array<{ label: string }>).map((report) => report.label)).toEqual(["clean", "scanned"])
  const compared = JSON.parse(run("--json", "--label", "clean", "--compare", "scanned").out) as { reports: unknown[]; diff: { labels: string[] } }
  expect(compared.reports).toHaveLength(2)
  expect(compared.diff.labels).toEqual(["clean", "scanned"])
  expect(() => run("--csv", "books")).toThrow('--csv expects "pages" or "tasks", got books')
  expect(() => run("--csv")).toThrow("--csv needs a value")
  expect(() => run("--label", "--json")).toThrow("--label needs a value")
  expect(() => run("--compare", "scanned")).toThrow("--compare needs --label for the baseline book")
  expect(() => run("--pages")).toThrow("Unknown extract-report option: --pages")
})
