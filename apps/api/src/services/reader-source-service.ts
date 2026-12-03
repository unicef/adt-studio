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
import type {
  ReaderSourceCompileResult,
  ReaderSourceFile,
  ReaderSourceLayer,
  ReaderSourceTree,
  ReaderSourceTreeEntry,
} from "@adt/types"
import { requireExistingBook } from "../utils/book-exists.js"

const READER_GLOBALS_CSS = "styles/globals.css"

interface ReaderPreviewBuild {
  hash: string
  dir: string
  globalsCss?: string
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

    save(label: string, sourcePath: string, content: string, baseVersion: number | null): number {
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
      const result = await compileReaderRuntime({ runtimeDir: runtimeDir(), files, cacheDir })
      return { ok: result.ok, hash: result.hash, errors: result.errors }
    },

    async previewBuild(label: string): Promise<ReaderPreviewBuild | null> {
      const runtime = readerRuntimeDir(webAssetsDir)
      if (!runtime) return null
      const { files, cacheDir } = overlay(label)
      if (files.length === 0) return null
      const result = await compileReaderRuntime({ runtimeDir: runtime, files, cacheDir })
      if (!result.ok) return null
      return { hash: result.hash, dir: result.dir, globalsCss: files.find((file) => file.path === READER_GLOBALS_CSS)?.content }
    },
  }
}
