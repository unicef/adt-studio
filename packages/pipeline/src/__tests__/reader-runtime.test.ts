import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createBookStorage, type Storage } from "@adt/storage"
import { READER_SOURCE_NODE, type ReaderSourceVersionData } from "@adt/types"
import {
  baseSourceHash,
  compileReaderRuntime,
  followGlobalReader,
  KEPT_READER_BUILDS,
  listGlobalLatest,
  ReaderSourceConflictError,
  readReaderSourceMode,
  resolveReaderOverlay,
  saveBookSource,
  writeGlobalVersion,
} from "../reader-runtime/index.js"

const runtimeDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../apps/adt-runtime")
const label = "reader-book"
const DOCK = "features/dock/components/DockIconButton.tsx"

let root: string
let globalDir: string
let storage: Storage

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-reader-runtime-"))
  globalDir = path.join(root, ".reader-source")
  storage = createBookStorage(label, root)
})

afterEach(() => {
  storage.close()
  fs.rmSync(root, { recursive: true, force: true })
})

function save(sourcePath: string, content: string, baseVersion: number | null = null) {
  return saveBookSource(storage, {
    path: sourcePath,
    content,
    baseVersion,
    baseHash: baseSourceHash(runtimeDir, sourcePath),
    globalFiles: listGlobalLatest(globalDir),
  })
}

function history(sourcePath: string): ReaderSourceVersionData[] {
  return storage.getAllNodeVersions(READER_SOURCE_NODE, sourcePath).map((row) => row.data as ReaderSourceVersionData)
}

describe("reader source layers", () => {
  it("AC-6: a book follows the global layer until customized; tombstones fall back to the base", () => {
    writeGlobalVersion(globalDir, "styles/extra.css", { content: "global", baseHash: null }, null)
    expect(resolveReaderOverlay(storage, globalDir)).toMatchObject({
      followsGlobal: true,
      files: [{ path: "styles/extra.css", layer: "global", content: "global" }],
    })

    save(DOCK, "book")
    expect(resolveReaderOverlay(storage, globalDir).files.map((file) => [file.path, file.layer])).toEqual([
      [DOCK, "book"],
      ["styles/extra.css", "book"],
    ])

    storage.putNodeData(READER_SOURCE_NODE, DOCK, { content: "", baseHash: null, deleted: true })
    expect(resolveReaderOverlay(storage, globalDir).files.map((file) => file.path)).toEqual(["styles/extra.css"])
  })

  it("AC-14: every save appends a version", () => {
    const first = save(DOCK, "one")
    const second = save(DOCK, "two", first)
    expect(second).toBe(first + 1)
    expect(history(DOCK).map((entry) => entry.content)).toEqual(["one", "two"])
  })

  it("AC-15: a stale base version is rejected and nothing is written", () => {
    const first = save(DOCK, "one")
    save(DOCK, "two", first)
    expect(() => save(DOCK, "lost", first)).toThrow(ReaderSourceConflictError)
    expect(history(DOCK)).toHaveLength(2)
  })

  it("AC-17: an override keeps the base hash it was made from", () => {
    save(DOCK, "one")
    expect(history(DOCK)[0]?.baseHash).toBe(baseSourceHash(runtimeDir, DOCK))
    expect(baseSourceHash(runtimeDir, "features/new/Thing.tsx")).toBeNull()
  })

  it("AC-20: customizing detaches the book, and following the global layer again keeps its rows", () => {
    writeGlobalVersion(globalDir, DOCK, { content: "global v1", baseHash: "h" }, null)
    save("styles/globals.css", "book css")
    expect(readReaderSourceMode(storage).followsGlobal).toBe(false)

    writeGlobalVersion(globalDir, DOCK, { content: "global v2", baseHash: "h" }, 1)
    const customized = resolveReaderOverlay(storage, globalDir).files.find((file) => file.path === DOCK)
    expect(customized?.content).toBe("global v1")

    followGlobalReader(storage)
    const following = resolveReaderOverlay(storage, globalDir)
    expect(following.files).toEqual([expect.objectContaining({ path: DOCK, layer: "global", content: "global v2" })])
    expect(history("styles/globals.css")).toHaveLength(1)

    save(DOCK, "book again")
    expect(resolveReaderOverlay(storage, globalDir).files.map((file) => [file.path, file.content])).toEqual([[DOCK, "book again"]])
  })

  it("AC-6: a global tombstone falls back to the base, and a stale global write is rejected", () => {
    const first = writeGlobalVersion(globalDir, DOCK, { content: "global", baseHash: null }, null)
    writeGlobalVersion(globalDir, DOCK, { content: "", baseHash: null, deleted: true }, first)
    expect(() => writeGlobalVersion(globalDir, DOCK, { content: "x", baseHash: null }, first)).toThrow(ReaderSourceConflictError)
    expect(resolveReaderOverlay(storage, globalDir).files).toEqual([])
  })
})

describe("compileReaderRuntime", () => {
  const cacheDir = () => path.join(root, ".cache")
  const base = fs.readFileSync(path.join(runtimeDir, "src", DOCK), "utf8")

  it("AC-6 / AC-10: compiles an override into the bundle and reuses the cache", async () => {
    const files = [{ path: DOCK, content: `${base}\nconsole.info("reader-override-marker")\n` }]
    const first = await compileReaderRuntime({ runtimeDir, files, cacheDir: cacheDir() })
    expect(first).toMatchObject({ ok: true, cached: false })
    if (!first.ok) return
    const bundle = fs.readFileSync(path.join(first.dir, "base.bundle.local.js"), "utf8")
    expect(bundle).toContain("__adtSource")
    expect(bundle).toContain("reader-override-marker")

    const second = await compileReaderRuntime({ runtimeDir, files, cacheDir: cacheDir() })
    expect(second).toMatchObject({ ok: true, cached: true, hash: first.hash })
  }, 60_000)

  it("AC-36: keeps only the most recently used builds of a book", async () => {
    const buildsDir = path.join(cacheDir(), "reader-runtime")
    const stale = ["a", "b", "c", "d"].map((letter, index) => {
      const dir = path.join(buildsDir, letter.repeat(64))
      fs.mkdirSync(dir, { recursive: true })
      const usedAt = new Date(Date.UTC(2026, 0, 1 + index))
      fs.utimesSync(dir, usedAt, usedAt)
      return dir
    })
    const staging = path.join(buildsDir, `${"e".repeat(64)}.tmp`)
    fs.mkdirSync(staging)

    const result = await compileReaderRuntime({ runtimeDir, cacheDir: cacheDir(), files: [{ path: DOCK, content: `${base}\n// prune\n` }] })
    expect(result.ok).toBe(true)
    if (!result.ok) return

    const kept = fs.readdirSync(buildsDir).filter((name) => /^[0-9a-f]{64}$/.test(name)).sort()
    expect(kept).toHaveLength(KEPT_READER_BUILDS)
    expect(kept).toContain(result.hash)
    expect(kept).toEqual(expect.arrayContaining([path.basename(stale[3]!), path.basename(stale[2]!)]))
    expect(fs.existsSync(staging)).toBe(true)
  }, 60_000)

  it("AC-7: rejects imports outside the runtime dependencies", async () => {
    const result = await compileReaderRuntime({
      runtimeDir,
      cacheDir: cacheDir(),
      files: [{ path: DOCK, content: `import "left-pad"\nimport "node:fs"\nimport "../../../../package.json"\n${base}` }],
    })
    expect(result.ok).toBe(false)
    const messages = result.errors.map((error) => error.message).join("\n")
    expect(messages).toContain(`"left-pad" is not allowed`)
    expect(messages).toContain(`"node:fs" is not allowed`)
    expect(messages).toContain("outside the reader source")
  }, 60_000)

  it("AC-8: reports syntax errors with src-relative path, line and column", async () => {
    const result = await compileReaderRuntime({
      runtimeDir,
      cacheDir: cacheDir(),
      files: [{ path: DOCK, content: `${base}\nexport const broken = (\n` }],
    })
    expect(result.ok).toBe(false)
    expect(result.errors[0]).toMatchObject({ path: DOCK })
    expect(result.errors[0]?.line).toBeGreaterThan(0)
  }, 60_000)
})
