import { isDockSlug, type DockSlug } from "@/components/app/screens/pipeline/shared/dockSlugs"

/** The stage a settings screen was opened from: a dock stage, or the storyboard workspace. */
export type SettingsFromSlug = DockSlug | "storyboard"

/** Search params shared by book settings and a step's Advanced settings. */
export interface SettingsFromSearch {
  from?: SettingsFromSlug
}

export function isSettingsFromSlug(value: unknown): value is SettingsFromSlug {
  return typeof value === "string" && (value === "storyboard" || isDockSlug(value))
}

/** `validateSearch` for the settings routes: keeps `from` only when it names a known stage. */
export function validateSettingsFromSearch(search: Record<string, unknown>): SettingsFromSearch {
  return isSettingsFromSlug(search.from) ? { from: search.from } : {}
}

/**
 * Search object for a link that opens settings from a stage, so the settings screen can offer
 * "Back to {stage}". Unknown slugs give an empty object (the screen then falls back to the storyboard).
 *
 *   <Link to="/pipeline/$label/settings/$section" params={…} search={settingsLinkFrom("quizzes")} />
 */
export function settingsLinkFrom(slug: string): SettingsFromSearch {
  return isSettingsFromSlug(slug) ? { from: slug } : {}
}
