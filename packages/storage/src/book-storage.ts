import { preserveContentIdentityAcrossTelemetry } from "./book-content-identity.js"
import { storeImmutableAsset } from "./immutable-assets.js"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import type sqlite from "node-sqlite3-wasm"
import type { ExtractedPage, ExtractedImage } from "@adt/pdf"
import type { LlmLogEntry } from "@adt/llm"
import { ACCEPTED_LLM_CACHE_NODE, STORYBOARD_GENERATION_EVIDENCE_NODE, TranslatedImageAsset, imageFileExtension, parseBookLabel, CATALOG_OUTPUT_NODES, ELEMENT_AUDIO_NODE, STAGE_OUTPUT_NODES, PIPELINE, EXTRACT_OWNED_NODES, type StepWarning } from "@adt/types"
import type { Storage, PageData, ImageData, NodeDataRow, CroppedImageInput, SegmentedImageInput, SignLanguageVideoData, TranslatedImageInput, StepRunRow } from "./storage.js"
import { assertRecoveryCopyReady, openBookDb } from "./db.js"
import { readCurrentNodeRow } from "./node-current.js"
import { historyBookId, insertNodeVersion, checkpointBeforeRetirement, readIdentityHistory, readIdentityHistoryIds } from "./history-evidence.js"
import { parseHistoricalPayload } from "./history-integrity.js"
import { assertHistoryEvidence } from "./history-schema.js"
import { invalidateSectioningLifecycle } from "./sectioning-transition.js"
import { inspectExtractOnly, readExtractContentToken } from "./extract-only.js"
import { setupNoteImageHashes } from "./setup-notes.js"
import { readStepWarnings, stepWarningsEnvelope } from "./step-warnings.js"
import { EDITED_IMAGE_PROVENANCE_NODE, EditedImageProvenance, GENERATED_IMAGE_PROVENANCE_NODE, GeneratedImageProvenance } from "@adt/types"

const storageDirectories = new WeakMap<Storage, string>()
const EXTRACT_STEPS: string[] = PIPELINE.find((stage) => stage.name === "extract")!.steps.map((step) => step.name)
const EXTRACT_NODE_LIST = EXTRACT_OWNED_NODES.map(() => "?").join(", ")

export interface BookPaths {
  bookDir: string
  dbPath: string
  imagesDir: string
  debugImagesDir: string
  videosDir: string
}

export function resolveBookPaths(label: string, booksRoot: string): BookPaths {
  const safeLabel = parseBookLabel(label)
  const resolvedRoot = path.resolve(booksRoot)
  const bookDir = path.resolve(resolvedRoot, safeLabel)

  ensureWithinRoot(bookDir, resolvedRoot)

  return {
    bookDir,
    dbPath: path.join(bookDir, `${safeLabel}.db`),
    imagesDir: path.join(bookDir, "images"),
    debugImagesDir: path.join(bookDir, ".debug-images"),
    videosDir: path.join(bookDir, "videos"),
  }
}

export function createBookStorage(label: string, booksRoot: string): Storage {
  const paths = resolveBookPaths(label, booksRoot)
  assertRecoveryCopyReady(paths.bookDir)

  fs.mkdirSync(paths.bookDir, { recursive: true })
  fs.mkdirSync(paths.imagesDir, { recursive: true })
  fs.mkdirSync(paths.debugImagesDir, { recursive: true })
  fs.mkdirSync(paths.videosDir, { recursive: true })

  const db = openBookDb(paths.dbPath)
  let transactionDepth = 0

  const transaction = <T>(operation: () => T, mode: "IMMEDIATE" | "DEFERRED" = "IMMEDIATE"): T => {
    // All Storage methods share this connection, so nested operations are
    // already part of the outer transaction. The outermost call alone owns
    // BEGIN/COMMIT/ROLLBACK.
    if (transactionDepth > 0) return operation()

    db.exec(`BEGIN ${mode}`)
    transactionDepth = 1
    try {
      const result = operation()
      db.exec("COMMIT")
      return result
    } catch (err) {
      db.exec("ROLLBACK")
      throw err
    } finally {
      transactionDepth = 0
    }
  }

  const telemetryRun = (table: "step_runs" | "llm_log", sql: string, values: Parameters<sqlite.Database["run"]>[1]) => {
    const write = () => { db.run(sql, values) }
    // An outer transaction may contain content writes. Custom triggers also
    // make a nominal telemetry statement untrustworthy for proof reuse.
    if (transactionDepth || db.all("SELECT 1 FROM sqlite_master WHERE type='trigger' AND tbl_name=? LIMIT 1", [table]).length) write()
    else preserveContentIdentityAcrossTelemetry(paths.dbPath, write)
  }

  /** SPEC-0011 AC-12: one new image row and its generation or edit record, in one transaction. */
  const putImageWithRecord = (node: string, kind: string, record: GeneratedImageProvenance | EditedImageProvenance): void => {
    transaction(() => {
      const filePath = path.resolve(paths.bookDir, record.asset.relativePath)
      ensureWithinRoot(filePath, paths.bookDir)
      if (createHash("sha256").update(fs.readFileSync(filePath)).digest("hex") !== record.asset.sha256) {
        throw new Error(`${kind} image bytes do not match their record`)
      }
      // A certified id is never reused: no row and no generation or edit record history for it.
      if (db.get("SELECT 1 FROM images WHERE image_id = ?", [record.imageId])
        || db.get("SELECT 1 FROM node_data WHERE node IN (?, ?) AND item_id = ?", [GENERATED_IMAGE_PROVENANCE_NODE, EDITED_IMAGE_PROVENANCE_NODE, record.imageId])) {
        throw new Error(`${kind} image id already used: ${record.imageId}`)
      }
      db.run(
        `INSERT INTO images (image_id, page_id, path, hash, width, height, source) VALUES (?, ?, ?, ?, ?, ?, 'crop')`,
        [record.imageId, record.pageId, record.asset.relativePath, record.asset.sha256.slice(0, 16), record.asset.width, record.asset.height],
      )
      storage.putNodeData(node, record.imageId, record)
    })
  }

  const storage: Storage = {
    bookDir: paths.bookDir,
    getBookIdentity: () => db.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='history_identity'") ? historyBookId(db) : null,
    inspectExtractOnly: () => transaction(() => inspectExtractOnly(paths.bookDir, db), "DEFERRED"),
    readExtractContentToken: () => transaction(() => readExtractContentToken(paths.bookDir, db), "DEFERRED"),
    transaction,
    readIdentityHistory: (nodes, itemId) => transaction(() => readIdentityHistory(db, nodes, itemId), "DEFERRED"),
    assertHistoryEvidence: () => transaction(() => assertHistoryEvidence(db), "DEFERRED"),
    readIdentityHistoryIds: (nodes, project, itemId) => transaction(() => readIdentityHistoryIds(db, nodes, paths.dbPath, project, itemId), "DEFERRED"),
    readSnapshot: (operation) => transaction(() => {
      const result = operation()
      if (result && typeof (result as { then?: unknown }).then === "function") throw new Error("Read snapshots must be synchronous")
      return result
    }, "DEFERRED"),

    clearExtractedData(): void {
      transaction(() => checkpointBeforeRetirement(db))
      clearImageFiles(paths.imagesDir)
      // The assistant's page images stay with its LLM log rows, which Extract keeps too.
      const setupImages = setupNoteImageHashes(db)
      clearImageFiles(paths.debugImagesDir, (file) => isSetupDebugImage(file, setupImages))
      clearExtractedRows(db)
    },

    resetExtractData(): void {
      transaction(() => {
        for (const table of ["node_data", "node_current"]) db.run(`DELETE FROM ${table} WHERE node IN (${EXTRACT_NODE_LIST})`, [...EXTRACT_OWNED_NODES])
        db.run("DELETE FROM images")
        db.run("DELETE FROM pages")
        db.run(`DELETE FROM step_runs WHERE step IN (${EXTRACT_STEPS.map(() => "?").join(", ")})`, EXTRACT_STEPS)
      })
      clearImageFiles(paths.imagesDir)
      // The assistant's page images stay with its LLM log rows, which Extract keeps too.
      const setupImages = setupNoteImageHashes(db)
      clearImageFiles(paths.debugImagesDir, (file) => isSetupDebugImage(file, setupImages))
    },

    findExtractResetLeftover: () => transaction(() => {
      for (const table of ["pages", "images"]) if (db.get(`SELECT 1 FROM ${table} LIMIT 1`)) return `table:${table}`
      for (const table of ["node_data", "node_current"]) {
        const row = db.get(`SELECT node FROM ${table} WHERE node IN (${EXTRACT_NODE_LIST}) LIMIT 1`, [...EXTRACT_OWNED_NODES]) as { node: string } | null
        if (row) return `node:${row.node}`
      }
      if (fs.readdirSync(paths.imagesDir).length) return `directory:${path.basename(paths.imagesDir)}`
      const setupImages = setupNoteImageHashes(db)
      if (fs.readdirSync(paths.debugImagesDir, { withFileTypes: true }).some((entry) => !entry.isFile() || !isSetupDebugImage(entry.name, setupImages))) {
        return `directory:${path.basename(paths.debugImagesDir)}`
      }
      return null
    }, "DEFERRED"),

    countExtractDiscards: () => transaction(() => {
      const count = (sql: string) => (db.get(`SELECT COUNT(*) AS n FROM ${sql}`) as { n: number }).n
      return {
        pages: count("pages"),
        // A page's own render (`<pageId>_page`) is the page, counted above.
        extractedImages: count("images WHERE source IN ('page', 'extract') AND image_id != page_id || '_page'"),
        addedImages: count("images WHERE source IN ('crop', 'segment', 'upload')"),
      }
    }, "DEFERRED"),

    clearNodesByType(nodes: string[], itemId?: string): void {
      if (nodes.length === 0) return
      // Authored content has no catalog home: never clear it through any list,
      // including a named list assembled elsewhere (SPEC-0014, ADR-028).
      if (nodes.includes(ELEMENT_AUDIO_NODE)) {
        throw new Error(`${ELEMENT_AUDIO_NODE} is authored content and cannot be cleared`)
      }
      if (STAGE_OUTPUT_NODES.sectioning.some((node) => nodes.includes(node))) {
        invalidateSectioningLifecycle(paths.bookDir, PIPELINE.find((stage) => stage.name === "sectioning")!.steps.map((step) => step.name))
      }
      transaction(() => {
        // Quiz history is also the permanent record of spent catalog/audio
        // identities. Invalidate its current output, never erase that record.
        if (nodes.includes("quiz-generation")) invalidateQuizOutput(db, itemId)
        const deletable = nodes.filter((node) => node !== "quiz-generation" && !CATALOG_OUTPUT_NODES.includes(node))
        if (deletable.length === 0) return
        const placeholders = deletable.map(() => "?").join(", ")
        // Invalidate active output through a new version; never erase history.
        const items = db.all(`SELECT node, item_id, MAX(version) AS version FROM node_data WHERE node IN (${placeholders})${itemId === undefined ? "" : " AND item_id = ?"} GROUP BY node, item_id`, itemId === undefined ? deletable : [...deletable, itemId]) as Array<{ node: string; item_id: string; version: number }>
        for (const item of items) {
          if (!readCurrentNodeRow(db, item.node, item.item_id)) continue
          insertNodeVersion(db, item.node, item.item_id, item.version + 1, null)
          db.run("INSERT INTO node_current (node, item_id, version) VALUES (?, ?, ?) ON CONFLICT (node, item_id) DO UPDATE SET version = excluded.version", [item.node, item.item_id, item.version + 1])
        }
      })
    },

    putExtractedPage(page: ExtractedPage): void {
      db.run(
        `INSERT INTO pages (page_id, page_number, text)
         VALUES (?, ?, ?)
         ON CONFLICT (page_id) DO UPDATE SET
           page_number = excluded.page_number,
           text = excluded.text`,
        [page.pageId, page.pageNumber, page.text]
      )

      writeImage(db, paths.imagesDir, page.pageImage, page.pageId, "extract")

      for (const img of page.images) {
        writeImage(db, paths.imagesDir, img, page.pageId, "extract")
      }
    },

    deletePage(pageId: string): void {
      transaction(() => checkpointBeforeRetirement(db, pageId))
      const rows = db.all("SELECT path FROM images WHERE page_id = ?", [pageId]) as Array<{
        path: string
      }>
      for (const r of rows) {
        try {
          const filePath = path.resolve(paths.bookDir, r.path)
          ensureWithinRoot(filePath, paths.bookDir)
          if (fs.existsSync(filePath)) fs.rmSync(filePath)
        } catch {
          // Best effort — the DB rows are removed regardless.
        }
      }
      transaction(() => {
        // This existing destructive page retirement may later recreate the same
        // ID with version 1. Tombstone current receipts, retaining history,
        // so a different page incarnation cannot borrow them or fail their CAS.
        // Book-level exact-request cache responses/masks remain untouched.
        const retiredEvidence = db.all(
          "SELECT DISTINCT item_id FROM node_data WHERE node = ? AND CASE WHEN json_valid(item_id) THEN json_extract(item_id, '$[0]') END = ?",
          [STORYBOARD_GENERATION_EVIDENCE_NODE, pageId],
        ) as Array<{ item_id: string }>
        for (const row of retiredEvidence) this.clearNodesByType([STORYBOARD_GENERATION_EVIDENCE_NODE], row.item_id)
        db.run("DELETE FROM images WHERE page_id = ?", [pageId])
        db.run("DELETE FROM pages WHERE page_id = ?", [pageId])
        db.run("DELETE FROM node_data WHERE item_id = ?", [pageId])
        db.run("DELETE FROM node_current WHERE item_id = ?", [pageId])
      })
    },

    getPages(): PageData[] {
      const rows = db.all(
        "SELECT page_id, page_number, text FROM pages ORDER BY page_number"
      ) as Array<{ page_id: string; page_number: number; text: string }>
      return rows.map((r) => ({
        pageId: r.page_id,
        pageNumber: r.page_number,
        text: r.text,
      }))
    },

    getPageImageBase64(pageId: string): string {
      const rows = db.all(
        "SELECT path FROM images WHERE image_id = ?",
        [`${pageId}_page`]
      ) as Array<{ path: string }>
      if (rows.length === 0) {
        throw new Error(`No page image found for ${pageId}`)
      }
      const filePath = path.resolve(paths.bookDir, rows[0].path)
      ensureWithinRoot(filePath, paths.bookDir)
      return fs.readFileSync(filePath).toString("base64")
    },

    getImageBase64(imageId: string): string {
      const rows = db.all(
        "SELECT path FROM images WHERE image_id = ?",
        [imageId]
      ) as Array<{ path: string }>
      if (rows.length === 0) {
        throw new Error(`No image found for ${imageId}`)
      }
      const filePath = path.resolve(paths.bookDir, rows[0].path)
      ensureWithinRoot(filePath, paths.bookDir)
      return fs.readFileSync(filePath).toString("base64")
    },

    getImageDimensions(imageId: string): { width: number; height: number } | null {
      const rows = db.all(
        "SELECT width, height FROM images WHERE image_id = ?",
        [imageId]
      ) as Array<{ width: number; height: number }>
      if (rows.length === 0) return null
      return { width: rows[0].width, height: rows[0].height }
    },

    getImageMeta(imageId: string): { pageId: string; relativePath: string; hash: string; width: number; height: number } | null {
      const rows = db.all(
        "SELECT page_id, path, hash, width, height FROM images WHERE image_id = ?",
        [imageId]
      ) as Array<{ page_id: string; path: string; hash: string; width: number; height: number }>
      if (rows.length === 0) return null
      return { pageId: rows[0].page_id, relativePath: rows[0].path, hash: rows[0].hash, width: rows[0].width, height: rows[0].height }
    },

    getPageImages(pageId: string, includeStoredAsset = false): ImageData[] {
      const rows = db.all(
        "SELECT image_id, width, height, path, hash, source, render_method, bounds_x, bounds_y, bounds_w, bounds_h FROM images WHERE page_id = ? ORDER BY image_id",
        [pageId]
      ) as Array<{
        image_id: string
        path: string
        hash: string
        source: string
        width: number
        height: number
        render_method: string | null
        bounds_x: number | null
        bounds_y: number | null
        bounds_w: number | null
        bounds_h: number | null
      }>
      return rows.map((r) => {
        const image: ImageData = {
          imageId: r.image_id,
          ...(includeStoredAsset && { storedAsset: { relativePath: r.path, hash: r.hash, source: r.source } }),
          width: r.width,
          height: r.height,
          renderMethod: r.render_method as ImageData["renderMethod"],
        }
        if (r.hash) image.hash = r.hash
        if (r.bounds_x !== null && r.bounds_y !== null && r.bounds_w !== null && r.bounds_h !== null) {
          image.bounds = { x: r.bounds_x, y: r.bounds_y, width: r.bounds_w, height: r.bounds_h }
        }
        return image
      })
    },

    putCroppedImage(input: CroppedImageInput): void {
      const cropId = `${input.imageId}_crop_v${input.version}`
      const filename = `${cropId}.png`
      fs.writeFileSync(path.join(paths.imagesDir, filename), input.buffer)

      db.run(
        `INSERT INTO images
           (image_id, page_id, path, hash, width, height, source)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (image_id) DO UPDATE SET
           page_id = excluded.page_id,
           path = excluded.path,
           hash = excluded.hash,
           width = excluded.width,
           height = excluded.height,
           source = excluded.source`,
        [
          cropId,
          input.pageId,
          `images/${filename}`,
          hashBuffer(input.buffer),
          input.width,
          input.height,
          "crop",
        ]
      )
    },

    putSegmentedImage(input: SegmentedImageInput): void {
      const segIndex = String(input.segmentIndex).padStart(3, "0")
      const segId = `${input.sourceImageId}_seg${segIndex}_v${input.version}`
      const filename = `${segId}.png`
      fs.writeFileSync(path.join(paths.imagesDir, filename), input.buffer)

      const b = input.bounds
      db.run(
        `INSERT INTO images
           (image_id, page_id, path, hash, width, height, source, bounds_x, bounds_y, bounds_w, bounds_h)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (image_id) DO UPDATE SET
           page_id = excluded.page_id,
           path = excluded.path,
           hash = excluded.hash,
           width = excluded.width,
           height = excluded.height,
           source = excluded.source,
           bounds_x = excluded.bounds_x,
           bounds_y = excluded.bounds_y,
           bounds_w = excluded.bounds_w,
           bounds_h = excluded.bounds_h`,
        [
          segId,
          input.pageId,
          `images/${filename}`,
          hashBuffer(input.buffer),
          input.width,
          input.height,
          "segment",
          b ? b.x : null,
          b ? b.y : null,
          b ? b.width : null,
          b ? b.height : null,
        ]
      )
    },

    putTranslatedImage(input: TranslatedImageInput): string {
      return transaction(() => {
      const safeLang = input.languageCode.replace(/[^a-zA-Z0-9-]/g, "_")
      const newImageId = `${input.sourceImageId}_tr_${safeLang}`
      const extension = imageFileExtension(input.mimeType)
      const asset = storeImmutableAsset(paths.bookDir, ["images"], newImageId, extension, input.buffer)
      const filename = asset.fileName
      const legacy = db.all("SELECT * FROM images WHERE image_id = ?", [newImageId]) as Array<{ path: string; hash: string; width: number; height: number; page_id: string }>
      if (legacy[0] && !this.getLatestNodeData("image-translation", newImageId)) {
        const old = legacy[0]
        const root = fs.realpathSync(paths.bookDir)
        const file = fs.realpathSync(path.resolve(root, old.path))
        const relative = path.relative(root, file)
        if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Legacy image path escapes book")
        const bytes = fs.readFileSync(file)
        if (createHash("sha256").update(bytes).digest("hex").slice(0, old.hash.length) !== old.hash) throw new Error("Legacy image bytes changed before snapshot")
        const snapshot = storeImmutableAsset(paths.bookDir, ["images"], newImageId, path.extname(file).slice(1), bytes)
        this.putNodeData("image-translation", newImageId, { imageId: newImageId, sourceImageId: input.sourceImageId, language: input.languageCode,
          relativePath: `images/${snapshot.fileName}`, hash: snapshot.contentHash, width: old.width, height: old.height, pageId: old.page_id })
      }

      db.run(
        `INSERT INTO images
           (image_id, page_id, path, hash, width, height, source)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (image_id) DO UPDATE SET
           page_id = excluded.page_id,
           path = excluded.path,
           hash = excluded.hash,
           width = excluded.width,
           height = excluded.height,
           source = excluded.source`,
        [
          newImageId,
          input.pageId,
          `images/${filename}`,
          hashBuffer(input.buffer),
          input.width,
          input.height,
          "translate",
        ]
      )
      this.putNodeData("image-translation", newImageId, { imageId: newImageId, sourceImageId: input.sourceImageId, language: input.languageCode,
        relativePath: `images/${filename}`, hash: asset.contentHash, width: input.width, height: input.height, pageId: input.pageId, source: "ai", input: input.input,
        // Evidence of the admitted prompt, only with the output's input evidence.
        ...(input.input && input.promptInput ? { promptInput: input.promptInput } : {}) })
      return newImageId
      })
    },

    clearTranslatedImages(filter?: { sourceImageIds?: string[]; languageCodes?: string[] }): void {
      transaction(() => {
      const conditions: string[] = ["source = 'translate'"]
      const params: string[] = []

      if (filter?.sourceImageIds && filter.sourceImageIds.length > 0) {
        const likeClauses = filter.sourceImageIds.map(() => "image_id LIKE ?").join(" OR ")
        conditions.push(`(${likeClauses})`)
        for (const id of filter.sourceImageIds) {
          params.push(`${id}_tr_%`)
        }
      }

      if (filter?.languageCodes && filter.languageCodes.length > 0) {
        const langLikes = filter.languageCodes.map(() => "image_id LIKE ?").join(" OR ")
        conditions.push(`(${langLikes})`)
        for (const lang of filter.languageCodes) {
          const safeLang = lang.replace(/[^a-zA-Z0-9-]/g, "_")
          params.push(`%_tr_${safeLang}`)
        }
      }

      const where = conditions.join(" AND ")
      const rows = db.all(
        `SELECT image_id, path FROM images WHERE ${where}`,
        params
      ) as Array<{ image_id: string; path: string }>

      // Removing an active variant never deletes files referenced by history.
      for (const row of rows) this.putNodeData("image-translation", row.image_id, null)

      if (rows.length > 0) {
        db.run(`DELETE FROM images WHERE ${where}`, params)
      }
      })
    },

    putNodeData(node: string, itemId: string, data: unknown): number {
      return transaction(() => {
      const rows = db.all(
        "SELECT MAX(version) as max_version FROM node_data WHERE node = ? AND item_id = ?",
        [node, itemId]
      ) as Array<{ max_version: number | null }>
      const nextVersion = (rows[0]?.max_version ?? 0) + 1
      insertNodeVersion(db, node, itemId, nextVersion, JSON.stringify(data))
      // A new write becomes the current version.
      db.run(
        `INSERT INTO node_current (node, item_id, version) VALUES (?, ?, ?)
         ON CONFLICT (node, item_id) DO UPDATE SET version = excluded.version`,
        [node, itemId, nextVersion]
      )
      return nextVersion
      })
    },

    /** Point (node, itemId) at an existing version. Returns false if that
     *  version doesn't exist. Does NOT create a new version — this is how a
     *  user rolls back to a prior version without appending a duplicate. */
    setCurrentNodeVersion(node: string, itemId: string, version: number): boolean {
      return transaction(() => {
      const exists = db.all(
        "SELECT 1 FROM node_data WHERE node = ? AND item_id = ? AND version = ? LIMIT 1",
        [node, itemId, version]
      )
      if (exists.length === 0) return false
      if (node === "image-translation") {
        const rows = db.all("SELECT data FROM node_data WHERE node = ? AND item_id = ? AND version = ?", [node, itemId, version]) as Array<{ data: string }>
        const manifest = TranslatedImageAsset.nullable().parse(JSON.parse(rows[0].data))
        if (manifest) {
          const root = fs.realpathSync(paths.bookDir)
          const file = fs.realpathSync(path.resolve(root, manifest.relativePath))
          const relative = path.relative(root, file)
          if (relative.startsWith("..") || path.isAbsolute(relative) || createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, manifest.hash.length) !== manifest.hash) throw new Error("Historical image asset is missing or changed")
          db.run(`INSERT INTO images (image_id, page_id, path, hash, width, height, source) VALUES (?, ?, ?, ?, ?, ?, 'translate')
            ON CONFLICT(image_id) DO UPDATE SET page_id=excluded.page_id, path=excluded.path, hash=excluded.hash, width=excluded.width, height=excluded.height, source='translate'`,
            [itemId, manifest.pageId, manifest.relativePath, manifest.hash, manifest.width, manifest.height])
        } else db.run("DELETE FROM images WHERE image_id = ? AND source = 'translate'", [itemId])
      }
      db.run(
        `INSERT INTO node_current (node, item_id, version) VALUES (?, ?, ?)
         ON CONFLICT (node, item_id) DO UPDATE SET version = excluded.version`,
        [node, itemId, version]
      )
      return true
      })
    },

    /** The active version pointer for (node, itemId), or null when unset
     *  (in which case current == MAX(version)). */
    getSelectedNodeVersion(node: string, itemId: string): number | null {
      return readCurrentNodeRow(db, node, itemId, { includeInvalidated: true })?.version ?? null
    },

    getCurrentNodeVersion(node: string, itemId: string): number | null {
      const rows = db.all(
        "SELECT version FROM node_current WHERE node = ? AND item_id = ?",
        [node, itemId]
      ) as Array<{ version: number }>
      return rows[0]?.version ?? null
    },

    putGeneratedImage(input: GeneratedImageProvenance): void {
      putImageWithRecord(GENERATED_IMAGE_PROVENANCE_NODE, "Generated", GeneratedImageProvenance.parse(input))
    },

    putEditedImage(input: EditedImageProvenance): void {
      putImageWithRecord(EDITED_IMAGE_PROVENANCE_NODE, "Edited", EditedImageProvenance.parse(input))
    },

    markStepStarted(step: string): void {
      telemetryRun("step_runs",
        `INSERT INTO step_runs (step, status, started_at) VALUES (?, 'running', ?)
         ON CONFLICT (step) DO UPDATE SET status='running', started_at=excluded.started_at, completed_at=NULL, error=NULL, message=NULL, warnings=NULL`,
        [step, new Date().toISOString()]
      )
    },

    markStepCompleted(step: string, message?: string, warnings?: StepWarning[]): void {
      // One timestamp, written twice in one statement: the envelope's stamp is
      // what tells this completion apart from a later one by an older app.
      // Every completion gets an envelope (empty when clean) and sets message,
      // so nothing from an earlier run is carried forward (SPEC-0021, §Step warnings).
      const completedAt = new Date().toISOString()
      telemetryRun("step_runs",
        `INSERT INTO step_runs (step, status, completed_at, message, warnings) VALUES (?, 'done', ?, ?, ?)
         ON CONFLICT (step) DO UPDATE SET status='done', completed_at=excluded.completed_at, message=excluded.message, warnings=excluded.warnings`,
        [step, completedAt, message ?? null, JSON.stringify(stepWarningsEnvelope(completedAt, warnings))]
      )
    },

    // A skipped step keeps its free-text message, as before; it never has warnings.
    markStepSkipped(step: string, message?: string): void {
      telemetryRun("step_runs",
        `INSERT INTO step_runs (step, status, completed_at, message) VALUES (?, 'skipped', ?, ?)
         ON CONFLICT (step) DO UPDATE SET status='skipped', completed_at=excluded.completed_at, message=excluded.message, warnings=NULL`,
        [step, new Date().toISOString(), message ?? null]
      )
    },

    recordStepError(step: string, error: string): void {
      telemetryRun("step_runs",
        `INSERT INTO step_runs (step, status, error) VALUES (?, 'error', ?)
         ON CONFLICT (step) DO UPDATE SET status='error', error=excluded.error, warnings=NULL`,
        [step, error]
      )
    },

    updateStepMessage(step: string, message: string): void {
      telemetryRun("step_runs",
        `INSERT INTO step_runs (step, status, message) VALUES (?, 'running', ?)
         ON CONFLICT (step) DO UPDATE SET message=excluded.message`,
        [step, message]
      )
    },

    getStepRuns(): StepRunRow[] {
      const rows = db.all("SELECT step, status, error, message, completed_at, warnings FROM step_runs") as Array<{
        step: string; status: string; error: string | null; message: string | null; completed_at: string | null; warnings: string | null
      }>
      return rows.map(({ completed_at, warnings, ...row }) => ({
        ...row,
        ...readStepWarnings({ step: row.step, status: row.status, completedAt: completed_at, message: row.message, stored: warnings }),
      }))
    },

    clearStepRuns(steps: string[]): void {
      if (steps.length === 0) return
      invalidateSectioningLifecycle(paths.bookDir, steps)
      const placeholders = steps.map(() => "?").join(", ")
      db.run(`DELETE FROM step_runs WHERE step IN (${placeholders})`, steps)
    },

    clearRunningStepRuns(): void {
      db.run("DELETE FROM step_runs WHERE status = 'running'")
    },

    /** The newest write to any node but the `excluded` ones — a single number that moves
     *  whenever a pipeline step or a manual edit stores something, and stays put otherwise. */
    latestNodeWriteExcluding(...excluded: string[]): number | null {
      const filter = excluded.length > 0 ? ` WHERE node NOT IN (${excluded.map(() => "?").join(", ")})` : ""
      const rows = db.all(
        `SELECT MAX(rowid) AS latest FROM node_data${filter}`,
        excluded,
      ) as Array<{ latest: number | null }>
      return rows[0]?.latest ?? null
    },

    /** Returns the *current* version's row — the version pointed at by
     *  node_current, or MAX(version) when no pointer is set (or it dangles). */
    getLatestNodeData(node: string, itemId: string): NodeDataRow | null {
      const row = readCurrentNodeRow(db, node, itemId)
      if (!row) return null
      return {
        version: row.version,
        data: JSON.parse(row.data),
      }
    },

    getAllNodeVersionsRaw(node: string, itemId: string): Array<{ version: number; data: string | null }> {
      return db.all(
        "SELECT version, data FROM node_data WHERE node = ? AND item_id = ? ORDER BY version",
        [node, itemId]
      ) as Array<{ version: number; data: string | null }>
    },

    getAllNodeVersions(node: string, itemId: string): NodeDataRow[] {
      const rows = db.all(
        "SELECT version, data FROM node_data WHERE node = ? AND item_id = ? ORDER BY version",
        [node, itemId]
      ) as Array<{ version: number; data: string | null }>
      return rows.map((row) => ({ version: row.version, data: parseHistoricalPayload(node, itemId, row.version, row.data) }))
    },

    getNodeItemIds(node: string): string[] {
      // node_data's primary key is (node, item_id, version), so this is a range
      // scan over one node's slice rather than a scan of the whole table.
      const rows = db.all(
        "SELECT DISTINCT item_id FROM node_data WHERE node = ? ORDER BY item_id",
        [node]
      ) as Array<{ item_id: string }>
      return rows.map((row) => row.item_id)
    },

    getNodeVersionFingerprint(excludeNodes: string[] = []): Array<{ node: string; itemId: string; version: number }> {
      // Fingerprint off the *current* version so switching back to an older
      // version invalidates downstream caches / packaged output.
      let sql = `SELECT nd.node AS node, nd.item_id AS item_id,
                   COALESCE(nc.version, MAX(nd.version)) AS version
                 FROM node_data nd
                 LEFT JOIN node_current nc ON nc.node = nd.node AND nc.item_id = nd.item_id`
      const params: string[] = []
      if (excludeNodes.length > 0) {
        sql += ` WHERE nd.node NOT IN (${excludeNodes.map(() => "?").join(", ")})`
        params.push(...excludeNodes)
      }
      sql += " GROUP BY nd.node, nd.item_id ORDER BY nd.node, nd.item_id"
      const rows = db.all(sql, params) as Array<{ node: string; item_id: string; version: number }>
      return rows.map((r) => ({ node: r.node, itemId: r.item_id, version: r.version }))
    },

    appendLlmLog(entry: LlmLogEntry): void {
      telemetryRun("llm_log",
        "INSERT INTO llm_log (request_id, timestamp, step, item_id, success, error_count, data) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [
          entry.requestId,
          entry.timestamp,
          entry.taskType,
          entry.pageId ?? "",
          entry.success ? 1 : 0,
          entry.errorCount,
          JSON.stringify(entry),
        ]
      )
    },

    putDebugImage(hash: string, data: Buffer): void {
      if (!/^[0-9a-f]{16}$/.test(hash)) {
        throw new Error(`Invalid debug image hash: ${hash}`)
      }
      const filePath = path.join(paths.debugImagesDir, `${hash}.png`)
      if (fs.existsSync(filePath)) return
      fs.writeFileSync(filePath, data)
    },

    clearDebugImages(): void {
      clearImageFiles(paths.debugImagesDir)
    },

    putSignLanguageVideo(videoId: string, buffer: Buffer, originalName: string, mimeType: string): void {
      const ext = mimeType === "video/webm" ? ".webm" : ".mp4"
      const filename = `${videoId}${ext}`
      const filePath = path.join(paths.videosDir, filename)
      fs.writeFileSync(filePath, buffer)
      try {
        db.run(
          `INSERT INTO sign_language_videos (video_id, section_id, path, original_name, mime_type, size_bytes, created_at)
           VALUES (?, NULL, ?, ?, ?, ?, ?)`,
          [videoId, `videos/${filename}`, originalName, mimeType, buffer.length, new Date().toISOString()]
        )
      } catch (err) {
        // Clean up the written file if DB insert fails
        try { fs.unlinkSync(filePath) } catch { /* ignore */ }
        throw err
      }
    },

    getSignLanguageVideos(): SignLanguageVideoData[] {
      const rows = db.all(
        "SELECT video_id, section_id, original_name, mime_type, size_bytes, created_at FROM sign_language_videos ORDER BY created_at"
      ) as Array<{ video_id: string; section_id: string | null; original_name: string; mime_type: string; size_bytes: number; created_at: string }>
      return rows.map((r) => ({
        videoId: r.video_id,
        sectionId: r.section_id,
        originalName: r.original_name,
        mimeType: r.mime_type,
        sizeBytes: r.size_bytes,
        createdAt: r.created_at,
      }))
    },

    assignSignLanguageVideo(videoId: string, sectionId: string | null): void {
      db.run("UPDATE sign_language_videos SET section_id = ? WHERE video_id = ?", [sectionId, videoId])
    },

    deleteSignLanguageVideo(videoId: string): void {
      const rows = db.all("SELECT path FROM sign_language_videos WHERE video_id = ?", [videoId]) as Array<{ path: string }>
      if (rows.length > 0) {
        const filePath = path.resolve(paths.bookDir, rows[0].path)
        if (filePath.startsWith(paths.bookDir + path.sep)) {
          try { fs.unlinkSync(filePath) } catch { /* file may already be gone */ }
        }
        db.run("DELETE FROM sign_language_videos WHERE video_id = ?", [videoId])
      }
    },

    getSignLanguageVideoPath(videoId: string): string | null {
      const rows = db.all("SELECT path FROM sign_language_videos WHERE video_id = ?", [videoId]) as Array<{ path: string }>
      if (rows.length === 0) return null
      const filePath = path.resolve(paths.bookDir, rows[0].path)
      if (!filePath.startsWith(paths.bookDir + path.sep)) return null
      return filePath
    },

    close(): void {
      db.close()
    },
  }
  storageDirectories.set(storage, paths.bookDir)
  return storage
}

function isSetupDebugImage(file: string, setupImages: Set<string>): boolean {
  return file.endsWith(".png") && setupImages.has(file.slice(0, -4))
}

function clearImageFiles(imagesDir: string, keep?: (file: string) => boolean): void {
  const imageFiles = fs.readdirSync(imagesDir, { withFileTypes: true })
  for (const entry of imageFiles) {
    if (entry.isFile() && keep?.(entry.name)) continue
    fs.rmSync(path.join(imagesDir, entry.name), {
      recursive: true,
      force: true,
    })
  }
}

function clearExtractedRows(db: sqlite.Database): void {
  db.exec("BEGIN IMMEDIATE")
  try {
    checkpointBeforeRetirement(db)
    invalidateQuizOutput(db)
    // Accepted exact-key responses/tombstones survive extraction reset just as
    // .cache does. Dropping only the overlay would revive superseded file hits.
    db.run("DELETE FROM node_data WHERE node NOT IN ('font-registry', 'font-assignment', 'quiz-generation', ?)", [ACCEPTED_LLM_CACHE_NODE])
    db.run("DELETE FROM node_current WHERE node NOT IN ('font-registry', 'font-assignment', 'quiz-generation', ?)", [ACCEPTED_LLM_CACHE_NODE])
    db.run("DELETE FROM images")
    db.run("DELETE FROM pages")
    db.run("DELETE FROM step_runs")
    db.exec("COMMIT")
  } catch (err) {
    db.exec("ROLLBACK")
    throw err
  }
}

/** Called inside the clearing transaction. The null version hides stale quiz
 * output after an upstream reset while retaining every version for allocation
 * and rollback. A repeated clear does not create another null version. */
function invalidateQuizOutput(db: sqlite.Database, selectedItemId?: string): void {
  const node = "quiz-generation"
  const items = db.all("SELECT DISTINCT item_id FROM node_data WHERE node = ?", [node]) as Array<{ item_id: string }>
  for (const { item_id: itemId } of items) {
    if (selectedItemId !== undefined && itemId !== selectedItemId) continue
    if (!readCurrentNodeRow(db, node, itemId)) continue
    const [{ version }] = db.all(
      "SELECT MAX(version) + 1 AS version FROM node_data WHERE node = ? AND item_id = ?",
      [node, itemId]
    ) as Array<{ version: number }>
    insertNodeVersion(db, node, itemId, version, "null")
    db.run(
      `INSERT INTO node_current (node, item_id, version) VALUES (?, ?, ?)
       ON CONFLICT (node, item_id) DO UPDATE SET version = excluded.version`,
      [node, itemId, version]
    )
  }
}

function writeImage(
  db: sqlite.Database,
  imagesDir: string,
  image: ExtractedImage,
  pageId: string,
  source: "page" | "extract" | "crop"
): void {
  const ext = image.format === "jpeg" ? "jpg" : "png"
  const filename = `${image.imageId}.${ext}`
  fs.writeFileSync(path.join(imagesDir, filename), image.buffer)

  db.run(
    `INSERT INTO images
       (image_id, page_id, path, hash, width, height, source, render_method, bounds_x, bounds_y, bounds_w, bounds_h)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (image_id) DO UPDATE SET
       page_id = excluded.page_id,
       path = excluded.path,
       hash = excluded.hash,
       width = excluded.width,
       height = excluded.height,
       source = excluded.source,
       render_method = excluded.render_method,
       bounds_x = excluded.bounds_x,
       bounds_y = excluded.bounds_y,
       bounds_w = excluded.bounds_w,
       bounds_h = excluded.bounds_h`,
    [
      image.imageId,
      pageId,
      `images/${filename}`,
      image.hash,
      image.width,
      image.height,
      source,
      image.renderMethod ?? null,
      image.bounds?.x ?? null,
      image.bounds?.y ?? null,
      image.bounds?.width ?? null,
      image.bounds?.height ?? null,
    ]
  )
}

function hashBuffer(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex").slice(0, 16)
}

function ensureWithinRoot(target: string, root: string): void {
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error("Resolved path escapes books root")
  }
}

export function getStorageBookDir(storage: Storage): string {
  const directory = storageDirectories.get(storage)
  if (!directory) throw new Error("Extraction requires book-backed storage")
  return directory
}
