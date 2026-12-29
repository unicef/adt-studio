import fs from "node:fs"
import path from "node:path"
import yaml from "js-yaml"
import { recoverSectioningTransition } from "@adt/storage"
import { AppConfig, parseBookLabel, withApplicableTaskModels } from "@adt/types"

/**
 * Deep-merge two plain objects. Plain objects recurse;
 * arrays and primitives: override wins.
 * Explicit `null` in overrides deletes the key from the result.
 */
export function deepMerge<T extends Record<string, unknown>>(
  base: T,
  overrides: Record<string, unknown>
): T {
  const result = { ...base } as Record<string, unknown>
  for (const key of Object.keys(overrides)) {
    const baseVal = result[key]
    const overVal = overrides[key]
    if (overVal === null) {
      delete result[key]
    } else if (
      baseVal !== null &&
      typeof baseVal === "object" &&
      typeof overVal === "object" &&
      !Array.isArray(baseVal) &&
      !Array.isArray(overVal)
    ) {
      result[key] = deepMerge(
        baseVal as Record<string, unknown>,
        overVal as Record<string, unknown>
      )
    } else {
      result[key] = overVal
    }
  }
  return result as T
}

/** The global config as written, with every task pin. Merge a book's overrides
 * onto this, then apply `withApplicableTaskModels` to the result. */
export function loadConfigAsWritten(configPath?: string): AppConfig {
  const resolved = configPath ?? path.resolve(process.cwd(), "config.yaml")
  if (!fs.existsSync(resolved)) {
    throw new Error(`Config file not found: ${resolved}`)
  }
  const raw = yaml.load(fs.readFileSync(resolved, "utf-8"))
  return AppConfig.parse(normalizePersistedSectioningMode(raw))
}

/** The global config the pipeline runs: OpenAI task pins apply only while the
 * default LLM is an OpenAI model (`withApplicableTaskModels`). */
export function loadConfig(configPath?: string): AppConfig {
  return withApplicableTaskModels(loadConfigAsWritten(configPath))
}

/** The old settings UI wrote "section" for dynamic sectioning. Normalize that
 * known alias only while reading persisted YAML, including settings responses.
 * Modern request validation stays strict, and merely opening never rewrites it. */
export function normalizePersistedSectioningMode(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw
  const config = raw as Record<string, unknown>
  const sectioning = config.page_sectioning
  if (!sectioning || typeof sectioning !== "object" || Array.isArray(sectioning) ||
      !("mode" in sectioning) || sectioning.mode !== "section") return raw
  return { ...config, page_sectioning: { ...sectioning, mode: "dynamic" } }
}

/** A malformed book override must not make other books' Library cards unavailable. */
export class BookConfigError extends Error {
  constructor(readonly label: string, cause: unknown) {
    super(`Cannot read configuration for ${label}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
    this.name = "BookConfigError"
  }
}

/** Persisted overrides for settings, with known legacy aliases normalized in
 * memory. Preserve unknown fields. An unfinished Sectioning transition is
 * recovered first, which writes to the book; read-only callers use
 * `loadBookConfigReadOnly`. */
export function loadBookConfigOverrides(label: string, booksRoot: string): Record<string, unknown> | null {
  const dir = path.join(path.resolve(booksRoot), parseBookLabel(label))
  if (fs.existsSync(dir)) recoverSectioningTransition(dir)
  return readBookConfigOverrides(label, booksRoot)
}

/** `config.yaml` as it is on disk. Reads only: never recovers, never writes. */
function readBookConfigOverrides(label: string, booksRoot: string): Record<string, unknown> | null {
  const safeLabel = parseBookLabel(label)
  const dir = path.join(path.resolve(booksRoot), safeLabel)
  let text: string
  try { text = fs.readFileSync(path.join(dir, "config.yaml"), "utf-8") }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw new BookConfigError(label, error)
  }
  let overrides: unknown
  try { overrides = yaml.load(text) }
  catch (error) { throw new BookConfigError(label, error) }
  if (overrides == null) return null
  if (typeof overrides !== "object" || Array.isArray(overrides)) {
    throw new BookConfigError(label, "Expected a configuration mapping.")
  }
  return Object.keys(overrides).length ? normalizePersistedSectioningMode(overrides) as Record<string, unknown> : null
}

export function loadBookConfig(
  label: string,
  booksRoot: string,
  configPath?: string
): AppConfig {
  return mergeBookConfig(label, loadBookConfigOverrides(label, booksRoot), configPath)
}

/**
 * The book's effective config for a caller that must leave the book as it is
 * (`extract-report`). Unlike `loadBookConfig` it does not finish or roll back
 * an unfinished Sectioning transition, so while one is waiting the Sectioning
 * mode it returns may be the proposed one. Nothing that runs or serves a book
 * may use it.
 */
export function loadBookConfigReadOnly(
  label: string,
  booksRoot: string,
  configPath?: string
): AppConfig {
  return mergeBookConfig(label, readBookConfigOverrides(label, booksRoot), configPath)
}

/**
 * The effective config for `overrides` as a book's `config.yaml`: the same
 * preset merge, validation and task-pin applicability as `loadBookConfig`.
 * Reads only. SPEC-0011 C2 (#1367): the prompt task read evaluates an editor's
 * unsaved model/prompt fields through this, exactly as Save would persist them.
 */
export function mergeBookConfig(label: string, overrides: Record<string, unknown> | null, configPath?: string): AppConfig {
  // Merge onto the global config as written: a book that sets its own default
  // LLM decides which of the global task pins apply.
  const base = loadConfigAsWritten(configPath)
  if (!overrides) return withApplicableTaskModels(base)
  const parsed = AppConfig.safeParse(deepMerge(base, overrides))
  if (!parsed.success) throw new BookConfigError(label, parsed.error)
  return withApplicableTaskModels(parsed.data)
}
