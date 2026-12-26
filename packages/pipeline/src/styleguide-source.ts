import fs from "node:fs"
import path from "node:path"
import { parseBookLabel, StyleguideName } from "@adt/types"

export type StyleguideSourceKind = "book" | "uploaded" | "bundled"

export interface ResolvedStyleguideSource {
  kind: StyleguideSourceKind
  dir: string
  markdownPath: string
  previewPath?: string
}

/** Read-only style guide presets shipped with the application. */
export function getBundledStyleguidesDir(configPath: string | undefined): string {
  const projectRoot = configPath ? path.dirname(configPath) : process.cwd()
  return path.resolve(projectRoot, "assets", "styleguides")
}

/**
 * Writable application-level directory for user-uploaded style guides.
 * Generated guides are book data and live inside their book directory instead.
 */
export function getWritableStyleguidesDir(booksDir: string): string {
  return path.resolve(
    process.env.STYLEGUIDES_DIR ?? path.join(path.resolve(booksDir), ".styleguides")
  )
}

/** Book-local directory included in project export/import archives. */
export function getBookStyleguidesDir(booksDir: string, bookLabel: string): string {
  const safeLabel = parseBookLabel(bookLabel)
  return path.join(path.resolve(booksDir), safeLabel, "styleguides")
}

/** Derive a filesystem-safe style guide name from every supported book label. */
export function getGeneratedStyleguideName(bookLabel: string): string {
  const safeLabel = parseBookLabel(bookLabel)
  return StyleguideName.parse(`${safeLabel.replaceAll(".", "-")}-generated`)
}

export function getStyleguideSearchDirs(
  configPath: string | undefined,
  booksDir: string,
  bookLabel?: string,
): Array<{ kind: StyleguideSourceKind; dir: string }> {
  return [
    ...(bookLabel
      ? [{ kind: "book" as const, dir: getBookStyleguidesDir(booksDir, bookLabel) }]
      : []),
    { kind: "uploaded", dir: getWritableStyleguidesDir(booksDir) },
    { kind: "bundled", dir: getBundledStyleguidesDir(configPath) },
  ]
}

export function resolveInsideStyleguideDir(dir: string, filename: string): string | undefined {
  const resolvedDir = path.resolve(dir)
  const filePath = path.resolve(resolvedDir, filename)
  return filePath.startsWith(resolvedDir + path.sep) ? filePath : undefined
}

/**
 * Select a style guide source by its markdown file. Preview and rendering then
 * use files from that same directory, so an override can never show another
 * source's preview.
 */
export function resolveStyleguideSource(
  name: string,
  configPath: string | undefined,
  booksDir: string,
  bookLabel?: string,
): ResolvedStyleguideSource | undefined {
  for (const { kind, dir } of getStyleguideSearchDirs(configPath, booksDir, bookLabel)) {
    const markdownPath = resolveInsideStyleguideDir(dir, `${name}.md`)
    if (!markdownPath || !fs.existsSync(markdownPath)) continue

    const previewCandidate = resolveInsideStyleguideDir(dir, `${name}-preview.html`)
    return {
      kind,
      dir,
      markdownPath,
      ...(previewCandidate && fs.existsSync(previewCandidate)
        ? { previewPath: previewCandidate }
        : {}),
    }
  }
  return undefined
}

export function loadStyleguideContent(
  styleguideName: string | undefined,
  configPath: string | undefined,
  booksDir: string,
  bookLabel?: string,
): string | undefined {
  if (!styleguideName) return undefined
  const source = resolveStyleguideSource(
    styleguideName,
    configPath,
    booksDir,
    bookLabel,
  )
  return source
    ? fs.readFileSync(source.markdownPath, "utf-8")
    : undefined
}
