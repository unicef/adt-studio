import {
  Languages,
  Palette,
  Bell,
  Sparkles,
  Brain,
  ScrollText,
  Info,
  History,
  Globe,
  type LucideIcon,
} from "lucide-react"
import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import { isBetaBuild } from "@/components/updates/release-banner-utils"

export const SETTINGS_PATHS = {
  language: "/settings/language",
  theme: "/settings/theme",
  notifications: "/settings/notifications",
  providers: "/settings/providers",
  models: "/settings/models",
  prompts: "/settings/prompts",
  about: "/settings/about",
  publishing: "/settings/publishing",
  versions: "/settings/versions",
} as const

export type SettingsSection = keyof typeof SETTINGS_PATHS

export interface SettingsTab {
  key: SettingsSection
  label: MessageDescriptor
  icon: LucideIcon
  fullWidth?: boolean
  betaOnly?: boolean
  wide?: boolean
}

export interface SettingsGroup {
  key: string
  label: MessageDescriptor
  tabs: SettingsTab[]
}

export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    key: "preferences",
    label: msg`Preferences`,
    tabs: [
      { key: "language", label: msg`Language`, icon: Languages },
      { key: "theme", label: msg`Appearance`, icon: Palette },
      { key: "notifications", label: msg`Notifications`, icon: Bell },
    ],
  },
  {
    key: "ai",
    label: msg`Artificial intelligence`,
    tabs: [
      { key: "providers", label: msg`AI providers`, icon: Sparkles },
      { key: "models", label: msg`Models`, icon: Brain, wide: true },
      { key: "prompts", label: msg`Prompts`, icon: ScrollText, fullWidth: true },
    ],
  },
  {
    key: "application",
    label: msg`Application`,
    tabs: [
      { key: "publishing", label: msg`Sharing`, icon: Globe, fullWidth: true },
      { key: "about", label: msg`About`, icon: Info },
      { key: "versions", label: msg`Versions`, icon: History, betaOnly: true },
    ],
  },
]

export const SETTINGS_TABS: SettingsTab[] = SETTINGS_GROUPS.flatMap((group) => group.tabs)

export const SETTINGS_TAB_BY_KEY = Object.fromEntries(
  SETTINGS_TABS.map((tab) => [tab.key, tab]),
) as Record<SettingsSection, SettingsTab>

export const SETTINGS_ANCHORS = {
  themeMode: "settings-theme-mode",
  reduceMotion: "settings-reduce-motion",
  notificationPosition: "settings-notification-position",
  notificationSound: "settings-notification-sound",
  notificationAutoDismiss: "settings-notification-auto-dismiss",
  notificationOsAlerts: "settings-notification-os-alerts",
  notificationTest: "settings-notification-test",
  defaultLlm: "settings-default-llm",
  taskModels: "settings-task-models",
  assistantModel: "settings-assistant-model",
  imageModel: "settings-image-model",
  speechModel: "settings-speech-model",
  appVersion: "settings-app-version",
  booksFolder: "settings-books-folder",
  diagnostics: "settings-diagnostics",
} as const

export const localeAnchor = (locale: string) => `settings-locale-${locale}`

export { providerAnchor, providerFromAnchor, type ProvidersSearch } from "./provider-anchor"

export function isSettingsSectionAvailable(section: SettingsSection): boolean {
  return !SETTINGS_TAB_BY_KEY[section].betaOnly || isBetaBuild()
}

export function visibleSettingsGroups(): SettingsGroup[] {
  return SETTINGS_GROUPS.map((group) => ({
    ...group,
    tabs: group.tabs.filter((tab) => isSettingsSectionAvailable(tab.key)),
  })).filter((group) => group.tabs.length > 0)
}

export function activeSettingsTab(pathname: string): SettingsTab {
  return (
    SETTINGS_TABS.find((tab) => pathname.startsWith(SETTINGS_PATHS[tab.key])) ?? SETTINGS_TABS[0]
  )
}
