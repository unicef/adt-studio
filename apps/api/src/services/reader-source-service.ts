import path from "node:path"
import { HTTPException } from "hono/http-exception"
import { createBookStorage, withBookWriter, type Storage } from "@adt/storage"
import {
  baseSourceHash,
  compileReaderRuntime,
  followGlobalReader,
  globalReaderSourceDir,
  listBaseSourceFiles,
  listBookLatest,
  listGlobalLatest,
  parseReaderStylesheet,
  READER_GLOBALS_CSS,
  ReaderStylesheetError,
  readBaseSource,
  readBookLatest,
  readerRuntimeDir,
  readGlobalLatest,
  readReaderSourceMode,
  resolveReaderOverlay,
  saveBookSource,
  type LatestReaderSource,
  type ReaderSourceVersion,
} from "@adt/pipeline"
import {
  ReaderUiConfig,
  type ReaderSourceCompileError,
  type ReaderSourceCompileResult,
  type ReaderSourceFile,
  type ReaderSourceLayer,
  type ReaderSourceStatus,
  type ReaderSourceTree,
  type ReaderSourceTreeEntry,
} from "@adt/types"
import { requireExistingBook } from "../utils/book-exists.js"

const READER_UI_JSON = "reader-ui.json"

interface ReaderPreviewBuild {
  hash: string
  dir: string
  globalsCss?: string
}

async function contentProblem(sourcePath: string, content: string): Promise<string | null> {
  if (sourcePath === READER_UI_JSON) {
    let json: unknown
    try {
      json = JSON.parse(content)
    } catch (error) {
      return `${READER_UI_JSON} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`
    }
    const parsed = ReaderUiConfig.safeParse(json)
    return parsed.success ? null : `${READER_UI_JSON} is not a valid reader design: ${parsed.error.message}`
  }
  if (sourcePath === READER_GLOBALS_CSS) {
    try {
      await parseReaderStylesheet(content)
    } catch (error) {
      if (error instanceof ReaderStylesheetError) return error.message
      throw error
    }
  }
  return null
}

async function stylesheetErrors(files: ReadonlyArray<{ path: string; content: string }>): Promise<ReaderSourceCompileError[]> {
  const stylesheet = files.find((file) => file.path === READER_GLOBALS_CSS)
  if (!stylesheet) return []
  const problem = await contentProblem(READER_GLOBALS_CSS, stylesheet.content)
  return problem ? [{ path: READER_GLOBALS_CSS, line: 0, column: 0, message: problem }] : []
}

export function createReaderSourceService(booksDir: string, webAssetsDir: string) {
  const globalDir = globalReaderSourceDir(booksDir)

  function runtimeDir(): string {
    const dir = readerRuntimeDir(webAssetsDir)
    if (!dir) throw new HTTPException(503, { message: "The reader source is not available in this installation." })
    return dir
  }

  function withBook<T>(label: string, operation: (storage: Storage, bookDir: string) => T): T {
    const bookDir = requireExistingBook(label, booksDir)
    const storage = createBookStorage(label, booksDir)
    try {
      return operation(storage, bookDir)
    } finally {
      storage.close()
    }
  }

  function overlay(label: string) {
    return withBook(label, (storage, bookDir) => ({
      files: resolveReaderOverlay(storage, globalDir).files,
      cacheDir: path.join(bookDir, ".cache"),
    }))
  }

  function describe(layer: ReaderSourceLayer, entries: LatestReaderSource[]): ReaderSourceTree["files"] {
    const runtime = runtimeDir()
    const overrides = new Map(entries.filter((entry) => !entry.data.deleted).map((entry) => [entry.path, entry]))
    const paths = new Set([...listBaseSourceFiles(runtime), ...overrides.keys()])
    return [...paths].sort().map((sourcePath): ReaderSourceTreeEntry => {
      const override = overrides.get(sourcePath)
      if (!override) return { path: sourcePath, layer: "base", version: null, outdated: false }
      const outdated = override.data.baseHash !== null && override.data.baseHash !== baseSourceHash(runtime, sourcePath)
      return { path: sourcePath, layer, version: override.version, outdated }
    })
  }

  function effectiveFile(layer: ReaderSourceLayer, sourcePath: string, latest: ReaderSourceVersion | null, headVersion: number | null): ReaderSourceFile {
    if (latest && !latest.data.deleted) {
      const outdated = latest.data.baseHash !== null && latest.data.baseHash !== baseSourceHash(runtimeDir(), sourcePath)
      return { path: sourcePath, layer, version: latest.version, headVersion, outdated, content: latest.data.content, baseHash: latest.data.baseHash }
    }
    const content = readBaseSource(runtimeDir(), sourcePath)
    if (content === null) throw new HTTPException(404, { message: `${sourcePath} does not exist in the reader source` })
    return { path: sourcePath, layer: "base", version: null, headVersion, outdated: false, content, baseHash: baseSourceHash(runtimeDir(), sourcePath) }
  }

  return {
    status(label: string): ReaderSourceStatus {
      return withBook(label, (storage) => ({
        available: readerRuntimeDir(webAssetsDir) !== null,
        followsGlobal: readReaderSourceMode(storage).followsGlobal,
      }))
    },

    tree(label: string): ReaderSourceTree {
      return withBook(label, (storage) => {
        const { followsGlobal } = readReaderSourceMode(storage)
        return {
          followsGlobal,
          files: followsGlobal ? describe("global", listGlobalLatest(globalDir)) : describe("book", listBookLatest(storage)),
        }
      })
    },

    file(label: string, sourcePath: string): ReaderSourceFile {
      return withBook(label, (storage) =>
        readReaderSourceMode(storage).followsGlobal
          ? effectiveFile("global", sourcePath, readGlobalLatest(globalDir, sourcePath), null)
          : effectiveFile("book", sourcePath, readBookLatest(storage, sourcePath), readBookLatest(storage, sourcePath)?.version ?? null),
      )
    },

    async save(label: string, sourcePath: string, content: string, baseVersion: number | null): Promise<number> {
      const problem = await contentProblem(sourcePath, content)
      if (problem) throw new HTTPException(400, { message: problem })
      const baseHash = baseSourceHash(runtimeDir(), sourcePath)
      return withBook(label, (storage, bookDir) =>
        withBookWriter(bookDir, () =>
          saveBookSource(storage, { path: sourcePath, content, baseVersion, baseHash, globalFiles: listGlobalLatest(globalDir) }),
        ),
      )
    },

    followGlobal(label: string): number {
      return withBook(label, (storage, bookDir) => withBookWriter(bookDir, () => followGlobalReader(storage)))
    },

    async compile(label: string): Promise<ReaderSourceCompileResult> {
      const { files, cacheDir } = overlay(label)
      if (files.length === 0) {
        runtimeDir()
        return { ok: true, hash: "", errors: [] }
      }
      const rejected = await stylesheetErrors(files)
      if (rejected.length > 0) return { ok: false, hash: "", errors: rejected }
      const result = await compileReaderRuntime({ runtimeDir: runtimeDir(), files, cacheDir })
      return { ok: result.ok, hash: result.hash, errors: result.errors }
    },

    async previewBuild(label: string): Promise<ReaderPreviewBuild | null> {
      const runtime = readerRuntimeDir(webAssetsDir)
      if (!runtime) return null
      const { files, cacheDir } = overlay(label)
      if (files.length === 0) return null
      if ((await stylesheetErrors(files)).length > 0) return null
      const result = await compileReaderRuntime({ runtimeDir: runtime, files, cacheDir })
      if (!result.ok) return null
      return { hash: result.hash, dir: result.dir, globalsCss: files.find((file) => file.path === READER_GLOBALS_CSS)?.content }
    },
  }
}
