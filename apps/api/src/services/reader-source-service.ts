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
  readBookHistory,
  readBookLatest,
  readerRuntimeDir,
  readGlobalHistory,
  readGlobalLatest,
  readReaderSourceMode,
  resolveReaderOverlay,
  restoreBookSource,
  revertBookSource,
  saveBookSource,
  writeGlobalVersion,
  type LatestReaderSource,
  type ReaderSourceVersion,
} from "@adt/pipeline"
import type {
  ReaderSourceCompileResult,
  ReaderSourceFile,
  ReaderSourceHistoryEntry,
  ReaderSourceLayer,
  ReaderSourceTree,
  ReaderSourceTreeEntry,
} from "@adt/types"
import { requireExistingBook } from "../utils/book-exists.js"

const READER_GLOBALS_CSS = "styles/globals.css"

export interface ReaderPreviewBuild {
  hash: string
  dir: string
  globalsCss?: string
}

const previewBuilds = new Map<string, ReaderPreviewBuild>()

function previewKey(booksDir: string, label: string): string {
  return `${path.resolve(booksDir)}\0${label}`
}

function toHistory(versions: ReaderSourceVersion[]): ReaderSourceHistoryEntry[] {
  return versions.map(({ version, data }) => ({ version, content: data.deleted ? null : data.content, deleted: Boolean(data.deleted) }))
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

    base(sourcePath: string): { base: string | null; global: string | null } {
      const global = readGlobalLatest(globalDir, sourcePath)
      return { base: readBaseSource(runtimeDir(), sourcePath), global: global && !global.data.deleted ? global.data.content : null }
    },

    history(label: string, sourcePath: string): ReaderSourceHistoryEntry[] {
      return withBook(label, (storage) => toHistory(readBookHistory(storage, sourcePath)))
    },

    save(label: string, sourcePath: string, content: string, baseVersion: number | null): number {
      const baseHash = baseSourceHash(runtimeDir(), sourcePath)
      return withBook(label, (storage, bookDir) =>
        withBookWriter(bookDir, () =>
          saveBookSource(storage, { path: sourcePath, content, baseVersion, baseHash, globalFiles: listGlobalLatest(globalDir) }),
        ),
      )
    },

    revert(label: string, sourcePath: string, baseVersion: number | null): number {
      return withBook(label, (storage, bookDir) => withBookWriter(bookDir, () => revertBookSource(storage, sourcePath, baseVersion)))
    },

    restore(label: string, sourcePath: string, version: number, baseVersion: number | null): number {
      return withBook(label, (storage, bookDir) => {
        const restored = withBookWriter(bookDir, () => restoreBookSource(storage, sourcePath, version, baseVersion))
        if (restored === null) throw new HTTPException(404, { message: `Version ${version} of ${sourcePath} not found` })
        return restored
      })
    },

    followGlobal(label: string): number {
      return withBook(label, (storage, bookDir) => withBookWriter(bookDir, () => followGlobalReader(storage)))
    },

    async compile(label: string, drafts: Record<string, string> = {}): Promise<ReaderSourceCompileResult> {
      const key = previewKey(booksDir, label)
      if (Object.keys(drafts).length === 0) previewBuilds.delete(key)
      const { files, cacheDir } = withBook(label, (storage, bookDir) => ({
        files: resolveReaderOverlay(storage, globalDir).files,
        cacheDir: path.join(bookDir, ".cache"),
      }))
      const merged = new Map(files.map((file) => [file.path, file.content]))
      for (const [sourcePath, content] of Object.entries(drafts)) merged.set(sourcePath, content)
      const result = await compileReaderRuntime({
        runtimeDir: runtimeDir(),
        files: [...merged].map(([sourcePath, content]) => ({ path: sourcePath, content })),
        cacheDir,
      })
      if (result.ok && Object.keys(drafts).length > 0) {
        previewBuilds.set(key, { hash: result.hash, dir: result.dir, globalsCss: merged.get(READER_GLOBALS_CSS) })
      }
      return { ok: result.ok, hash: result.hash, errors: result.errors }
    },

    async previewBuild(label: string): Promise<ReaderPreviewBuild | null> {
      const draft = previewBuilds.get(previewKey(booksDir, label))
      if (draft) return draft
      const runtime = readerRuntimeDir(webAssetsDir)
      if (!runtime) return null
      const { files, cacheDir } = withBook(label, (storage, bookDir) => ({
        files: resolveReaderOverlay(storage, globalDir).files,
        cacheDir: path.join(bookDir, ".cache"),
      }))
      if (files.length === 0) return null
      const result = await compileReaderRuntime({ runtimeDir: runtime, files, cacheDir })
      if (!result.ok) return null
      return { hash: result.hash, dir: result.dir, globalsCss: files.find((file) => file.path === READER_GLOBALS_CSS)?.content }
    },

    globalTree(): ReaderSourceTree {
      return { followsGlobal: true, files: describe("global", listGlobalLatest(globalDir)) }
    },

    globalFile(sourcePath: string): ReaderSourceFile {
      const latest = readGlobalLatest(globalDir, sourcePath)
      return effectiveFile("global", sourcePath, latest, latest?.version ?? null)
    },

    globalHistory(sourcePath: string): ReaderSourceHistoryEntry[] {
      return toHistory(readGlobalHistory(globalDir, sourcePath))
    },

    globalSave(sourcePath: string, content: string, baseVersion: number | null): number {
      const current = readGlobalLatest(globalDir, sourcePath)?.data
      const baseHash = current && !current.deleted ? current.baseHash : baseSourceHash(runtimeDir(), sourcePath)
      return writeGlobalVersion(globalDir, sourcePath, { content, baseHash }, baseVersion)
    },

    globalRevert(sourcePath: string, baseVersion: number | null): number {
      const current = readGlobalLatest(globalDir, sourcePath)
      return writeGlobalVersion(globalDir, sourcePath, { content: "", baseHash: current?.data.baseHash ?? null, deleted: true }, baseVersion)
    },

    globalRestore(sourcePath: string, version: number, baseVersion: number | null): number {
      const target = readGlobalHistory(globalDir, sourcePath).find((entry) => entry.version === version)
      if (!target) throw new HTTPException(404, { message: `Version ${version} of ${sourcePath} not found` })
      return writeGlobalVersion(globalDir, sourcePath, target.data, baseVersion)
    },
  }
}

export type ReaderSourceService = ReturnType<typeof createReaderSourceService>
