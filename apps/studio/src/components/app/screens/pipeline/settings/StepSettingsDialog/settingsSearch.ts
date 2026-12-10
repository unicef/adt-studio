import { isSettingsFromSlug, type SettingsFromSearch } from "@/components/app/screens/pipeline/book-settings/settingsFrom"

/** The step screen's search keys that survive opening and closing its settings dialog. */
const STEP_SEARCH_KEYS = ["page", "sel", "scope", "filter", "tab"] as const

export interface StepSettingsSearch extends SettingsFromSearch {
  page?: string
  sel?: string
  /** Matches the step route: only "look" is a scope. */
  scope?: "look"
  filter?: string
  tab?: string
}

export function validateStepSettingsSearch(search: Record<string, unknown>): StepSettingsSearch {
  const result: StepSettingsSearch = isSettingsFromSlug(search.from) ? { from: search.from } : {}
  for (const key of STEP_SEARCH_KEYS) {
    const value = search[key]
    if (key === "scope") {
      if (value === "look") result.scope = "look"
    } else if (typeof value === "string" && value && value.length <= 200) {
      result[key] = value
    }
  }
  return result
}

/** The step screen's own search, without `from`. */
export function stepSearchOf(search: StepSettingsSearch): Omit<StepSettingsSearch, "from"> {
  const { from: _from, ...rest } = search
  return rest
}
