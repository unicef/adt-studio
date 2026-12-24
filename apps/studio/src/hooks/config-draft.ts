import { createContext, useCallback, useContext } from "react"

type Config = Record<string, unknown>

/**
 * Setting changes held back until the user saves them. Inside one (the "Main choices" tab of a step's settings), the
 * config hooks answer with the saved settings plus these changes, and `usePersistConfig` adds to them instead of
 * saving, so the start pages' own controls work there without knowing.
 */
export interface ConfigDraft {
  label: string
  /** Only what differs from the saved settings; for a setting that is an object, only its changed entries. */
  patch: Config
  stage: (patch: Config) => void
  /** The saved value of a setting ("toc_mode", "speech.word_highlighting"), or its default when none is saved. */
  savedValue: (path: string) => unknown
}

export const ConfigDraftContext = createContext<ConfigDraft | null>(null)

/** The held-back changes for this book, or null where settings save at once (the start pages). */
export function useConfigDraft(label: string): ConfigDraft | null {
  const draft = useContext(ConfigDraftContext)
  return draft?.label === label ? draft : null
}

const isObject = (value: unknown): value is Config => typeof value === "object" && value !== null && !Array.isArray(value)

/** `config` with the changes on top. Entries of an object setting that aren't in the patch stay as they are. */
export function applyConfigPatch(config: Config, patch: Config): Config {
  const next = { ...config }
  for (const [key, value] of Object.entries(patch)) {
    next[key] = isObject(value) ? { ...(isObject(config[key]) ? config[key] : {}), ...value } : value
  }
  return next
}

const isNothing = (value: unknown) => value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)

/** Settings whose order means nothing: taking an entry out and putting it back is no change. */
const UNORDERED = new Set(["output_languages", "image_translation.selected_image_ids"])

export function sameSetting(path: string, a: unknown, b: unknown): boolean {
  if (isNothing(a) && isNothing(b)) return true
  if (UNORDERED.has(path) && Array.isArray(a) && Array.isArray(b)) return JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * The draft after `incoming` is staged: a setting that is back to its saved value leaves the draft. A start page sends
 * an object setting whole, with the entries it doesn't show as the book has them (`book`): those are no change either,
 * even where the defaults add to them.
 */
export function stageConfigPatch(patch: Config, incoming: Config, savedValue: (path: string) => unknown, book: Config = {}): Config {
  const next = { ...patch }
  for (const [key, value] of Object.entries(incoming)) {
    if (!isObject(value)) {
      if (sameSetting(key, value, savedValue(key))) delete next[key]
      else next[key] = value
      continue
    }
    const entries: Config = { ...(isObject(next[key]) ? next[key] : {}) }
    for (const [entry, entryValue] of Object.entries(value)) {
      const path = `${key}.${entry}`
      if (sameSetting(path, entryValue, savedValue(path)) || (isObject(entryValue) && sameSetting(path, entryValue, readConfigPath(book, path)))) delete entries[entry]
      else entries[entry] = entryValue
    }
    if (Object.keys(entries).length > 0) next[key] = entries
    else delete next[key]
  }
  return next
}

export function readConfigPath(config: Config | undefined, path: string): unknown {
  const [key, entry] = path.split(".")
  const value = config?.[key]
  return entry === undefined ? value : isObject(value) ? value[entry] : undefined
}

/** Reads what a setting was before the unsaved change; null when it hasn't changed (or settings save at once). */
export function useSavedBefore(label: string): (path: string) => { value: unknown } | null {
  const draft = useConfigDraft(label)
  return useCallback(
    (path) => {
      if (!draft) return null
      const [key, entry] = path.split(".")
      const changed = draft.patch[key]
      const has = entry === undefined ? key in draft.patch : isObject(changed) && entry in changed
      return has ? { value: draft.savedValue(path) } : null
    },
    [draft],
  )
}
