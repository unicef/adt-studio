export type BookSettingsScope = "book" | "storyboard"

export const BOOK_SECTION_KEYS = ["information", "source-pdf", "languages", "models", "book-file"] as const

/** Sections that moved into another one; old links still open the right place. */
const MOVED_SECTIONS: Record<string, string> = { "api-keys": "models", history: "book-file" }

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

/** A section the Book settings window shows. */
export function isBookSettingsSection(section: string): boolean {
  return (BOOK_SECTION_KEYS as readonly string[]).includes(section)
}

/** The section to show for a link's section name: moved ones follow, unknown ones open the first section. */
export function resolveBookSettingsSection(section: string): string {
  const key = MOVED_SECTIONS[section] ?? section
  return isBookSettingsSection(key) ? key : DEFAULT_BOOK_SETTINGS_SECTION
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
