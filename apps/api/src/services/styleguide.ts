import fs from "node:fs"
import { resolveInsideStyleguideDir } from "@adt/pipeline"

export {
  getBookStyleguidesDir,
  getBundledStyleguidesDir,
  getGeneratedStyleguideName,
  getStyleguideSearchDirs,
  getWritableStyleguidesDir,
  loadStyleguideContent,
  resolveStyleguideSource,
  type ResolvedStyleguideSource,
  type StyleguideSourceKind,
} from "@adt/pipeline"
export class StyleguideWriteError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = "StyleguideWriteError"
  }
}

function writeErrorMessage(error: unknown): string {
  const code = (error as NodeJS.ErrnoException).code
  if (code === "EPERM" || code === "EACCES" || code === "EROFS") {
    return "Could not save the style guide because the target directory is not writable."
  }
  if (code === "EEXIST" || code === "ENOTDIR") {
    return "Could not save the style guide because the configured target is not a directory."
  }
  return "Could not save the style guide."
}

interface FileSnapshot {
  existed: boolean
  content?: Buffer
}

function snapshotFile(filePath: string): FileSnapshot {
  return fs.existsSync(filePath)
    ? { existed: true, content: fs.readFileSync(filePath) }
    : { existed: false }
}

function restoreFile(filePath: string, snapshot: FileSnapshot): void {
  if (!snapshot.existed) {
    if (fs.existsSync(filePath)) fs.rmSync(filePath)
    return
  }

  const current = fs.existsSync(filePath) ? fs.readFileSync(filePath) : undefined
  if (current && snapshot.content && current.equals(snapshot.content)) return
  fs.writeFileSync(filePath, snapshot.content!)
}

/**
 * Persist one style guide and keep any preview in the same source directory.
 * Uploads omit previewHtml, which invalidates a stale preview of the same name.
 */
export function writeStyleguideFiles(options: {
  dir: string
  name: string
  content: string
  previewHtml?: string
}): void {
  const { dir, name, content, previewHtml } = options
  const markdownPath = resolveInsideStyleguideDir(dir, `${name}.md`)
  const previewPath = resolveInsideStyleguideDir(dir, `${name}-preview.html`)
  if (!markdownPath || !previewPath) {
    throw new StyleguideWriteError("Could not save the style guide because its name is invalid.")
  }

  let markdownSnapshot: FileSnapshot | undefined
  let previewSnapshot: FileSnapshot | undefined
  let markdownTouched = false
  let previewTouched = false

  try {
    fs.mkdirSync(dir, { recursive: true })
    markdownSnapshot = snapshotFile(markdownPath)
    previewSnapshot = snapshotFile(previewPath)

    markdownTouched = true
    fs.writeFileSync(markdownPath, content, "utf-8")
    if (previewHtml !== undefined) {
      previewTouched = true
      fs.writeFileSync(previewPath, previewHtml, "utf-8")
    } else if (fs.existsSync(previewPath)) {
      previewTouched = true
      fs.rmSync(previewPath)
    }
  } catch (error) {
    const rollbackErrors: unknown[] = []
    if (markdownTouched && markdownSnapshot) {
      try {
        restoreFile(markdownPath, markdownSnapshot)
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError)
      }
    }
    if (previewTouched && previewSnapshot) {
      try {
        restoreFile(previewPath, previewSnapshot)
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError)
      }
    }

    const cause = rollbackErrors.length > 0
      ? new AggregateError([error, ...rollbackErrors], "Style guide rollback failed")
      : error
    throw new StyleguideWriteError(writeErrorMessage(error), { cause })
  }
}
