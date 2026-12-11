import { createHash, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import type { ReaderSourceCompileError } from "@adt/types"
import { runtimeSourceFingerprint } from "./base-source.js"
import type { ReaderOverlayFile } from "./overlay.js"

export const COMPILED_READER_FILES = ["base.bundle.min.js", "base.bundle.min.js.map", "base.bundle.local.js"] as const

export type CompileReaderRuntimeResult =
  | { ok: true; hash: string; dir: string; cached: boolean; errors: [] }
  | { ok: false; hash: string; errors: ReaderSourceCompileError[] }

interface RuntimeBuildModule {
  buildReaderRuntime(options: { overlay: Map<string, string>; outDir: string }): Promise<{ ok: boolean; errors: ReaderSourceCompileError[] }>
}

export interface CompileReaderRuntimeOptions {
  runtimeDir: string
  files: ReadonlyArray<Pick<ReaderOverlayFile, "path" | "content">>
  cacheDir: string
}

export async function compileReaderRuntime(options: CompileReaderRuntimeOptions): Promise<CompileReaderRuntimeResult> {
  const entries = [...options.files].sort((a, b) => a.path.localeCompare(b.path)).map((file) => [file.path, file.content] as const)
  const hash = createHash("sha256")
    .update(JSON.stringify([runtimeSourceFingerprint(options.runtimeDir), entries]))
    .digest("hex")
  const buildsDir = path.join(options.cacheDir, "reader-runtime")
  const dir = path.join(buildsDir, hash)
  if (COMPILED_READER_FILES.every((file) => fs.existsSync(path.join(dir, file)))) {
    markUsed(dir)
    return { ok: true, hash, dir, cached: true, errors: [] }
  }

  const buildModule = pathToFileURL(path.join(options.runtimeDir, "build-options.mjs")).href
  const { buildReaderRuntime } = (await import(buildModule)) as RuntimeBuildModule
  const staging = `${dir}.${randomUUID()}.tmp`
  fs.mkdirSync(staging, { recursive: true })
  try {
    const result = await buildReaderRuntime({ overlay: new Map(entries), outDir: staging })
    if (!result.ok) return { ok: false, hash, errors: result.errors }
    try {
      fs.renameSync(staging, dir)
    } catch (error) {
      if (!fs.existsSync(dir)) throw error
    }
    markUsed(dir)
    pruneReaderBuilds(buildsDir, hash)
    return { ok: true, hash, dir, cached: false, errors: [] }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
  }
}

export const KEPT_READER_BUILDS = 3
const BUILD_DIR = /^[0-9a-f]{64}$/

function markUsed(dir: string): void {
  const now = new Date()
  fs.utimesSync(dir, now, now)
}

function pruneReaderBuilds(buildsDir: string, keep: string): void {
  const builds = fs
    .readdirSync(buildsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && BUILD_DIR.test(entry.name) && entry.name !== keep)
    .map((entry) => {
      const dir = path.join(buildsDir, entry.name)
      return { dir, usedAt: fs.statSync(dir, { throwIfNoEntry: false })?.mtimeMs ?? 0 }
    })
    .sort((a, b) => b.usedAt - a.usedAt)
  for (const stale of builds.slice(KEPT_READER_BUILDS - 1)) {
    fs.rmSync(stale.dir, { recursive: true, force: true })
  }
}
