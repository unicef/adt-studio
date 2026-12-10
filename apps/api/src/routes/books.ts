import fs from "node:fs"
import path from "node:path"
import { z } from "zod"
import { Hono } from "hono"
import { HTTPException } from "hono/http-exception"
import {
  parseBookLabel,
  PIPELINE,
  BookMetadata,
  LLMModelId,
  SpeechGenerationModelId,
  type AiModality,
} from "@adt/types"
import {
  AiProviderError,
  getDefaultProviderRegistry,
  resolveModelIdFor,
  type ProviderRegistry,
} from "@adt/llm"
import { CURRENT_VERSION_ORDER, openBookDb, createBookStorage } from "@adt/storage"
import { countPdfPages, renderPdfCover } from "@adt/pdf"
import { renderSourcePdfThumbnail, sourcePdfPageLayout, sourcePdfThumbnailTag } from "../services/source-pdf-thumbnails.js"
import { pageImageThumbnailTag, renderPageImageThumbnail } from "../services/page-image-thumbnails.js"
import { normalizeLocale, getBaseLanguage } from "@adt/pipeline"
import {
  listBooks,
  getBook,
  createBook,
  deleteBook,
  getBookConfig,
  updateBookConfig,
} from "../services/book-service.js"
import {
  prepareExport,
  exportProject,
  exportWebpub,
  exportScorm,
  exportAdt,
  exportEpub,
  exportPnld,
  type ExportFeatures,
  type ExportDefaultSettings,
  type ExportResult,
} from "../services/export-service.js"
import { importProject, previewImport } from "../services/import-service.js"
import {
  exportPart,
  importPart,
  previewImportPart,
  isPartArchive,
  previewMerge,
  mergePart,
  getPartInfo,
  computeSplitStatus,
} from "../services/part-service.js"
import type { TaskService } from "../services/task-service.js"

function assertModelSupported(
  registry: ProviderRegistry,
  modelId: string | undefined,
  modality: AiModality,
): void {
  if (!modelId) return
  try {
    resolveModelIdFor(registry, modelId, modality)
  } catch (error) {
    if (AiProviderError.is(error)) {
      throw new HTTPException(400, { message: error.message })
    }
    throw error
  }
}

const ImageThumbnailQuery = z.object({
  imageId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
  width: z.coerce
    .number()
    .int()
    .min(64)
    .max(1600)
    .default(300)
    .transform((width) => Math.ceil(width / 50) * 50),
})

const SourcePdfPageParam = z.coerce.number().int().min(1)

const SourcePdfThumbnailQuery = z.object({
  page: z.coerce.number().int().min(1),
  width: z.coerce
    .number()
    .int()
    .min(64)
    .max(1200)
    .default(300)
    .transform((width) => Math.ceil(width / 50) * 50),
})

const BookConfigUpdateRequest = z.object({
  config: z
    .object({
      default_model: LLMModelId.optional(),
      default_image_generation_model: LLMModelId.optional(),
      default_speech_generation_model: SpeechGenerationModelId.optional(),
    })
    .passthrough(),
})

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".dic": "application/octet-stream",
}

export function createBookRoutes(
  booksDir: string,
  webAssetsDir?: string,
  configPath?: string,
  taskService?: TaskService,
  registry: ProviderRegistry = getDefaultProviderRegistry(),
): Hono {
  const app = new Hono()

  app.get("/books", (c) => {
    const books = listBooks(booksDir)
    return c.json(books)
  })

  app.get("/books/:label", (c) => {
    const { label } = c.req.param()
    try {
      const book = getBook(label, booksDir)
      return c.json(book)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (message.includes("not found")) {
        throw new HTTPException(404, { message })
      }
      throw new HTTPException(400, { message })
    }
  })

  // GET /books/:label/source-pdf/info — Source PDF metadata (page count)
  // Used by surfaces (e.g. Extract landing page) that need a page-range upper
  // bound before extraction has run.
  app.get("/books/:label/source-pdf/info", (c) => {
    const { label } = c.req.param()
    let safeLabel: string
    try {
      safeLabel = parseBookLabel(label)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(400, { message })
    }
    const pdfPath = path.join(booksDir, safeLabel, `${safeLabel}.pdf`)
    if (!fs.existsSync(pdfPath)) {
      throw new HTTPException(404, { message: "Source PDF not found" })
    }
    try {
      const buffer = fs.readFileSync(pdfPath)
      const pageCount = countPdfPages(buffer)
      return c.json({ pageCount })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(500, { message: `Failed to read source PDF: ${message}` })
    }
  })

  // GET /books/:label/source-pdf/pages/:page/layout — Where text and pictures sit
  // on one source PDF page (page fractions, no AI), so Extract's landing can mark
  // up a page before extraction has run.
  app.get("/books/:label/source-pdf/pages/:page/layout", (c) => {
    const { label } = c.req.param()
    let safeLabel: string
    try {
      safeLabel = parseBookLabel(label)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(400, { message })
    }
    const parsed = SourcePdfPageParam.safeParse(c.req.param("page"))
    if (!parsed.success) {
      throw new HTTPException(400, { message: "Invalid page" })
    }
    const pdfPath = path.join(booksDir, safeLabel, `${safeLabel}.pdf`)
    if (!fs.existsSync(pdfPath)) {
      throw new HTTPException(404, { message: "Source PDF not found" })
    }
    try {
      c.header("Cache-Control", "private, max-age=3600")
      return c.json(sourcePdfPageLayout(pdfPath, parsed.data))
    } catch (err) {
      if (err instanceof RangeError) throw new HTTPException(404, { message: err.message })
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(500, { message: `Failed to read source PDF page: ${message}` })
    }
  })

  // GET /books/:label/source-pdf/pages/:page/thumbnail?width= — One page of the
  // source PDF as a JPEG, so the Extract landing can show the book before
  // extraction without shipping the whole PDF to the browser.
  app.get("/books/:label/source-pdf/pages/:page/thumbnail", (c) => {
    const { label } = c.req.param()
    let safeLabel: string
    try {
      safeLabel = parseBookLabel(label)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(400, { message })
    }
    const parsed = SourcePdfThumbnailQuery.safeParse({ page: c.req.param("page"), width: c.req.query("width") })
    if (!parsed.success) {
      throw new HTTPException(400, { message: "Invalid page or width" })
    }
    const pdfPath = path.join(booksDir, safeLabel, `${safeLabel}.pdf`)
    if (!fs.existsSync(pdfPath)) {
      throw new HTTPException(404, { message: "Source PDF not found" })
    }
    try {
      const tag = sourcePdfThumbnailTag(pdfPath, parsed.data.page, parsed.data.width)
      c.header("ETag", tag.etag)
      c.header("Cache-Control", "private, max-age=3600")
      const ifNoneMatch = c.req.header("If-None-Match")
      if (ifNoneMatch && ifNoneMatch.split(",").some((value) => value.trim().replace(/^W\//, "") === tag.etag)) {
        return c.body(null, 304)
      }
      const { jpeg } = renderSourcePdfThumbnail(pdfPath, parsed.data.page, parsed.data.width, tag)
      c.header("Content-Type", "image/jpeg")
      return c.body(new Uint8Array(jpeg))
    } catch (err) {
      if (err instanceof RangeError) throw new HTTPException(404, { message: err.message })
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(500, { message: `Failed to render source PDF page: ${message}` })
    }
  })

  // GET /books/:label/source-pdf — Stream the original source PDF inline so it
  // can be opened/viewed directly in the browser.
  app.get("/books/:label/source-pdf", (c) => {
    const { label } = c.req.param()
    let safeLabel: string
    try {
      safeLabel = parseBookLabel(label)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(400, { message })
    }
    const pdfPath = path.join(booksDir, safeLabel, `${safeLabel}.pdf`)
    if (!fs.existsSync(pdfPath)) {
      throw new HTTPException(404, { message: "Source PDF not found" })
    }
    try {
      const buffer = fs.readFileSync(pdfPath)
      c.header("Content-Type", "application/pdf")
      c.header(
        "Content-Disposition",
        `inline; filename="${safeLabel}.pdf"`,
      )
      c.header("Cache-Control", "private, max-age=3600")
      return c.body(buffer)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(500, { message: `Failed to read source PDF: ${message}` })
    }
  })

  app.post("/books", async (c) => {
    const formData = await c.req.formData()
    const label = formData.get("label")
    const pdf = formData.get("pdf")
    const configJson = formData.get("config")

    if (typeof label !== "string" || !label) {
      throw new HTTPException(400, { message: "label is required" })
    }
    if (!(pdf instanceof File)) {
      throw new HTTPException(400, { message: "pdf file is required" })
    }

    const pdfBuffer = Buffer.from(await pdf.arrayBuffer())
    const configOverrides = configJson
      ? (JSON.parse(configJson as string) as Record<string, unknown>)
      : undefined

    try {
      const book = createBook(label, pdfBuffer, booksDir, configOverrides)
      return c.json(book, 201)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (message.includes("already exists")) {
        throw new HTTPException(409, { message })
      }
      throw new HTTPException(400, { message })
    }
  })

  app.post("/books/preview-import", async (c) => {
    const formData = await c.req.formData()
    const zip = formData.get("zip")

    if (!(zip instanceof File)) {
      throw new HTTPException(400, { message: "zip file is required" })
    }

    const zipBuffer = Buffer.from(await zip.arrayBuffer())
    // A "part" archive (PDF + window + manifest, no DB) previews differently
    // from a full project; the response carries `isPart: true` to disambiguate.
    if (isPartArchive(zipBuffer)) {
      return c.json(previewImportPart(zipBuffer))
    }
    return c.json(previewImport(zipBuffer))
  })

  app.post("/books/import", async (c) => {
    const formData = await c.req.formData()
    const zip = formData.get("zip")

    if (!(zip instanceof File)) {
      throw new HTTPException(400, { message: "zip file is required" })
    }

    const zipBuffer = Buffer.from(await zip.arrayBuffer())
    const book = isPartArchive(zipBuffer)
      ? importPart(zipBuffer, booksDir)
      : await importProject(zipBuffer, booksDir)
    return c.json(book, 201)
  })

  // GET /books/:label/part-info — Manifest info if this book is an imported part
  app.get("/books/:label/part-info", (c) => {
    const { label } = c.req.param()
    return c.json(getPartInfo(label, booksDir))
  })

  // GET /books/:label/split-status — Exported-part ledger + merge coverage
  app.get("/books/:label/split-status", (c) => {
    const { label } = c.req.param()
    return c.json(computeSplitStatus(label, booksDir))
  })

  // POST /books/:label/preview-merge — Dry-run merge of a completed-part project
  app.post("/books/:label/preview-merge", async (c) => {
    const { label } = c.req.param()
    const formData = await c.req.formData()
    const zip = formData.get("zip")
    if (!(zip instanceof File)) {
      throw new HTTPException(400, { message: "zip file is required" })
    }
    const zipBuffer = Buffer.from(await zip.arrayBuffer())
    return c.json(previewMerge(label, booksDir, zipBuffer, configPath))
  })

  // POST /books/:label/merge — Merge a completed-part project into the book
  app.post("/books/:label/merge", async (c) => {
    const { label } = c.req.param()
    const formData = await c.req.formData()
    const zip = formData.get("zip")
    if (!(zip instanceof File)) {
      throw new HTTPException(400, { message: "zip file is required" })
    }
    const acknowledge = formData.get("acknowledgeSemanticsMismatch") === "true"
    const zipBuffer = Buffer.from(await zip.arrayBuffer())
    const result = mergePart(
      label,
      booksDir,
      zipBuffer,
      { acknowledgeSemanticsMismatch: acknowledge },
      configPath,
    )
    return c.json(result)
  })

  app.delete("/books/:label", (c) => {
    const { label } = c.req.param()
    try {
      deleteBook(label, booksDir)
      return c.json({ ok: true })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (message.includes("not found")) {
        throw new HTTPException(404, { message })
      }
      throw new HTTPException(400, { message })
    }
  })

  // GET /books/:label/config — Return book-level config overrides
  app.get("/books/:label/config", (c) => {
    const { label } = c.req.param()
    try {
      const config = getBookConfig(label, booksDir)
      return c.json({ config: config ?? {} })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (message.includes("not found")) {
        throw new HTTPException(404, { message })
      }
      throw new HTTPException(400, { message })
    }
  })

  // PUT /books/:label/config — Update book-level config overrides
  app.put("/books/:label/config", async (c) => {
    const { label } = c.req.param()
    const parsed = BookConfigUpdateRequest.safeParse(await c.req.json())
    if (!parsed.success) {
      throw new HTTPException(400, { message: "config object is required" })
    }
    const body = parsed.data

    assertModelSupported(registry, body.config.default_model, "structured-text")
    assertModelSupported(registry, body.config.default_image_generation_model, "image")

    try {
      // A part's page window is fixed — never let a config update move it.
      const partInfo = getPartInfo(label, booksDir)
      const config = partInfo
        ? { ...body.config, start_page: partInfo.range.startPage, end_page: partInfo.range.endPage }
        : body.config
      updateBookConfig(label, booksDir, config)
      const updated = getBookConfig(label, booksDir)
      return c.json({ config: updated ?? {} })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (message.includes("not found")) {
        throw new HTTPException(404, { message })
      }
      throw new HTTPException(400, { message })
    }
  })

  // PUT /books/:label/metadata — Update editable book metadata
  //
  // Only title/authors/publisher/language_code are user-editable; cover_page_number
  // and reasoning are preserved by merging onto the stored metadata. Changing the
  // language invalidates every downstream LLM-derived output that depends on it so
  // they re-run against the corrected language; bibliographic edits only refresh the
  // package output.
  app.put("/books/:label/metadata", async (c) => {
    const { label } = c.req.param()
    let safeLabel: string
    try {
      safeLabel = parseBookLabel(label)
    } catch (err) {
      throw new HTTPException(400, {
        message: err instanceof Error ? err.message : String(err),
      })
    }
    const body = await c.req.json<Partial<BookMetadata>>()

    const storage = createBookStorage(safeLabel, booksDir)
    try {
      const previousRow = storage.getLatestNodeData("metadata", "book")
      const previous = previousRow
        ? (previousRow.data as BookMetadata)
        : null
      if (!previous) {
        throw new HTTPException(404, {
          message: `No metadata to edit for book: ${safeLabel}`,
        })
      }

      // Merge only the editable fields onto the stored metadata so cover_page_number
      // and reasoning round-trip even if the client omits them.
      const merged = {
        ...previous,
        title: body.title ?? null,
        authors: body.authors ?? [],
        publisher: body.publisher ?? null,
        language_code: body.language_code
          ? normalizeLocale(body.language_code)
          : null,
      }

      const parsed = BookMetadata.safeParse(merged)
      if (!parsed.success) {
        throw new HTTPException(400, {
          message: `Invalid metadata: ${parsed.error.message}`,
        })
      }

      const prevLanguage = normalizeLocale(previous.language_code ?? "")
      const nextLanguage = normalizeLocale(parsed.data.language_code ?? "")
      const languageChanged = prevLanguage !== nextLanguage
      // A base-language change (es -> fr) also needs the book summary
      // regenerated; the client triggers that via the book-summary regenerate
      // endpoint (which keeps the existing summary visible until it lands)
      // rather than clearing it here, so the Extract stage isn't reset.
      const baseLanguageChanged =
        getBaseLanguage(prevLanguage) !== getBaseLanguage(nextLanguage)

      const version = storage.putNodeData("metadata", "book", parsed.data)

      if (languageChanged) {
        // The detected language drives the editing language used by every
        // language-dependent step downstream of Storyboard (captions, quizzes,
        // glossary, ToC, easy read, translation, speech, packaging). Clearing
        // these mirrors a "re-run from Storyboard" cascade. Sectioning and
        // Storyboard themselves (page structure, rendering) are language-agnostic
        // and intentionally preserved, along with manual section edits.
        storage.clearNodesByType([
          "quiz-generation",
          "image-captioning",
          "glossary",
          "toc-generation",
          "text-catalog",
          "easy-read",
          "text-catalog-translation",
          "core-tts-catalog",
          "tts",
          "tts-timestamps",
          "accessibility-assessment",
        ])
        storage.clearStepRuns([
          "quiz-generation",
          "image-captioning",
          "glossary",
          "toc-generation",
          "text-catalog",
          "easy-read",
          "catalog-translation",
          "core-tts-catalog",
          "image-translation",
          "tts",
          "word-timestamps",
          "package-web",
          "accessibility-assessment",
        ])
        // Language-specific translated image variants live in the images table.
        storage.clearTranslatedImages()
      } else {
        // Title/authors/publisher only feed packaging metadata.
        storage.clearStepRuns(["package-web"])
      }

      return c.json({ version, languageChanged, baseLanguageChanged })
    } finally {
      storage.close()
    }
  })

  // NOTE: step-status endpoint is now in stages.ts (needs StageService for run state)

  // POST /books/:label/prepare-export — Rebuild adt/ (and webpub/ if needed) before download
  app.post("/books/:label/prepare-export", async (c) => {
    const { label } = c.req.param()
    const format = (c.req.query("format") ?? "project") as "project" | "webpub" | "scorm" | "adt" | "epub" | "pnld"
    let features: ExportFeatures | undefined
    let defaultSettings: ExportDefaultSettings | undefined
    const hasBody = (c.req.header("content-length") ?? "0") !== "0"
    if (hasBody) {
      try {
        const body = await c.req.json<{
          features?: ExportFeatures
          defaultSettings?: ExportDefaultSettings
        }>()
        features = body.features
        defaultSettings = body.defaultSettings
      } catch {
        throw new HTTPException(400, { message: "Invalid JSON body" })
      }
    }
    const safeLabel = parseBookLabel(label)

    if (taskService) {
      const { taskId } = taskService.submitTask(
        safeLabel,
        "prepare-export",
        `Preparing ${format} export`,
        // Returned so the task result carries any pages packaging had to omit
        // — the export otherwise completes looking clean while the bundle is
        // short.
        async () =>
          await prepareExport(label, format, booksDir, webAssetsDir ?? "", configPath, features, defaultSettings),
        { url: `/books/${safeLabel}/export-${format}` }
      )
      return c.json({ status: "submitted", taskId, label: safeLabel })
    }

    const { warnings } = await prepareExport(label, format, booksDir, webAssetsDir ?? "", configPath, features, defaultSettings)
    return c.json({ status: "completed", label: safeLabel, warnings })
  })

  // Export download routes — each format delegates to its service function,
  // then streams the ZIP with RFC 5987 Content-Disposition headers.
  const exportHandlers: Record<string, (label: string, dir: string) => Promise<ExportResult>> = {
    "export-project": exportProject,
    "export-webpub": exportWebpub,
    "export-scorm": exportScorm,
    "export-adt": exportAdt,
    "export-pnld": exportPnld,
  }

  for (const [route, handler] of Object.entries(exportHandlers)) {
    app.get(`/books/:label/${route}`, async (c) => {
      const { label } = c.req.param()
      const result = await handler(label, booksDir)
      c.header("Content-Type", "application/zip")
      const encodedName = encodeURIComponent(result.filename)
      c.header(
        "Content-Disposition",
        `attachment; filename="${result.safeFilename}"; filename*=UTF-8''${encodedName}`
      )
      return c.body(result.stream)
    })
  }

  // GET /books/:label/export-part — Download a lightweight page-range part
  // (full PDF + windowed config + fingerprint manifest) for a contributor to
  // process independently and merge back later.
  app.get("/books/:label/export-part", (c) => {
    const { label } = c.req.param()
    const startPage = Number(c.req.query("startPage"))
    const endPage = Number(c.req.query("endPage"))
    if (!Number.isInteger(startPage) || !Number.isInteger(endPage) || startPage < 1) {
      throw new HTTPException(400, { message: "startPage and endPage query params are required" })
    }
    const result = exportPart(label, booksDir, { startPage, endPage }, configPath)
    c.header("Content-Type", "application/zip")
    const encodedName = encodeURIComponent(result.filename)
    c.header(
      "Content-Disposition",
      `attachment; filename="${result.safeFilename}"; filename*=UTF-8''${encodedName}`
    )
    return c.body(result.stream)
  })

  // GET /books/:label/export-epub — Download book as EPUB 3
  app.get("/books/:label/export-epub", async (c) => {
    const { label } = c.req.param()
    try {
      const result = await exportEpub(label, booksDir)
      c.header("Content-Type", "application/epub+zip")
      const encodedName = encodeURIComponent(result.filename)
      c.header(
        "Content-Disposition",
        `attachment; filename="${result.safeFilename}"; filename*=UTF-8''${encodedName}`
      )
      return c.body(result.stream)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (message.includes("Book not found")) {
        throw new HTTPException(404, { message })
      }
      throw new HTTPException(400, { message })
    }
  })

  // GET /books/:label/images — List all images in a book
  app.get("/books/:label/images", (c) => {
    const { label } = c.req.param()
    let safeLabel: string
    try {
      safeLabel = parseBookLabel(label)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(400, { message })
    }
    const resolvedDir = path.resolve(booksDir)
    const bookDir = path.join(resolvedDir, safeLabel)
    const dbPath = path.join(bookDir, `${safeLabel}.db`)

    if (!fs.existsSync(dbPath)) {
      throw new HTTPException(404, {
        message: `Book not found: ${safeLabel}`,
      })
    }

    const db = openBookDb(dbPath)
    try {
      const rows = db.all(
        "SELECT image_id, page_id, width, height, source FROM images ORDER BY image_id"
      ) as Array<{
        image_id: string
        page_id: string
        width: number
        height: number
        source: string
      }>

      return c.json({
        images: rows.map((r) => ({
          imageId: r.image_id,
          pageId: r.page_id,
          width: r.width,
          height: r.height,
          source: r.source,
        })),
      })
    } finally {
      db.close()
    }
  })

  // GET /books/:label/captioned-images — List images that have a caption
  // (i.e. are used in the storyboard and survived pruning). Used by the
  // image-translation picker so users only choose from images that will
  // actually appear in the rendered book.
  app.get("/books/:label/captioned-images", (c) => {
    const { label } = c.req.param()
    let safeLabel: string
    try {
      safeLabel = parseBookLabel(label)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(400, { message })
    }
    const resolvedDir = path.resolve(booksDir)
    const bookDir = path.join(resolvedDir, safeLabel)
    const dbPath = path.join(bookDir, `${safeLabel}.db`)

    if (!fs.existsSync(dbPath)) {
      throw new HTTPException(404, { message: `Book not found: ${safeLabel}` })
    }

    const db = openBookDb(dbPath)
    try {
      // Pull every image-captioning row (one per page) and union the
      // imageIds referenced inside their captions[] arrays.
      const orderedCaptionRows = db.all(
        `SELECT nd.item_id AS item_id, nd.data AS data
         FROM node_data nd
         LEFT JOIN node_current nc ON nc.node = nd.node AND nc.item_id = nd.item_id
         WHERE nd.node = 'image-captioning'
         ORDER BY nd.item_id, ${CURRENT_VERSION_ORDER}`
      ) as Array<{ item_id: string; data: string }>
      const captionRows: Array<{ data: string }> = []
      const seenPages = new Set<string>()
      for (const row of orderedCaptionRows) {
        if (seenPages.has(row.item_id)) continue
        seenPages.add(row.item_id)
        captionRows.push(row)
      }

      const captionedIds = new Map<string, string>()
      for (const row of captionRows) {
        try {
          const parsed = JSON.parse(row.data) as {
            captions?: Array<{ imageId?: string; caption?: string; decorative?: boolean }>
          }
          for (const cap of parsed.captions ?? []) {
            // Decorative images have no caption to translate — skip them.
            if (cap.decorative) continue
            if (cap.imageId && !captionedIds.has(cap.imageId)) {
              captionedIds.set(cap.imageId, cap.caption ?? "")
            }
          }
        } catch { /* ignore malformed rows */ }
      }

      if (captionedIds.size === 0) {
        return c.json({ images: [] })
      }

      const placeholders = Array.from(captionedIds.keys()).map(() => "?").join(", ")
      const imageRows = db.all(
        `SELECT image_id, page_id, width, height, source FROM images
         WHERE image_id IN (${placeholders}) AND source != 'translate'
         ORDER BY page_id, image_id`,
        Array.from(captionedIds.keys())
      ) as Array<{
        image_id: string
        page_id: string
        width: number
        height: number
        source: string
      }>

      return c.json({
        images: imageRows.map((r) => ({
          imageId: r.image_id,
          pageId: r.page_id,
          width: r.width,
          height: r.height,
          source: r.source,
          caption: captionedIds.get(r.image_id) ?? "",
        })),
      })
    } finally {
      db.close()
    }
  })

  // GET /books/:label/translated-images — List localized image variants
  // produced by the image-translation step. Each row maps a source image
  // (the original) to its translated variant for a specific language.
  app.get("/books/:label/translated-images", (c) => {
    const { label } = c.req.param()
    let safeLabel: string
    try {
      safeLabel = parseBookLabel(label)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(400, { message })
    }
    const resolvedDir = path.resolve(booksDir)
    const bookDir = path.join(resolvedDir, safeLabel)
    const dbPath = path.join(bookDir, `${safeLabel}.db`)

    if (!fs.existsSync(dbPath)) {
      throw new HTTPException(404, { message: `Book not found: ${safeLabel}` })
    }

    const db = openBookDb(dbPath)
    try {
      const rows = db.all(
        "SELECT image_id, page_id, width, height FROM images WHERE source = 'translate' ORDER BY image_id"
      ) as Array<{ image_id: string; page_id: string; width: number; height: number }>

      // image_id format: `${sourceImageId}_tr_${language}`
      const images = rows.flatMap((r) => {
        const match = r.image_id.match(/^(.+)_tr_([a-zA-Z0-9_-]+)$/)
        if (!match) return []
        return [{
          imageId: r.image_id,
          sourceImageId: match[1],
          language: match[2],
          pageId: r.page_id,
          width: r.width,
          height: r.height,
        }]
      })

      return c.json({ images })
    } finally {
      db.close()
    }
  })

  // GET /books/:label/cover — Serve the first extracted page image (book cover)
  app.get("/books/:label/cover", (c) => {
    const { label } = c.req.param()
    let safeLabel: string
    try {
      safeLabel = parseBookLabel(label)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(400, { message })
    }
    const resolvedDir = path.resolve(booksDir)
    const bookDir = path.join(resolvedDir, safeLabel)
    const dbPath = path.join(bookDir, `${safeLabel}.db`)

    // Fallback for books with no extracted cover yet (e.g. a freshly-split
    // shell): render page 1 straight from the source PDF, like the import
    // preview does. Returns the response, or 404 if there's no usable PDF.
    const pdfPath = path.join(bookDir, `${safeLabel}.pdf`)
    const servePdfCover = () => {
      if (!fs.existsSync(pdfPath)) {
        throw new HTTPException(404, { message: "No cover available" })
      }
      const cover = renderPdfCover(fs.readFileSync(pdfPath), { maxWidth: 320 })
      if (!cover) {
        throw new HTTPException(404, { message: "No cover available" })
      }
      c.header("Content-Type", "image/png")
      c.header("Cache-Control", "public, max-age=86400")
      return c.body(new Uint8Array(cover))
    }

    if (!fs.existsSync(dbPath)) {
      return servePdfCover()
    }

    const db = openBookDb(dbPath)
    try {
      const metadataRow = db.all(
        `SELECT data FROM node_data
         WHERE node = 'metadata' AND item_id = 'book'
         ORDER BY version DESC LIMIT 1`
      ) as Array<{ data: string }>

      let coverPageNumber: number | null = null
      if (metadataRow.length > 0) {
        try {
          const parsed = JSON.parse(metadataRow[0].data) as {
            cover_page_number?: number | null
          }
          if (typeof parsed.cover_page_number === "number") {
            coverPageNumber = parsed.cover_page_number
          }
        } catch { /* ignore malformed metadata */ }
      }

      const pageRows =
        coverPageNumber !== null
          ? (db.all(
              "SELECT page_id FROM pages WHERE page_number = ? LIMIT 1",
              [coverPageNumber]
            ) as Array<{ page_id: string }>)
          : (db.all(
              "SELECT page_id FROM pages ORDER BY page_number ASC LIMIT 1"
            ) as Array<{ page_id: string }>)

      if (pageRows.length === 0) {
        return servePdfCover()
      }

      const imageId = `${pageRows[0].page_id}_page`
      const imageRows = db.all(
        "SELECT path FROM images WHERE image_id = ?",
        [imageId]
      ) as Array<{ path: string }>

      if (imageRows.length === 0) {
        return servePdfCover()
      }

      const imagePath = path.resolve(bookDir, imageRows[0].path)
      if (!imagePath.startsWith(bookDir + path.sep)) {
        throw new HTTPException(400, { message: "Invalid image path" })
      }

      let stat: fs.Stats
      try {
        stat = fs.statSync(imagePath)
      } catch {
        throw new HTTPException(404, { message: "Cover image file not found" })
      }
      if (!stat.isFile()) {
        throw new HTTPException(404, { message: "Cover image file not found" })
      }

      const imageBuffer = fs.readFileSync(imagePath)
      const ext = path.extname(imagePath).toLowerCase()
      const contentType =
        ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : "image/png"
      c.header("Content-Type", contentType)
      c.header("Cache-Control", "public, max-age=86400")
      return c.body(imageBuffer)
    } finally {
      db.close()
    }
  })

  // GET /books/:label/images/:imageId — Serve extracted image binary
  // GET /books/:label/images/:imageId/thumbnail?width= — An extracted image as
  // a JPEG no wider than `width`, for image walls and lists.
  app.get("/books/:label/images/:imageId/thumbnail", (c) => {
    let safeLabel: string
    try {
      safeLabel = parseBookLabel(c.req.param("label"))
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(400, { message })
    }
    const parsed = ImageThumbnailQuery.safeParse({ imageId: c.req.param("imageId"), width: c.req.query("width") })
    if (!parsed.success) {
      throw new HTTPException(400, { message: "Invalid image or width" })
    }
    const { imageId, width } = parsed.data
    const bookDir = path.join(path.resolve(booksDir), safeLabel)
    const dbPath = path.join(bookDir, `${safeLabel}.db`)
    if (!fs.existsSync(dbPath)) {
      throw new HTTPException(404, { message: `Book not found: ${safeLabel}` })
    }
    const db = openBookDb(dbPath)
    let row: { path: string; hash: string } | undefined
    try {
      row = (db.all("SELECT path, hash FROM images WHERE image_id = ?", [imageId]) as Array<{ path: string; hash: string }>)[0]
    } finally {
      db.close()
    }
    if (!row) {
      throw new HTTPException(404, { message: `Image not found: ${imageId}` })
    }
    const imagePath = path.resolve(bookDir, row.path)
    if (!imagePath.startsWith(bookDir + path.sep) || !fs.existsSync(imagePath)) {
      throw new HTTPException(404, { message: `Image not found: ${imageId}` })
    }
    const tag = pageImageThumbnailTag(imagePath, row.hash, width)
    c.header("ETag", tag.etag)
    c.header("Cache-Control", "private, max-age=3600")
    const ifNoneMatch = c.req.header("If-None-Match")
    if (ifNoneMatch && ifNoneMatch.split(",").some((value) => value.trim().replace(/^W\//, "") === tag.etag)) {
      return c.body(null, 304)
    }
    try {
      const { jpeg } = renderPageImageThumbnail(imagePath, width, tag)
      c.header("Content-Type", "image/jpeg")
      return c.body(new Uint8Array(jpeg))
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(500, { message: `Failed to render image thumbnail: ${message}` })
    }
  })

  app.get("/books/:label/images/:imageId", (c) => {
    const { label, imageId } = c.req.param()
    let safeLabel: string
    try {
      safeLabel = parseBookLabel(label)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(400, { message })
    }
    const resolvedDir = path.resolve(booksDir)
    const bookDir = path.join(resolvedDir, safeLabel)
    const dbPath = path.join(bookDir, `${safeLabel}.db`)

    if (!fs.existsSync(dbPath)) {
      throw new HTTPException(404, {
        message: `Book not found: ${safeLabel}`,
      })
    }

    const db = openBookDb(dbPath)
    try {
      const rows = db.all(
        "SELECT path, hash FROM images WHERE image_id = ?",
        [imageId]
      ) as Array<{ path: string; hash: string }>

      if (rows.length === 0) {
        throw new HTTPException(404, {
          message: `Image not found: ${imageId}`,
        })
      }

      const imagePath = path.resolve(bookDir, rows[0].path)
      // Verify path doesn't escape book directory and stays within a descendant path.
      if (!imagePath.startsWith(bookDir + path.sep)) {
        throw new HTTPException(400, { message: "Invalid image path" })
      }
      let stat: fs.Stats
      try {
        stat = fs.statSync(imagePath)
      } catch {
        throw new HTTPException(404, {
          message: `Image file not found: ${imageId}`,
        })
      }
      if (!stat.isFile()) {
        throw new HTTPException(404, {
          message: `Image file not found: ${imageId}`,
        })
      }

      // Extract reruns intentionally reuse stable image IDs while replacing
      // their bytes. Require revalidation so Chromium cannot show a previous
      // extraction for up to 24 hours under the same URL.
      c.header("Cache-Control", "private, no-cache")
      if (rows[0].hash) {
        const etag = `"${rows[0].hash}"`
        c.header("ETag", etag)
        if (c.req.header("If-None-Match") === etag) {
          return c.body(null, 304)
        }
      }

      const imageBuffer = fs.readFileSync(imagePath)
      const ext = path.extname(imagePath).toLowerCase()
      const contentType =
        ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : "image/png"
      c.header("Content-Type", contentType)
      return c.body(imageBuffer)
    } finally {
      db.close()
    }
  })

  // GET /books/:label/adt/* — Serve packaged ADT static files
  // Supports an optional cache-bust version segment: /adt/v-{ts}/page.html
  // The version segment is stripped before resolving files, so all relative
  // URLs (pages, assets, content) carry the same bust automatically.
  // When no file path is given, redirect to the first page.
  app.get("/books/:label/adt/*", (c) => {
    const { label } = c.req.param()
    let safeLabel: string
    try {
      safeLabel = parseBookLabel(label)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(400, { message })
    }
    const adtDir = path.join(path.resolve(booksDir), safeLabel, "adt")
    if (!fs.existsSync(adtDir)) {
      throw new HTTPException(404, {
        message: `ADT not packaged for book: ${safeLabel}`,
      })
    }

    // Extract file path from URL — c.req.param("*") is unreliable in sub-routers
    const adtPrefix = `/books/${safeLabel}/adt/`
    const reqPath = c.req.path
    const prefixIdx = reqPath.indexOf(adtPrefix)
    let filePath = prefixIdx >= 0 ? reqPath.slice(prefixIdx + adtPrefix.length) : ""

    // Strip optional cache-bust version segment (e.g. "v-1708300000000/" or "v-1708300000000")
    filePath = filePath.replace(/^v-[^/]+\/?/, "")

    if (!filePath) {
      // Root request — redirect to first page
      const pagesPath = path.join(adtDir, "content", "pages.json")
      if (!fs.existsSync(pagesPath)) {
        throw new HTTPException(404, {
          message: `ADT not packaged for book: ${safeLabel}`,
        })
      }
      const pages = JSON.parse(fs.readFileSync(pagesPath, "utf-8")) as Array<{ href: string }>
      if (pages.length === 0) {
        throw new HTTPException(404, { message: "ADT has no pages" })
      }
      // Preserve the version segment in the redirect
      const versionMatch = reqPath.match(/\/adt\/(v-[^/]+)/)
      const versionPrefix = versionMatch ? `${versionMatch[1]}/` : ""
      return c.redirect(`/api/books/${safeLabel}/adt/${versionPrefix}${pages[0].href}`)
    }

    const resolvedPath = path.resolve(adtDir, filePath)
    if (!resolvedPath.startsWith(adtDir + path.sep)) {
      throw new HTTPException(400, { message: "Invalid path" })
    }

    let stat: fs.Stats
    try {
      stat = fs.statSync(resolvedPath)
    } catch {
      throw new HTTPException(404, { message: `Not found: ${filePath}` })
    }
    if (!stat.isFile()) {
      throw new HTTPException(404, { message: `Not found: ${filePath}` })
    }

    const fileBuffer = fs.readFileSync(resolvedPath)
    const ext = path.extname(resolvedPath).toLowerCase()
    c.header("Content-Type", MIME_TYPES[ext] ?? "application/octet-stream")
    // Cache indefinitely — the iframe URL includes a cache-busting version
    // segment (v-{timestamp}) that changes on every repackage.
    c.header("Cache-Control", "public, max-age=31536000, immutable")
    return c.body(fileBuffer)
  })

  return app
}
