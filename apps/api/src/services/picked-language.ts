import yaml from "js-yaml"
import { loadConfig, normalizeLocale } from "@adt/pipeline"

function normalized(code: unknown): string | null {
  return typeof code === "string" && code.trim() ? normalizeLocale(code) : null
}

/**
 * The book's `editing_language` merged over the global config's, as the pipeline merges them:
 * an explicit `null` in the book's config removes the global one.
 */
export function pickedLanguage(bookYaml: string | null | undefined, configPath?: string): string | null {
  let own: Record<string, unknown> | null = null
  try {
    const parsed = bookYaml ? yaml.load(bookYaml) : null
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) own = parsed as Record<string, unknown>
  } catch {
    own = null
  }
  if (own && "editing_language" in own) return normalized(own.editing_language)
  try {
    // `editing_language` is never a Settings model choice, so no books root is needed.
    return normalized(loadConfig(configPath, null).editing_language)
  } catch {
    return null
  }
}
