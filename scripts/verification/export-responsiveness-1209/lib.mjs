// RELOCATED ARTIFACT, NOT RE-EXECUTED: copied from the harness that produced
// docs/verification/export-responsiveness-synthetic-2026-12-29.md. Only path
// resolution and comments/metadata changed; it was not run after relocation.
// Shared helpers for the #1209 export responsiveness verification harness.
// Nothing here imports production code except via the built dist packages,
// and nothing here writes outside the run directory it is given.
import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { fileURLToPath } from "node:url"

export const HARNESS_DIR = path.dirname(fileURLToPath(import.meta.url))
// This directory is scripts/verification/export-responsiveness-1209/. Disposable
// books and results go to the git-ignored .local-docs/1209-export-evidence/,
// the same layout the measured run used.
export const REPO_ROOT = path.resolve(HARNESS_DIR, "../../..")
export const EVIDENCE_DIR = path.join(REPO_ROOT, ".local-docs", "1209-export-evidence")
export const FIXTURE_LABEL = "synthetic-1209-export-120p"
export const FIXTURE_PAGES = 120

export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex")
export const sha256File = (file) => sha256(fs.readFileSync(file))

/** Deterministic tree digest: sorted relative paths, each "path\0sha256\n".
 * Symlinks are recorded by target, never followed. */
export function treeDigest(root, { exclude = () => false } = {}) {
  if (!fs.existsSync(root)) return { exists: false, files: 0, bytes: 0, digest: null }
  const rows = []
  let bytes = 0
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const abs = path.join(dir, entry.name)
      const rel = path.relative(root, abs).split(path.sep).join("/")
      if (exclude(rel)) continue
      if (entry.isSymbolicLink()) rows.push(`${rel}\0symlink:${fs.readlinkSync(abs)}\n`)
      else if (entry.isDirectory()) walk(abs)
      else if (entry.isFile()) {
        const data = fs.readFileSync(abs)
        bytes += data.length
        rows.push(`${rel}\0${sha256(data)}\n`)
      }
    }
  }
  walk(root)
  return { exists: true, files: rows.length, bytes, digest: sha256(Buffer.from(rows.join(""))) }
}

/** Nonmusical synthetic silence: PCM16 mono, all-zero samples. */
export function silenceWav(seconds = 0.5, sampleRate = 8000) {
  const samples = Math.round(seconds * sampleRate)
  const dataBytes = samples * 2
  const buf = Buffer.alloc(44 + dataBytes) // zero-filled => digital silence
  buf.write("RIFF", 0, "ascii")
  buf.writeUInt32LE(36 + dataBytes, 4)
  buf.write("WAVE", 8, "ascii")
  buf.write("fmt ", 12, "ascii")
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(1, 22) // mono
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write("data", 36, "ascii")
  buf.writeUInt32LE(dataBytes, 40)
  return buf
}

export const pageId = (i) => `pg${String(i).padStart(3, "0")}`
export const textId = (i) => `${pageId(i)}_t001`

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}
