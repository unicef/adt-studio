import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { randomUUID } from "node:crypto"
import { damageNodePayload } from "../../../../packages/storage/src/__tests__/helpers/physical-damage.js"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { openBookDb, openBookDbReadOnly, readCurrentNodeRow, createBookStorage, writeSectioningLifecycle, readSectioningLifecycle, type Storage } from "@adt/storage"
import { createAcceptedCacheSession } from "@adt/llm"
import { prepareSectioningRun, collectSpentContentIds, collectSpentSectionIds, observeStoryboardProtection } from "@adt/pipeline"
import { readAcceptedLLMCache } from "../../../../packages/pipeline/src/storyboard-generation-state.js"
import { projectStoryboardWork } from "../../../../packages/pipeline/src/storyboard-preservation.js"
import { storyboardInputSources } from "./storyboard-input-sources.js"
import { importProject } from "./import-service.js"
import { exportProject } from "./export-service.js"
import { previewMerge, mergePart, importPart, isPartArchive, gapsOf, contiguousRanges } from "./part-service.js"

let tmpDir: string
let configPath: string

const PDF_BYTES = Buffer.from("%PDF-1.7\nfake but byte-stable content\n")

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-part-service-"))
  // Minimal base config satisfying AppConfig; book overrides merge on top.
  configPath = path.join(tmpDir, "base-config.yaml")
  fs.writeFileSync(
    configPath,
    "structure_types:\n  paragraph: Paragraph\nrole_types:\n  heading: Heading\n",
  )
})

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

async function streamToBuffer(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c)))
}

/** Create a book directory with a PDF, config overrides and an empty DB. */
function makeBook(label: string, overrides = "concurrency: 4\n"): void {
  const bookDir = path.join(tmpDir, label)
  fs.mkdirSync(path.join(bookDir, "images"), { recursive: true })
  fs.writeFileSync(path.join(bookDir, `${label}.pdf`), PDF_BYTES)
  fs.writeFileSync(path.join(bookDir, "config.yaml"), overrides)
  openBookDb(path.join(bookDir, `${label}.db`)).close()
}

/** Add a page with a page-sectioning result, via the storage layer. */
function addProcessedPage(label: string, pageNumber: number): void {
  const pageId = `pg${String(pageNumber).padStart(3, "0")}`
  const storage = createBookStorage(label, tmpDir)
  try {
    storage.putExtractedPage({
      pageId,
      pageNumber,
      text: `Page ${pageNumber}`,
      pageImage: {
        imageId: `${pageId}_page`,
        buffer: Buffer.from(`png-${pageNumber}`),
        format: "png",
        hash: `h${pageNumber}`,
        width: 100,
        height: 100,
      },
      images: [],
    })
    storage.putNodeData("page-sectioning", pageId, {
      reasoning: "ok",
      sections: [{ sectionId: `${pageId}_sec001`, sectionType: "content", nodes: [], pageNumber }],
    })
    storage.markStepCompleted("page-sectioning")
  } finally {
    storage.close()
  }
}

/** Mark the per-page-stage steps a contributor would have run as done. */
function markPartStepsDone(label: string): void {
  const storage = createBookStorage(label, tmpDir)
  try {
    for (const step of ["extract", "metadata", "book-summary", "book-outline", "page-sectioning", "web-rendering"]) {
      storage.markStepCompleted(step)
    }
  } finally {
    storage.close()
  }
}

function writePartManifest(label: string, startPage: number, endPage: number): void {
  fs.writeFileSync(
    path.join(tmpDir, label, "part.json"),
    JSON.stringify({
      adtPart: 1,
      sourceLabel: "raven",
      title: null,
      range: { startPage, endPage },
      pageCount: 10,
      fingerprint: {},
      identityHash: "advisory",
      semanticsHash: "advisory",
      createdAt: "2026-06-22T00:00:00.000Z",
      partLabelSuggestion: label,
    }),
  )
}

/** Seed the book-level metadata node a contributor's extract would produce. */
function addBookMetadata(label: string, title: string): void {
  const storage = createBookStorage(label, tmpDir)
  try {
    storage.putNodeData("metadata", "book", {
      title,
      authors: ["Edgar Allan Poe"],
      publisher: "Raven Press",
      language_code: "en",
      cover_page_number: 1,
      reasoning: "test",
    })
  } finally {
    storage.close()
  }
}

/** Build a "completed part" project zip for pages [start..end]. */
async function buildCompletedPart(
  label: string,
  start: number,
  end: number,
  overrides = "concurrency: 4\n",
  metadataTitle?: string,
  prepare?: (label: string) => void,
): Promise<Buffer> {
  makeBook(label, `${overrides}start_page: ${start}\nend_page: ${end}\n`)
  for (let n = start; n <= end; n++) addProcessedPage(label, n)
  if (metadataTitle !== undefined) addBookMetadata(label, metadataTitle)
  prepare?.(label)
  markPartStepsDone(label)
  writePartManifest(label, start, end)
  // a content-addressed cache entry to verify it is carried over
  fs.mkdirSync(path.join(tmpDir, label, ".cache"), { recursive: true })
  fs.writeFileSync(path.join(tmpDir, label, ".cache", "deadbeef.json"), '{"cached":true}')
  const result = await exportProject(label, tmpDir)
  return streamToBuffer(result.stream)
}

function targetDb(label: string) {
  return openBookDb(path.join(tmpDir, label, `${label}.db`))
}

describe("previewMerge", () => {
  it("classifies added pages and matches identity for the same PDF + config", async () => {
    makeBook("raven")
    addProcessedPage("raven", 1)
    addProcessedPage("raven", 2)

    const zip = await buildCompletedPart("raven-p003-004", 3, 4)
    const preview = previewMerge("raven", tmpDir, zip, configPath)

    expect(preview.identityMatch).toBe(true)
    expect(preview.blocked).toBe(false)
    expect(preview.addedPageNumbers).toEqual([3, 4])
    expect(preview.replacedPageNumbers).toEqual([])
    expect(preview.coverage.find((c) => c.node === "page-sectioning")?.pages).toBe(2)
  })

  it("blocks when the PDF differs (identity mismatch)", async () => {
    makeBook("raven")
    addProcessedPage("raven", 1)

    const zip = await buildCompletedPart("raven-p002-002", 2, 2)
    // Corrupt the target's PDF so identity no longer matches.
    fs.writeFileSync(path.join(tmpDir, "raven", "raven.pdf"), Buffer.from("%PDF different"))

    const preview = previewMerge("raven", tmpDir, zip, configPath)
    expect(preview.identityMatch).toBe(false)
    expect(preview.blocked).toBe(true)
    expect(preview.blockReason).toMatch(/different PDF/i)
  })

  it("warns when per-page prompts differ (semantics mismatch)", async () => {
    makeBook("raven", "concurrency: 4\nvisual_review_prompt: review_a\n")
    addProcessedPage("raven", 1)

    const zip = await buildCompletedPart(
      "raven-p002-002",
      2,
      2,
      "concurrency: 4\nvisual_review_prompt: review_b\n",
    )
    const preview = previewMerge("raven", tmpDir, zip, configPath)
    expect(preview.identityMatch).toBe(true)
    expect(preview.semanticsMatch).toBe(false)
    expect(preview.warnings.length).toBeGreaterThan(0)
  })
})

describe("mergePart", () => {
  it("refuses contradictory incoming proof before touching target versions or assets", async () => {
    makeBook("raven"); addProcessedPage("raven", 1)
    makeBook("raven-part"); addProcessedPage("raven-part", 3); writePartManifest("raven-part", 3, 3)
    damageNodePayload(path.join(tmpDir, "raven-part", "raven-part.db"), "page-sectioning", "pg003", 1)
    const snapshot = () => {
      const dir = path.join(tmpDir, "raven")
      return fs.readdirSync(dir, { recursive: true }).filter(file => fs.statSync(path.join(dir, String(file))).isFile()).map(file => [file, fs.readFileSync(path.join(dir, String(file))).toString("hex")])
    }
    const before = snapshot()
    const zip = await streamToBuffer((await exportProject("raven-part", tmpDir)).stream)
    expect(() => mergePart("raven", tmpDir, zip, {}, configPath)).toThrow("HISTORY_REPAIR_REQUIRED")
    expect(snapshot()).toEqual(before)
  })
  it("imports retired identities without selecting historical content", async () => {
    makeBook("raven")
    makeBook("raven-part"); addProcessedPage("raven-part", 3); writePartManifest("raven-part", 3, 3)
    const source = createBookStorage("raven-part", tmpDir)
    source.putNodeData("page-sectioning", "pg003", { source: "manual", sections: [{ sectionId: "pg003_sec078", nodes: [{ nodeId: "retired_answer" }] }] })
    source.putNodeData("page-sectioning", "pg003", { source: "manual", sections: [{ sectionId: "pg003_sec002", nodes: [] }] })
    source.putNodeData("quiz-generation", "book", { quizzes: [{ quizId: "q099", options: [{ optionId: "retired_option" }] }] })
    source.putNodeData("page-sectioning", "pg004", { sections: [{ sectionId: "pg004_sec088", nodes: [{ nodeId: "retired_page_answer" }] }] })
    source.deletePage("pg004")
    source.close()
    const zip = await streamToBuffer((await exportProject("raven-part", tmpDir)).stream)
    expect(mergePart("raven", tmpDir, zip, {}, configPath).addedPages).toBe(1)
    const target = createBookStorage("raven", tmpDir)
    try {
      expect(collectSpentSectionIds(target, "pg003")).toContain("pg003_sec078")
      expect(collectSpentContentIds(target).has("retired_answer")).toBe(true)
      expect(collectSpentContentIds(target).has("retired_option")).toBe(true)
      expect(collectSpentContentIds(target).has("retired_page_answer")).toBe(true)
      expect(collectSpentSectionIds(target, "pg004")).toContain("pg004_sec088")
      expect(target.getLatestNodeData("page-sectioning", "pg004")).toBeNull()
      expect(target.getLatestNodeData("quiz-generation", "book")).toBeNull()
      expect(target.getLatestNodeData("page-sectioning", "pg003")?.data).toEqual({ source: "manual", sections: [{ sectionId: "pg003_sec002", nodes: [] }] })
    } finally { target.close() }
  })

  it("keeps a part-local tree renderable without lifecycle initialization", async () => {
    makeBook("raven")
    addProcessedPage("raven", 1)
    writeSectioningLifecycle(path.join(tmpDir, "raven"), "dynamic", true)
    const zip = await buildCompletedPart("raven-p003-004", 3, 4)
    mergePart("raven", tmpDir, zip, {}, configPath)
    expect(() => prepareSectioningRun("raven", tmpDir, "storyboard", "storyboard", configPath)).not.toThrow()
    expect(readSectioningLifecycle(path.join(tmpDir, "raven"))?.sectioningReady).toBe(false)
  })
  it("copies per-page data, carries cache, and marks book-level steps stale", async () => {
    makeBook("raven")
    addProcessedPage("raven", 1)
    addProcessedPage("raven", 2)
    // A book-level step that should be cleared by the merge.
    {
      const db = targetDb("raven")
      db.run("INSERT INTO step_runs (step, status) VALUES ('glossary', 'done')")
      db.close()
    }

    const zip = await buildCompletedPart("raven-p003-004", 3, 4)
    const result = mergePart("raven", tmpDir, zip, {}, configPath)

    expect(result.addedPages).toBe(2)
    expect(result.replacedPages).toBe(0)
    expect(result.staleSteps).toEqual(expect.arrayContaining(["sectioning", "storyboard"]))

    const db = targetDb("raven")
    try {
      const pages = db.all("SELECT page_id FROM pages ORDER BY page_number") as Array<{ page_id: string }>
      expect(pages.map((p) => p.page_id)).toEqual(["pg001", "pg002", "pg003", "pg004"])

      const v = db.all(
        "SELECT version FROM node_data WHERE node = 'page-sectioning' AND item_id = 'pg003'",
      ) as Array<{ version: number }>
      expect(v).toEqual([{ version: 1 }])

      // Downstream/book-level stages are cleared (flagged for re-run).
      const glossary = db.all("SELECT status FROM step_runs WHERE step = 'glossary'")
      expect(glossary).toEqual([])

      // The part-local tree is retained for inspection/version history, but its
      // completion is cleared because it was derived from a non-authoritative
      // part-local outline.
      const sectioning = db.all(
        "SELECT status FROM step_runs WHERE step = 'page-sectioning'",
      ) as Array<{ status: string }>
      expect(sectioning).toEqual([])

      const rendering = db.all(
        "SELECT status FROM step_runs WHERE step = 'web-rendering'",
      ) as Array<{ status: string }>
      expect(rendering).toEqual([])

      // Book-summary lives in the Extract stage and must
      // NOT be cleared (else the whole Extract stage reads as "not run").
      const bookSummary = db.all(
        "SELECT status FROM step_runs WHERE step = 'book-summary'",
      ) as Array<{ status: string }>
      expect(bookSummary).toEqual([{ status: "done" }])

      // A part-local outline is not authoritative for the assembled book.
      const bookOutline = db.all(
        "SELECT status FROM step_runs WHERE step = 'book-outline'",
      ) as Array<{ status: string }>
      expect(bookOutline).toEqual([])
    } finally {
      db.close()
    }

    // Carried cache + page image files.
    expect(fs.existsSync(path.join(tmpDir, "raven", ".cache", "deadbeef.json"))).toBe(true)
    expect(fs.existsSync(path.join(tmpDir, "raven", "images", "pg003_page.png"))).toBe(true)
  })

  it("populates book metadata from the page-1 part when the target lacks it", async () => {
    makeBook("raven") // split-coordinator book: never extracted, no metadata
    {
      const db = targetDb("raven")
      const meta = db.all("SELECT 1 FROM node_data WHERE node = 'metadata' AND item_id = 'book'")
      expect(meta).toEqual([]) // precondition: no metadata yet
      db.close()
    }

    const zip = await buildCompletedPart("raven-p001-004", 1, 4, "concurrency: 4\n", "The Raven")
    const result = mergePart("raven", tmpDir, zip, {}, configPath)

    expect(result.metadataMerged).toBe(true)
    const db = targetDb("raven")
    try {
      const rows = db.all(
        "SELECT data FROM node_data WHERE node = 'metadata' AND item_id = 'book' ORDER BY version DESC LIMIT 1",
      ) as Array<{ data: string }>
      expect(rows).toHaveLength(1)
      const meta = JSON.parse(rows[0].data)
      expect(meta.title).toBe("The Raven")
      expect(meta.authors).toEqual(["Edgar Allan Poe"])
      expect(meta.publisher).toBe("Raven Press")
    } finally {
      db.close()
    }
  })

  it("does NOT take metadata from a mid-book part (only the page-1 part is authoritative)", async () => {
    makeBook("raven")
    // A part covering pages 3–4 carries metadata derived from its own first
    // pages — not the real book metadata, so the merge must ignore it.
    const zip = await buildCompletedPart("raven-p003-004", 3, 4, "concurrency: 4\n", "Wrong Title")
    const result = mergePart("raven", tmpDir, zip, {}, configPath)

    expect(result.metadataMerged).toBe(false)
    const db = targetDb("raven")
    try {
      const meta = db.all("SELECT 1 FROM node_data WHERE node = 'metadata' AND item_id = 'book'")
      expect(meta).toEqual([])
    } finally {
      db.close()
    }
  })

  it("does not clobber existing target metadata when re-merging the page-1 part", async () => {
    makeBook("raven")
    addBookMetadata("raven", "Coordinator Edited Title") // pretend a prior merge/edit set it

    const zip = await buildCompletedPart("raven-p001-004", 1, 4, "concurrency: 4\n", "Part Title")
    const result = mergePart("raven", tmpDir, zip, {}, configPath)

    expect(result.metadataMerged).toBe(false)
    const db = targetDb("raven")
    try {
      const rows = db.all(
        "SELECT data FROM node_data WHERE node = 'metadata' AND item_id = 'book' ORDER BY version DESC LIMIT 1",
      ) as Array<{ data: string }>
      expect(JSON.parse(rows[0].data).title).toBe("Coordinator Edited Title")
    } finally {
      db.close()
    }
  })

  it("creates a new version on re-submission (overlap → replaced)", async () => {
    makeBook("raven")
    const zip1 = await buildCompletedPart("raven-p001-001", 1, 1)
    mergePart("raven", tmpDir, zip1, {}, configPath)

    // Re-submit the same window.
    const zip2 = await buildCompletedPart("raven-p001-001b", 1, 1)
    const preview = previewMerge("raven", tmpDir, zip2, configPath)
    expect(preview.replacedPageNumbers).toEqual([1])

    const result = mergePart("raven", tmpDir, zip2, {}, configPath)
    expect(result.replacedPages).toBe(1)

    const db = targetDb("raven")
    try {
      const versions = db.all(
        "SELECT version FROM node_data WHERE node = 'page-sectioning' AND item_id = 'pg001' ORDER BY version",
      ) as Array<{ version: number }>
      expect(versions.map((v) => v.version)).toEqual([1, 2])
    } finally {
      db.close()
    }

    const storage = createBookStorage("raven", tmpDir)
    try {
      expect(storage.getLatestNodeData("page-sectioning", "pg001")?.version).toBe(2)
      expect(storage.getCurrentNodeVersion("page-sectioning", "pg001")).toBe(2)
    } finally {
      storage.close()
    }
  })

  it("merges the contributor's restored version rather than MAX(version)", async () => {
    makeBook("raven")
    const zip = await buildCompletedPart(
      "raven-p001-001",
      1,
      1,
      "concurrency: 4\n",
      undefined,
      (partLabel) => {
        const storage = createBookStorage(partLabel, tmpDir)
        try {
          storage.putNodeData("page-sectioning", "pg001", {
            reasoning: "superseded",
            sections: [],
          })
          expect(storage.setCurrentNodeVersion("page-sectioning", "pg001", 1)).toBe(true)
        } finally {
          storage.close()
        }
      },
    )

    mergePart("raven", tmpDir, zip, {}, configPath)

    const storage = createBookStorage("raven", tmpDir)
    try {
      const row = storage.getLatestNodeData("page-sectioning", "pg001")
      expect(row?.version).toBe(1)
      expect((row?.data as { reasoning: string }).reasoning).toBe("ok")
    } finally {
      storage.close()
    }
  })

  it("hard-fails the merge when identity does not match", async () => {
    makeBook("raven")
    const zip = await buildCompletedPart("raven-p002-002", 2, 2)
    fs.writeFileSync(path.join(tmpDir, "raven", "raven.pdf"), Buffer.from("%PDF different"))

    expect(() => mergePart("raven", tmpDir, zip, {}, configPath)).toThrow(/different PDF/i)
  })

  it("requires acknowledgement on semantics mismatch", async () => {
    makeBook("raven", "concurrency: 4\nvisual_review_prompt: review_a\n")
    const zip = await buildCompletedPart(
      "raven-p002-002",
      2,
      2,
      "concurrency: 4\nvisual_review_prompt: review_b\n",
    )

    expect(() => mergePart("raven", tmpDir, zip, {}, configPath)).toThrow()
    // With acknowledgement it proceeds.
    const result = mergePart("raven", tmpDir, zip, { acknowledgeSemanticsMismatch: true }, configPath)
    expect(result.semanticsOverridden).toBe(true)
    expect(result.addedPages).toBe(1)
  })
})

describe("mergePart step warnings (SPEC-0021 §Step warnings, AC-27 and AC-36)", () => {
  const unchanged = { kind: "pages-unchanged", pages: [{ pageId: "pg003", error: "HTTP 500" }] } as const
  const skipped = { kind: "pages-skipped", count: 1 } as const
  const cropping = (label: string) => {
    const storage = createBookStorage(label, tmpDir)
    try {
      return storage.getStepRuns().find((row) => row.step === "image-cropping")
    } finally {
      storage.close()
    }
  }
  const completeCropping = (label: string, warnings: Array<typeof unchanged | typeof skipped>) => {
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.markStepCompleted("image-cropping", "note", [...warnings])
    } finally {
      storage.close()
    }
  }

  it("a part this app completed stays recorded in the assembled book", async () => {
    makeBook("raven")
    addProcessedPage("raven", 1)
    const zip = await buildCompletedPart("raven-p003-004", 3, 4, undefined, undefined, (label) => completeCropping(label, [unchanged]))
    mergePart("raven", tmpDir, zip, {}, configPath)

    expect(cropping("raven")).toMatchObject({ status: "done", warnings: [unchanged], warningSource: "recorded" })
  })

  it("parts that disagree are combined under a fresh stamp", async () => {
    makeBook("raven")
    addProcessedPage("raven", 1)
    completeCropping("raven", [skipped])
    const zip = await buildCompletedPart("raven-p003-004", 3, 4, undefined, undefined, (label) => completeCropping(label, [unchanged]))
    mergePart("raven", tmpDir, zip, {}, configPath)

    expect(cropping("raven")).toMatchObject({ status: "done", warnings: [skipped, unchanged], warningSource: "recorded" })
  })

  // Part B of AC-36: this app completes the step, then an older app completes it
  // again with develop's statements (before SPEC-0021), as v0.11.0 runs them.
  const olderPart = (message?: string) => (label: string) => {
    completeCropping(label, [skipped])
    const db = openBookDb(path.join(tmpDir, label, `${label}.db`))
    try {
      if (message !== undefined) {
        db.run(
          `INSERT INTO step_runs (step, status, completed_at, message) VALUES (?, 'done', ?, ?)
           ON CONFLICT (step) DO UPDATE SET status='done', completed_at=excluded.completed_at, message=excluded.message`,
          ["image-cropping", "2026-11-20T00:00:00.000Z", message],
        )
      } else {
        db.run(
          `INSERT INTO step_runs (step, status, completed_at) VALUES (?, 'done', ?)
           ON CONFLICT (step) DO UPDATE SET status='done', completed_at=excluded.completed_at`,
          ["image-cropping", "2026-11-20T00:00:00.000Z"],
        )
      }
    } finally {
      db.close()
    }
  }
  const stored = (label: string) => {
    const db = openBookDb(path.join(tmpDir, label, `${label}.db`))
    try {
      const [row] = db.all("SELECT completed_at, message, warnings FROM step_runs WHERE step = 'image-cropping'") as Array<{
        completed_at: string; message: string | null; warnings: string
      }>
      return { ...row, envelope: JSON.parse(row.warnings) as { completedAt: string; items: unknown[]; legacyParts?: number } }
    } finally {
      db.close()
    }
  }

  it("AC-36 (i): a legacy part's skip is combined with a recorded part's warnings, and the step reads as mixed", async () => {
    makeBook("raven")
    addProcessedPage("raven", 1)
    completeCropping("raven", [unchanged])
    const zip = await buildCompletedPart("raven-p003-004", 3, 4, undefined, undefined, olderPart("Completed — 2 page(s) skipped"))
    mergePart("raven", tmpDir, zip, {}, configPath)

    // The older part's stale envelope ([skipped], count 1) is not revived: only its message is adapted.
    expect(cropping("raven")).toMatchObject({
      status: "done", warnings: [unchanged, { kind: "pages-skipped", count: 2 }], warningSource: "mixed", legacyParts: 1,
    })
    const row = stored("raven")
    expect(row.envelope).toMatchObject({ completedAt: row.completed_at, legacyParts: 1 })
    expect(row.message).toBe(
      "Completed with 1 page(s) kept their extracted images unchanged after a failure: pg003 (HTTP 500); 2 page(s) skipped.",
    )
  })

  it("AC-36 (ii): a legacy part with any other message keeps the recorded warnings alone, and the step reads as mixed", async () => {
    for (const [book, message] of [["raven", "13 images"], ["raven2", undefined]] as const) {
      makeBook(book)
      addProcessedPage(book, 1)
      completeCropping(book, [unchanged])
      const zip = await buildCompletedPart(`${book}-p003-004`, 3, 4, undefined, undefined, olderPart(message))
      mergePart(book, tmpDir, zip, {}, configPath)

      expect(cropping(book)).toMatchObject({ status: "done", warnings: [unchanged], warningSource: "mixed" })
      expect(stored(book).envelope).toMatchObject({ completedAt: stored(book).completed_at, items: [unchanged], legacyParts: 1 })
    }
  })

  it("a part that skipped the step leaves no stored warnings behind on the assembled book", async () => {
    makeBook("raven")
    addProcessedPage("raven", 1)
    completeCropping("raven", [unchanged])
    const zip = await buildCompletedPart("raven-p003-004", 3, 4, undefined, undefined, (label) => {
      const storage = createBookStorage(label, tmpDir)
      try {
        storage.markStepSkipped("image-cropping")
      } finally {
        storage.close()
      }
    })
    mergePart("raven", tmpDir, zip, {}, configPath)

    expect(cropping("raven")).toMatchObject({ status: "skipped", warnings: null, warningSource: null })
    // The column itself is emptied: a skipped row must not keep an envelope a later completion could meet.
    const db = targetDb("raven")
    try {
      expect(db.all("SELECT status, warnings FROM step_runs WHERE step = 'image-cropping'")).toEqual([{ status: "skipped", warnings: null }])
    } finally {
      db.close()
    }
  })

  it("AC-36: clean legacy and clean recorded parts read as mixed with no warnings", async () => {
    makeBook("raven")
    addProcessedPage("raven", 1)
    completeCropping("raven", [])
    const zip = await buildCompletedPart("raven-p003-004", 3, 4, undefined, undefined, olderPart())
    mergePart("raven", tmpDir, zip, {}, configPath)

    expect(cropping("raven")).toMatchObject({ status: "done", message: null, warnings: null, warningSource: "mixed" })
    expect(stored("raven").envelope).toEqual({ completedAt: stored("raven").completed_at, items: [], legacyParts: 1 })
  })
})

describe("importPart", () => {
  it("creates a book from a lightweight part archive and remembers it is a part", async () => {
    // Build a lightweight part archive by hand (pdf + config + manifest, no db).
    const enc = new TextEncoder()
    const { zipSync } = await import("fflate")
    const manifest = {
      adtPart: 1 as const,
      sourceLabel: "raven",
      title: "Raven",
      range: { startPage: 3, endPage: 4 },
      pageCount: 10,
      fingerprint: {},
      identityHash: "x",
      semanticsHash: "y",
      createdAt: "2026-06-22T00:00:00.000Z",
      partLabelSuggestion: "raven-p003-004",
    }
    const zip = Buffer.from(
      zipSync({
        "part.json": enc.encode(JSON.stringify(manifest)),
        "raven.pdf": new Uint8Array(PDF_BYTES),
        "config.yaml": enc.encode("concurrency: 4\nstart_page: 3\nend_page: 4\n"),
      }),
    )

    expect(isPartArchive(zip)).toBe(true)
    const book = importPart(zip, tmpDir)
    expect(book.label).toBe("raven-p003-004")

    const bookDir = path.join(tmpDir, "raven-p003-004")
    expect(fs.existsSync(path.join(bookDir, "raven-p003-004.pdf"))).toBe(true)
    expect(fs.existsSync(path.join(bookDir, "part.json"))).toBe(true)
    const cfg = fs.readFileSync(path.join(bookDir, "config.yaml"), "utf-8")
    expect(cfg).toContain("start_page: 3")
  })
})

describe("split tracking range math", () => {
  it("gapsOf returns un-covered ranges, advancing past exported parts", () => {
    // Nothing exported yet → the whole book is the gap.
    expect(gapsOf([], 19)).toEqual([{ startPage: 1, endPage: 19 }])
    // 1–10 exported → next gap is 11–19.
    expect(gapsOf([{ startPage: 1, endPage: 10 }], 19)).toEqual([{ startPage: 11, endPage: 19 }])
    // Only the tail exported → the front 1–10 is the gap.
    expect(gapsOf([{ startPage: 11, endPage: 19 }], 19)).toEqual([{ startPage: 1, endPage: 10 }])
    // Fully covered (even with overlap) → no gaps.
    expect(gapsOf([{ startPage: 1, endPage: 12 }, { startPage: 10, endPage: 19 }], 19)).toEqual([])
  })

  it("contiguousRanges collapses present page numbers", () => {
    expect(contiguousRanges([1, 2, 3, 11, 12])).toEqual([
      { startPage: 1, endPage: 3 },
      { startPage: 11, endPage: 12 },
    ])
    expect(contiguousRanges([])).toEqual([])
    expect(contiguousRanges([5, 5, 4])).toEqual([{ startPage: 4, endPage: 5 }])
  })
})

/* Storyboard import boundary: SPEC-0001 accepted-cache proposal / AC-24b,
 * docs/DECISIONS.md ADR-024 "Copy, import, cleanup and compatibility", and
 * SPEC-0002 import protection. Real exported contributor part -> coordinator
 * mergePart, real SQLite rows/current pointers and raw `.cache` files. */
describe("mergePart Storyboard import boundary", () => {
  const CACHE = "accepted-llm-cache"
  const key = (c: string) => c.repeat(64)
  const accepted = (value: unknown, operationId = randomUUID()) => ({ version: 1, operationId, state: "accepted", value })
  const superseded = (operationId = randomUUID()) => ({ version: 1, operationId, state: "superseded" })
  const rendering = (pageId: string, extra: Record<string, unknown> = {}) => ({
    sections: [{ sectionId: `${pageId}_sec001`, sectionIndex: 0, sectionType: "content", reasoning: "r", html: `<p>${pageId}</p>` }],
    ...extra,
  })
  const withStorage = <T>(label: string, fn: (storage: Storage) => T): T => {
    const storage = createBookStorage(label, tmpDir)
    try { return fn(storage) } finally { storage.close() }
  }
  const withDb = <T>(label: string, fn: (db: ReturnType<typeof openBookDb>) => T): T => {
    const db = targetDb(label)
    try { return fn(db) } finally { db.close() }
  }
  /** Append a raw selected payload (SQL NULL, JSON null text or malformed bytes). */
  const putRaw = (label: string, node: string, itemId: string, data: string | null) => withDb(label, (db) => {
    const [{ mv }] = db.all("SELECT MAX(version) AS mv FROM node_data WHERE node = ? AND item_id = ?", [node, itemId]) as Array<{ mv: number | null }>
    const version = (mv ?? 0) + 1
    db.run("INSERT INTO node_data (node, item_id, version, data) VALUES (?, ?, ?, ?)", [node, itemId, version, data])
    db.run(`INSERT INTO node_current (node, item_id, version) VALUES (?, ?, ?)
            ON CONFLICT (node, item_id) DO UPDATE SET version = excluded.version`, [node, itemId, version])
  })
  const rawRows = (label: string, node: string, itemId: string) => withDb(label, (db) =>
    db.all("SELECT version, data FROM node_data WHERE node = ? AND item_id = ? ORDER BY version", [node, itemId]) as Array<{ version: number; data: string | null }>)
  const selectedVersion = (label: string, node: string, itemId: string) => withStorage(label, (s) => s.getSelectedNodeVersion(node, itemId))
  const readOverlay = (label: string, cacheKey: string) => withStorage(label, (s) => readAcceptedLLMCache(s, cacheKey))
  const writeRawCache = (label: string, cacheKey: string, value: unknown) => {
    fs.mkdirSync(path.join(tmpDir, label, ".cache"), { recursive: true })
    fs.writeFileSync(path.join(tmpDir, label, ".cache", `${cacheKey}.json`), JSON.stringify(value))
  }
  /** The real ordinary Storyboard request session over the coordinator book. */
  const sessionRead = (label: string, cacheKey: string) => withStorage(label, (storage) => {
    const session = createAcceptedCacheSession({ policy: "ordinary", cacheDir: path.join(tmpDir, label, ".cache"),
      accepted: { read: (k) => readAcceptedLLMCache(storage, k) } })
    try {
      const value = session.cache.read<unknown>(cacheKey)
      return { value, disposition: session.cache.disposition(cacheKey), governed: session.cache.requiresAcceptance(cacheKey) }
    } finally { session.discard() }
  })
  /** The real server classifier/work projection for the coordinator book. The
   * known-AI recipe predicate answers "current" or "regenerate" on request; it
   * must never be consulted for a protected imported page. */
  const protection = (label: string, recipeSays: boolean) => withStorage(label, (storage) => {
    const consulted: string[] = []
    const { snapshot } = observeStoryboardProtection(storage, label, tmpDir, configPath, storyboardInputSources(undefined, configPath, tmpDir, label))
    const plan = projectStoryboardWork(snapshot, (page) => { consulted.push(page.pageId); return recipeSays })
    const page = (pageId: string) => snapshot.pages.find((p) => p.pageId === pageId)!
    return { snapshot, plan, page, consulted, work: plan.work.map((w) => w.pageId), unknown: plan.unknown.map((p) => p.pageId), manual: plan.manual.map((p) => p.pageId) }
  })
  const exportZip = async (label: string) => streamToBuffer((await exportProject(label, tmpDir)).stream)

  const OPS = { target: randomUUID(), part: randomUUID() }
  const K = {
    acc: key("a"), mask: key("b"), ungoverned: key("c"), equal: key("d"), conflict: key("e"), malformedExisting: key("f"),
    sqlNullIn: key("1"), jsonNullIn: key("2"), malformedIn: key("3"), oldPointer: key("4"), existingMask: key("5"),
    sqlNullExisting: key("6"), jsonNullExisting: key("7"),
  }
  const INVALID = ["NOTHEX", "A".repeat(64), "a".repeat(63), `${"a".repeat(64)}x`]

  /** Coordinator target: pages 1-2 plus existing governed overlay and stale raw files. */
  function seedTarget(): void {
    makeBook("raven")
    addProcessedPage("raven", 1)
    addProcessedPage("raven", 2)
    withStorage("raven", (s) => {
      s.putNodeData(CACHE, K.equal, accepted({ answer: "same" }, OPS.target))
      s.putNodeData(CACHE, K.conflict, accepted({ answer: "target" }, OPS.target))
      s.putNodeData(CACHE, K.existingMask, superseded(OPS.target))
    })
    putRaw("raven", CACHE, K.malformedExisting, "{not json")
    putRaw("raven", CACHE, K.sqlNullExisting, null)
    putRaw("raven", CACHE, K.jsonNullExisting, "null")
    // Stale raw request files the overlay must keep masked or outrank.
    for (const k of [K.acc, K.mask, K.conflict, K.malformedExisting, K.existingMask, K.sqlNullIn, K.jsonNullIn, K.malformedIn, K.sqlNullExisting, K.jsonNullExisting]) {
      writeRawCache("raven", k, { stale: "target-raw" })
    }
  }

  /** Contributor part pages 3-5 with Storyboard output and governed overlay. */
  function preparePart(label: string): void {
    withStorage(label, (s) => {
      s.putNodeData("web-rendering", "pg003", rendering("pg003", { source: "ai" }))
      s.putNodeData("web-rendering", "pg003", rendering("pg003", {
        source: "ai", renderTreeVersion: 7,
        mergeState: { operationId: randomUUID(), pageIds: ["pg003"], scope: "section", sectionIds: ["pg003_sec001"] },
      }))
      s.putNodeData("web-rendering", "pg004", rendering("pg004", { source: "manual" }))
      s.putNodeData("web-rendering", "pg005", rendering("pg005", { source: "ai" }))
      s.putNodeData("web-rendering", "pg005", { ...rendering("pg005", { source: "ai" }), sections: [] })
      expect(s.setCurrentNodeVersion("web-rendering", "pg005", 1)).toBe(true)
      // A foreign recipe for the contributor's own selected version.
      s.putNodeData("storyboard-generation-evidence", JSON.stringify(["pg003", 2]), { foreign: "recipe" })
      s.putNodeData(CACHE, K.acc, accepted({ answer: "accepted" }, OPS.part))
      s.putNodeData(CACHE, K.mask, superseded(OPS.part))
      s.putNodeData(CACHE, K.equal, accepted({ answer: "same" }, OPS.part))
      s.putNodeData(CACHE, K.conflict, accepted({ answer: "part" }, OPS.part))
      s.putNodeData(CACHE, K.malformedExisting, accepted({ answer: "would-revive" }, OPS.part))
      s.putNodeData(CACHE, K.existingMask, accepted({ answer: "would-revive" }, OPS.part))
      s.putNodeData(CACHE, K.sqlNullExisting, accepted({ answer: "would-revive" }, OPS.part))
      s.putNodeData(CACHE, K.jsonNullExisting, accepted({ answer: "would-revive" }, OPS.part))
      s.putNodeData(CACHE, K.oldPointer, accepted({ answer: "selected-old" }, OPS.part))
      s.putNodeData(CACHE, K.oldPointer, accepted({ answer: "newer-unselected" }, OPS.part))
      expect(s.setCurrentNodeVersion(CACHE, K.oldPointer, 1)).toBe(true)
      for (const bad of INVALID) s.putNodeData(CACHE, bad, accepted({ answer: "invalid-key" }, OPS.part))
    })
    putRaw(label, CACHE, K.sqlNullIn, null)
    putRaw(label, CACHE, K.jsonNullIn, "null")
    putRaw(label, CACHE, K.malformedIn, "{not json")
    writeRawCache(label, K.ungoverned, { raw: "contributor" })
    writeRawCache(label, K.acc, { raw: "contributor-acc" })
  }

  it("transfers governed accepted-cache records by selected row with mask/equality/conflict semantics", async () => {
    seedTarget()
    const zip = await buildCompletedPart("raven-p003-005", 3, 5, undefined, undefined, preparePart)
    mergePart("raven", tmpDir, zip, {}, configPath)

    // Accepted incoming outranks a stale target raw file through reopen.
    expect(readOverlay("raven", K.acc)).toEqual(accepted({ answer: "accepted" }, OPS.part))
    expect(sessionRead("raven", K.acc)).toEqual({ value: { answer: "accepted" }, disposition: "overlay-hit", governed: true })
    // Raw files are copied only when missing: the target's stale file stays, masked.
    expect(JSON.parse(fs.readFileSync(path.join(tmpDir, "raven", ".cache", `${K.acc}.json`), "utf8"))).toEqual({ stale: "target-raw" })
    // A superseded incoming record masks the stale raw file and governs the key.
    expect(readOverlay("raven", K.mask)).toEqual(superseded(OPS.part))
    expect(sessionRead("raven", K.mask)).toEqual({ value: null, disposition: "overlay-miss", governed: true })
    // Ungoverned raw-only keys stay raw: copied, no overlay introduced.
    expect(rawRows("raven", CACHE, K.ungoverned)).toEqual([])
    expect(sessionRead("raven", K.ungoverned)).toEqual({ value: { raw: "contributor" }, disposition: "raw-hit", governed: false })
    // Equal accepted values with different operation IDs keep the existing record.
    expect(rawRows("raven", CACHE, K.equal)).toHaveLength(1)
    expect(readOverlay("raven", K.equal)).toEqual(accepted({ answer: "same" }, OPS.target))
    // Conflicting accepted values mask without a timestamp winner; history retained.
    const conflict = readOverlay("raven", K.conflict) as { state: string; operationId: string }
    expect(conflict).toMatchObject({ version: 1, state: "superseded" })
    expect([OPS.target, OPS.part]).not.toContain(conflict.operationId)
    expect(rawRows("raven", CACHE, K.conflict).map((r) => JSON.parse(r.data!))).toEqual([accepted({ answer: "target" }, OPS.target), conflict])
    expect(sessionRead("raven", K.conflict)).toMatchObject({ value: null, disposition: "overlay-miss" })
    // Existing superseded / malformed / SQL-null / JSON-null authority is never revived.
    expect(rawRows("raven", CACHE, K.existingMask)).toEqual([{ version: 1, data: JSON.stringify(superseded(OPS.target)) }])
    expect(rawRows("raven", CACHE, K.malformedExisting)).toEqual([{ version: 1, data: "{not json" }])
    expect(rawRows("raven", CACHE, K.sqlNullExisting)).toEqual([{ version: 1, data: null }])
    expect(rawRows("raven", CACHE, K.jsonNullExisting)).toEqual([{ version: 1, data: "null" }])
    for (const k of [K.existingMask, K.malformedExisting, K.sqlNullExisting, K.jsonNullExisting]) {
      expect(sessionRead("raven", k)).toEqual({ value: null, disposition: "overlay-miss", governed: true })
    }
    // Incoming explicit SQL null, JSON null and malformed selected rows mask.
    for (const k of [K.sqlNullIn, K.jsonNullIn, K.malformedIn]) {
      expect(readOverlay("raven", k)).toMatchObject({ version: 1, state: "superseded" })
      expect(sessionRead("raven", k)).toEqual({ value: null, disposition: "overlay-miss", governed: true })
    }
    // The contributor's selected old pointer is transferred, not MAX(version).
    expect(readOverlay("raven", K.oldPointer)).toEqual(accepted({ answer: "selected-old" }, OPS.part))
    // Invalid keys are never governed records in the coordinator.
    withDb("raven", (db) => {
      const ids = (db.all("SELECT DISTINCT item_id FROM node_data WHERE node = ?", [CACHE]) as Array<{ item_id: string }>).map((r) => r.item_id)
      for (const bad of INVALID) expect(ids).not.toContain(bad)
      expect(ids.every((id) => /^[a-f0-9]{64}$/.test(id))).toBe(true)
    })
  })

  it("repeat and equivalent merges retain semantic authority without overlay growth", async () => {
    seedTarget()
    const zip = await buildCompletedPart("raven-p003-005", 3, 5, undefined, undefined, preparePart)
    mergePart("raven", tmpDir, zip, {}, configPath)
    const count = () => withDb("raven", (db) => db.all("SELECT node, item_id, version, data FROM node_data WHERE node = ? ORDER BY item_id, version", [CACHE]))
    const current = () => withDb("raven", (db) => db.all("SELECT item_id, version FROM node_current WHERE node = ? ORDER BY item_id", [CACHE]))
    const first = count(), firstCurrent = current()
    mergePart("raven", tmpDir, zip, {}, configPath)
    expect(count()).toEqual(first)
    expect(current()).toEqual(firstCurrent)
    // A second contributor with equal accepted values but new operation IDs.
    const zip2 = await buildCompletedPart("raven-p003-005b", 3, 5, undefined, undefined, (label) => {
      withStorage(label, (s) => {
        s.putNodeData(CACHE, K.acc, accepted({ answer: "accepted" }))
        s.putNodeData(CACHE, K.equal, accepted({ answer: "same" }))
      })
    })
    mergePart("raven", tmpDir, zip2, {}, configPath)
    expect(count()).toEqual(first)
    expect(readOverlay("raven", K.acc)).toEqual(accepted({ answer: "accepted" }, OPS.part))
  })

  it("protects imported Storyboard projections; foreign recipe evidence is not local authority", async () => {
    seedTarget()
    const zip = await buildCompletedPart("raven-p003-008", 3, 8, undefined, undefined, (label) => {
      preparePart(label)
      putRaw(label, "web-rendering", "pg006", null)
      putRaw(label, "web-rendering", "pg007", "null")
    })
    mergePart("raven", tmpDir, zip, {}, configPath)

    const pg003 = rawRows("raven", "web-rendering", "pg003")
    expect(pg003).toHaveLength(1)
    // Content kept; imported marker; foreign ai/merge/tree authority removed.
    expect(JSON.parse(pg003[0].data!)).toEqual({ ...rendering("pg003"), imported: true })
    expect(JSON.parse(rawRows("raven", "web-rendering", "pg004")[0].data!)).toEqual({ ...rendering("pg004"), source: "manual", imported: true })
    // The contributor's intentionally selected old version is the projection.
    expect(JSON.parse(rawRows("raven", "web-rendering", "pg005")[0].data!)).toEqual({ ...rendering("pg005"), imported: true })
    // SQL NULL and JSON null selected rows keep their exact bytes (missing output).
    expect(rawRows("raven", "web-rendering", "pg006")).toEqual([{ version: 1, data: null }])
    expect(rawRows("raven", "web-rendering", "pg007")).toEqual([{ version: 1, data: "null" }])
    // Foreign per-page recipe evidence is not carried into the coordinator.
    expect(withDb("raven", (db) => db.all("SELECT item_id FROM node_data WHERE node = 'storyboard-generation-evidence'"))).toEqual([])
    // Even a recipe keyed to the imported version cannot certify it.
    withStorage("raven", (s) => s.putNodeData("storyboard-generation-evidence", JSON.stringify(["pg003", pg003[0].version]), { foreign: "recipe" }))

    for (const recipeSays of [false, true]) {
      const view = protection("raven", recipeSays)
      expect(view.page("pg003")).toMatchObject({ exists: true, classification: "unknown" })
      expect(view.page("pg004")).toMatchObject({ exists: true, classification: "manual" })
      expect(view.page("pg005")).toMatchObject({ exists: true, classification: "unknown" })
      expect(view.page("pg006")).toMatchObject({ exists: false })
      expect(view.page("pg007")).toMatchObject({ exists: false })
      expect(view.unknown).toEqual(expect.arrayContaining(["pg003", "pg005"]))
      expect(view.manual).toContain("pg004")
      expect(view.work).not.toEqual(expect.arrayContaining(["pg003"]))
      expect(view.work).not.toContain("pg004")
      expect(view.work).not.toContain("pg005")
      expect(view.work).toEqual(expect.arrayContaining(["pg006", "pg007"]))
      expect(view.consulted).not.toContain("pg003")
      expect(view.consulted).not.toContain("pg005")
    }
    // Exact-request cache evidence stays usable independently of output provenance.
    expect(sessionRead("raven", K.acc)).toMatchObject({ value: { answer: "accepted" }, disposition: "overlay-hit" })
  })

  it("refuses an unreadable incoming Storyboard row without touching the coordinator", async () => {
    seedTarget()
    const zip = await buildCompletedPart("raven-p003-003", 3, 3, undefined, undefined, (label) => {
      putRaw(label, "web-rendering", "pg003", "{not json")
    })
    const before = withDb("raven", (db) => db.all("SELECT node, item_id, version, data FROM node_data ORDER BY node, item_id, version"))
    // Unreadable incoming identity history is refused by existing storage safety
    // before any target write; it is never turned into valid AI or protected output.
    expect(() => mergePart("raven", tmpDir, zip, {}, configPath)).toThrow("HISTORY_REPAIR_REQUIRED")
    expect(withDb("raven", (db) => db.all("SELECT node, item_id, version, data FROM node_data ORDER BY node, item_id, version"))).toEqual(before)
  })

  /** Real ordinary session, probed like client.ts current -> legacy fallback. */
  const probe = (label: string, current: string, legacy: string[] = []) => withStorage(label, (storage) => {
    const session = createAcceptedCacheSession({ policy: "ordinary", cacheDir: path.join(tmpDir, label, ".cache"),
      accepted: { read: (k) => readAcceptedLLMCache(storage, k) } })
    try {
      let value = session.cache.read<unknown>(current)
      if (value === null && !session.cache.requiresAcceptance(current)) {
        for (const alias of legacy) { value = session.cache.read<unknown>(alias); if (value !== null) break }
      }
      return value
    } finally { session.discard() }
  })
  const LEGACY = key("0"), EXISTING_RAW = key("8"), EXISTING_MASK = key("9")
  /** Coordinator without overlay/raw for the incoming governed keys, plus an
   * existing raw file and an existing mask that must stay byte-exact. */
  async function tailFixture(extra?: (label: string) => void) {
    makeBook("raven")
    addProcessedPage("raven", 1)
    withStorage("raven", (s) => s.putNodeData(CACHE, EXISTING_MASK, superseded(OPS.target)))
    writeRawCache("raven", EXISTING_RAW, { stale: "target-raw" })
    writeRawCache("raven", EXISTING_MASK, { stale: "target-raw-masked" })
    const zip = await buildCompletedPart("raven-p003-003", 3, 3, undefined, undefined, (label) => {
      withStorage(label, (s) => {
        s.putNodeData(CACHE, K.acc, accepted({ answer: "accepted" }, OPS.part))
        s.putNodeData(CACHE, K.mask, superseded(OPS.part))
      })
      putRaw(label, CACHE, K.malformedIn, "{not json")
      // Contributor raw responses: an accepted one, unaccepted ones, a legacy alias.
      writeRawCache(label, K.acc, { answer: "accepted" })
      writeRawCache(label, K.mask, { raw: "contributor-unaccepted" })
      writeRawCache(label, K.malformedIn, { raw: "contributor-unaccepted" })
      writeRawCache(label, LEGACY, { raw: "contributor-legacy" })
      writeRawCache(label, EXISTING_RAW, { raw: "contributor-would-overwrite" })
      writeRawCache(label, K.ungoverned, { raw: "contributor" })
      extra?.(label)
    })
    const cacheDir = path.join(tmpDir, "raven", ".cache")
    const files = () => Object.fromEntries(fs.readdirSync(cacheDir).sort().map((f) => [f, fs.readFileSync(path.join(cacheDir, f)).toString("hex")]))
    const dump = () => withDb("raven", (db) => ({
      data: db.all("SELECT node, item_id, version, data FROM node_data ORDER BY node, item_id, version"),
      current: db.all("SELECT node, item_id, version FROM node_current ORDER BY node, item_id"),
      pages: db.all("SELECT page_id FROM pages ORDER BY page_id"),
      steps: db.all("SELECT step, status FROM step_runs ORDER BY step"),
    }))
    const ledger = () => fs.existsSync(path.join(tmpDir, "raven", "parts-ledger.json"))
      ? JSON.parse(fs.readFileSync(path.join(tmpDir, "raven", "parts-ledger.json"), "utf8")) as { merged: unknown[] } : { merged: [] }
    return { zip, cacheDir, files, dump, ledger }
  }
  const isCacheDest = (dest: unknown, cacheDir: string) => String(dest).startsWith(cacheDir + path.sep)
  const assertNoReuse = () => {
    expect(probe("raven", K.mask, [LEGACY])).toBeNull()
    expect(probe("raven", K.malformedIn, [LEGACY])).toBeNull()
    expect(probe("raven", EXISTING_RAW)).toEqual({ stale: "target-raw" })
    expect(probe("raven", EXISTING_MASK)).toBeNull()
  }

  it("durable order: governed overlay is committed before the first raw .cache copy", async () => {
    const { zip, cacheDir, files } = await tailFixture()
    const dbPath = path.join(tmpDir, "raven", "raven.db")
    let observed: unknown = "no cache copy"
    const copy = fs.copyFileSync
    const spy = vi.spyOn(fs, "copyFileSync").mockImplementation((src, dest, mode) => {
      if (observed === "no cache copy" && isCacheDest(dest, cacheDir)) {
        // A second, read-only connection sees only committed data.
        try {
          const db = openBookDbReadOnly(dbPath)
          try {
            observed = Object.fromEntries([K.acc, K.mask, K.malformedIn].map((k) =>
              [k, (() => { const row = readCurrentNodeRow(db, CACHE, k, { includeInvalidated: true }); return row ? JSON.parse(row.data) as { state: string } : undefined })()?.state]))
          } finally { db.close() }
        } catch (error) { observed = { error: String(error) } }
      }
      return copy(src, dest, mode)
    })
    try { mergePart("raven", tmpDir, zip, {}, configPath) } finally { spy.mockRestore() }
    expect(observed).toEqual({ [K.acc]: "accepted", [K.mask]: "superseded", [K.malformedIn]: "superseded" })
    // Successful raw copy unchanged: missing files copied, existing ones kept.
    expect(files()[`${K.ungoverned}.json`]).toBeDefined()
    expect(probe("raven", K.ungoverned)).toEqual({ raw: "contributor" })
    expect(probe("raven", K.acc)).toEqual({ answer: "accepted" })
    assertNoReuse()
  })

  it.each(["images", "audio", "videos"])("a pre-commit %s copy failure rolls back with zero raw .cache copies", async (lateDir) => {
    const { zip, cacheDir, files, dump, ledger } = await tailFixture((label) => {
      if (lateDir === "images") return // page images already exist in the part
      fs.mkdirSync(path.join(tmpDir, label, lateDir), { recursive: true })
      fs.writeFileSync(path.join(tmpDir, label, lateDir, "late.bin"), "late")
    })
    const beforeFiles = files(), beforeDb = dump(), beforeLedger = ledger()
    const cacheAttempts: string[] = []
    const copy = fs.copyFileSync
    const spy = vi.spyOn(fs, "copyFileSync").mockImplementation((src, dest, mode) => {
      if (isCacheDest(dest, cacheDir)) cacheAttempts.push(String(dest))
      if (String(dest).includes(`${path.sep}${lateDir}${path.sep}`)) throw new Error(`injected ${lateDir} copy failure`)
      return copy(src, dest, mode)
    })
    try {
      expect(() => mergePart("raven", tmpDir, zip, {}, configPath)).toThrow(`injected ${lateDir} copy failure`)
    } finally { spy.mockRestore() }
    expect(cacheAttempts).toEqual([])
    // Reopened durable state: SQL rolled back, .cache and ledger byte-exact.
    expect(dump()).toEqual(beforeDb)
    expect(files()).toEqual(beforeFiles)
    expect(ledger()).toEqual(beforeLedger)
    expect(readOverlay("raven", K.mask)).toBeUndefined()
    expect(readOverlay("raven", EXISTING_MASK)).toEqual(superseded(OPS.target))
    assertNoReuse()
  })

  it("a partial raw .cache copy failure after COMMIT keeps the merge, overlay authority and one warning", async () => {
    const { zip, cacheDir, files, dump, ledger } = await tailFixture()
    const beforeFiles = files()
    let cacheCopies = 0
    const copiedCache: string[] = []
    const copy = fs.copyFileSync
    const spy = vi.spyOn(fs, "copyFileSync").mockImplementation((src, dest, mode) => {
      if (isCacheDest(dest, cacheDir) && ++cacheCopies > 1) throw new Error(`injected raw cache failure ${String(dest)}`)
      copy(src, dest, mode)
      if (isCacheDest(dest, cacheDir)) copiedCache.push(path.basename(String(dest)))
    })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    let warnCalls: unknown[][] = []
    let result: ReturnType<typeof mergePart> | undefined
    try {
      expect(() => { result = mergePart("raven", tmpDir, zip, {}, configPath) }).not.toThrow()
    } finally { warnCalls = [...warn.mock.calls]; spy.mockRestore(); warn.mockRestore() }
    // Assembly accounting completed: result, ledger, pages and step resets.
    expect(result).toMatchObject({ targetLabel: "raven", addedPages: 1, replacedPages: 0, bookSummaryStale: true })
    expect(Object.keys(result!).sort()).toEqual(["addedPages", "bookSummaryStale", "metadataMerged", "replacedPages", "semanticsOverridden", "staleSteps", "targetLabel"])
    expect(ledger().merged).toEqual([expect.objectContaining({ startPage: 3, endPage: 3 })])
    expect(dump().pages).toEqual([{ page_id: "pg001" }, { page_id: "pg003" }])
    // Exactly one raw file was copied; not all of them.
    expect(copiedCache).toHaveLength(1)
    expect(Object.keys(files()).sort()).toEqual([...Object.keys(beforeFiles), ...copiedCache].sort())
    // Committed overlay is authoritative after reopen; no revival via current or legacy key.
    expect(readOverlay("raven", K.acc)).toEqual(accepted({ answer: "accepted" }, OPS.part))
    expect(readOverlay("raven", K.mask)).toEqual(superseded(OPS.part))
    expect(readOverlay("raven", K.malformedIn)).toMatchObject({ state: "superseded" })
    expect(probe("raven", K.acc, [LEGACY])).toEqual({ answer: "accepted" })
    assertNoReuse()
    // One bounded static warning: no path, key, payload or error object.
    expect(warnCalls).toHaveLength(1)
    const args = warnCalls[0]
    expect(args).toHaveLength(1)
    expect(typeof args[0]).toBe("string")
    const text = String(args[0])
    expect(text).not.toContain(tmpDir)
    expect(text).not.toContain(path.sep + ".cache")
    expect(text).not.toMatch(/[a-f0-9]{64}/)
    expect(text).not.toMatch(/contributor|injected|stale|answer/)
  })

  it("a raw .cache copy failure after COMMIT is an ordinary miss, not a rolled-back merge", async () => {
    seedTarget()
    withStorage("raven", (s) => {
      s.putNodeData("web-rendering", "pg001", rendering("pg001", { source: "ai" }))
      s.putNodeData("storyboard-generation-evidence", JSON.stringify(["pg001", 1]), { local: "recipe" })
    })
    const zip = await buildCompletedPart("raven-p003-005", 3, 5, undefined, undefined, preparePart)
    const copy = fs.copyFileSync
    const spy = vi.spyOn(fs, "copyFileSync").mockImplementation((src, dest, mode) => {
      if (String(dest).includes(`${path.sep}.cache${path.sep}`)) throw new Error("injected raw cache copy failure")
      return copy(src, dest, mode)
    })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    let warnCalls: unknown[][] = []
    let result: ReturnType<typeof mergePart> | undefined
    try {
      expect(() => { result = mergePart("raven", tmpDir, zip, {}, configPath) }).not.toThrow()
    } finally { warnCalls = [...warn.mock.calls]; spy.mockRestore(); warn.mockRestore() }
    expect(result).toMatchObject({ addedPages: 3 })
    expect(warnCalls).toHaveLength(1)
    // Committed overlay and provenance; local AI output untouched.
    expect(readOverlay("raven", K.acc)).toEqual(accepted({ answer: "accepted" }, OPS.part))
    expect(readOverlay("raven", K.conflict)).toMatchObject({ state: "superseded" })
    expect(JSON.parse(rawRows("raven", "web-rendering", "pg003")[0].data!)).toMatchObject({ imported: true })
    expect(protection("raven", false).page("pg001")).toMatchObject({ classification: "ai" })
    // The uncopied ungoverned raw response is an ordinary miss.
    expect(fs.existsSync(path.join(tmpDir, "raven", ".cache", `${K.ungoverned}.json`))).toBe(false)
    expect(sessionRead("raven", K.ungoverned)).toEqual({ value: null, disposition: "raw-miss", governed: false })
    expect(sessionRead("raven", K.acc)).toMatchObject({ value: { answer: "accepted" }, disposition: "overlay-hit" })
  })

  it("controls: intact project archive reopen keeps classification, evidence and masks; importPart is a skeleton", async () => {
    makeBook("intact")
    addProcessedPage("intact", 1)
    withStorage("intact", (s) => {
      s.putNodeData("web-rendering", "pg001", rendering("pg001", { source: "ai", renderTreeVersion: 3 }))
      s.putNodeData("storyboard-generation-evidence", JSON.stringify(["pg001", 1]), { local: "recipe" })
      s.putNodeData(CACHE, K.acc, accepted({ answer: "kept" }, OPS.target))
      s.putNodeData(CACHE, K.mask, superseded(OPS.target))
    })
    const zip = await exportZip("intact")
    const otherRoot = fs.mkdtempSync(path.join(os.tmpdir(), "adt-intact-"))
    try {
      const imported = await importProject(zip, otherRoot)
      const dumpOf = (root: string, label: string) => {
        const db = openBookDb(path.join(root, label, `${label}.db`))
        try {
          return db.all(`SELECT node, item_id, version, data FROM node_data
                         WHERE node IN ('web-rendering', 'storyboard-generation-evidence', ?) ORDER BY node, item_id, version`, [CACHE])
        } finally { db.close() }
      }
      expect(dumpOf(otherRoot, imported.label)).toEqual(dumpOf(tmpDir, "intact"))
      const storage = createBookStorage(imported.label, otherRoot)
      try {
        expect(storage.getLatestNodeData("web-rendering", "pg001")?.data).toEqual(rendering("pg001", { source: "ai", renderTreeVersion: 3 }))
        expect(readAcceptedLLMCache(storage, K.mask)).toEqual(superseded(OPS.target))
      } finally { storage.close() }
    } finally { fs.rmSync(otherRoot, { recursive: true, force: true }) }

    const { zipSync } = await import("fflate")
    const enc = new TextEncoder()
    const skeleton = importPart(Buffer.from(zipSync({
      "part.json": enc.encode(JSON.stringify({ adtPart: 1, sourceLabel: "raven", title: null, range: { startPage: 3, endPage: 4 }, pageCount: 10,
        fingerprint: {}, identityHash: "x", semanticsHash: "y", createdAt: "2026-06-22T00:00:00.000Z", partLabelSuggestion: "skeleton-p003-004" })),
      "raven.pdf": new Uint8Array(PDF_BYTES),
      "config.yaml": enc.encode("concurrency: 4\nstart_page: 3\nend_page: 4\n"),
    })), tmpDir)
    const skeletonDb = path.join(tmpDir, skeleton.label, `${skeleton.label}.db`)
    if (fs.existsSync(skeletonDb)) {
      const db = openBookDb(skeletonDb)
      try { expect(db.all("SELECT node FROM node_data WHERE node IN ('web-rendering', ?)", [CACHE])).toEqual([]) } finally { db.close() }
    }
  })
})
