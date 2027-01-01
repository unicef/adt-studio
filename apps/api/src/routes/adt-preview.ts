import { catalogOutputs } from "../services/catalog-output-service.js"
import { bookStateKey } from "../services/book-state-memo.js"
import { partScopedPages, requiredPartRange, buildTextCatalogSnapshot, reconcileSpeechInputs, loadCoreTtsProfiles, scopeLegacyActivityIds, activeEasyRead, buildEasyReadSourceBlocks, collectElementAudioTextIds, isStoryboardSourceReceipt, storyboardOutputSignature } from "@adt/pipeline"
import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { pathToFileURL } from "node:url"
import { Hono } from "hono"
import { HTTPException } from "hono/http-exception"
import {
  isHeadingRole,
  isTtsExcluded,
  EMPTY_AUTHORED_ELEMENT_AUDIO_IDS,
  isAuthoredElementAudioId,
  type AuthoredElementAudioIds,
  parseBookLabel,
  parseAnySectionId,
  parseElementAudioTextId,
  resolveEntryVoiceSlot,
  parseQuizId,
  resolveQuizId,
  withResolvedQuizIds,
} from "@adt/types"
import {
  WebRenderingOutput,
  ACCEPTED_LLM_CACHE_NODE,
  STORYBOARD_GENERATION_EVIDENCE_NODE,
  type SpeechConfig,
  type TextCatalogOutput,
  type EasyReadOutput,
  type GlossaryOutput,
  type QuizGenerationOutput,
  type SpeechFileEntry,
  type TTSOutput,
  type VoiceSlot,
  type WordTimestampOutput,
  type TocGenerationOutput,
  type Quiz,
  type ContentNodeData,
} from "@adt/types"
import { createBookStorage, type Storage } from "@adt/storage"
import { resolvePathWithin, requireSafePathSegment } from "../utils/path-security.js"
import {
  resolveReadingOrder,
  orderTocEntries,
  toPageEntry,
  readingOrderHref,
  type PageEntry,
  renderPageHtml,
  NAV_HTML,
  buildPreviewTailwindCss,
  resolvePageDirection,
  neutralizeDirectionMarkup,
  resolveTypographyCss,
  resolveQuizPalette,
  buildGlossaryJson,
  buildImageMap,
  getGlossaryItemTextId,
  getBaseLanguage,
  normalizeLocale,
  renderQuizHtml,
  buildQuizAnswers,
  buildTextCatalog,
  flattenEasyReadEntries,
  loadBookConfig,
  buildPreferredImageAltMap,
  buildDecorativeImageIdSet,
  rewriteImageUrls,
  convertLatexToMathml,
  isFixedLayoutBook,
  resolveReflowableFontChain,
  getRenderSectioning,
  FIXED_LAYOUT_SECTIONING_NODE,
  PAGE_SECTIONING_NODE,
  readEditableActivities,
  enabledEditableActivity,
  renderEditableActivityHtml,
  resolveEditableActivityImages,
  DEFAULT_QUIZ_PALETTE,
  getCoreTtsCatalog,
  getReadyCoreTtsEntries,
  resolveNarratorLabel,
  readerSettingsFromConfig,
} from "@adt/pipeline"
import { getImportedAdtPresentationAssets } from "../services/adt-import/presentation.js"

// ---------------------------------------------------------------------------
// MIME type helper
// ---------------------------------------------------------------------------

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".eot": "application/vnd.ms-fontobject",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".map": "application/json",
  ".dic": "application/octet-stream",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
}

function getMimeType(filePath: string): string {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream"
}

/** Highest mtime across the adt-runtime React source — used to detect when
 *  the pre-built bundle is out of date relative to its sources. */
function maxSourceMtime(_webAssetsDir: string): number {
  // The runtime source moved from assets/adt/{base.js,modules/} to
  // apps/adt-runtime/src/. Walk that tree instead.
  const runtimeSrc = path.resolve(_webAssetsDir, "../../apps/adt-runtime/src")
  if (!fs.existsSync(runtimeSrc)) return 0
  let max = 0
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) {
        const m = fs.statSync(full).mtimeMs
        if (m > max) max = m
      }
    }
  }
  walk(runtimeSrc)
  return max
}

function getPreviewBundleVersion(webAssetsDir: string): string {
  const candidates = [
    maxSourceMtime(webAssetsDir),
  ]

  for (const fileName of ["base.bundle.min.js", "base.bundle.local.js"]) {
    const bundlePath = path.join(webAssetsDir, fileName)
    if (fs.existsSync(bundlePath)) {
      candidates.push(fs.statSync(bundlePath).mtimeMs)
    }
  }

  const latest = Math.max(...candidates, 1)
  return String(Math.trunc(latest))
}

function getPreviewContentVersion(storage: Storage, webAssetsDir: string): string {
  const assetVersion = getPreviewBundleVersion(webAssetsDir)
  // Page membership and imported-part scope live outside node_data. Include
  // both so the reader refreshes even when all selected node bytes are equal.
  const pageScope = {
    range: storage.bookDir ? requiredPartRange(storage.bookDir) : null,
    pages: storage.getPages().map(({ pageId, pageNumber }) => ({ pageId, pageNumber })),
  }
  // SPEC-0001 B3/AC-26: identify reader content, not Storyboard reuse
  // bookkeeping (accepted cache, recipe evidence, exact source receipt) or a
  // schema-valid rendering's version/provenance.
  const fingerprint = storage.getNodeVersionFingerprint(["accessibility-assessment", ACCEPTED_LLM_CACHE_NODE, STORYBOARD_GENERATION_EVIDENCE_NODE])
    .filter((entry) => !isStoryboardSourceReceipt(entry.node, entry.itemId))
    .map((entry) => {
      let data: unknown
      try { data = storage.getLatestNodeData(entry.node, entry.itemId)?.data ?? null }
      catch (error) {
        // Render selection already omits unreadable Sectioning without falling
        // back to another tree. Its cache token must preserve that selected
        // identity/version without making healthy sibling pages unreadable.
        if (error instanceof SyntaxError && (entry.node === PAGE_SECTIONING_NODE || entry.node === FIXED_LAYOUT_SECTIONING_NODE)) {
          return { ...entry, dataHash: "unreadable-sectioning" }
        }
        throw error
      }
      const rendering = entry.node === "web-rendering" ? WebRenderingOutput.safeParse(data) : undefined
      if (rendering?.success) return { node: entry.node, itemId: entry.itemId, output: storyboardOutputSignature(rendering.data) }
      return {
        ...entry,
        dataHash: hashValue(data),
      }
    })
  const hash = createHash("sha256")
    .update(assetVersion)
    .update(JSON.stringify(pageScope))
    .update(JSON.stringify(fingerprint))
    .digest("hex")
    .slice(0, 12)
  return `${assetVersion}-${hash}`
}

function hashValue(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(value) ?? "undefined")
    .digest("hex")
}

function setNoStoreHeaders(c: { header: (name: string, value: string) => void }): void {
  c.header("Cache-Control", "no-store, max-age=0")
  c.header("Pragma", "no-cache")
}

function safePreviewLanguage(rawLanguage: string): string {
  const language = normalizeLocale(rawLanguage)
  try {
    return requireSafePathSegment(language, "language")
  } catch {
    throw new HTTPException(400, { message: "Invalid language" })
  }
}

// ---------------------------------------------------------------------------
// Helpers to read book data from storage
// ---------------------------------------------------------------------------

function getBookLanguage(storage: Storage): string {
  const configRow = storage.getLatestNodeData("config", "book")
  const config = configRow?.data as { language?: string; editing_language?: string } | undefined
  const metadataRow = storage.getLatestNodeData("metadata", "book")
  const metadata = metadataRow?.data as { language_code?: string | null } | undefined
  return normalizeLocale(config?.language ?? config?.editing_language ?? metadata?.language_code ?? "en")
}

function getBookTitle(storage: Storage): string {
  const metadataRow = storage.getLatestNodeData("metadata", "book")
  const metadata = metadataRow?.data as { title?: string | null } | undefined
  return metadata?.title ?? "ADT Preview"
}

async function getTextCatalog(storage: Storage): Promise<TextCatalogOutput> {
  const pages = partScopedPages(storage)
  return await buildTextCatalog(storage, pages)
}

function getGlossary(storage: Storage): GlossaryOutput | undefined {
  const row = storage.getLatestNodeData("glossary", "book")
  return row?.data as GlossaryOutput | undefined
}

function getQuizData(storage: Storage, scopedPages = partScopedPages(storage)): QuizGenerationOutput | undefined {
  const row = storage.getLatestNodeData("quiz-generation", "book")
  if (!row) return undefined
  const data = withResolvedQuizIds(row.data as QuizGenerationOutput)
  const pages = new Set(scopedPages.map(page => page.pageId))
  return { ...data, quizzes: data.quizzes.filter(quiz => pages.has(quiz.afterPageId)) }
}

/** The language's tts entries written for an authored element script. */
function authoredTtsEntries(
  storage: Storage,
  lang: string,
  elementAudioTextIds: Set<string>,
): TTSOutput["entries"] {
  if (elementAudioTextIds.size === 0) return []
  const ttsData = (
    storage.getLatestNodeData("tts", lang) ??
    storage.getLatestNodeData("tts", lang.replace("-", "_"))
  )?.data as TTSOutput | undefined
  return (ttsData?.entries ?? []).filter((entry) => elementAudioTextIds.has(entry.textId))
}

function buildTextsMap(
  storage: Storage,
  lang: string,
  sourceLanguage: string,
  catalog: TextCatalogOutput | undefined,
  easyReadEnabled = true,
): Record<string, string> {
  const normalizedLang = normalizeLocale(lang)
  const baseLang = getBaseLanguage(normalizedLang)
  const textsMap: Record<string, string> = {}
  const elementAudioTextIds = collectElementAudioTextIds(storage)
  const isElementAudioCatalogId = (id: string): boolean =>
    elementAudioTextIds.has(id) ||
    (id.endsWith("_easy_read") && elementAudioTextIds.has(id.slice(0, -"_easy_read".length)))

  if (baseLang === sourceLanguage) {
    if (catalog?.entries) {
      for (const e of catalog.entries) if (!isElementAudioCatalogId(e.id)) textsMap[e.id] = e.text
    }
    const easyReadEntries = easyReadEnabled ? flattenEasyReadEntries(activeEasyRead(storage, buildEasyReadSourceBlocks(storage, partScopedPages(storage)))) : []
    for (const e of easyReadEntries) if (!isElementAudioCatalogId(e.id)) textsMap[e.id] = e.text
  } else {
    const legacyLang = normalizedLang.replace("-", "_")
    const transRow =
      storage.getLatestNodeData("text-catalog-translation", normalizedLang) ??
      storage.getLatestNodeData("text-catalog-translation", legacyLang)
    if (transRow) {
      const translated = transRow.data as TextCatalogOutput
      const active = new Set((catalog?.entries ?? []).map((entry) => entry.id).filter((id) => !isElementAudioCatalogId(id)))
      const easy = activeEasyRead(storage, buildEasyReadSourceBlocks(storage, partScopedPages(storage)))
      if (easyReadEnabled) for (const entry of flattenEasyReadEntries(easy)) if (!isElementAudioCatalogId(entry.id)) active.add(entry.id)
      for (const e of translated.entries) if (active.has(e.id) && !Object.hasOwn(textsMap, e.id)) textsMap[e.id] = e.text
    }
  }

  // The runtime reapplies this catalog when an activity opens. Convert here as
  // well as during packaging; otherwise activity mode replaces rendered MathML
  // with the raw LaTex source (for example, `\\frac{1}{2}`).
  for (const [id, text] of Object.entries(textsMap)) {
    const wrapped = convertLatexToMathml(`<span>${text}</span>`)
    textsMap[id] = wrapped
      .replace(/^<span>/, "")
      .replace(/<\/span>$/, "")
  }

  return textsMap
}

function getWordTimestamps(
  storage: Storage,
  language: string,
): WordTimestampOutput | undefined {
  const normalizedLanguage = normalizeLocale(language)
  const legacyLanguage = normalizedLanguage.replace("-", "_")
  const row =
    storage.getLatestNodeData("tts-timestamps", normalizedLanguage) ??
    storage.getLatestNodeData("tts-timestamps", legacyLanguage)
  return row?.data as WordTimestampOutput | undefined
}

function buildRuntimeTimecodeMap(
  timestamps: WordTimestampOutput | undefined,
  speechConfig?: SpeechConfig,
  readySpeechIds?: ReadonlySet<string>,
  voiceSlot: "primary" | "secondary" = "primary",
  elementAudioTextIds: AuthoredElementAudioIds = EMPTY_AUTHORED_ELEMENT_AUDIO_IDS,
): Record<string, {
  timecodes: [null, {
    word_timestamps: Array<{ text: string; start: number; end: number }>
  }]
}> {
  const map: Record<string, {
    timecodes: [null, {
      word_timestamps: Array<{ text: string; start: number; end: number }>
    }]
  }> = {}

  for (const entry of Object.values(timestamps?.entries ?? {})) {
    if (resolveEntryVoiceSlot(entry) !== voiceSlot) continue
    const textId = entry.textId
    if (isAuthoredElementAudioId(textId, elementAudioTextIds)) continue
    if (entry.words.length === 0) continue
    if (readySpeechIds && !readySpeechIds.has(textId)) continue
    if (isTtsExcluded(textId, speechConfig, elementAudioTextIds)) continue
    map[textId] = {
      timecodes: [
        null,
        {
          word_timestamps: entry.words.map((word) => ({
            text: word.word,
            start: word.start,
            end: word.end,
          })),
        },
      ],
    }
  }

  return map
}

/** Build the pages.json manifest — one entry per output page, in reading order. */
function buildPagesManifest(storage: Storage): PageEntry[] {
  return resolveReadingOrder(storage).items.map(toPageEntry)
}

/** DFS-find the first non-pruned heading leaf in a content-node tree. */
function findFirstHeadingLeaf(
  nodes: ContentNodeData[],
): { text: string; nodeId: string } | null {
  for (const n of nodes) {
    if (n.isPruned) continue
    if (isHeadingRole(n.role) && typeof n.text === "string" && n.text.length > 0) {
      return { text: n.text, nodeId: n.nodeId }
    }
    if (n.children && n.children.length > 0) {
      const found = findFirstHeadingLeaf(n.children)
      if (found) return found
    }
  }
  return null
}

/** Build toc.json — prefer LLM-generated TOC, fallback to heading-based */
function buildTocManifest(storage: Storage): Array<{ section_id: string; href: string; title: string; chapter_id: string; level?: number }> {
  // Check for LLM-generated TOC first
  const tocRow = storage.getLatestNodeData("toc-generation", "book")
  if (tocRow) {
    const tocData = tocRow.data as TocGenerationOutput
    // Build href map from pages manifest for accurate hrefs
    const readingOrder = resolveReadingOrder(storage)
    const hrefMap = new Map(readingOrder.items.map((i) => [i.id, readingOrderHref(i)]))
    return orderTocEntries(tocData.entries, readingOrder.positionById)
      .map((e) => ({
        section_id: e.sectionId,
        // Keep authored headings, but never navigate to an unavailable owner.
        href: hrefMap.get(e.sectionId) ?? "",
        title: e.title,
        chapter_id: e.chapterId,
        level: e.level,
      }))
  }

  // Fallback: build from headings
  return buildHeadingBasedToc(storage)
}

/** Fallback TOC: one entry per section that contains a heading */
function buildHeadingBasedToc(storage: Storage): Array<{ section_id: string; href: string; title: string; chapter_id: string }> {
  const toc: Array<{ section_id: string; href: string; title: string; chapter_id: string }> = []

  for (const item of resolveReadingOrder(storage).items) {
    if (item.kind !== "section") continue
    const heading = findFirstHeadingLeaf(item.section.nodes)
    if (heading) {
      toc.push({
        section_id: item.id,
        href: readingOrderHref(item),
        title: heading.text,
        chapter_id: heading.nodeId,
      })
    }
  }

  return toc
}

/** Build config.json that reflects actual book capabilities */
function buildPreviewConfig(
  storage: Storage,
  language: string,
  webAssetsDir: string,
  speechConfig?: SpeechConfig,
  configuredOutputLanguages?: string[],
  fixedLayout?: boolean,
  readyIds?: Set<string>,
  easyReadEnabled = true,
) {
  const glossary = getGlossary(storage)
  const hasGlossary = glossary !== undefined && glossary.items.length > 0

  const legacyLanguage = language.replace("-", "_")
  const ttsRow =
    storage.getLatestNodeData("tts", language) ??
    storage.getLatestNodeData("tts", legacyLanguage)
  const readySpeechIds = readyIds ?? new Set(getReadyCoreTtsEntries(storage, language).map((entry) => entry.id))
  const ttsData = ttsRow?.data as TTSOutput | undefined
  const hasTTS = ttsData?.entries.some((entry) => readySpeechIds.has(entry.textId)) === true
  const highlightEnabled = hasTTS && speechConfig?.word_highlighting === true

  const quizRow = storage.getLatestNodeData("quiz-generation", "book")
  const quizData = quizRow?.data as { quizzes?: unknown[] } | undefined
  const hasQuiz = quizData !== undefined && (quizData.quizzes?.length ?? 0) > 0

  // Also check if any rendered sections are activity types
  let hasActivitySections = false
  if (!hasQuiz) {
    const pages = partScopedPages(storage)
    for (const page of pages) {
      const renderRow = storage.getLatestNodeData("web-rendering", page.pageId)
      if (renderRow) {
        const parsed = WebRenderingOutput.safeParse(renderRow.data)
        if (parsed.success) {
          if (parsed.data.sections.some((s) => s.sectionType.startsWith("activity_"))) {
            hasActivitySections = true
            break
          }
        }
      }
    }
  }

  const hasSignLanguageVideos = storage.getSignLanguageVideos().some((v) => v.sectionId !== null)
  const hasEasyRead = easyReadEnabled && flattenEasyReadEntries(activeEasyRead(storage, buildEasyReadSourceBlocks(storage, partScopedPages(storage)))).length > 0

  // Available languages = the source language + every translation actually
  // present in the DB. We restrict against the book's configured
  // `output_languages` so partial / in-progress translations don't leak into
  // the language picker, but always include the source language even if it
  // isn't listed there. Falls back to `[language]` when no translations exist.
  const sourceLang = normalizeLocale(language)
  const allowed = new Set(
    (configuredOutputLanguages ?? []).map((l) => normalizeLocale(l)),
  )
  const availableSet = new Set<string>([sourceLang])
  for (const lang of allowed) {
    if (lang === sourceLang) continue
    const legacy = lang.replace("-", "_")
    const hasTranslation =
      storage.getLatestNodeData("text-catalog-translation", lang) !== null ||
      storage.getLatestNodeData("text-catalog-translation", legacy) !== null
    if (hasTranslation) availableSet.add(lang)
  }
  const available = Array.from(availableSet)

  return {
    title: getBookTitle(storage),
    bundleVersion: getPreviewContentVersion(storage, webAssetsDir),
    languages: {
      available,
      default: sourceLang,
    },
    features: {
      signLanguage: hasSignLanguageVideos,
      easyRead: hasEasyRead,
      glossary: hasGlossary,
      eli5: false,
      readAloud: hasTTS,
      autoplay: false,
      showTutorial: false,
      showNavigationControls: true,
      describeImages: false,
      notepad: false,
      state: false,
      characterDisplay: false,
      highlight: highlightEnabled,
      activities: hasQuiz || hasActivitySections,
    },
    analytics: {
      enabled: false,
      siteId: 0,
      trackerUrl: "",
      srcUrl: "",
    },
    ...(fixedLayout ? { fixedLayout: true } : {}),
  }
}

// ---------------------------------------------------------------------------
// Route factory
// ---------------------------------------------------------------------------

export function createAdtPreviewRoutes(
  booksDir: string,
  webAssetsDir: string,
  configPath?: string,
  promptsDir = path.resolve("prompts"),
): Hono {
  const app = new Hono()
  app.use("/books/:label/adt-preview/*", async (c, next) => {
    const label = parseBookLabel(c.req.param("label"))
    if (!fs.existsSync(path.join(path.resolve(booksDir), label))) throw new HTTPException(404, { message: "Book not found" })
    requiredPartRange(path.join(path.resolve(booksDir), label))
    // A mode-incompatible retained Storyboard is different from the usable
    // stale captions/translation/speech warnings supplied by SPEC-0001.
    await next()
  })

  // Allow browser caching — the iframe URL includes a cache-busting version
  // parameter (v-{timestamp}) that changes on repackage, so stale content
  // is never served while repeat requests within the same session are fast.


  // Helper: resolve book + validate
  function resolveBook(label: string) {
    const safeLabel = parseBookLabel(label)
    const resolvedBooksDir = path.resolve(booksDir)
    const bookDir = resolvePathWithin(resolvedBooksDir, safeLabel)
    if (!bookDir) throw new HTTPException(403, { message: "Forbidden" })
    if (!fs.existsSync(path.join(bookDir, `${safeLabel}.db`))) {
      throw new HTTPException(404, { message: `Book not found: ${safeLabel}` })
    }
    requiredPartRange(bookDir)
    return { safeLabel, bookDir }
  }

  /** Open storage, run callback, close on exit. Supports async callbacks. */
  function withStorage<T>(label: string, fn: (storage: Storage, safeLabel: string, bookDir: string) => T): T {
    const { safeLabel, bookDir } = resolveBook(label)
    const storage = createBookStorage(safeLabel, booksDir)
    let result: T
    try {
      // Live Preview can show readable siblings when a selected rendering is
      // corrupt. Limit this projection to these read-only routes: packaging,
      // reconciliation writers and retained-origin checks keep strict storage.
      const readable: Storage = {
        ...storage,
        getLatestNodeData(node, itemId) {
          try { return storage.getLatestNodeData(node, itemId) }
          catch (error) {
            if (node !== "web-rendering" || !(error instanceof SyntaxError)) throw error
            const selected = storage.getNodeVersionFingerprint().find(entry => entry.node === node && entry.itemId === itemId)
            if (!selected) throw error
            // Preserve presence/version with invalid data. Returning no row
            // could revive a stale legacy text catalog when every page is bad.
            return { version: selected.version, data: null }
          }
        },
      }
      result = fn(readable, safeLabel, bookDir)
    } catch (err) {
      storage.close()
      throw err
    }
    if (result instanceof Promise) {
      return result.finally(() => storage.close()) as T
    }
    storage.close()
    return result
  }

  function previewSpeech(storage: Storage, label: string, language: string) {
    const config = loadBookConfig(label, booksDir, configPath)
    const entries = reconcileSpeechInputs({ storage, config, sourceLanguage: config.editing_language ?? getBookLanguage(storage),
      languages: [language], profiles: loadCoreTtsProfiles(configPath ? path.join(path.dirname(configPath), "config") : path.resolve("config")),
      promptsDir, bookDir: path.join(path.resolve(booksDir), label), persist: false })[0]?.entries ?? []
    if (!storage.bookDir || !requiredPartRange(storage.bookDir)) return entries
    const pages = partScopedPages(storage)
    const ids = new Set([
      ...buildTextCatalogSnapshot(storage, pages).entries,
      ...flattenEasyReadEntries(activeEasyRead(storage, buildEasyReadSourceBlocks(storage, pages))),
    ].map(entry => entry.id))
    return entries.filter(entry => ids.has(entry.id))
  }
  // `outputs` lets a handler that needs several slots derive the catalog once.
  function includedSpeechIds(storage: Storage, label: string, language: string, voiceSlot?: VoiceSlot, kind: "audio" | "timestamps" = "audio", outputs?: ReturnType<typeof catalogOutputs>) {
    const usableSpeech = new Set(previewSpeech(storage, label, language).filter((entry) => entry.speechText?.trim()).map((entry) => entry.id))
    return new Set((outputs ?? catalogOutputs(storage, label, booksDir, promptsDir, configPath))
      .filter((output) => output.identity.kind === kind && output.identity.language === language && (!voiceSlot || output.identity.voiceSlot === voiceSlot) && output.usable && !output.excluded && usableSpeech.has(output.identity.id))
      .map((output) => output.identity.id))
  }

  // /assets/config.json — Dynamic config reflecting book capabilities
  app.get("/books/:label/adt-preview/assets/config.json", (c) => {
    const safeLabel = parseBookLabel(c.req.param("label"))
    const bookConfig = loadBookConfig(safeLabel, booksDir, configPath)
    const previewConfig = withStorage(c.req.param("label"), (storage) => {
      const language = getBookLanguage(storage)
      return buildPreviewConfig(
        storage,
        language,
        webAssetsDir,
        bookConfig.speech,
        bookConfig.output_languages,
        isFixedLayoutBook(bookConfig),
        includedSpeechIds(storage, safeLabel, language),
        bookConfig.easy_read?.enabled === true,
      )
    })
    setNoStoreHeaders(c)
    c.header("Content-Type", "application/json")
    // Start the preview from the book's reader defaults: it reports its
    // settings back to Studio, and the export lets those override the book's
    // own (#1198). Locks stay out, so every setting can still be changed here;
    // the export writes them.
    const { defaultSettings } = readerSettingsFromConfig(bookConfig)
    return c.body(JSON.stringify({ ...previewConfig, ...(defaultSettings ? { defaultSettings } : {}) }))
  })

  // Custom styles from an imported ADT are loaded into the Storyboard iframe
  // so the normal editor preserves the external design while keeping custom
  // scripts out of the editing surface.
  app.get("/books/:label/adt-preview/assets/imported-presentation.json", (c) => {
    const { safeLabel } = resolveBook(c.req.param("label"))
    setNoStoreHeaders(c)
    return c.json(getImportedAdtPresentationAssets(safeLabel, booksDir))
  })

  // /assets/* — Static files from webAssetsDir
  app.get("/books/:label/adt-preview/assets/*", async (c) => {
    resolveBook(c.req.param("label")) // validate label
    const assetPath = c.req.path.split("/adt-preview/assets/")[1]
    if (!assetPath) throw new HTTPException(400, { message: "Missing asset path" })

    // Prevent path traversal
    const resolved = resolvePathWithin(webAssetsDir, assetPath)
    if (!resolved) {
      throw new HTTPException(403, { message: "Forbidden" })
    }

    // Auto-build the runtime bundle on-the-fly if it's missing OR stale
    // relative to apps/adt-runtime/src (dev mode). Normally pre-built by
    // `pnpm --filter @adt/api bundle`.
    //
    // The build script decides whether a build is possible at all: packaged
    // apps do not ship `build.config.mjs`, so this is a no-op there even
    // though esbuild is unavailable inside the binary. It must not be gated on
    // ADT_RESOURCES_ZIP — Electron sets that variable on every start, dev
    // included, where both the script and esbuild are present, so desktop dev
    // would keep serving a stale bundle (#1319).
    if (assetPath === "base.bundle.min.js" || assetPath === "base.bundle.local.js") {
      const buildScript = path.resolve(webAssetsDir, "../../apps/adt-runtime/build.config.mjs")
      if (fs.existsSync(buildScript)) {
        const bundleMtime = fs.existsSync(resolved) ? fs.statSync(resolved).mtimeMs : 0
        const isStale = bundleMtime === 0 || maxSourceMtime(webAssetsDir) > bundleMtime
        if (isStale) {
          // Re-import with a cache-busting URL so repeated invocations pick
          // up source changes when using watch mode. Convert to a file:// URL
          // so Node's ESM loader doesn't read the Windows drive letter as a
          // URL scheme.
          const buildScriptUrl = pathToFileURL(buildScript)
          buildScriptUrl.searchParams.set("t", String(Date.now()))
          await import(buildScriptUrl.href)
        }
      }
    }

    if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      throw new HTTPException(404, { message: "Asset not found" })
    }

    c.header("Content-Type", getMimeType(resolved))
    return c.body(fs.readFileSync(resolved))
  })

  // /convert-math — Convert LaTeX in HTML to MathML (used by storyboard preview)
  app.post("/books/:label/adt-preview/convert-math", async (c) => {
    resolveBook(c.req.param("label")) // validate label
    const body = await c.req.json()
    const html = typeof body?.html === "string" ? body.html : ""
    if (!html) return c.json({ html: "" })
    const converted = convertLatexToMathml(html)
    return c.json({ html: converted })
  })

  // /content/pages.json — All rendered pages
  app.get("/books/:label/adt-preview/content/pages.json", (c) => {
    const pages = withStorage(c.req.param("label"), (storage) => buildPagesManifest(storage))
    setNoStoreHeaders(c)
    c.header("Content-Type", "application/json")
    return c.body(JSON.stringify(pages))
  })

  // /content/toc.json
  app.get("/books/:label/adt-preview/content/toc.json", (c) => {
    const toc = withStorage(c.req.param("label"), (storage) => buildTocManifest(storage))
    setNoStoreHeaders(c)
    c.header("Content-Type", "application/json")
    return c.body(JSON.stringify(toc))
  })

  // /content/navigation/nav.html
  app.get("/books/:label/adt-preview/content/navigation/nav.html", (c) => {
    resolveBook(c.req.param("label"))
    c.header("Content-Type", "text/html; charset=utf-8")
    return c.body(NAV_HTML)
  })

  // /content/tailwind_output.css — cached by the actual scoped compiler inputs.
  // GET: generates CSS from DB content only.
  // POST: accepts { extraHtml } to include unsaved content (e.g., AI edits) in the scan.

  const tailwindCssCache = new Map<string, string>()
  const tailwindCssInFlight = new Map<string, Promise<string>>()
  const TAILWIND_CACHE_CAP = 4
  // Saved-state token -> exact compiler-input key. An unchanged book answers
  // from here without re-reading every page; any change falls through to the
  // exact-input hash below, so the stylesheet served is never for other inputs.
  const tailwindInputKeys = new Map<string, string>()
  const TAILWIND_STATE_CAP = 16

  function rememberTailwindInputs(stateKey: string, cacheKey: string): void {
    tailwindInputKeys.delete(stateKey)
    tailwindInputKeys.set(stateKey, cacheKey)
    if (tailwindInputKeys.size > TAILWIND_STATE_CAP) {
      tailwindInputKeys.delete(tailwindInputKeys.keys().next().value as string)
    }
  }

  function rememberTailwindCss(key: string, css: string): void {
    tailwindCssCache.delete(key)
    tailwindCssCache.set(key, css)
    if (tailwindCssCache.size > TAILWIND_CACHE_CAP) {
      tailwindCssCache.delete(tailwindCssCache.keys().next().value as string)
    }
  }

  /** Collect all rendered HTML from the DB + optional extra HTML for Tailwind scanning. */
  async function generateTailwindCss(safeLabel: string, extraHtml?: string): Promise<string> {
    return withStorage(safeLabel, async (storage, _label, bookDir) => {
      const pages = partScopedPages(storage)
      const typographyCss = resolveTypographyCss(storage)
      const bundleVersion = getPreviewBundleVersion(webAssetsDir)
      // Scan stored and direction-neutral served markup (SPEC-0024).
      const pageDirection = resolvePageDirection(getBookLanguage(storage), loadBookConfig(safeLabel, booksDir, configPath).output_languages)
      const asServed = (html: string) => {
        if (!pageDirection) return html
        const served = neutralizeDirectionMarkup(html, pageDirection)
        return served === html ? html : `${html}\n${served}`
      }
      // Everything the compiler reads comes from saved book content, page
      // membership, the imported-part window, the runtime assets, typography
      // and this request's unsaved HTML. The saved-state key changes on any
      // content write or unexplained database change (same-version rewrites
      // included), so an equal token means equal compiler inputs.
      const stateKey = hashValue([
        safeLabel, bundleVersion, bookStateKey(storage, bookDir),
        storage.bookDir ? requiredPartRange(storage.bookDir) : null,
        storage.getPages().map(({ pageId, pageNumber }) => [pageId, pageNumber]),
        typographyCss, pageDirection, extraHtml ?? "",
      ])
      const knownInputs = tailwindInputKeys.get(stateKey)
      const reused = knownInputs === undefined ? undefined : tailwindCssCache.get(knownInputs)
      if (reused != null) return reused

      let allHtml = ""
      for (const page of pages) {
        const renderRow = storage.getLatestNodeData("web-rendering", page.pageId)
        if (renderRow) {
          const parsed = WebRenderingOutput.safeParse(renderRow.data)
          if (parsed.success) {
            for (const section of parsed.data.sections) {
              allHtml += asServed(section.html) + "\n"
            }
          }
        }
      }

      // Include quiz HTML so Tailwind scans quiz classes, using the same pages
      // as the rendering scan. The catalog timestamp is not a compiler input.
      const quizData = getQuizData(storage, pages)
      const catalog = buildTextCatalogSnapshot(storage, pages)
      if (quizData?.quizzes) {
        for (let i = 0; i < quizData.quizzes.length; i++) {
          const quizId = resolveQuizId(quizData.quizzes[i], i)
          allHtml += asServed(renderQuizHtml(quizData.quizzes[i], quizId, catalog)) + "\n"
        }
      }

      // Unsaved edits participate only in this request's input snapshot.
      if (extraHtml) allHtml += "\n" + extraHtml
      // Hash exactly the derived book inputs passed to the compiler, rather
      // than guessing which node versions, page rows or part metadata matter.
      // A save that leaves these inputs equal reuses the compiled stylesheet.
      const cacheKey = hashValue([safeLabel, bundleVersion, allHtml, typographyCss])
      rememberTailwindInputs(stateKey, cacheKey)
      const cached = tailwindCssCache.get(cacheKey)
      if (cached != null) return cached

      const pending = tailwindCssInFlight.get(cacheKey)
      if (pending) return await pending

      const build = (async () => {
        const css = await buildPreviewTailwindCss(allHtml, webAssetsDir, typographyCss)
        rememberTailwindCss(cacheKey, css)
        return css
      })()
      tailwindCssInFlight.set(cacheKey, build)
      try {
        return await build
      } finally {
        tailwindCssInFlight.delete(cacheKey)
      }
    })
  }

  app.get("/books/:label/adt-preview/content/tailwind_output.css", async (c) => {
    const { safeLabel } = resolveBook(c.req.param("label"))
    const css = await generateTailwindCss(safeLabel)
    setNoStoreHeaders(c)
    c.header("Content-Type", "text/css")
    return c.body(css)
  })

  app.post("/books/:label/adt-preview/content/tailwind_output.css", async (c) => {
    const { safeLabel } = resolveBook(c.req.param("label"))
    const body = await c.req.json<{ extraHtml?: string }>()
    const css = await generateTailwindCss(safeLabel, body.extraHtml)
    setNoStoreHeaders(c)
    c.header("Content-Type", "text/css")
    return c.body(css)
  })

  // /content/i18n/:lang/texts.json — Text catalog
  app.get("/books/:label/adt-preview/content/i18n/:lang/texts.json", async (c) => {
    const lang = safePreviewLanguage(c.req.param("lang"))
    const textsMap = await withStorage(c.req.param("label"), async (storage) => {
      const language = getBookLanguage(storage)
      const sourceLanguage = getBaseLanguage(language)
      const catalog = await getTextCatalog(storage)
      return buildTextsMap(storage, lang, sourceLanguage, catalog, loadBookConfig(parseBookLabel(c.req.param("label")), booksDir, configPath).easy_read?.enabled === true)
    })
    setNoStoreHeaders(c)
    c.header("Content-Type", "application/json")
    return c.body(JSON.stringify(textsMap))
  })

  // /content/i18n/:lang/speech_texts.json — provider text kept separate from
  // display translations. Failed conversions are intentionally absent.
  app.get("/books/:label/adt-preview/content/i18n/:lang/speech_texts.json", (c) => {
    const lang = safePreviewLanguage(c.req.param("lang"))
    const speechTexts = withStorage(c.req.param("label"), (storage) => {
      const map: Record<string, string> = {}
      const elementAudioTextIds = collectElementAudioTextIds(storage)
      // Only an authored script whose audio is actually published may override
      // the element's own caption text; a muted or failed script keeps it.
      // Derive the catalog only when this language's tts row has an authored
      // entry; a script with no audio publishes nothing, so skip the cost.
      let published: Set<string> | null = null
      const publishedIds = () => (published ??= authoredTtsEntries(storage, lang, elementAudioTextIds).length === 0
        ? new Set<string>()
        : includedSpeechIds(storage, parseBookLabel(c.req.param("label")), lang))
      const authored = new Map<string, string>()
      for (const entry of previewSpeech(storage, parseBookLabel(c.req.param("label")), lang)) {
        if ((entry.status === "ready" || entry.fallbackReason) && entry.speechText !== null) {
          // Authored element scripts publish under the element's own id, so the
          // runtime resolves them by `data-id` (SPEC-0014 §2). The artifact set
          // keeps a legacy image whose own id ends in `_audio` untouched.
          const elementId = elementAudioTextIds.has(entry.id)
            ? parseElementAudioTextId(entry.id)
            : null
          if (elementId) {
            if (publishedIds().has(entry.id)) authored.set(elementId, entry.speechText)
          } else {
            map[entry.id] = entry.speechText
          }
        }
      }
      // Precedence is a post-pass, not loop order (SPEC-0014 §2). The authored
      // script wins over the element's own caption entry (AC-18).
      for (const [id, text] of authored) map[id] = text
      for (const id of authored.keys()) delete map[`${id}_easy_read`]
      return map
    })
    setNoStoreHeaders(c)
    c.header("Content-Type", "application/json")
    return c.body(JSON.stringify(speechTexts))
  })

  // /content/i18n/:lang/element_audio.json - authored element ids with audio.
  // The optional manifest gates the runtime trigger and badge (AC-20); a book
  // without it (or without authored audio) keeps today's behaviour.
  app.get("/books/:label/adt-preview/content/i18n/:lang/element_audio.json", (c) => {
    const lang = safePreviewLanguage(c.req.param("lang"))
    const elementIds = withStorage(c.req.param("label"), (storage, safeLabel) => {
      const elementAudioTextIds = collectElementAudioTextIds(storage)
      // Every book requests this file; skip the catalog derivation when there
      // is no authored audio at all.
      if (elementAudioTextIds.size === 0) return []
      // Return before the catalog derivation when this language has no
      // authored entry, so a book without audio in the language stays cheap.
      const authoredEntries = authoredTtsEntries(storage, lang, elementAudioTextIds)
      if (authoredEntries.length === 0) return []
      const speechConfig = loadBookConfig(safeLabel, booksDir, configPath).speech
      const ready = includedSpeechIds(storage, safeLabel, lang)
      const ids = new Set<string>()
      for (const entry of authoredEntries) {
        if (!ready.has(entry.textId)) continue
        // Match audios.json: an explicit mute leaves no playable key, so the
        // manifest must not advertise a trigger (AC-10/AC-21).
        if (isTtsExcluded(entry.textId, speechConfig, elementAudioTextIds)) continue
        const elementId = parseElementAudioTextId(entry.textId)
        if (elementId) ids.add(elementId)
      }
      return [...ids]
    })
    setNoStoreHeaders(c)
    c.header("Content-Type", "application/json")
    return c.body(JSON.stringify(elementIds))
  })

  // /content/i18n/:lang/glossary.json — Glossary data
  app.get("/books/:label/adt-preview/content/i18n/:lang/glossary.json", async (c) => {
    const lang = safePreviewLanguage(c.req.param("lang"))
    const glossaryJson = await withStorage(c.req.param("label"), async (storage, _safeLabel, bookDir) => {
      const language = getBookLanguage(storage)
      const sourceLanguage = getBaseLanguage(language)
      const catalog = await getTextCatalog(storage)
      const glossary = getGlossary(storage)
      const textsMap = buildTextsMap(storage, lang, sourceLanguage, catalog, loadBookConfig(parseBookLabel(c.req.param("label")), booksDir, configPath).easy_read?.enabled === true)
      const baseLang = getBaseLanguage(lang)

      // Mirror packaging: term pictures resolve through the images proxy
      // (`images/<filename>`), sign-language videos through the video route
      // (`content/i18n/<lang>/video/sl_<glId>.<ext>`, resolved back to the
      // stored file by sectionId).
      const imageMap = buildImageMap(path.join(bookDir, "images"), storage)
      const imageHrefs = new Map<string, string>()
      for (const item of glossary?.items ?? []) {
        if (item.pruned || !item.imageId || imageHrefs.has(item.imageId)) continue
        const filename = imageMap.get(item.imageId)
        if (filename) imageHrefs.set(item.imageId, `images/${filename}`)
      }
      const glossaryTextIds = new Set(
        (glossary?.items ?? [])
          .map((item, i) => (item.pruned ? null : getGlossaryItemTextId(item, i)))
          .filter((id): id is string => id !== null),
      )
      const videoHrefs = new Map<string, string>()
      for (const video of storage.getSignLanguageVideos()) {
        if (!video.sectionId || !glossaryTextIds.has(video.sectionId)) continue
        const ext = video.mimeType === "video/webm" ? ".webm" : ".mp4"
        videoHrefs.set(video.sectionId, `content/i18n/${lang}/video/sl_${video.sectionId}${ext}`)
      }

      return buildGlossaryJson(
        glossary,
        catalog,
        textsMap,
        baseLang === sourceLanguage,
        imageHrefs,
        videoHrefs,
      )
    })
    setNoStoreHeaders(c)
    c.header("Content-Type", "application/json")
    return c.body(JSON.stringify(glossaryJson))
  })

  // /content/i18n/:lang/audios.json — Audio file mapping
  app.get("/books/:label/adt-preview/content/i18n/:lang/audios.json", (c) => {
    const lang = safePreviewLanguage(c.req.param("lang"))
    const audioMap = withStorage(c.req.param("label"), (storage, safeLabel) => {
      const speechConfig = loadBookConfig(safeLabel, booksDir, configPath).speech
      const authoredElementAudioIds = collectElementAudioTextIds(storage)
      const legacyLang = lang.replace("-", "_")
      const ttsRow =
        storage.getLatestNodeData("tts", lang) ??
        storage.getLatestNodeData("tts", legacyLang)
      const ttsData = ttsRow?.data as TTSOutput | undefined
      const elementAudioTextIds = authoredElementAudioIds
      const authored = new Map<string, string>()
      const map: Record<string, string> = {}
      if (ttsData?.entries) {
        const readySpeechIds = includedSpeechIds(storage, safeLabel, lang, "primary")
        for (const entry of ttsData.entries) {
          if (!readySpeechIds.has(entry.textId)) continue
          if (isTtsExcluded(entry.textId, speechConfig, authoredElementAudioIds)) continue
          if (resolveEntryVoiceSlot(entry) !== "primary") continue
          const elementId = elementAudioTextIds.has(entry.textId)
            ? parseElementAudioTextId(entry.textId)
            : null
          if (elementId) authored.set(elementId, entry.fileName)
          else map[entry.textId] = entry.fileName
        }
      }
      // Precedence is a post-pass, not loop order (SPEC-0014 §2): the authored
      // script wins over the element's own caption entry (AC-18).
      for (const [id, fileName] of authored) map[id] = fileName
      for (const id of authored.keys()) delete map[`${id}_easy_read`]
      return map
    })
    setNoStoreHeaders(c)
    c.header("Content-Type", "application/json")
    return c.body(JSON.stringify(audioMap))
  })

  app.get("/books/:label/adt-preview/content/i18n/:lang/audio_voices.json", (c) => {
    const lang = safePreviewLanguage(c.req.param("lang"))
    const manifest = withStorage(c.req.param("label"), (storage) => {
      const speechConfig = loadBookConfig(
        parseBookLabel(c.req.param("label")),
        booksDir,
        configPath,
      ).speech
      const authoredElementAudioIds = collectElementAudioTextIds(storage)
      const legacyLang = lang.replace("-", "_")
      const ttsData = (
        storage.getLatestNodeData("tts", lang) ??
        storage.getLatestNodeData("tts", legacyLang)
      )?.data as TTSOutput | undefined
      const voiceLabel = parseBookLabel(c.req.param("label"))
      const outputs = catalogOutputs(storage, voiceLabel, booksDir, promptsDir, configPath)
      const readySpeechIds = {
        primary: includedSpeechIds(storage, voiceLabel, lang, "primary", "audio", outputs),
        secondary: includedSpeechIds(storage, voiceLabel, lang, "secondary", "audio", outputs),
      }
      const elementAudioTextIds = authoredElementAudioIds
      const authoredBySlot: Record<VoiceSlot, Map<string, string>> = {
        primary: new Map(),
        secondary: new Map(),
      }
      const voices = {
        primary: { label: "Primary", audios: {} as Record<string, string> },
        secondary: { label: "Secondary", audios: {} as Record<string, string> },
      }
      const bySlot: Record<VoiceSlot, SpeechFileEntry[]> = { primary: [], secondary: [] }
      for (const entry of ttsData?.entries ?? []) {
        const slot = resolveEntryVoiceSlot(entry)
        if (!readySpeechIds[slot].has(entry.textId) || isTtsExcluded(entry.textId, speechConfig, elementAudioTextIds)) continue
        const elementId = elementAudioTextIds.has(entry.textId)
          ? parseElementAudioTextId(entry.textId)
          : null
        if (elementId) authoredBySlot[slot].set(elementId, entry.fileName)
        else voices[slot].audios[entry.textId] = entry.fileName
        bySlot[slot].push(entry)
      }
      // Precedence is a post-pass, not loop order (SPEC-0014 §2).
      for (const slot of ["primary", "secondary"] as const) {
        for (const [id, fileName] of authoredBySlot[slot]) voices[slot].audios[id] = fileName
        for (const id of authoredBySlot[slot].keys()) delete voices[slot].audios[`${id}_easy_read`]
      }
      // Same resolution the packager uses, so the preview and the exported
      // bundle can never disagree about what a narrator is called.
      voices.primary.label = resolveNarratorLabel(bySlot.primary, "Primary")
      voices.secondary.label = resolveNarratorLabel(bySlot.secondary, "Secondary")
      return { defaultVoice: "primary", voices }
    })
    if (Object.keys(manifest.voices.secondary.audios).length === 0) {
      return c.json({ error: "Secondary narrator not configured" }, 404)
    }
    setNoStoreHeaders(c)
    return c.json(manifest)
  })

  // /content/i18n/:lang/timecode/timecode_output.json — word-level read-aloud timings
  app.get("/books/:label/adt-preview/content/i18n/:lang/timecode/timecode_output.json", (c) => {
    const lang = safePreviewLanguage(c.req.param("lang"))
    const safeLabel = parseBookLabel(c.req.param("label"))
    const bookConfig = loadBookConfig(safeLabel, booksDir, configPath)
    const timecodes = bookConfig.speech?.word_highlighting === true
      ? withStorage(c.req.param("label"), (storage) => {
          const readySpeechIds = includedSpeechIds(storage, safeLabel, lang, "primary", "timestamps")
          const authoredElementAudioIds = collectElementAudioTextIds(storage)
          return buildRuntimeTimecodeMap(
            getWordTimestamps(storage, lang),
            bookConfig.speech,
            readySpeechIds,
            "primary",
            authoredElementAudioIds,
          )
        })
      : {}
    setNoStoreHeaders(c)
    c.header("Content-Type", "application/json")
    return c.body(JSON.stringify(timecodes))
  })

  app.get("/books/:label/adt-preview/content/i18n/:lang/timecode/timecode_voices.json", (c) => {
    const lang = safePreviewLanguage(c.req.param("lang"))
    const safeLabel = parseBookLabel(c.req.param("label"))
    const bookConfig = loadBookConfig(safeLabel, booksDir, configPath)
    const timecodes = withStorage(c.req.param("label"), (storage) => {
      const timestamps = getWordTimestamps(storage, lang)
      const authoredElementAudioIds = collectElementAudioTextIds(storage)
      const outputs = bookConfig.speech?.word_highlighting === true
        ? catalogOutputs(storage, safeLabel, booksDir, promptsDir, configPath)
        : undefined
      return {
        primary: bookConfig.speech?.word_highlighting === true
          ? buildRuntimeTimecodeMap(timestamps, bookConfig.speech, includedSpeechIds(storage, safeLabel, lang, "primary", "timestamps", outputs), "primary", authoredElementAudioIds)
          : {},
        secondary: bookConfig.speech?.word_highlighting === true
          ? buildRuntimeTimecodeMap(timestamps, bookConfig.speech, includedSpeechIds(storage, safeLabel, lang, "secondary", "timestamps", outputs), "secondary", authoredElementAudioIds)
          : {},
      }
    })
    setNoStoreHeaders(c)
    return c.json(timecodes)
  })

  // /content/i18n/:lang/videos.json — Sign language video mapping, keyed by
  // sectionId. Files are served from the sibling "video/" path.
  app.get("/books/:label/adt-preview/content/i18n/:lang/videos.json", (c) => {
    const videosMap = withStorage(c.req.param("label"), (storage) => {
      const map: Record<string, string> = {}
      const inReadingOrder = resolveReadingOrder(storage).positionById
      for (const video of storage.getSignLanguageVideos()) {
        if (video.sectionId && inReadingOrder.has(video.sectionId)) {
          const ext = video.mimeType === "video/webm" ? ".webm" : ".mp4"
          map[video.sectionId] = `sl_${video.sectionId}${ext}`
        }
      }
      return map
    })
    setNoStoreHeaders(c)
    c.header("Content-Type", "application/json")
    return c.body(JSON.stringify(videosMap))
  })

  // /content/i18n/:lang/video/* — Serve sign language video files
  // URL uses section-based names (sl_pg001_sec001.mp4) that map back to stored video files via the DB
  app.get("/books/:label/adt-preview/content/i18n/:lang/video/*", (c) => {
    const { label } = c.req.param()

    const requestedFile = c.req.path.split("/video/").pop()
    if (!requestedFile) throw new HTTPException(400, { message: "Missing video path" })

    // Extract sectionId from the filename (e.g. "sl_pg001_sec001.mp4" → "pg001_sec001")
    const match = requestedFile.match(/^sl_(.+)\.\w+$/)
    if (!match) throw new HTTPException(400, { message: "Invalid video filename" })
    const sectionId = match[1]

    const { safeLabel, bookDir } = resolveBook(label)
    const videosDir = resolvePathWithin(bookDir, "videos")
    if (!videosDir) throw new HTTPException(403, { message: "Forbidden" })
    const storage = createBookStorage(safeLabel, booksDir)
    try {
      const video = storage.getSignLanguageVideos().find((v) => v.sectionId === sectionId)
      if (!video) throw new HTTPException(404, { message: "No video assigned to this section" })

      const storedPath = storage.getSignLanguageVideoPath(video.videoId)
      const filePath = storedPath ? resolvePathWithin(videosDir, storedPath) : null
      if (storedPath && !filePath) throw new HTTPException(403, { message: "Forbidden" })
      if (!filePath || !fs.existsSync(filePath)) {
        throw new HTTPException(404, { message: "Video file not found" })
      }

      c.header("Content-Type", getMimeType(filePath))
      c.header("Cache-Control", "public, max-age=86400")
      return c.body(fs.readFileSync(filePath))
    } finally {
      storage.close()
    }
  })

  // /content/i18n/:lang/audio/* — Serve audio files
  app.get("/books/:label/adt-preview/content/i18n/:lang/audio/*", (c) => {
    const { label } = c.req.param()
    const lang = safePreviewLanguage(c.req.param("lang"))
    const legacyLang = lang.replace("-", "_")
    const { bookDir } = resolveBook(label)

    const audioFile = c.req.path.split(`/audio/`).pop()
    if (!audioFile) throw new HTTPException(400, { message: "Missing audio path" })

    const preferredAudioDir = resolvePathWithin(bookDir, "audio", lang)
    const legacyAudioDir = resolvePathWithin(bookDir, "audio", legacyLang)
    if (!preferredAudioDir || !legacyAudioDir) {
      throw new HTTPException(400, { message: "Invalid language" })
    }
    const audioDir = fs.existsSync(preferredAudioDir) ? preferredAudioDir : legacyAudioDir
    const resolved = resolvePathWithin(audioDir, audioFile)
    if (!resolved) {
      throw new HTTPException(403, { message: "Forbidden" })
    }

    if (!fs.existsSync(resolved)) {
      throw new HTTPException(404, { message: "Audio file not found" })
    }

    c.header("Content-Type", getMimeType(resolved))
    return c.body(fs.readFileSync(resolved))
  })

  // /images/* — Proxy to book images directory
  app.get("/books/:label/adt-preview/images/*", (c) => {
    const { label } = c.req.param()
    const { bookDir } = resolveBook(label)
    const imagePath = c.req.path.split("/adt-preview/images/")[1]
    if (!imagePath) throw new HTTPException(400, { message: "Missing image path" })

    const resolved = resolvePathWithin(bookDir, "images", imagePath)
    if (!resolved) {
      throw new HTTPException(403, { message: "Forbidden" })
    }

    if (!fs.existsSync(resolved)) {
      throw new HTTPException(404, { message: "Image not found" })
    }

    c.header("Content-Type", getMimeType(resolved))
    return c.body(fs.readFileSync(resolved))
  })

  // /:pageId.html — Rendered page with ADT bundle chrome
  // Registered last so specific content/assets/images routes match first
  app.get("/books/:label/adt-preview/:filename", async (c) => {
    const { label, filename } = c.req.param()
    if (!filename.endsWith(".html")) throw new HTTPException(404, { message: "Not found" })
    const pageId = filename.replace(/\.html$/, "")

    const safeLabel = parseBookLabel(label)
    const config = loadBookConfig(safeLabel, booksDir, configPath)
    const applyBodyBackground = config.apply_body_background
    const embed = c.req.query("embed") === "1"

    return await withStorage(label, async (storage) => {
      const title = getBookTitle(storage)
      const language = getBookLanguage(storage)
      // Reflowable base font (serif/sans default or override) — matches the
      // packaged output so the preview shows the same typography.
      const bodyFontFamily = resolveReflowableFontChain(storage, {
        fixedLayout: isFixedLayoutBook(config),
        reflowableFont: config.reflowable_font,
      })

      // Check if this is a quiz page (qzNNN). The id's number is NOT the quiz's
      // array position — ids are allocated once and never reused — so resolve by
      // id rather than indexing into the array.
      if (parseQuizId(pageId) !== null) {
        // Direct URLs obey the same namespace/ownership projection as the
        // manifest. A legacy alias must not expose the omitted quiz anyway.
        if (!resolveReadingOrder(storage).items.some(item => item.kind === "quiz" && item.id === pageId)) {
          throw new HTTPException(404, { message: `No quiz data for: ${pageId}` })
        }
        const quizData = getQuizData(storage)
        const quiz = quizData?.quizzes?.find(
          (q, i) => resolveQuizId(q, i) === pageId
        )
        if (!quiz) {
          throw new HTTPException(404, { message: `No quiz data for: ${pageId}` })
        }
        const catalog = await getTextCatalog(storage)

        const quizPalette = (config.quiz_generation?.match_book_style ?? true)
          ? resolveQuizPalette(storage)
          : null
        const quizStyle = quizPalette ? { palette: quizPalette } : null
        const quizHtmlContent = renderQuizHtml(quiz, pageId, catalog, quizStyle)
        // Determine page index from the manifest
      const manifest = buildPagesManifest(storage)
      const manifestIndex = manifest.findIndex((e) => e.section_id === pageId)
      const previewBundleVersion = getPreviewContentVersion(storage, webAssetsDir)

      const html = renderPageHtml({
        content: quizHtmlContent,
        language,
        outputLanguages: config.output_languages,
        sectionId: pageId,
        pageTitle: title,
        pageIndex: manifestIndex >= 0 ? manifestIndex + 1 : 1,
        activityAnswers: buildQuizAnswers(quiz, pageId),
        hasMath: false,
        bundleVersion: previewBundleVersion,
        skipContentWrapper: true,
        applyBodyBackground,
        embed,
        bodyFontFamily,
      })

        setNoStoreHeaders(c)
        c.header("Content-Type", "text/html; charset=utf-8")
        return c.body(html)
      }

      // Content page — the id must have a section shape (e.g. pg001_sec001) so
      // this cannot fall back to an unrelated section. The legacy `_sN` shape is
      // accepted too: books upgraded from a version whose agent tools minted
      // those still store them, and the section is matched exactly below either
      // way, so widening the parse resolves them without guessing anything.
      const parsedSectionId = parseAnySectionId(pageId)
      if (!parsedSectionId) {
        throw new HTTPException(404, { message: `Section not found: ${pageId}` })
      }
      const ownerPageId = parsedSectionId.pageId

      const item = resolveReadingOrder(storage).items.find((entry) => entry.kind === "section" && entry.id === pageId && entry.pageId === ownerPageId)
      if (!item || item.kind !== "section") {
        throw new HTTPException(404, { message: `Section not found: ${pageId}` })
      }
      const renderedSection = scopeLegacyActivityIds(item.rendering, pageId)

      // Determine page index from manifest (includes quiz pages)
      const manifest = buildPagesManifest(storage)
      const manifestIndex = manifest.findIndex((e) => e.section_id === pageId)
      const previewBundleVersion = getPreviewContentVersion(storage, webAssetsDir)

      const sectionMeta = item.section

      // Step-by-step override: an enabled editable activity replaces the
      // stored LLM HTML with the stepper shell, matching packaged output.
      const stepperActivity = enabledEditableActivity(
        readEditableActivities(storage, ownerPageId),
        item.sectionIndex,
        renderedSection.sectionType,
      )

      const preferredImageAltMap = buildPreferredImageAltMap(storage, ownerPageId, sectionMeta)
      const decorativeImageIds = buildDecorativeImageIdSet(storage, ownerPageId)
      let previewSectionHtml: string
      if (stepperActivity) {
        const stepperPalette =
          ((config.quiz_generation?.match_book_style ?? true)
            ? resolveQuizPalette(storage)
            : null) ?? DEFAULT_QUIZ_PALETTE
        // Preview resolves portable references against this book, with the
        // same curated alt/decorative handling as packaged output.
        const resolved = resolveEditableActivityImages(stepperActivity, new Map(), {
          previewLabel: label,
          preferredAltMap: preferredImageAltMap,
          decorativeImageIds,
        })
        previewSectionHtml = renderEditableActivityHtml(resolved.activity, {
          palette: stepperPalette,
        })
      } else {
        ;({ html: previewSectionHtml } = rewriteImageUrls(
          renderedSection.html,
          label,
          new Map<string, string>(),
          preferredImageAltMap,
          decorativeImageIds,
        ))
      }

      const previewHasMath = !stepperActivity && /(?:\\\(|\\\)|\\\[|\\\]|\$[^$]+\$|\\frac|\\sqrt|\\sum|\\int|\\text\{|\\hat\{|\\circ)/.test(previewSectionHtml)

      const html = renderPageHtml({
        content: stepperActivity ? previewSectionHtml : convertLatexToMathml(previewSectionHtml),
        language,
        outputLanguages: config.output_languages,
        sectionId: pageId,
        pageTitle: title,
        pageIndex: manifestIndex >= 0 ? manifestIndex + 1 : 1,
        activityAnswers: stepperActivity ? undefined : renderedSection.activityAnswers,
        hasMath: previewHasMath,
        bundleVersion: previewBundleVersion,
        applyBodyBackground,
        embed,
        bodyFontFamily,
      })

      setNoStoreHeaders(c)
      c.header("Content-Type", "text/html; charset=utf-8")
      return c.body(html)
    })
  })

  return app
}
