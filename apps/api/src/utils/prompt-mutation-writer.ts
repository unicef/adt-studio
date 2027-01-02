import fs from "node:fs"
import path from "node:path"
import { HTTPException } from "hono/http-exception"
import { BookLabel, BOOK_RECOVERY_PENDING_FILE } from "@adt/types"
import { BookBusyError, withBookWriter } from "@adt/storage"
import { requireExistingBook } from "./book-exists.js"
import { resolveWithMissingTail } from "./path-security.js"

const unavailable = () => new HTTPException(409, { message: "The prompt write location cannot be resolved safely." })
function canonical(file: string): string {
  const resolved = resolveWithMissingTail(file)
  if (!resolved) throw unavailable()
  return resolved
}
function entry(file: string) {
  try { return fs.lstatSync(file) }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw unavailable() }
}
function owner(file: string, booksDir: string, root: string): { label: string; bookDir: string } | undefined {
  const relative = path.relative(root, file)
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return undefined
  const directory = path.join(root, relative.split(path.sep)[0])
  const existing = entry(directory)
  if (!existing || !existing.isDirectory()) return undefined
  if (entry(path.join(directory, BOOK_RECOVERY_PENDING_FILE))) throw new BookBusyError("This recovery copy has not been validated. The original book is preserved.")
  // Only this candidate directory is inspected. A metadata filename proposes
  // a logical label; the existing registered root and book checks prove it.
  let names: string[]
  try { names = fs.readdirSync(directory) } catch { throw unavailable() }
  const candidates = [...new Set(names.filter(name => /\.(db|pdf)$/.test(name)).map(name => name.replace(/\.(db|pdf)$/, "")))].sort()
  for (const label of candidates) {
    if (!BookLabel.safeParse(label).success) continue
    const logical = canonical(path.join(booksDir, label))
    if (logical !== directory) continue
    const bookDir = canonical(requireExistingBook(label, booksDir))
    if (bookDir !== directory) throw unavailable()
    return { label, bookDir }
  }
  return undefined
}

/** Route an existing global mutation to its real managed book, if any.
 * This reuses writer authority; path classification never creates a book. */
export function withPromptMutationWriters<T>(booksDir: string,
  targets: readonly { path: string; entry?: boolean; removeTree?: boolean }[], mutate: () => T): T {
  const inspect = () => {
    const root = canonical(booksDir)
    const files = targets.map(target => target.entry
      ? path.join(canonical(path.dirname(target.path)), path.basename(target.path)) : canonical(target.path))
    for (let index = 0; index < targets.length; index++) {
      // rm follows intermediate directories, but unlinks a final symlink.
      if (!targets[index].removeTree || !entry(files[index])?.isDirectory()) continue
      const relative = path.relative(files[index], root)
      if (!relative || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
        throw new HTTPException(409, { message: "Prompt reset cannot remove the configured books directory." })
      }
    }
    const owners = [...new Map(files.map(file => owner(file, booksDir, root)).filter(item => item !== undefined)
      .map(item => [item.bookDir, item])).values()].sort((a, b) => a.bookDir.localeCompare(b.bookDir))
    return { root, files, owners }
  }
  const original = inspect()
  const signature = (value: ReturnType<typeof inspect>) => JSON.stringify(value)
  const enter = (index: number): T => {
    const next = original.owners[index]
    if (next) return withBookWriter(next.bookDir, () => enter(index + 1))
    if (signature(inspect()) !== signature(original)) throw unavailable()
    return mutate()
  }
  return enter(0)
}
