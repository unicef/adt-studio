import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { configHash, createBookStorage, openBookDb, SECTIONING_JOURNAL, type Storage } from "@adt/storage"
import type { LlmLogEntry } from "@adt/llm"
import { SCHEMA_VERSION, SourceAssessment, type SourcePageSignals } from "@adt/types"
import { assessSource, pageInputsFromStorage, SOURCE_RULES_VERSION, sourceProblemCounts, withEvidenceHashes } from "../source-assessment.js"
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

describe("the source section (SPEC-0021 PR 6)", () => {
  const SIGNALS: SourcePageSignals = {
    inkFraction: 0.2, unmappedGlyphs: 0, totalGlyphs: 0, invisibleGlyphs: 0, replacementChars: 0,
    imageDecodeFailed: 0, figureRenderFailed: 0, orientationNotApplied: 0, rotate: 0,
    cropBoxDiffers: false, trimBoxDiffers: false, occludedRasters: [], rasters: [], annotations: 0, truncated: [],
    textWatermarkSignatures: 0,
  }
  const PDF = {
    producer: "Adobe InDesign", creator: "InDesign", format: "PDF 1.7", encryption: null, totalPagesInPdf: 3, bytes: 1_000,
    producerFamily: "indesign" as const,
    permissions: { copy: true, accessibility: true, print: true },
    structure: { layers: 0, layersOffByDefault: 0, xfa: false, needsRendering: false, portfolio: false, embeddedFiles: 0, tagged: false, repaired: false, layerNames: [] },
  }
  /** A portfolio: a critical finding about the document, with no PR 0 finding beside it. */
  const PORTFOLIO = { structure: { ...PDF.structure, portfolio: true } }
  const SETTINGS = {
    figureExtractionMode: "all" as const, removeWatermarks: false, spreadMode: false, spreadPairs: [] as number[],
    startPage: null, endPage: null, editingLanguage: null, segmentationEnabled: false,
  }
  /** Appends a version assessing the stored pages; `signals` per page id, `null` for none. */
  function assess(db: Storage, options: { signals?: (pageId: string) => SourcePageSignals | null; trigger?: SourceAssessment["trigger"]; pdf?: Partial<SourceAssessment["source"]>; settings?: Partial<typeof SETTINGS> } = {}): SourceAssessment {
    // An Extract run stores each page's placement record as a node of its own; without it a page has no size.
    for (const stored of db.getPages()) {
      if (!db.getLatestNodeData("positioned-text", stored.pageId)) {
        db.putNodeData("positioned-text", stored.pageId, { drawItems: [], pageWidth: 600, pageHeight: 800, renderWidth: 1200, renderHeight: 1600 })
      }
    }
    const signals = new Map(db.getPages().flatMap((stored) => {
      const value = options.signals ? options.signals(stored.pageId) : SIGNALS
      return value ? [[stored.pageId, value] as const] : []
    }))
    const assessment = SourceAssessment.parse(assessSource({
      generatedAt: "2026-12-11T10:00:00.000Z", trigger: options.trigger ?? "extract", assessedExtraction: null,
      pdf: { ...PDF, ...options.pdf }, settings: { ...SETTINGS, ...options.settings }, spreadSuggestions: [],
      pages: withEvidenceHashes(db, pageInputsFromStorage(db, signals, { removeWatermarks: false })),
    }))
    db.putNodeData("source-assessment", "book", assessment)
    return assessment
  }
  const run = (...args: string[]) => {
    let out = ""
    const code = runExtractReport([root, ...args], (text) => { out += text })
    return { code, out }
  }
  const ASSESS = (label: string) => `pnpm pipeline assess-source ${root} --label ${label}`

  it("AC-17: extract-report prints persisted findings and sets the exit code", () => {
    let assessment!: SourceAssessment
    seed("warned", (db) => {
      db.putExtractedPage(page("pg001", 1, TEXT))
      db.putExtractedPage(page("pg002", 2, ""))
      db.putExtractedPage(page("pg003", 3, ""))
      assessment = assess(db)
    })
    const { counts } = assessment.summary
    expect(counts.warning + counts.critical).toBeGreaterThan(0)
    expect(assessment.summary.coverage).toBe("complete")

    const report = reportExtract(root, "warned")
    expect(report.source).toEqual({ version: 1, freshness: "current", assessment })
    // A version whose stored profile says otherwise wins over the pages' count: the report reads it.
    seed("warned", (db) => db.putNodeData("source-assessment", "book", { ...assessment, summary: { ...assessment.summary, textProfile: "image-only" } }))
    expect(reportExtract(root, "warned").pages.textProfile).toBe("image-only")
    seed("warned", (db) => db.putNodeData("source-assessment", "book", assessment))
    expect(reportExtract(root, "warned").source.version).toBe(3)
    // The text profile is the node's, not a second computation.
    expect(report.pages.textProfile).toBe(assessment.summary.textProfile)
    const text = formatExtractReport(report)
    // Problems, as Studio counts them: one per kind, severity and recommendation, however many pages it is on.
    const problems = sourceProblemCounts(assessment.findings)
    expect(text).toContain(`  source: version 1 (extract, 2026-12-11T10:00:00.000Z) · readiness ${assessment.summary.readiness} · problems: ${problems.critical} critical, ${problems.warning} warning, ${problems.info} info · ${assessment.summary.pagesWithFindings} of 3 pages with findings`)
    for (const finding of assessment.findings.filter((candidate) => candidate.severity !== "info")) {
      expect(text).toMatch(new RegExp(`\\n  ! source ${finding.severity} ${finding.kind}[ :]`))
    }
    expect(text).not.toContain("Not fully assessed")
    // Every printed kind has its English title.
    expect(text).toContain("Pages without a text layer")
    expect(hasExtractFindings(report)).toBe(true)

    const json = JSON.parse(run("--json", "--label", "warned").out) as Array<{ source: { version: number; freshness: string; assessment: SourceAssessment } }>
    expect(json[0].source).toEqual({ version: 3, freshness: "current", assessment })
    expect(json[0].source.assessment.summary.coverage).toBe("complete")
  })

  it("AC-17: exit 1 comes from warnings and criticals alone, and a book without the node falls back to the recomputed profile", () => {
    // A clean, text-rich book with signals: no PR 0 finding and no warning.
    seed("clean", (db) => {
      db.putExtractedPage(page("pg001", 1, TEXT))
      const assessment = assess(db)
      expect(assessment.summary.counts.warning + assessment.summary.counts.critical).toBe(0)
    })
    expect(run("--label", "clean").code).toBe(0)

    // The same book with a critical finding and nothing else to report: exit 1.
    seed("portfolio", (db) => {
      db.putExtractedPage(page("pg001", 1, TEXT))
      const assessment = assess(db, { pdf: PORTFOLIO })
      expect(assessment.summary.counts.warning + assessment.summary.counts.critical).toBeGreaterThan(0)
    })
    const portfolio = reportExtract(root, "portfolio")
    expect(portfolio.findings).toEqual([])
    expect(hasExtractFindings(portfolio)).toBe(true)
    expect(run("--label", "portfolio")).toMatchObject({ code: 1, out: expect.stringContaining("! source ") })

    // No node: the PR 0 report as it was, and a line that says so.
    seed("legacy", (db) => db.putExtractedPage(page("pg001", 1, "")))
    const legacy = reportExtract(root, "legacy")
    expect(legacy.source).toEqual({ version: null, freshness: null, assessment: null })
    expect(legacy.pages.textProfile).toBe("image-only")
    expect(formatExtractReport(legacy)).toContain(`  source: not assessed; the text profile is computed from the pages. Run \`${ASSESS("legacy")}\` to assess it.`)
    expect(run("--label", "legacy").code).toBe(1) // PR 0's own image-only finding
  })

  it("prints the most severe first, marks an info with \"-\", and does not count an info for the exit code", () => {
    const restricted = { permissions: { copy: false, accessibility: true, print: true } }
    seed("info", (db) => {
      db.putExtractedPage(page("pg001", 1, TEXT))
      const assessment = assess(db, { pdf: restricted })
      expect(assessment.summary.counts).toMatchObject({ warning: 0, critical: 0 })
      expect(assessment.summary.counts.info).toBeGreaterThan(0)
    })
    const info = run("--label", "info")
    expect(info.code).toBe(0)
    expect(info.out).toContain("\n  - source info pdf-encrypted: Restricted PDF")
    expect(info.out).not.toContain("! source")

    // pdf-encrypted comes before pdf-container in the rules; the critical is printed first.
    seed("both", (db) => { db.putExtractedPage(page("pg001", 1, TEXT)); assess(db, { pdf: { ...restricted, ...PORTFOLIO } }) })
    const both = run("--label", "both").out
    expect(both.indexOf("  ! source critical pdf-container")).toBeGreaterThan(-1)
    expect(both.indexOf("  ! source critical pdf-container")).toBeLessThan(both.indexOf("  - source info pdf-encrypted"))
  })

  it("AC-32: partial coverage with zero findings is amber everywhere and exits 0", () => {
    seed("partial", (db) => {
      db.putExtractedPage(page("pg001", 1, TEXT))
      db.putExtractedPage(page("pg002", 2, TEXT))
      // Reassessed without signals and without the document reads.
      const assessment = assess(db, { signals: () => null, trigger: "reassess", pdf: { permissions: null, structure: null } })
      expect(assessment.summary.counts.warning + assessment.summary.counts.critical).toBe(0)
      expect(assessment.summary).toMatchObject({ coverage: "partial", incompletePages: 2 })
    })
    const { code, out } = run("--label", "partial")
    expect(code).toBe(0)
    // Kinds that miss the same input on the same pages share one clause.
    expect(out).toMatch(/\n {2}source: Not fully assessed on 2 page\(s\): no signals on 2 page\(s\) \(pg001, pg002\) for [a-z-]+(, [a-z-]+)*; no document reads for pdf-encrypted, optional-content, pdf-container\n/)
    expect(out).toMatch(/no signals on 2 page\(s\) \(pg001, pg002\) for [^;\n]*\bink-without-text\b/)
    const json = JSON.parse(run("--json", "--label", "partial").out) as Array<{ source: { assessment: SourceAssessment } }>
    expect(json[0].source.assessment.summary.coverage).toBe("partial")

    // The same book with signals and the document reads: complete, no line, exit 0.
    seed("partial", (db) => { assess(db) })
    const complete = run("--label", "partial")
    expect(complete.code).toBe(0)
    expect(complete.out).not.toContain("Not fully assessed")
    expect((JSON.parse(run("--json", "--label", "partial").out) as Array<{ source: { assessment: SourceAssessment } }>)[0].source.assessment.summary.coverage).toBe("complete")
  })

  it("AC-29: geometry passes stay within budget and report truncation", () => {
    seed("budget", (db) => {
      db.putExtractedPage(page("pg001", 1, TEXT))
      db.putExtractedPage(page("pg002", 2, TEXT))
      assess(db, { signals: (pageId) => (pageId === "pg002" ? { ...SIGNALS, truncated: ["raster-occluded"] } : SIGNALS) })
    })
    const { code, out } = run("--label", "budget")
    expect(code).toBe(0)
    expect(out).toContain("  source: Not fully assessed on 1 page(s): work budget on 1 page(s) (pg002) for raster-occluded\n")
  })

  it("AC-43: an assessment of pages the book no longer has is never shown as current", () => {
    let v1!: SourceAssessment
    seed("changed", (db) => {
      db.putExtractedPage(page("pg001", 1, TEXT))
      db.putExtractedPage(page("pg002", 2, ""))
      v1 = assess(db, { pdf: PORTFOLIO })
    })
    expect(v1.summary.counts.critical + v1.summary.counts.warning).toBeGreaterThan(0)
    // The spreads route's splice, cut short: pages that v1 did not assess.
    seed("changed", (db) => { for (const n of [3, 4, 5]) db.putExtractedPage(page(`pg00${n}`, n, "")) })

    const report = reportExtract(root, "changed")
    expect(report.source).toEqual({ version: 1, freshness: "pages-changed", assessment: v1 })
    // Falls back to the recomputed profile and takes no exit code from v1.
    expect(v1.summary.textProfile).toBe("weak")
    expect(report.pages.textProfile).toBe("image-only")
    expect(hasExtractFindings(report)).toBe(true) // PR 0's own "image-only source" finding
    const text = formatExtractReport(report)
    expect(text).toContain(`  source: The pages changed after this assessment (version 1, 2026-12-11T10:00:00.000Z); run \`${ASSESS("changed")}\``)
    expect(text).not.toContain("! source ")
    expect(text).not.toContain("readiness")
    const json = JSON.parse(run("--json", "--label", "changed").out) as Array<{ source: { freshness: string; version: number } }>
    expect(json[0].source).toMatchObject({ freshness: "pages-changed", version: 1 })

    // Without PR 0's finding, the stale version's critical does not set the code.
    seed("changed-clean", (db) => {
      db.putExtractedPage(page("pg001", 1, TEXT))
      assess(db, { pdf: PORTFOLIO })
    })
    expect(run("--label", "changed-clean").code).toBe(1)
    sql("changed-clean", "UPDATE pages SET text = ? WHERE page_id = ?", [`${TEXT} Edited.`, "pg001"])
    expect(run("--label", "changed-clean")).toMatchObject({ code: 0, out: expect.stringContaining("The pages changed after this assessment") })
  })

  it("AC-28: every surface counts from the latest assessment after each trigger", () => {
    seed("versions", (db) => {
      db.putExtractedPage(page("pg001", 1, TEXT))
      assess(db, { pdf: PORTFOLIO })
      assess(db, { trigger: "reassess" })
    })
    const report = reportExtract(root, "versions")
    expect(report.source).toMatchObject({ version: 2, freshness: "current", assessment: { trigger: "reassess", summary: { counts: { critical: 0, warning: 0 } } } })
    expect(run("--label", "versions").code).toBe(0)
  })

  it("names a version written with older rules, and reports a node that is not an assessment", () => {
    seed("older", (db) => {
      db.putExtractedPage(page("pg001", 1, TEXT))
      const assessment = assess(db)
      db.putNodeData("source-assessment", "book", { ...assessment, rulesVersion: SOURCE_RULES_VERSION - 1 })
    })
    expect(formatExtractReport(reportExtract(root, "older"))).toContain(` · assessed with older rules (${SOURCE_RULES_VERSION - 1}; now ${SOURCE_RULES_VERSION}); run \`${ASSESS("older")}\``)

    seed("invalid", (db) => {
      db.putExtractedPage(page("pg001", 1, TEXT))
      db.putNodeData("source-assessment", "book", { not: "an assessment" })
    })
    const invalid = reportExtract(root, "invalid")
    expect(invalid.source).toEqual({ version: 1, freshness: null, assessment: null })
    expect(invalid.findings).toContain("the stored source assessment (version 1) is not one this version can read")
    expect(formatExtractReport(invalid)).not.toContain("source: not assessed")
    expect(run("--label", "invalid").code).toBe(1)
  })

  it("--compare takes no count from a book whose assessment is missing or out of date", () => {
    seed("current", (db) => { db.putExtractedPage(page("pg001", 1, TEXT)); assess(db, { pdf: PORTFOLIO }) })
    seed("none", (db) => db.putExtractedPage(page("pg001", 1, TEXT)))
    seed("stale", (db) => { db.putExtractedPage(page("pg001", 1, TEXT)); assess(db) })
    sql("stale", "UPDATE pages SET text = ? WHERE page_id = ?", [`${TEXT} Edited.`, "pg001"])
    for (const other of ["none", "stale"]) {
      for (const [a, b] of [["current", other], [other, "current"]]) {
        const diff = diffExtractReports(reportExtract(root, a), reportExtract(root, b))
        expect(diff.deltas.filter((delta) => delta.metric.startsWith("source."))).toEqual([])
        expect(diff.settingChanges).toEqual([])
      }
    }
  })

  it("suggests assess-source only for a book it would assess", () => {
    seed("imported", (db) => db.putExtractedPage(page("pg001", 1, TEXT)))
    fs.writeFileSync(path.join(root, "imported", ".adt-import-current.json"), "{}")
    const imported = formatExtractReport(reportExtract(root, "imported"))
    expect(imported).toContain("  source: not assessed: this book was imported from an ADT, so it has no source assessment")
    expect(imported).not.toContain("assess-source")

    seed("no-pages", () => {})
    const empty = formatExtractReport(reportExtract(root, "no-pages"))
    expect(empty).toContain("  source: not assessed: the book has no pages")
    expect(empty).not.toContain("assess-source")
  })

  it("quotes a books directory the shell would split", () => {
    const spaced = path.join(root, "my books")
    fs.mkdirSync(spaced)
    const storage = createBookStorage("legacy", spaced)
    try { storage.putExtractedPage(page("pg001", 1, TEXT)) } finally { storage.close() }
    expect(formatExtractReport(reportExtract(spaced, "legacy"))).toContain(`Run \`pnpm pipeline assess-source '${spaced}' --label legacy\` to assess it.`)
  })

  it("keeps the rest of the report when the source assessment cannot be compared", () => {
    seed("broken", (db) => {
      db.putExtractedPage(page("pg001", 1, ""))
      assess(db)
    })
    // A column only the page fingerprint reads.
    sql("broken", "ALTER TABLE images DROP COLUMN bounds_x", [])
    const report = reportExtract(root, "broken")
    expect(report.error).toBeUndefined()
    expect(report.findings).toEqual(expect.arrayContaining([
      expect.stringMatching(/^image-only source: /),
      expect.stringMatching(/^the source assessment could not be compared with the pages: /),
    ]))
    expect(report.source).toEqual({ version: 1, freshness: null, assessment: null })
    expect(run("--label", "broken").code).toBe(1)
  })

  it("--compare diffs the counts and the settings of the two assessments", () => {
    seed("a", (db) => { db.putExtractedPage(page("pg001", 1, TEXT)); assess(db) })
    seed("b", (db) => { db.putExtractedPage(page("pg001", 1, TEXT)); assess(db, { pdf: PORTFOLIO, settings: { removeWatermarks: true } }) })
    const diff = diffExtractReports(reportExtract(root, "a"), reportExtract(root, "b"))
    expect(diff.deltas).toContainEqual(expect.objectContaining({ metric: "source.counts.critical" }))
    expect(diff.settingChanges).toEqual([{ setting: "removeWatermarks", a: false, b: true }])
    expect(formatExtractReportDiff(diff)).toContain("  source setting removeWatermarks: false → true")
    expect(formatExtractReportDiff(diff)).toMatch(/^a → b: \d+ metric\(s\) changed, 1 setting\(s\) changed, 0 verdict flip\(s\)/)
  })

  it("reads the node without writing to the book", () => {
    seed("readonly", (db) => { db.putExtractedPage(page("pg001", 1, TEXT)); assess(db) })
    const before = snapshot(path.join(root, "readonly"))
    run("--label", "readonly")
    run("--json", "--label", "readonly")
    expect(snapshot(path.join(root, "readonly"))).toEqual(before)
  })
})
