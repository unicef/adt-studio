import { storyboardPackageComplete, currentStoryboardCoverage } from "../services/storyboard-package-coverage.js"
import { readRetainedPackageOwnership } from "../services/retained-package-reader.js"
import { publishedAdtDirectory, activeSectioningPages, SectioningSafetyError, readerSettingsFromConfig, storyboardSourceWarnings } from "@adt/pipeline"
import fs from "node:fs"
import path from "node:path"
import { Hono } from "hono"
import { HTTPException } from "hono/http-exception"
import { parseBookLabel, PackagingWarning, type PackagingStatus } from "@adt/types"
import { createBookStorage, HistoryRecoveryError } from "@adt/storage"
import {
  packageAdtWeb,
  prepareRuntimeBundles,
  packageFilesAvailable,
  computePackagingInputHash,
  loadBookConfig,
  normalizeLocale,
  runAccessibilityAssessment,
  runBrowserAccessibilityAssessment,
  mergeAccessibilityResults,
  isFixedLayoutBook,
  prepareSectioningRun,

} from "@adt/pipeline"
import type { Storage } from "@adt/storage"
import type { TaskService } from "../services/task-service.js"
import {
  getImportedAdtFeaturesNeedingRegeneration,
  restoreImportedAdtPresentation,
} from "../services/adt-import/presentation.js"

const PACKAGE_VERSION_LENGTH = 16

interface PackagingCacheState {
  cached: boolean
  version: string
  config: ReturnType<typeof loadBookConfig>
}

interface PackagingResult {
  version: string
  warnings: PackagingWarning[]
}

function packageVersionFromHash(hash: string): string {
  return hash.slice(0, PACKAGE_VERSION_LENGTH)
}

function getBuildHashPath(bookDir: string): string {
  return path.join(bookDir, "adt", ".build-hash")
}

function getBuildVersionPath(bookDir: string): string {
  return path.join(bookDir, "adt", ".build-version")
}

function getBuildWarningsPath(bookDir: string): string {
  return path.join(bookDir, "adt", ".build-warnings")
}

/**
 * Cached alongside the build hash so a cache hit reports the same omissions as
 * the build that produced the bundle. Without this, packaging a second time
 * short-circuits and the bundle looks clean while still missing pages.
 */
function writeBuildWarnings(bookDir: string, warnings: PackagingWarning[]): void {
  fs.writeFileSync(getBuildWarningsPath(bookDir), JSON.stringify(warnings), "utf-8")
}

function readBuildWarnings(bookDir: string): PackagingWarning[] {
  const warningsPath = getBuildWarningsPath(bookDir)
  if (!fs.existsSync(warningsPath)) return []
  try {
    const parsed = PackagingWarning.array().safeParse(
      JSON.parse(fs.readFileSync(warningsPath, "utf-8")) as unknown,
    )
    return parsed.success ? parsed.data : []
  } catch {
    // A truncated or hand-edited sidecar is not worth failing a package over —
    // the warning is diagnostic, and the next real build rewrites it.
    return []
  }
}

/**
 * A cache hit replays what its build left out, but Storyboard source evidence is
 * bookkeeping outside the package hash (SPEC-0001 B3): recompute that one
 * disclosure live, in the position the build emits it, and keep the rest.
 */
function cachedBuildWarnings(storage: Storage, bookDir: string, config: ReturnType<typeof loadBookConfig>): PackagingWarning[] {
  const cached = readBuildWarnings(bookDir).filter(warning => warning.kind !== "storyboard-source-changed")
  const live = storyboardSourceWarnings(storage, activeSectioningPages(storage, config, bookDir).map(page => page.pageId))
  const at = cached.findIndex(warning => warning.kind !== "orphaned-rendering")
  const index = at < 0 ? cached.length : at
  return [...cached.slice(0, index), ...live, ...cached.slice(index)]
}

/**
 * Whether the bundle on disk can be served without rebuilding.
 *
 * The inputs must be unchanged *and* the warnings sidecar must exist. A cache
 * entry that cannot say what its build left out is not usable: builds cached
 * before the sidecar existed would otherwise pass the hash check and report a
 * clean run while the bundle on disk is still missing pages. Treating those as
 * stale costs one rebuild per book on upgrade, once.
 */
function isBuildCacheValid(storage: Storage, bookDir: string, hash: string, expectedLanguages: string[]): boolean {
  try {
    if (fs.readFileSync(getBuildHashPath(bookDir), "utf8").trim() !== hash) return false
    const warnings = PackagingWarning.array().parse(JSON.parse(fs.readFileSync(getBuildWarningsPath(bookDir), "utf8")))
    const root = publishedAdtDirectory(bookDir)
    // A build that reported missing content assets is reused with them. A
    // build that had none must still have every file, so a resource that
    // disappears from the bundle afterwards triggers a rebuild that restores it.
    const allowMissingAssets = warnings.some(warning => warning.kind === "missing-asset")
    return packageFilesAvailable(root, { expectedLanguages, allowMissingAssets, allowUnreadableStyles: true }) &&
      readRetainedPackageOwnership(storage, path.join(bookDir, `${path.basename(bookDir)}.db`), root).allOwned
  } catch { return false }
}

function readBuildVersion(bookDir: string, fallbackHash: string): string {
  const versionPath = getBuildVersionPath(bookDir)
  if (fs.existsSync(versionPath)) {
    const version = fs.readFileSync(versionPath, "utf-8").trim()
    if (version.length > 0) return version
  }
  return packageVersionFromHash(fallbackHash)
}

function readStoredBuildVersion(bookDir: string): string | null {
  const versionPath = getBuildVersionPath(bookDir)
  if (!fs.existsSync(versionPath)) return null
  const version = fs.readFileSync(versionPath, "utf-8").trim()
  return version.length > 0 ? version : null
}

function getPackagingCacheState(
  storage: Storage,
  safeLabel: string,
  booksDir: string,
  bookDir: string,
  webAssetsDir: string,
  configPath?: string,
  promptsDir = path.resolve("prompts"),
): PackagingCacheState {
  const { language, outputLanguages, title, config } = resolvePackagingParams(
    storage, safeLabel, booksDir, configPath,
  )
  const hash = computePackagingInputHash({
    storage, bookDir, label: safeLabel, language, outputLanguages, title,
    webAssetsDir, applyBodyBackground: config.apply_body_background,
    config: config as unknown as Record<string, unknown>,
    promptsDir, configDir: configPath ? path.join(path.dirname(configPath), "config") : path.resolve("config"), booksRoot: booksDir,
  })
  const cached = isBuildCacheValid(storage, bookDir, hash, outputLanguages)
  return {
    cached,
    version: cached ? readBuildVersion(bookDir, hash) : packageVersionFromHash(hash),
    config,
  }
}

function resolvePackagingParams(
  storage: Storage,
  safeLabel: string,
  booksDir: string,
  configPath?: string,
) {
  // Cached builds and direct preview tasks obey the same stale-state boundary
  // as the Package stage; retained files alone do not authorize a rebuild.
  prepareSectioningRun(safeLabel, booksDir, "package", "package", configPath)
  const config = loadBookConfig(safeLabel, booksDir, configPath)
  const metadataRow = storage.getLatestNodeData("metadata", "book")
  const metadata = metadataRow?.data as {
    title?: string | null
    language_code?: string | null
  } | null
  const language = normalizeLocale(
    config.editing_language ?? metadata?.language_code ?? "en",
  )
  const outputLanguages = Array.from(
    new Set(
      [language, ...(config.output_languages ?? [])].map((code) =>
        normalizeLocale(code),
      ),
    ),
  )
  const title = metadata?.title ?? safeLabel
  return { config, language, outputLanguages, title }
}

export function createPackageRoutes(
  booksDir: string,
  webAssetsDir: string,
  configPath?: string,
  taskService?: TaskService,
  promptsDir = path.resolve("prompts"),
): Hono {
  const app = new Hono()

  app.post("/books/:label/package-adt", async (c) => {
    const { label } = c.req.param()
    let safeLabel: string
    try {
      safeLabel = parseBookLabel(label)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(400, { message })
    }

    const resolvedBooksDir = path.resolve(booksDir)
    const bookDir = path.join(resolvedBooksDir, safeLabel)
    if (!fs.existsSync(path.join(bookDir, `${safeLabel}.db`))) {
      throw new HTTPException(404, {
        message: `Book not found: ${safeLabel}`,
      })
    }

    if (!fs.existsSync(webAssetsDir)) {
      throw new HTTPException(500, {
        message: "Web assets directory not found",
      })
    }

    const importedFeaturesPending = getImportedAdtFeaturesNeedingRegeneration(
      safeLabel,
      resolvedBooksDir,
    )
    if (importedFeaturesPending.length > 0) {
      throw new HTTPException(409, {
        message: `Regenerate these imported features before packaging: ${importedFeaturesPending.join(", ")}. Their exported runtime data cannot be edited safely as pipeline entities.`,
      })
    }

    const renderingStorage = createBookStorage(safeLabel, booksDir)
    try {
      const hasRendering = currentStoryboardCoverage(renderingStorage, bookDir, renderingStorage.getPages().map(page => page.pageId)).rendered > 0
      if (!hasRendering) {
        throw new HTTPException(409, {
          message: "At least one page must have a web rendering before packaging",
        })
      }
    } finally {
      renderingStorage.close()
    }

    // A source checkout generates missing reader runtime bundles on demand.
    // That changes the asset fingerprint, so it must finish before the
    // admission version and the build's own hash are taken (#1484). Prebuilt
    // assets and installs without the build script are untouched.
    try {
      await prepareRuntimeBundles(webAssetsDir)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(500, { message: `Packaging failed: reader runtime build failed: ${message}` })
    }

    let cacheState: PackagingCacheState
    const storage = createBookStorage(safeLabel, booksDir)
    try {
      // Fast path: skip task submission entirely when build cache is valid.
      // The bundle on disk is whatever the cached build produced, omissions
      // included, so replay that build's warnings rather than reporting none.
      cacheState = getPackagingCacheState(storage, safeLabel, booksDir, bookDir, webAssetsDir, configPath, promptsDir)
      if (cacheState.cached) {
        return c.json({
          status: "completed",
          label: safeLabel,
          version: cacheState.version,
          warnings: cachedBuildWarnings(storage, bookDir, cacheState.config),
        })
      }
    } finally {
      storage.close()
    }

    if (taskService) {
      const existingTask = taskService
        .getActiveTasks(safeLabel)
        .find((task) => task.kind === "package-adt" && task.status === "running")
      if (existingTask) {
        return c.json({
          status: "submitted",
          taskId: existingTask.taskId,
          label: safeLabel,
          version: cacheState.version,
        })
      }

      const { taskId } = taskService.submitTask(
        safeLabel,
        "package-adt",
        "Packaging ADT preview",
        async () => {
          return await runPackaging(safeLabel, booksDir, bookDir, webAssetsDir, configPath, promptsDir, cacheState.version)
        },
        { url: `/books/${safeLabel}/preview` },
      )
      return c.json({ status: "submitted", taskId, label: safeLabel, version: cacheState.version })
    }

    try {
      const result = await runPackaging(safeLabel, booksDir, bookDir, webAssetsDir, configPath, promptsDir, cacheState.version)
      return c.json({
        status: "completed",
        label: safeLabel,
        version: result.version,
        // Anything packaging had to omit. The run still succeeds, so a caller
        // that ignores this cannot tell a short bundle from a complete one.
        warnings: result.warnings,
      })
    } catch (err) {
      if (err instanceof HTTPException || err instanceof SectioningSafetyError || err instanceof HistoryRecoveryError) throw err
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(500, { message: `Packaging failed: ${message}` })
    }
  })

  app.get("/books/:label/package-adt/status", (c) => {
    const { label } = c.req.param()
    let safeLabel: string
    try {
      safeLabel = parseBookLabel(label)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new HTTPException(400, { message })
    }

    const bookDir = path.join(path.resolve(booksDir), safeLabel)
    const pagesPath = path.join(publishedAdtDirectory(bookDir), "content", "pages.json")
    const hasAdt = hasPackagedAdtPages(pagesPath)
    const version = hasAdt ? readStoredBuildVersion(bookDir) : null

    const status: PackagingStatus = { label: safeLabel, hasAdt }
    if (version) status.version = version
    if (fs.existsSync(path.join(bookDir, `${safeLabel}.db`))) {
      const storage = createBookStorage(safeLabel, booksDir)
      try {
        const config = loadBookConfig(safeLabel, booksDir, configPath)
        const pageIds = activeSectioningPages(storage, config, bookDir).map(page => page.pageId)
        const coverage = currentStoryboardCoverage(storage, bookDir, pageIds)
        status.complete = storyboardPackageComplete(storage, bookDir, pageIds, config)
        status.hasAdt = status.hasAdt && coverage.rendered > 0
      }
      finally { storage.close() }

    }
    return c.json(status)
  })

  return app
}

async function runPackaging(
  safeLabel: string,
  booksDir: string,
  bookDir: string,
  webAssetsDir: string,
  configPath?: string,
  promptsDir = path.resolve("prompts"),
  expectedVersion?: string,
): Promise<PackagingResult> {
  const storage = createBookStorage(safeLabel, booksDir)
  try {
    const { config, language, outputLanguages, title } = resolvePackagingParams(
      storage, safeLabel, booksDir, configPath,
    )

    // Check build cache — skip if all inputs are unchanged
    const hashOptions = {
      storage,
      bookDir,
      label: safeLabel,
      language,
      outputLanguages,
      title,
      webAssetsDir,
      applyBodyBackground: config.apply_body_background,
      config: config as unknown as Record<string, unknown>,
    promptsDir, configDir: configPath ? path.join(path.dirname(configPath), "config") : path.resolve("config"), booksRoot: booksDir,
    }
    const preHash = computePackagingInputHash(hashOptions)
    const bundleVersion = packageVersionFromHash(preHash)
    if (expectedVersion && bundleVersion !== expectedVersion) throw new SectioningSafetyError("PACKAGE_INPUTS_CHANGED", "Package inputs changed after admission. Retry with the current book.")
    if (isBuildCacheValid(storage, bookDir, preHash, outputLanguages)) {
      return {
        version: readBuildVersion(bookDir, preHash),
        warnings: cachedBuildWarnings(storage, bookDir, config),
      }
    }

    const { warnings } = await packageAdtWeb(storage, {
      finalizePresentation: adtDir => { restoreImportedAdtPresentation(safeLabel, booksDir, adtDir) },
      preparePublication: async (stagingRoot, result) => {
        fs.writeFileSync(getBuildVersionPath(stagingRoot), bundleVersion, "utf8")
        fs.writeFileSync(getBuildHashPath(stagingRoot), preHash, "utf8")
        writeBuildWarnings(stagingRoot, result.warnings)
        const base = await runAccessibilityAssessment({ bookDir: stagingRoot, config: config.accessibility_assessment })
        let assessment = base
        try {
          const browser = await runBrowserAccessibilityAssessment({ bookDir: stagingRoot, baseAssessment: base })
          assessment = mergeAccessibilityResults(base, browser)
        } catch { /* Chromium is optional; retain the JSDOM assessment. */ }
        return () => { storage.putNodeData("accessibility-assessment", "book", assessment) }
      },
      validatePublication: () => {
        const currentConfig = loadBookConfig(safeLabel, booksDir, configPath)
        if (computePackagingInputHash({ ...hashOptions, config: currentConfig }) !== preHash) {
          throw new SectioningSafetyError("PACKAGE_INPUTS_CHANGED", "Package inputs changed before publication. The previous package is retained.")
        }
      },
      promptsDir, configDir: configPath ? path.join(path.dirname(configPath), "config") : path.resolve("config"), booksRoot: booksDir,
      bookDir,
      label: safeLabel,
      language,
      outputLanguages,
      title,
      webAssetsDir,
      bundleVersion,
      applyBodyBackground: config.apply_body_background,
      config,
      speechConfig: config.speech,
      fixedLayout: isFixedLayoutBook(config),
      reflowableFont: config.reflowable_font,
      quizMatchBookStyle: config.quiz_generation?.match_book_style ?? true,
      // The preview reports its settings back and the export lets them
      // override the book's, so start from the book's defaults (#1198). Locks
      // stay out so every setting can be changed here; the export writes them.
      // The config is already in the cache hash.
      defaultSettings: readerSettingsFromConfig(config).defaultSettings,
    })
    // Record the new bundle's status proofs while the build is still running,
    // so the first status poll after it does not repeat them. Warming only.
    try { storyboardPackageComplete(storage, bookDir, activeSectioningPages(storage, config, bookDir).map(page => page.pageId), config) } catch { /* status re-checks */ }
    return { version: bundleVersion, warnings }
  } finally {
    storage.close()
  }
}

function hasPackagedAdtPages(pagesPath: string): boolean {
  if (!fs.existsSync(pagesPath)) {
    return false
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(pagesPath, "utf-8")) as unknown
    if (!Array.isArray(parsed)) {
      return false
    }

    return parsed.some((entry) => {
      if (typeof entry !== "object" || entry === null) {
        return false
      }
      const href = (entry as { href?: unknown }).href
      return typeof href === "string" && href.length > 0
    })
  } catch {
    return false
  }
}
