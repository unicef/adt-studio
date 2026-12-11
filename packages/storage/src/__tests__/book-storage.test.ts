import { describe, it, expect, afterEach, vi } from "vitest"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { openBookDb, openBookDbReadOnly } from "../db.js"
import { readCurrentNodeRow } from "../node-current.js"
import type { ExtractedPage } from "@adt/pdf"
import { createBookStorage, resolveBookPaths, storedPageReads } from "../book-storage.js"

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "adt-storage-test-"))
}

const dirs: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of dirs) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  dirs.length = 0
})

function createTempStorage(label = "test-book") {
  const booksRoot = makeTempDir()
  dirs.push(booksRoot)
  const storage = createBookStorage(label, booksRoot)
  const paths = resolveBookPaths(label, booksRoot)
  return { storage, paths, booksRoot }
}

function fakePng(width: number, height: number): Buffer {
  // Minimal valid-ish buffer (not a real PNG, but sufficient for storage tests)
  return Buffer.from(`fake-png-${width}x${height}`)
}

function makePage(pageNumber: number): ExtractedPage {
  const pageId = `pg${String(pageNumber).padStart(3, "0")}`
  return {
    pageId,
    pageNumber,
    text: `Text for page ${pageNumber}`,
    pageImage: {
      imageId: `${pageId}_page`,
      pageId,
      buffer: fakePng(800, 1200),
      format: "png" as const,
      width: 800,
      height: 1200,
      hash: `hash_page_${pageNumber}`,
    },
    images: [
      {
        imageId: `${pageId}_im001`,
        pageId,
        buffer: fakePng(200, 150),
        format: "png" as const,
        width: 200,
        height: 150,
        hash: `hash_im001_${pageNumber}`,
      },
    ],
  }
}

describe("createBookStorage", () => {
  it("creates book directory and database", () => {
    const { storage, paths } = createTempStorage()

    expect(fs.existsSync(paths.bookDir)).toBe(true)
    expect(fs.existsSync(paths.imagesDir)).toBe(true)
    expect(fs.existsSync(paths.dbPath)).toBe(true)

    storage.close()
  })

  it("moves the latest write for any saved item, ignoring the excluded nodes", () => {
    const { storage } = createTempStorage()

    storage.putNodeData("web-rendering", "pg005", { html: "a" })
    for (let i = 0; i < 5; i++) storage.putNodeData("web-rendering", "pg003", { html: String(i) })
    const before = storage.latestNodeWriteExcluding("publication", "publication-pending-commit")

    storage.putNodeData("publication", "book", { version: 1 })
    storage.putNodeData("publication-pending-commit", "book", { version: 1 })
    expect(storage.latestNodeWriteExcluding("publication", "publication-pending-commit")).toBe(before)

    storage.putNodeData("web-rendering", "pg005", { html: "b" })
    expect(storage.latestNodeWriteExcluding("publication", "publication-pending-commit")).toBeGreaterThan(before!)

    storage.close()
  })

  it("stores metadata via putNodeData", () => {
    const { storage } = createTempStorage()

    const metadata = {
      title: "Test Book",
      author: "Test Author",
      format: "PDF 1.5",
    }

    const version = storage.putNodeData("metadata", "book", metadata)
    expect(version).toBe(1)

    const latest = storage.getLatestNodeData("metadata", "book")
    expect(latest).not.toBeNull()
    expect(latest!.data).toEqual(metadata)

    storage.close()
  })

  it("stores extracted pages with images", () => {
    const { storage, paths } = createTempStorage()

    const page = makePage(1)
    storage.putExtractedPage(page)

    // Verify page row in DB
    const db = openBookDb(paths.dbPath)
    const pageRows = db.all("SELECT * FROM pages") as Array<{
      page_id: string
      page_number: number
      text: string
    }>
    expect(pageRows).toHaveLength(1)
    expect(pageRows[0].page_id).toBe("pg001")
    expect(pageRows[0].page_number).toBe(1)
    expect(pageRows[0].text).toBe("Text for page 1")

    // Verify image rows in DB
    const imageRows = db.all("SELECT * FROM images ORDER BY image_id") as Array<{
      image_id: string
      page_id: string
      source: string
    }>
    expect(imageRows).toHaveLength(2)
    expect(imageRows[0].image_id).toBe("pg001_im001")
    expect(imageRows[1].image_id).toBe("pg001_page")
    expect(imageRows[0].source).toBe("extract")
    expect(imageRows[1].source).toBe("extract")

    // Verify PNG files on disk
    expect(
      fs.existsSync(path.join(paths.imagesDir, "pg001_page.png"))
    ).toBe(true)
    expect(
      fs.existsSync(path.join(paths.imagesDir, "pg001_im001.png"))
    ).toBe(true)

    db.close()
    storage.close()
  })

  it("includes cropped images in getPageImages", () => {
    const { storage } = createTempStorage()
    storage.putExtractedPage(makePage(1))

    storage.putCroppedImage({
      imageId: "pg001_im001",
      pageId: "pg001",
      version: 1,
      buffer: fakePng(180, 140),
      width: 180,
      height: 140,
    })

    const images = storage.getPageImages("pg001")
    const ids = images.map((img) => img.imageId)
    expect(ids).toContain("pg001_im001")
    expect(ids).toContain("pg001_im001_crop_v1")
    expect(ids).toContain("pg001_page")

    storage.close()
  })

  it("returns deduplication hashes alongside opt-in stored-asset evidence", () => {
    const { storage } = createTempStorage()
    try {
      storage.putExtractedPage(makePage(1))
      const ordinary = storage.getPageImages("pg001").find(image => image.imageId === "pg001_im001")!
      const admitted = storage.getPageImages("pg001", true).find(image => image.imageId === ordinary.imageId)!
      expect(ordinary.hash).toBe("hash_im001_1")
      expect(ordinary).not.toHaveProperty("storedAsset")
      expect(admitted).toEqual({ ...ordinary, storedAsset: {
        relativePath: "images/pg001_im001.png", hash: ordinary.hash, source: "extract",
      } })
    } finally { storage.close() }
  })

  it("persists segment placement bounds and returns them in getPageImages", () => {
    const { storage } = createTempStorage()
    storage.putExtractedPage(makePage(1))

    storage.putSegmentedImage({
      sourceImageId: "pg001_im001",
      segmentIndex: 1,
      pageId: "pg001",
      version: 1,
      buffer: fakePng(80, 60),
      width: 80,
      height: 60,
      bounds: { x: 12, y: 34, width: 80, height: 60 },
    })

    const seg = storage
      .getPageImages("pg001")
      .find((img) => img.imageId === "pg001_im001_seg001_v1")
    expect(seg).toBeDefined()
    expect(seg!.bounds).toEqual({ x: 12, y: 34, width: 80, height: 60 })

    storage.close()
  })

  it("stores a segment without bounds when none are provided", () => {
    const { storage } = createTempStorage()
    storage.putExtractedPage(makePage(1))

    storage.putSegmentedImage({
      sourceImageId: "pg001_im001",
      segmentIndex: 1,
      pageId: "pg001",
      version: 1,
      buffer: fakePng(80, 60),
      width: 80,
      height: 60,
    })

    const seg = storage
      .getPageImages("pg001")
      .find((img) => img.imageId === "pg001_im001_seg001_v1")
    expect(seg).toBeDefined()
    expect(seg!.bounds).toBeUndefined()

    storage.close()
  })

  it("writes translated image variants and looks them up by source id", () => {
    const { storage, paths } = createTempStorage()
    storage.putExtractedPage(makePage(1))

    const newId = storage.putTranslatedImage({
      sourceImageId: "pg001_im001",
      pageId: "pg001",
      languageCode: "es",
      buffer: fakePng(200, 150),
      width: 200,
      height: 150,
    })
    expect(newId).toBe("pg001_im001_tr_es")
    expect(fs.existsSync(path.join(paths.bookDir, storage.getImageMeta("pg001_im001_tr_es")!.relativePath))).toBe(true)

    // A JPEG variant (e.g. from the Google image backend) gets a .jpg extension.
    storage.putTranslatedImage({
      sourceImageId: "pg001_im001",
      pageId: "pg001",
      languageCode: "fr",
      buffer: fakePng(200, 150),
      mimeType: "image/jpeg",
      width: 200,
      height: 150,
    })
    expect(fs.existsSync(path.join(paths.bookDir, storage.getImageMeta("pg001_im001_tr_fr")!.relativePath))).toBe(true)

    const db = openBookDb(paths.dbPath)
    const rows = db.all(
      "SELECT image_id, source, page_id FROM images WHERE source = 'translate' ORDER BY image_id"
    ) as Array<{ image_id: string; source: string; page_id: string }>
    expect(rows).toEqual([
      { image_id: "pg001_im001_tr_es", source: "translate", page_id: "pg001" },
      { image_id: "pg001_im001_tr_fr", source: "translate", page_id: "pg001" },
    ])
    db.close()
    storage.close()
  })

  it("clearTranslatedImages retires manifests while retaining physical history and originals", () => {
    const { storage, paths } = createTempStorage()
    storage.putExtractedPage(makePage(1))

    storage.putTranslatedImage({
      sourceImageId: "pg001_im001",
      pageId: "pg001",
      languageCode: "es",
      buffer: fakePng(200, 150),
      width: 200,
      height: 150,
    })
    storage.putTranslatedImage({
      sourceImageId: "pg001_im001",
      pageId: "pg001",
      languageCode: "fr",
      buffer: fakePng(200, 150),
      width: 200,
      height: 150,
    })
    expect(fs.existsSync(path.join(paths.bookDir, storage.getImageMeta("pg001_im001_tr_es")!.relativePath))).toBe(true)
    expect(fs.existsSync(path.join(paths.bookDir, storage.getImageMeta("pg001_im001_tr_fr")!.relativePath))).toBe(true)

    const retainedPaths = ["es", "fr"].map((lang) => path.join(paths.bookDir, storage.getImageMeta(`pg001_im001_tr_${lang}`)!.relativePath))
    storage.clearTranslatedImages()

    expect(storage.getImageMeta("pg001_im001_tr_es")).toBeNull()
    for (const retained of retainedPaths) expect(fs.existsSync(retained)).toBe(true)
    expect(storage.getImageMeta("pg001_im001_tr_fr")).toBeNull()
    // Original extracted image is untouched
    expect(fs.existsSync(path.join(paths.imagesDir, "pg001_im001.png"))).toBe(true)

    const db = openBookDb(paths.dbPath)
    const remaining = db.all("SELECT image_id FROM images ORDER BY image_id") as Array<{
      image_id: string
    }>
    expect(remaining.map((r) => r.image_id)).toEqual(["pg001_im001", "pg001_page"])
    db.close()
    storage.close()
  })

  it("clearTranslatedImages with languageCodes filter only removes matching variants", () => {
    const { storage, paths } = createTempStorage()
    storage.putExtractedPage(makePage(1))
    for (const lang of ["es", "fr", "pt-BR"]) {
      storage.putTranslatedImage({
        sourceImageId: "pg001_im001",
        pageId: "pg001",
        languageCode: lang,
        buffer: fakePng(200, 150),
        width: 200,
        height: 150,
      })
    }

    storage.clearTranslatedImages({ languageCodes: ["fr"] })

    expect(fs.existsSync(path.join(paths.bookDir, storage.getImageMeta("pg001_im001_tr_es")!.relativePath))).toBe(true)
    expect(storage.getImageMeta("pg001_im001_tr_fr")).toBeNull()
    expect(fs.existsSync(path.join(paths.bookDir, storage.getImageMeta("pg001_im001_tr_pt-BR")!.relativePath))).toBe(true)
    storage.close()
  })

  it("putTranslatedImage publishes a new immutable file and retains the previous bytes", () => {
    const { storage, paths } = createTempStorage()
    storage.putExtractedPage(makePage(1))

    storage.putTranslatedImage({
      sourceImageId: "pg001_im001",
      pageId: "pg001",
      languageCode: "es",
      buffer: Buffer.from("first"),
      width: 100,
      height: 100,
    })
    storage.putTranslatedImage({
      sourceImageId: "pg001_im001",
      pageId: "pg001",
      languageCode: "es",
      buffer: Buffer.from("second"),
      width: 200,
      height: 150,
    })

    const onDisk = fs.readFileSync(path.join(paths.bookDir, storage.getImageMeta("pg001_im001_tr_es")!.relativePath))
    const first = storage.getAllNodeVersions("image-translation", "pg001_im001_tr_es")[0].data as { relativePath: string }
    expect(fs.readFileSync(path.join(paths.bookDir, first.relativePath), "utf8")).toBe("first")
    expect(onDisk.toString()).toBe("second")

    const db = openBookDb(paths.dbPath)
    const rows = db.all(
      "SELECT hash, width, height FROM images WHERE image_id = ?",
      ["pg001_im001_tr_es"]
    ) as Array<{ hash: string; width: number; height: number }>
    const expectedHash = createHash("sha256")
      .update(Buffer.from("second"))
      .digest("hex")
      .slice(0, 16)
    expect(rows).toEqual([{ hash: expectedHash, width: 200, height: 150 }])
    db.close()
    storage.close()
  })

  it("getImageMeta returns page id and relative path", () => {
    const { storage } = createTempStorage()
    storage.putExtractedPage(makePage(1))

    const meta = storage.getImageMeta("pg001_im001")
    expect(meta).toMatchObject({ pageId: "pg001", relativePath: "images/pg001_im001.png", hash: expect.any(String), width: expect.any(Number), height: expect.any(Number) })
    expect(storage.getImageMeta("nonexistent")).toBeNull()
    storage.close()
  })

  it("handles multiple pages", () => {
    const { storage, paths } = createTempStorage()

    storage.putExtractedPage(makePage(1))
    storage.putExtractedPage(makePage(2))

    const db = openBookDb(paths.dbPath)
    const pageRows = db.all("SELECT * FROM pages ORDER BY page_number")
    expect(pageRows).toHaveLength(2)

    const imageRows = db.all("SELECT * FROM images")
    expect(imageRows).toHaveLength(4) // 2 pages × (1 page image + 1 extracted image)

    db.close()
    storage.close()
  })

  it("upserts image metadata for re-extraction", () => {
    const { storage, paths } = createTempStorage()

    const page = makePage(1)
    storage.putExtractedPage(page)
    const updatedPage = {
      ...page,
      pageImage: {
        ...page.pageImage,
        hash: "updated-hash",
        width: 999,
        height: 888,
      },
    }
    storage.putExtractedPage(updatedPage) // re-run

    const db = openBookDb(paths.dbPath)
    const pageRows = db.all("SELECT * FROM pages")
    expect(pageRows).toHaveLength(1) // ON CONFLICT updates

    const imageRows = db.all(
      "SELECT image_id, hash, width, height FROM images ORDER BY image_id"
    ) as Array<{
      image_id: string
      hash: string
      width: number
      height: number
    }>
    expect(imageRows).toHaveLength(2) // upsert updates existing image metadata
    expect(imageRows[1].image_id).toBe("pg001_page")
    expect(imageRows[1].hash).toBe("updated-hash")
    expect(imageRows[1].width).toBe(999)
    expect(imageRows[1].height).toBe(888)

    db.close()
    storage.close()
  })

  it("clears pages, images, and node_data for a fresh extraction run", () => {
    const { storage, paths } = createTempStorage()

    storage.putExtractedPage(makePage(1))
    storage.putExtractedPage(makePage(2))
    storage.putNodeData("metadata", "book", { title: "Test" })
    storage.putNodeData("page-sectioning", "pg001", { reasoning: "test" })
    storage.clearExtractedData()

    const db = openBookDb(paths.dbPath)
    const pageRows = db.all("SELECT * FROM pages")
    const imageRows = db.all("SELECT * FROM images")
    const nodeRows = db.all("SELECT * FROM node_data")
    expect(pageRows).toHaveLength(0)
    expect(imageRows).toHaveLength(0)
    expect(nodeRows).toHaveLength(0)
    expect(fs.readdirSync(paths.imagesDir)).toHaveLength(0)

    db.close()
    storage.close()
  })

  it("does not clear DB rows when image cleanup fails", () => {
    const { storage, paths } = createTempStorage()

    storage.putExtractedPage(makePage(1))
    storage.putExtractedPage(makePage(2))

    vi.spyOn(fs, "readdirSync").mockImplementationOnce(() => {
      throw new Error("simulated filesystem failure")
    })

    expect(() => storage.clearExtractedData()).toThrow(
      "simulated filesystem failure"
    )

    const db = openBookDb(paths.dbPath)
    const pageRows = db.all("SELECT page_id FROM pages ORDER BY page_number")
    const imageRows = db.all("SELECT image_id FROM images ORDER BY image_id")
    expect(pageRows).toHaveLength(2)
    expect(imageRows).toHaveLength(4)
    db.close()
    storage.close()
  })

  it("rejects unsafe labels", () => {
    const booksRoot = makeTempDir()
    dirs.push(booksRoot)
    expect(() => createBookStorage("../escape", booksRoot)).toThrow(
      "Invalid book label"
    )
  })
})

describe("getPages", () => {
  it("returns pages ordered by page number", () => {
    const { storage } = createTempStorage()

    storage.putExtractedPage(makePage(3))
    storage.putExtractedPage(makePage(1))
    storage.putExtractedPage(makePage(2))

    const pages = storage.getPages()
    expect(pages).toHaveLength(3)
    expect(pages[0].pageId).toBe("pg001")
    expect(pages[0].pageNumber).toBe(1)
    expect(pages[0].text).toBe("Text for page 1")
    expect(pages[1].pageNumber).toBe(2)
    expect(pages[2].pageNumber).toBe(3)

    storage.close()
  })

  it("returns empty array when no pages", () => {
    const { storage } = createTempStorage()
    expect(storage.getPages()).toEqual([])
    storage.close()
  })
})

describe("getPageImageBase64", () => {
  it("returns page image as base64", () => {
    const { storage } = createTempStorage()

    storage.putExtractedPage(makePage(1))
    const base64 = storage.getPageImageBase64("pg001")
    const decoded = Buffer.from(base64, "base64").toString()
    expect(decoded).toBe("fake-png-800x1200")

    storage.close()
  })

  it("throws for missing page image", () => {
    const { storage } = createTempStorage()
    expect(() => storage.getPageImageBase64("pg999")).toThrow(
      "No page image found"
    )
    storage.close()
  })

  it("rejects image paths that escape the book directory", () => {
    const { storage, paths } = createTempStorage()

    storage.putExtractedPage(makePage(1))

    const db = openBookDb(paths.dbPath)
    db.run("UPDATE images SET path = ? WHERE image_id = ?", [
      "../outside.png",
      "pg001_page",
    ])
    db.close()

    expect(() => storage.getPageImageBase64("pg001")).toThrow(
      "Resolved path escapes books root"
    )
    storage.close()
  })
})

describe("putNodeData / getLatestNodeData", () => {
  it("stores and retrieves versioned data", () => {
    const { storage } = createTempStorage()

    const v1 = storage.putNodeData("page-sectioning", "pg001", { reasoning: "v1" })
    expect(v1).toBe(1)

    const v2 = storage.putNodeData("page-sectioning", "pg001", { reasoning: "v2" })
    expect(v2).toBe(2)

    const latest = storage.getLatestNodeData("page-sectioning", "pg001")
    expect(latest).not.toBeNull()
    expect(latest!.version).toBe(2)
    expect(latest!.data).toEqual({ reasoning: "v2" })

    storage.close()
  })

  it("returns null for missing node data", () => {
    const { storage } = createTempStorage()
    expect(storage.getLatestNodeData("page-sectioning", "pg999")).toBeNull()
    storage.close()
  })

  it("getAllNodeVersions returns every version oldest-first, past the current pointer", () => {
    const { storage } = createTempStorage()

    storage.putNodeData("page-sectioning", "pg001", { reasoning: "v1" })
    storage.putNodeData("page-sectioning", "pg001", { reasoning: "v2" })
    storage.putNodeData("page-sectioning", "pg001", { reasoning: "v3" })
    // Rolling the pointer back must not hide the versions after it — id
    // allocation reads history so a restore can't make a fresh id collide
    // with one a later version already used.
    expect(storage.setCurrentNodeVersion("page-sectioning", "pg001", 1)).toBe(true)

    expect(storage.getAllNodeVersions("page-sectioning", "pg001")).toEqual([
      { version: 1, data: { reasoning: "v1" } },
      { version: 2, data: { reasoning: "v2" } },
      { version: 3, data: { reasoning: "v3" } },
    ])
    expect(storage.getAllNodeVersions("page-sectioning", "pg999")).toEqual([])

    storage.close()
  })

  it("getNodeItemIds lists each item once, regardless of version count", () => {
    const { storage } = createTempStorage()

    // `tts` is keyed by language, and both the canonical and legacy spellings
    // can coexist — a caller reconciling the whole book has to reach both.
    storage.putNodeData("tts", "pt-BR", { entries: [] })
    storage.putNodeData("tts", "pt-BR", { entries: [], generatedAt: "later" })
    storage.putNodeData("tts", "pt_BR", { entries: [] })
    storage.putNodeData("tts", "en", { entries: [] })
    storage.putNodeData("tts-timestamps", "en", { entries: {} })

    expect(storage.getNodeItemIds("tts")).toEqual(["en", "pt-BR", "pt_BR"])
    expect(storage.getNodeItemIds("tts-timestamps")).toEqual(["en"])
    expect(storage.getNodeItemIds("page-sectioning")).toEqual([])

    storage.close()
  })

  it("handles different nodes independently", () => {
    const { storage } = createTempStorage()

    storage.putNodeData("image-filtering", "pg001", { a: 1 })
    storage.putNodeData("page-sectioning", "pg001", { b: 2 })

    const imgFilt = storage.getLatestNodeData("image-filtering", "pg001")
    const ps = storage.getLatestNodeData("page-sectioning", "pg001")
    expect(imgFilt!.data).toEqual({ a: 1 })
    expect(ps!.data).toEqual({ b: 2 })

    storage.close()
  })

  it("rolls back every write when a transaction fails", () => {
    const { storage } = createTempStorage()
    storage.putNodeData("web-rendering", "pg001", { version: "before" })
    storage.markStepCompleted("web-rendering")

    expect(() =>
      storage.transaction(() => {
        storage.putNodeData("web-rendering", "pg001", { version: "after" })
        storage.putNodeData("page-sectioning", "pg001", { version: "after" })
        storage.clearStepRuns(["web-rendering"])
        throw new Error("abort save")
      })
    ).toThrow("abort save")

    expect(storage.getLatestNodeData("web-rendering", "pg001")).toEqual({
      version: 1,
      data: { version: "before" },
    })
    expect(storage.getLatestNodeData("page-sectioning", "pg001")).toBeNull()
    expect(storage.getStepRuns()).toContainEqual(
      expect.objectContaining({ step: "web-rendering", status: "done" })
    )
    storage.close()
  })
})

describe("appendLlmLog", () => {
  it("appends log entries with step, item_id, success, and error_count", () => {
    const { storage, paths } = createTempStorage()

    storage.appendLlmLog({
      requestId: "req-aaa",
      timestamp: "2024-01-01T00:00:00.000Z",
      taskType: "page-sectioning",
      pageId: "pg001",
      promptName: "page_sectioning",
      modelId: "gpt-4o",
      cacheHit: false,
      success: true,
      errorCount: 2,
      attempt: 2,
      durationMs: 1000,
      validationErrors: ["err1", "err2"],
      messages: [],
    })
    storage.appendLlmLog({
      requestId: "req-bbb",
      timestamp: "2024-01-01T00:00:01.000Z",
      taskType: "web-rendering",
      pageId: "pg002",
      promptName: "web_generation_html",
      modelId: "gpt-4o",
      cacheHit: false,
      success: false,
      errorCount: 1,
      attempt: 0,
      durationMs: 500,
      validationErrors: ["timeout"],
      messages: [],
    })

    const db = openBookDb(paths.dbPath)
    const rows = db.all("SELECT * FROM llm_log ORDER BY id") as Array<{
      id: number
      request_id: string
      timestamp: string
      step: string
      item_id: string
      success: number
      error_count: number
      data: string
    }>
    expect(rows).toHaveLength(2)
    expect(rows[0].request_id).toBe("req-aaa")
    expect(rows[0].step).toBe("page-sectioning")
    expect(rows[0].item_id).toBe("pg001")
    expect(rows[0].success).toBe(1)
    expect(rows[0].error_count).toBe(2)
    expect(rows[0].timestamp).toBe("2024-01-01T00:00:00.000Z")
    expect(JSON.parse(rows[0].data).taskType).toBe("page-sectioning")
    expect(rows[1].request_id).toBe("req-bbb")
    expect(rows[1].step).toBe("web-rendering")
    expect(rows[1].item_id).toBe("pg002")
    expect(rows[1].success).toBe(0)
    expect(rows[1].error_count).toBe(1)
    db.close()

    storage.close()
  })
})

describe("debug_images", () => {
  it("stores and clears debug images", () => {
    const { storage, paths } = createTempStorage()

    storage.putDebugImage("aaaaaaaaaaaaaaaa", Buffer.from("one"))
    storage.putDebugImage("bbbbbbbbbbbbbbbb", Buffer.from("two"))
    // Duplicate hash is ignored
    storage.putDebugImage("aaaaaaaaaaaaaaaa", Buffer.from("ignored"))

    const debugDir = path.join(paths.bookDir, ".debug-images")
    let files = fs.readdirSync(debugDir).sort()
    expect(files).toEqual([
      "aaaaaaaaaaaaaaaa.png",
      "bbbbbbbbbbbbbbbb.png",
    ])

    storage.clearDebugImages()

    files = fs.readdirSync(debugDir)
    expect(files).toHaveLength(0)

    storage.close()
  })

  describe("node version pointer (rollback)", () => {
    it("tracks latest as current by default, and rolls back without a new version", () => {
      const { storage } = createTempStorage()
      storage.putNodeData("web-rendering", "pg001", { v: 1 })
      storage.putNodeData("web-rendering", "pg001", { v: 2 })
      const v3 = storage.putNodeData("web-rendering", "pg001", { v: 3 })
      expect(v3).toBe(3)
      // Current == latest by default
      expect(storage.getLatestNodeData("web-rendering", "pg001")?.data).toEqual({ v: 3 })
      expect(storage.getCurrentNodeVersion("web-rendering", "pg001")).toBe(3)

      // Roll back to v1 — no new version is created, current now reads v1
      expect(storage.setCurrentNodeVersion("web-rendering", "pg001", 1)).toBe(true)
      expect(storage.getCurrentNodeVersion("web-rendering", "pg001")).toBe(1)
      expect(storage.getLatestNodeData("web-rendering", "pg001")?.data).toEqual({ v: 1 })

      // A subsequent write appends v4 and becomes current
      const v4 = storage.putNodeData("web-rendering", "pg001", { v: 4 })
      expect(v4).toBe(4)
      expect(storage.getLatestNodeData("web-rendering", "pg001")?.data).toEqual({ v: 4 })
      storage.close()
    })

    it("rejects restoring a nonexistent version", () => {
      const { storage } = createTempStorage()
      storage.putNodeData("glossary", "book", { a: 1 })
      expect(storage.setCurrentNodeVersion("glossary", "book", 99)).toBe(false)
      expect(storage.getLatestNodeData("glossary", "book")?.data).toEqual({ a: 1 })
      storage.close()
    })

    it("reports the current (pointer) version in the fingerprint", () => {
      const { storage } = createTempStorage()
      storage.putNodeData("page-sectioning", "pg001", { s: 1 })
      storage.putNodeData("page-sectioning", "pg001", { s: 2 })
      storage.setCurrentNodeVersion("page-sectioning", "pg001", 1)
      const fp = storage
        .getNodeVersionFingerprint()
        .find((f) => f.node === "page-sectioning" && f.itemId === "pg001")
      expect(fp?.version).toBe(1)
      storage.close()
    })
  })
})


describe("quiz history retention on invalidation", () => {
  it("hides invalidated output in both current readers, retains history, and is idempotent", () => {
    const { storage, paths } = createTempStorage()
    try {
      const first = { quizzes: [{ quizId: "qz001" }] }
      storage.putNodeData("quiz-generation", "book", first)
      storage.putNodeData("quiz-generation", "book", { quizzes: [{ quizId: "qz002" }] })
      storage.putNodeData("text-catalog", "book", { entries: [] })
      storage.setCurrentNodeVersion("quiz-generation", "book", 1)
      storage.clearNodesByType(["quiz-generation", "text-catalog"])
      storage.clearNodesByType(["quiz-generation"])
      expect(storage.getLatestNodeData("quiz-generation", "book")).toBeNull()
      expect(storage.getAllNodeVersions("quiz-generation", "book")).toEqual([
        { version: 1, data: first }, { version: 2, data: { quizzes: [{ quizId: "qz002" }] } },
        { version: 3, data: null },
      ])
      expect(storage.getAllNodeVersions("text-catalog", "book")).toEqual([{ version: 1, data: { entries: [] } }])
      const db = openBookDb(paths.dbPath)
      try {
        expect(readCurrentNodeRow(db, "quiz-generation", "book")).toBeNull()
        expect(readCurrentNodeRow(db, "quiz-generation", "book", { includeInvalidated: true })).toEqual({ version: 3, data: "null" })
        // A book without a pointer must not fall back past the tombstone.
        db.run("DELETE FROM node_current WHERE node = ?", ["quiz-generation"])
        expect(readCurrentNodeRow(db, "quiz-generation", "book")).toBeNull()
        expect(readCurrentNodeRow(db, "quiz-generation", "book", { includeInvalidated: true })).toEqual({ version: 3, data: "null" })
      } finally { db.close() }
      expect(storage.getLatestNodeData("quiz-generation", "book")).toBeNull()
      expect(storage.setCurrentNodeVersion("quiz-generation", "book", 1)).toBe(true)
      expect(storage.getLatestNodeData("quiz-generation", "book")?.data).toEqual(first)
    } finally { storage.close() }
  })

  it("preserves nullable payload semantics for nodes outside quiz invalidation", () => {
    const { storage, paths } = createTempStorage()
    try {
      storage.putNodeData("metadata", "book", null)
      expect(storage.getLatestNodeData("metadata", "book")).toEqual({ version: 1, data: null })
      const db = openBookDb(paths.dbPath)
      try {
        expect(readCurrentNodeRow(db, "metadata", "book")).toEqual({ version: 1, data: "null" })
      } finally { db.close() }
    } finally { storage.close() }
  })

  it("refuses to clear authored element-audio through any list", () => {
    const { storage } = createTempStorage()
    try {
      storage.putNodeData("element-audio", "pg001", {
        entries: [{ nodeId: "pg001_im001", text: "Mago" }],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      expect(() => storage.clearNodesByType(["text-catalog", "element-audio"]))
        .toThrow(/element-audio/)
      expect(storage.getLatestNodeData("element-audio", "pg001")?.version).toBe(1)
    } finally {
      storage.close()
    }
  })

  it("rolls quiz invalidation and dependent deletion back with a failed transaction", () => {
    const { storage } = createTempStorage()
    try {
      storage.putNodeData("quiz-generation", "book", { quizzes: [] })
      storage.putNodeData("text-catalog", "book", { entries: [] })
      expect(() => storage.transaction(() => {
        storage.clearNodesByType(["quiz-generation", "text-catalog"])
        throw new Error("transaction failed")
      })).toThrow("transaction failed")
      expect(storage.getLatestNodeData("quiz-generation", "book")?.version).toBe(1)
      expect(storage.getAllNodeVersions("quiz-generation", "book")).toHaveLength(1)
      expect(storage.getLatestNodeData("text-catalog", "book")?.version).toBe(1)
    } finally { storage.close() }
  })

  it("retains quiz versions and fonts while extraction clears source and derived output", () => {
    const { storage } = createTempStorage()
    try {
      storage.putExtractedPage(makePage(1))
      storage.putNodeData("quiz-generation", "book", { quizzes: [{ quizId: "qz001" }] })
      storage.putNodeData("font-registry", "book", { fonts: [] })
      storage.putNodeData("web-rendering", "pg001", { sections: [] })
      storage.markStepCompleted("quiz-generation")
      storage.clearExtractedData()
      storage.clearExtractedData()
      expect(storage.getPages()).toEqual([])
      expect(storage.getStepRuns()).toEqual([])
      expect(storage.getLatestNodeData("web-rendering", "pg001")).toBeNull()
      expect(storage.getLatestNodeData("font-registry", "book")?.version).toBe(1)
      expect(storage.getLatestNodeData("quiz-generation", "book")).toBeNull()
      expect(storage.getAllNodeVersions("quiz-generation", "book")).toEqual([
        { version: 1, data: { quizzes: [{ quizId: "qz001" }] } }, { version: 2, data: null },
      ])
    } finally { storage.close() }
  })
})

it("read snapshots keep a consistent view and release the WASM lock for the next writer", () => {
  const { storage, paths } = createTempStorage()
  storage.putNodeData("metadata", "book", { value: "before" })
  const writer = openBookDb(paths.dbPath)
  try {
    storage.readSnapshot(() => {
      expect(storage.getLatestNodeData("metadata", "book")?.data).toEqual({ value: "before" })
      expect(() => writer.exec("BEGIN IMMEDIATE")).toThrow("database is locked")
      expect(storage.getLatestNodeData("metadata", "book")?.data).toEqual({ value: "before" })
    })
    writer.run("INSERT INTO node_data (node, item_id, version, data) VALUES (?, ?, ?, ?)", ["metadata", "book", 2, JSON.stringify({ value: "after" })])
    writer.run("UPDATE node_current SET version = ? WHERE node = ? AND item_id = ?", [2, "metadata", "book"])
    expect(storage.readSnapshot(() => storage.getLatestNodeData("metadata", "book")?.data)).toEqual({ value: "after" })
  } finally { writer.close(); storage.close() }
})

it("releases failed read snapshots and joins an outer transaction without committing it", () => {
  const { storage } = createTempStorage()
  try {
    storage.putNodeData("metadata", "book", { value: "before" })
    expect(() => storage.readSnapshot(() => { throw new Error("read failed") })).toThrow("read failed")
    expect(() => storage.readSnapshot(() => Promise.resolve())).toThrow("must be synchronous")
    expect(() => storage.transaction(() => {
      storage.putNodeData("metadata", "book", { value: "inside" })
      expect(storage.readSnapshot(() => storage.getLatestNodeData("metadata", "book")?.data)).toEqual({ value: "inside" })
      throw new Error("publication rejected")
    })).toThrow("publication rejected")
    expect(storage.getLatestNodeData("metadata", "book")?.data).toEqual({ value: "before" })
    expect(storage.getAllNodeVersions("metadata", "book")).toHaveLength(1)
  } finally { storage.close() }
})

describe("whole-book reads", () => {
  it("getImagesBySource returns the rows of the given sources for every page, as getPageImages reads them", () => {
    const { storage, paths } = createTempStorage()
    storage.putExtractedPage(makePage(2))
    storage.putExtractedPage(makePage(1))
    storage.putCroppedImage({ imageId: "pg001_im001", pageId: "pg001", version: 1, buffer: fakePng(10, 10), width: 10, height: 10 })
    const db = openBookDb(paths.dbPath)
    try {
      db.run("UPDATE images SET render_method = 'raster', bounds_x = 1, bounds_y = 2, bounds_w = 3, bounds_h = 4 WHERE image_id = 'pg002_im001'")
    } finally { db.close() }

    const extraction = storage.getImagesBySource(["page", "extract"])
    // Ordered by page id, then image id; the crop is left out.
    expect(extraction.map((image) => [image.pageId, image.imageId])).toEqual([
      ["pg001", "pg001_im001"], ["pg001", "pg001_page"], ["pg002", "pg002_im001"], ["pg002", "pg002_page"],
    ])
    for (const pageId of ["pg001", "pg002"]) {
      expect(extraction.filter((image) => image.pageId === pageId).map(({ pageId: _pageId, ...image }) => image))
        .toEqual(storage.getPageImages(pageId, true).filter((image) => image.storedAsset?.source !== "crop"))
    }
    expect(extraction[2]).toMatchObject({ renderMethod: "raster", bounds: { x: 1, y: 2, width: 3, height: 4 }, storedAsset: { source: "extract", hash: "hash_im001_2" } })

    expect(storage.getImagesBySource(["crop"]).map((image) => image.imageId)).toEqual(["pg001_im001_crop_v1"])
    expect(storage.getImagesBySource([])).toEqual([])
    storage.close()
  })

  it("getCurrentNodeTexts returns the stored text of each item's current version, unparsed", () => {
    const { storage, paths } = createTempStorage()
    expect(storage.getCurrentNodeTexts("positioned-text").size).toBe(0)

    storage.putNodeData("positioned-text", "pg001", { b: 1, a: [2] })
    storage.putNodeData("positioned-text", "pg002", { v: 1 })
    storage.putNodeData("positioned-text", "pg002", { v: 2 })
    storage.putNodeData("positioned-text", "pg003", null)
    storage.putNodeData("extraction-debug", "pg001", { other: true })

    // The text as stored, key order included; a stored JSON null is a value.
    expect([...storage.getCurrentNodeTexts("positioned-text")]).toEqual([
      ["pg001", "{\"b\":1,\"a\":[2]}"], ["pg002", "{\"v\":2}"], ["pg003", "null"],
    ])

    // The same version getLatestNodeData reads: a rollback, and no entry for an invalidated version.
    storage.setCurrentNodeVersion("positioned-text", "pg002", 1)
    const db = openBookDb(paths.dbPath)
    try {
      db.run("UPDATE node_data SET data = NULL WHERE node = 'positioned-text' AND item_id = 'pg001'")
    } finally { db.close() }
    expect([...storage.getCurrentNodeTexts("positioned-text")]).toEqual([["pg002", "{\"v\":1}"], ["pg003", "null"]])
    expect(storage.getLatestNodeData("positioned-text", "pg001")).toBeNull()
    expect(storage.getLatestNodeData("positioned-text", "pg002")?.data).toEqual({ v: 1 })
    storage.close()
  })
})

describe("storedPageReads", () => {
  it("reads pages, images and current node texts over a read-only connection exactly as the storage does", () => {
    const { storage, paths } = createTempStorage()
    storage.putExtractedPage(makePage(2))
    storage.putExtractedPage(makePage(1))
    storage.putNodeData("positioned-text", "pg001", { v: 1 })
    storage.putNodeData("positioned-text", "pg001", { v: 2 })
    const expected = {
      pages: storage.getPages(),
      images: storage.getImagesBySource(["page", "extract"]),
      texts: [...storage.getCurrentNodeTexts("positioned-text")],
    }
    storage.close()

    const before = fs.readFileSync(paths.dbPath)
    const db = openBookDbReadOnly(paths.dbPath)
    try {
      const reads = storedPageReads(db)
      const actual = reads.readSnapshot(() => ({
        pages: reads.getPages(),
        images: reads.getImagesBySource(["page", "extract"]),
        texts: [...reads.getCurrentNodeTexts("positioned-text")],
      }))
      expect(actual).toEqual(expected)
      expect(expected.pages.map((page) => page.pageId)).toEqual(["pg001", "pg002"])
      expect(expected.texts).toEqual([["pg001", JSON.stringify({ v: 2 })]])
      expect(() => reads.readSnapshot(() => Promise.resolve(1))).toThrow("Read snapshots must be synchronous")
      // A failed snapshot leaves no transaction open, and one inside another is part of it.
      expect(reads.readSnapshot(() => reads.getPages().length)).toBe(2)
      expect(reads.readSnapshot(() => reads.readSnapshot(() => reads.getPages().length))).toBe(2)
      // A read that throws ends its snapshot, and its own error is the one the caller gets.
      const failure = new Error("read failed")
      expect(() => reads.readSnapshot(() => { throw failure })).toThrow(failure)
      expect(db.inTransaction).toBe(false)
      // Each snapshot is a transaction of its own, before and after a nested one, and none stays open.
      for (let run = 0; run < 2; run++) {
        expect(reads.readSnapshot(() => db.inTransaction)).toBe(true)
        expect(db.inTransaction).toBe(false)
      }
    } finally {
      db.close()
    }
    expect(fs.readFileSync(paths.dbPath).equals(before)).toBe(true)
  })
})
