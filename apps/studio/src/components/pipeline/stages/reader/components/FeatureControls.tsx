import { useLingui } from "@lingui/react/macro"
import {
  READER_CUSTOMIZABLE_SETTINGS,
  READER_HIDEABLE_FEATURES,
  type ReaderCustomizableSetting,
  type ReaderHideableFeature,
} from "@adt/types"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import type { ReaderUiDraft } from "../hooks/use-reader-ui-draft"
import { Field } from "./LayoutControls"

interface FeatureControlsProps {
  draft: ReaderUiDraft
  part?: "shown" | "customizable" | "all"
  className?: string
}

function SwitchRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-1.5 text-xs">
      <span>{label}</span>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} />
    </label>
  )
}

export function useFeatureLabels() {
  const { t } = useLingui()
  const features: Record<ReaderHideableFeature, string> = {
    glossary: t`Glossary`,
    readAloud: t`Text to speech`,
    autoplay: t`Autoplay`,
    describeImages: t`Describe images`,
    signLanguage: t`Sign language`,
    easyRead: t`Easy Read`,
  }
  const settings: Record<ReaderCustomizableSetting, string> = {
    theme: t`Theme (light or dark)`,
    iconSize: t`Icon size`,
    reduceMotion: t`Reduce motion`,
    highlight: t`Read-aloud highlight`,
    autoHideMenus: t`Auto-hide menus`,
  }
  return { features, settings }
}

/** Which reader features show at all, and which settings the reader may change. */
export function FeatureControls({ draft, part = "all", className }: FeatureControlsProps) {
  const { t } = useLingui()
  const labels = useFeatureLabels()
  const hidden = draft.value.features?.hidden ?? []
  const locked = draft.value.features?.locked ?? []

  return (
    <div className={cn("flex flex-col gap-4", className)}>
      {part !== "customizable" ? (
        <Field label={t`Shown in the reader`} hint={t`A feature only appears when the book has content for it.`}>
          <div className="flex flex-col">
            {READER_HIDEABLE_FEATURES.map((feature) => (
              <SwitchRow
                key={feature}
                label={labels.features[feature]}
                checked={!hidden.includes(feature)}
                onChange={(shown) => draft.setFeatureHidden(feature, !shown)}
              />
            ))}
          </div>
        </Field>
      ) : null}
      {part !== "shown" ? (
        <Field
          label={t`Reader can change`}
          hint={t`Turned off, the setting leaves the reader's Settings panel and keeps its default.`}
        >
          <div className="flex flex-col">
            {READER_CUSTOMIZABLE_SETTINGS.map((setting) => (
              <SwitchRow
                key={setting}
                label={labels.settings[setting]}
                checked={!locked.includes(setting)}
                onChange={(customizable) => draft.setSettingLocked(setting, !customizable)}
              />
            ))}
          </div>
        </Field>
      ) : null}
    </div>
  )
}
