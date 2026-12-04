import yaml from "js-yaml"
import { normalizeLocale } from "@adt/pipeline"

/**
 * The language picked for a book: its config's `editing_language` (e.g. "es-UY"), the one the
 * conversion uses, normalised ("pt_pt" -> "pt-PT"). Null when the text has none or isn't valid
 * YAML, so the language read from the pages (metadata) names the book instead. Pure: the library,
 * the book detail and the import review read it the same way.
 */
export function pickedLanguageFromYaml(text: string | null | undefined): string | null {
  if (!text) return null
  try {
    const code = (yaml.load(text) as { editing_language?: unknown } | null)?.editing_language
    return typeof code === "string" && code.trim() ? normalizeLocale(code) : null
  } catch {
    return null
  }
}
