// Shared helpers. Imports the *built dist* of the given historical worktree only.
import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import { pathToFileURL } from "node:url"

export function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`)
  if (i === -1) return fallback
  const v = process.argv[i + 1]
  return v === undefined || v.startsWith("--") ? true : v
}
export async function loadWorktree(wt) {
  const root = path.resolve(wt)
  const imp = (rel) => import(pathToFileURL(path.join(root, rel)).href)
  return {
    root,
    storage: await imp("packages/storage/dist/index.js"),
    pipeline: await imp("packages/pipeline/dist/index.js"),
    routes: () => imp("apps/api/dist/routes/package.js"),
  }
}
export function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") }
export function listFiles(root) {
  const out = []
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p); else if (e.isFile()) out.push(path.relative(root, p))
  } }
  walk(root)
  return out
}
export function treeManifest(root) { return listFiles(root).map((rel) => ({ rel, sha256: sha256File(path.join(root, rel)), bytes: fs.statSync(path.join(root, rel)).size })) }
