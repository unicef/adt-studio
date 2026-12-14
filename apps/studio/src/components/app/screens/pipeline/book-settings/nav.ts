import { Brain, BookMarked, History, KeyRound, type LucideIcon } from "lucide-react"
import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import { SETTINGS_TAB_MESSAGE } from "@/components/pipeline/settings-tabs"
import type { BookSettingsScope } from "./sections"

export {
  DEFAULT_BOOK_SETTINGS_SECTION,
  bookSettingsScope,
  isBookSettingsSection,
  storyboardDialogTab,
  type BookSettingsScope,
} from "./sections"

export interface BookSettingsSection {
  key: string
  label: MessageDescriptor
  icon: LucideIcon
  scope: BookSettingsScope
  /** Shown in the wide column, like Settings → Models (its table needs the width). */
  wide?: boolean
}

export interface BookSettingsGroup {
  key: BookSettingsScope
  label: MessageDescriptor
  sections: BookSettingsSection[]
}

export const BOOK_SETTINGS_GROUPS: BookSettingsGroup[] = [
  {
    key: "book",
    label: msg`Book`,
    sections: [
      {
        key: "information",
        label: SETTINGS_TAB_MESSAGE.information,
        icon: BookMarked,
        scope: "book",
      },
      { key: "api-keys", label: SETTINGS_TAB_MESSAGE["api-keys"], icon: KeyRound, scope: "book" },
      { key: "models", label: SETTINGS_TAB_MESSAGE.models, icon: Brain, scope: "book", wide: true },
      { key: "history", label: SETTINGS_TAB_MESSAGE.history, icon: History, scope: "book" },
    ],
  },
]

export const BOOK_SETTINGS_SECTIONS: BookSettingsSection[] = BOOK_SETTINGS_GROUPS.flatMap(
  (group) => group.sections,
)

export const BOOK_SETTINGS_SECTION_BY_KEY: Record<string, BookSettingsSection> =
  Object.fromEntries(BOOK_SETTINGS_SECTIONS.map((section) => [section.key, section]))

/** The content column's width for a section: the same two widths as the app's Settings. */
export function bookSettingsWidth(section: Pick<BookSettingsSection, "wide"> | undefined): string {
  return section?.wide ? "max-w-[1240px]" : "max-w-[860px]"
}
