export type BookSettingsScope = "book" | "storyboard"

export const BOOK_SECTION_KEYS = ["information", "api-keys", "models", "history"] as const

/** Sections the hub used to show for the storyboard; each now redirects to its dialog level. */
export const STORYBOARD_SECTION_KEYS = [
  "general",
  "fonts",
  "rendering-prompt",
  "rendering-template",
  "activity-prompts",
  "image-generation",
  "visual-review-prompt",
] as const

export const DEFAULT_BOOK_SETTINGS_SECTION = "information"

const SCOPE_BY_SECTION = new Map<string, BookSettingsScope>([
  ...BOOK_SECTION_KEYS.map((key) => [key, "book"] as const),
  ...STORYBOARD_SECTION_KEYS.map((key) => [key, "storyboard"] as const),
])

/** A section the hub itself shows (the book's own settings). */
export function isBookSettingsSection(section: string): boolean {
  return (BOOK_SECTION_KEYS as readonly string[]).includes(section)
}

export function bookSettingsScope(section: string): BookSettingsScope {
  return SCOPE_BY_SECTION.get(section) ?? "book"
}

/**
 * The hub no longer shows the storyboard's settings: they live in the Storyboard settings
 * dialog (`/pipeline/$label/storyboard/settings/$tab`). Old hub sections map to the
 * dialog level that holds them now.
 */
const STORYBOARD_DIALOG_TAB: Record<(typeof STORYBOARD_SECTION_KEYS)[number], string> = {
  general: "general",
  fonts: "fonts",
  "rendering-prompt": "rendering-prompt",
  "rendering-template": "layout-templates",
  "activity-prompts": "activity-prompts",
  "image-generation": "image-generation",
  "visual-review-prompt": "visual-review-prompt",
}

/** The Storyboard settings dialog level for an old hub section, or null for a book section. */
export function storyboardDialogTab(section: string): string | null {
  return (STORYBOARD_DIALOG_TAB as Record<string, string | undefined>)[section] ?? null
}
