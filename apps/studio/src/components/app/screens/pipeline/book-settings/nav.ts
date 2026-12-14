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
      { key: "models", label: SETTINGS_TAB_MESSAGE.models, icon: Brain, scope: "book" },
      { key: "history", label: SETTINGS_TAB_MESSAGE.history, icon: History, scope: "book" },
    ],
  },
]

export const BOOK_SETTINGS_SECTIONS: BookSettingsSection[] = BOOK_SETTINGS_GROUPS.flatMap(
  (group) => group.sections,
)

export const BOOK_SETTINGS_SECTION_BY_KEY: Record<string, BookSettingsSection> =
  Object.fromEntries(BOOK_SETTINGS_SECTIONS.map((section) => [section.key, section]))
