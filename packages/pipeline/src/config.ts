import fs from "node:fs"
import path from "node:path"
import yaml from "js-yaml"
import { readModelChoices, recoverSectioningTransition } from "@adt/storage"
import { AppConfig, G1_FIELDS, TASK_CHOICE_KEYS, parseBookLabel, withApplicableTaskModels, type ModelChoicesSnapshot } from "@adt/types"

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

/** The global config as written, with every task pin: the shipped
 * `config.yaml` with the Settings model choices of `booksRoot` laid over it.
 * Merge a book's overrides onto this, then apply `withApplicableChoices`.
 *
 * `booksRoot` is required so no reader silently skips the choices. `null`
 * means no books root, so no choices apply: use it only where there is no
 * books root, or where the caller reads a key the choices never hold. */
export function loadConfigAsWritten(configPath: string | undefined, booksRoot: string | null): AppConfig {
  return loadLayered(configPath, booksRoot).config
}

/** The config as written and the ONE read of the choices it was laid with. */
function loadLayered(configPath: string | undefined, booksRoot: string | null): { config: AppConfig; choices: ModelChoicesSnapshot | null } {
  const resolved = configPath ?? path.resolve(process.cwd(), "config.yaml")
  if (!fs.existsSync(resolved)) {
    throw new Error(`Config file not found: ${resolved}`)
  }
  const raw = normalizePersistedSectioningMode(yaml.load(fs.readFileSync(resolved, "utf-8")))
  if (booksRoot === null) return { config: AppConfig.parse(raw), choices: null }
  const choices = readModelChoices(booksRoot)
  return { config: AppConfig.parse(withChoicesSnapshot(raw, choices)), choices }
}

/** Lay the committed choices over the shipped mapping. A `null` choice removes
 * the key: the field is then not set, whatever the shipped file says. */
export function withModelChoices(raw: unknown, choices: Record<string, unknown>): unknown {
  if (!Object.keys(choices).length) return raw
  const base = raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {}
  for (const [key, value] of Object.entries(choices)) {
    if (value === null) delete base[key]
    else base[key] = value
  }
  return base
}

/**
 * Lay a choices snapshot over the shipped mapping: the G1 fields as top-level
 * keys, and each built-in step task's own `model` and `reasoning_effort` in its
 * block. A `null` task choice removes that key (and a block left empty), so the
 * task inherits whatever the shipped file pins.
 */
export function withChoicesSnapshot(raw: unknown, choices: ModelChoicesSnapshot): unknown {
  const laid = withModelChoices(raw, Object.fromEntries(
    G1_FIELDS.flatMap(field => choices.fields[field].state === "absent" ? [] : [[field, choices.fields[field].value]]),
  ))
  return withStrategyChoices(withTaskChoices(laid, choices), choices)
}

function withTaskChoices(laid: unknown, choices: ModelChoicesSnapshot): unknown {
  const tasks = Object.entries(choices.tasks ?? {}).filter(([, paths]) => TASK_CHOICE_KEYS.some(key => paths[key].state !== "absent"))
  if (!tasks.length) return laid
  const base = laid && typeof laid === "object" && !Array.isArray(laid) ? { ...(laid as Record<string, unknown>) } : {}
  for (const [id, paths] of tasks) {
    const current = base[id]
    const block: Record<string, unknown> = current && typeof current === "object" && !Array.isArray(current) ? { ...(current as Record<string, unknown>) } : {}
    for (const key of TASK_CHOICE_KEYS) {
      const entry = paths[key]
      if (entry.state === "absent") continue
      if (entry.value === null) delete block[key]
      else block[key] = entry.value
    }
    if (Object.keys(block).length) base[id] = block
    else delete base[id]
  }
  return base
}

type ModelBlock = { model?: unknown; reasoning_effort?: unknown }
const isBlock = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value)
const own = (entries: unknown, key: string): unknown =>
  isBlock(entries) && Object.prototype.hasOwnProperty.call(entries, key) ? entries[key] : undefined
/** A strategy with a task model row: `llm` or `activity`. */
const isModelStrategy = (strategy: unknown): strategy is Record<string, unknown> =>
  isBlock(strategy) && (strategy.render_type === "llm" || strategy.render_type === "activity")

/**
 * Lay render-strategy choices into `render_strategies.<name>.config`, only
 * where `<name>` is already an `llm` or `activity` strategy of `laid`. Nothing
 * is created: a choice for a name that is missing, renamed or retyped is kept
 * in the store, unapplied. A `null` choice removes that key.
 */
function withStrategyChoices(laid: unknown, choices: ModelChoicesSnapshot): unknown {
  const chosen = Object.entries(choices.strategies ?? {}).filter(([, paths]) => TASK_CHOICE_KEYS.some(key => paths[key].state !== "absent"))
  if (!chosen.length || !isBlock(laid) || !isBlock(laid.render_strategies)) return laid
  const shipped = laid.render_strategies
  let next: Record<string, unknown> | undefined
  for (const [name, paths] of chosen) {
    const strategy = own(shipped, name)
    if (!isModelStrategy(strategy)) continue
    const config: Record<string, unknown> = isBlock(strategy.config) ? { ...strategy.config } : {}
    for (const key of TASK_CHOICE_KEYS) {
      const entry = paths[key]
      if (entry.state === "absent") continue
      if (entry.value === null) delete config[key]
      else config[key] = entry.value
    }
    next ??= { ...shipped }
    const { config: _previous, ...rest } = strategy
    next[name] = Object.keys(config).length || strategy.config !== undefined ? { ...rest, config } : rest
  }
  return next ? { ...laid, render_strategies: next } : laid
}

/**
 * `withApplicableTaskModels` for a config laid with `choices`: a shipped or
 * book pin to the shipped model still follows a non-OpenAI default LLM, but
 * a task model the user chose in Settings always applies, with its block's
 * effort, even when it equals the shipped pin. A task effort the user chose
 * is kept too. A path the book's own `config.yaml` sets is the book's, and
 * keeps the value rule.
 */
export function withApplicableChoices(config: AppConfig, choices: ModelChoicesSnapshot | null, bookOverrides: Record<string, unknown> | null): AppConfig {
  const applicable = withApplicableTaskModels(config)
  if (applicable === config || !choices) return applicable
  const next = { ...applicable } as Record<string, unknown>
  for (const [id, paths] of Object.entries(choices.tasks ?? {})) {
    const book = bookOverrides?.[id]
    const chosen = (key: keyof ModelBlock) =>
      paths[key].state !== "absent" && paths[key].value !== null && !(isBlock(book) && key in book)
    const model = chosen("model"), effort = chosen("reasoning_effort")
    const before = (config as Record<string, unknown>)[id] as ModelBlock | undefined
    if ((!model && !effort) || !isBlock(before)) continue
    const restored: Record<string, unknown> = { ...(next[id] as Record<string, unknown> | undefined) }
    for (const key of model ? ["model", "reasoning_effort"] as const : ["reasoning_effort"] as const) {
      if (before[key] !== undefined) restored[key] = before[key]
    }
    next[id] = restored
  }
  // The same rule at a strategy's address: a strategy model the user chose
  // applies with its effort; a book's own strategy config keeps the value rule.
  const before = (config as Record<string, unknown>).render_strategies
  const after = next.render_strategies
  let strategies: Record<string, unknown> | undefined
  for (const [name, paths] of Object.entries(choices.strategies ?? {})) {
    const book = own(own(own(bookOverrides, "render_strategies"), name), "config")
    const chosen = (key: keyof ModelBlock) =>
      paths[key].state !== "absent" && paths[key].value !== null && !(isBlock(book) && key in book)
    const model = chosen("model"), effort = chosen("reasoning_effort")
    const shipped = own(own(before, name), "config")
    const current = own(after, name)
    if ((!model && !effort) || !isBlock(shipped) || !isBlock(current)) continue
    const restored: Record<string, unknown> = { ...(isBlock(current.config) ? current.config : {}) }
    for (const key of model ? ["model", "reasoning_effort"] as const : ["reasoning_effort"] as const) {
      if (shipped[key] !== undefined) restored[key] = shipped[key]
    }
    strategies ??= { ...(after as Record<string, unknown>) }
    strategies[name] = { ...current, config: restored }
  }
  if (strategies) next.render_strategies = strategies
  return next as AppConfig
}

/** The effective config for `overrides` laid on the global config as written,
 * with the same choice-aware applicability as the runtime. Throws the
 * validation error as `AppConfig.parse` does. */
export function withBookOverrides(configPath: string | undefined, booksRoot: string, overrides: Record<string, unknown>): AppConfig {
  const { config, choices } = loadLayered(configPath, booksRoot)
  return withApplicableChoices(AppConfig.parse(deepMerge(config, overrides)), choices, overrides)
}

/** The global config the pipeline runs: OpenAI task pins apply only while the
 * default LLM is an OpenAI model, except a task model chosen in Settings
 * (`withApplicableChoices`). */
export function loadConfig(configPath: string | undefined, booksRoot: string | null): AppConfig {
  const { config, choices } = loadLayered(configPath, booksRoot)
  return withApplicableChoices(config, choices, null)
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
  return mergeBookConfig(label, loadBookConfigOverrides(label, booksRoot), configPath, booksRoot)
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
  return mergeBookConfig(label, readBookConfigOverrides(label, booksRoot), configPath, booksRoot)
}

/**
 * The effective config for `overrides` as a book's `config.yaml`: the same
 * preset merge, validation and task-pin applicability as `loadBookConfig`.
 * Reads only. SPEC-0011 C2 (#1367): the prompt task read evaluates an editor's
 * unsaved model/prompt fields through this, exactly as Save would persist them.
 */
export function mergeBookConfig(label: string, overrides: Record<string, unknown> | null, configPath: string | undefined, booksRoot: string): AppConfig {
  // Merge onto the global config as written: a book that sets its own default
  // LLM decides which of the global task pins apply.
  const { config: base, choices } = loadLayered(configPath, booksRoot)
  if (!overrides) return withApplicableChoices(base, choices, null)
  const parsed = AppConfig.safeParse(deepMerge(base, overrides))
  if (!parsed.success) throw new BookConfigError(label, parsed.error)
  return withApplicableChoices(parsed.data, choices, overrides)
}
