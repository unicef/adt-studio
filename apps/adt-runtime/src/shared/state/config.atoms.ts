/**
 * App config atoms — backed by `assets/config.json` fetched on boot.
 * The shape mirrors what the legacy runtime stashed on `window.appConfig`.
 */
import { atom } from "jotai"
import type { ReaderCustomizableSetting, ReaderUi } from "@adt/types/reader-ui"
import { ephemeralAtom } from "@/shared/state/persist"
import { readerUiAtom } from "@/shared/state/ui.atoms"

export interface AppFeatures {
  signLanguage?: boolean
  easyRead?: boolean
  glossary?: boolean
  /**
   * Whether the export carries a second narrator (`audio_voices.json` and
   * `timecode/timecode_voices.json`). Only an explicit `false` skips those
   * requests: configs written before the flag existed don't say (#1157).
   */
  voiceVariants?: boolean
  eli5?: boolean
  readAloud?: boolean
  autoplay?: boolean
  showTutorial?: boolean
  showNavigationControls?: boolean
  describeImages?: boolean
  notepad?: boolean
  showAutoHideButton?: boolean
  characterDisplay?: boolean
  highlight?: boolean
  activities?: boolean
  state?: boolean
  /**
   * Pinned reviewer comments. Only ever set by the publish flow, which patches
   * it into the snapshot's `config.json`; a plain `adt` export never has it, so
   * the feature costs a downloaded book nothing.
   */
  comments?: boolean
  /**
   * Opt into cookie-backed atom persistence instead of the default
   * `localStorage`. Use only for legacy multi-book deployments on a shared
   * origin where path-scoped cookies are needed to isolate titles.
   */
  cookieStorage?: boolean
}

export interface AppLanguages {
  available: string[]
  default: string
}

export interface AppAnalytics {
  enabled: boolean
  siteId?: number
  trackerUrl?: string
  srcUrl?: string
}

export type LockableSetting = "dockLayout" | "theme" | "iconSize" | "reduceMotion"

export interface DefaultSettings {
  dockLayout?: {
    width?: "compact" | "full"
    position?: "top" | "bottom"
    align?: "center" | "spread"
  }
  theme?: "light" | "dark" | "system"
  iconSize?: "sm" | "md" | "lg"
  reduceMotion?: boolean
}

export interface AppConfig {
  title?: string
  shortTitle?: string
  author?: string
  cover?: string
  bundleVersion?: string
  languages: AppLanguages
  features: AppFeatures
  analytics?: AppAnalytics
  defaultSettings?: DefaultSettings
  lockedSettings?: LockableSetting[]
  /**
   * Reader chrome design from the versioned `src/reader-ui.json` (Studio Reader step:
   * colours, radius, font, dock + panel layout). See `@adt/types/reader-ui`.
   */
  readerUi?: ReaderUi
}

const DEFAULT_CONFIG: AppConfig = {
  languages: { available: ["en"], default: "en" },
  features: {},
}

export const appConfigAtom = ephemeralAtom<AppConfig>(DEFAULT_CONFIG)

/** The book's features minus the ones the author hid in the Reader step. */
export const appFeaturesAtom = atom<AppFeatures>((get) => {
  const features = get(appConfigAtom).features
  const hidden = get(readerUiAtom)?.features?.hidden ?? []
  if (hidden.length === 0) return features
  return { ...features, ...Object.fromEntries(hidden.map((key) => [key, false])) }
})

/** Settings the author locked in the Reader step: Settings shows no control for them. */
export const readerLockedSettingsAtom = atom<ReadonlySet<ReaderCustomizableSetting>>(
  (get) => new Set(get(readerUiAtom)?.features?.locked ?? []),
)

export function isSettingLocked(
  config: AppConfig,
  key: LockableSetting,
): boolean {
  // A book whose author designed the reader layout ships that layout only.
  if (key === "dockLayout" && config.readerUi?.layout) return true
  if (config.readerUi?.features?.locked?.some((setting) => setting === key)) return true
  return config.lockedSettings?.includes(key) === true
}
