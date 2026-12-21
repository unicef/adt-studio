import { Archive, BookMarked, FileText, Languages, Sparkles, type LucideIcon } from "lucide-react"
import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import { SETTINGS_TAB_MESSAGE } from "@/components/pipeline/settings-tabs"
import type { BOOK_SECTION_KEYS } from "./sections"

export interface BookSettingsSection {
  key: (typeof BOOK_SECTION_KEYS)[number]
  label: MessageDescriptor
  icon: LucideIcon
}

/** The sections of the Book settings window, in rail order (board card 4). */
export const BOOK_SETTINGS_SECTIONS: BookSettingsSection[] = [
  { key: "information", label: SETTINGS_TAB_MESSAGE.information, icon: BookMarked },
  { key: "source-pdf", label: msg`Source PDF`, icon: FileText },
  { key: "languages", label: SETTINGS_TAB_MESSAGE.languages, icon: Languages },
  { key: "models", label: msg`AI access and models`, icon: Sparkles },
  { key: "book-file", label: msg`Book file`, icon: Archive },
]

export const BOOK_SETTINGS_SECTION_BY_KEY: Record<string, BookSettingsSection | undefined> =
  Object.fromEntries(BOOK_SETTINGS_SECTIONS.map((section) => [section.key, section]))
