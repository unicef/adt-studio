import { useAtom, useAtomValue } from "jotai"
import { SettingsSection } from "@/features/settings/components/SettingsSection"
import { ToggleRow } from "@/features/settings/components/ToggleRow"
import { useTranslation } from "@/features/language/hooks/useTranslation"
import { appConfigAtom, isSettingLocked } from "@/shared/state/config.atoms"
import { uppercaseAtom } from "@/shared/state/ui.atoms"
import { trackToggleEvent } from "@/shared/lib/analytics"

/**
 * The "Text" section of Settings: how the book's text is drawn. SPEC-0028's
 * text-size row joins it above the uppercase switch. Hidden when it has no row.
 */
export function TextSection() {
  const { t } = useTranslation()
  const config = useAtomValue(appConfigAtom)
  const [uppercase, setUppercase] = useAtom(uppercaseAtom)
  const showUppercase = !isSettingLocked(config, "uppercase") && config.fixedLayout !== true

  if (!showUppercase) return null

  return (
    <SettingsSection title={t("settings-section-text", {}, "Text")}>
      <ToggleRow
        label={t("uppercase-label", {}, "Uppercase")}
        description={t("uppercase-description", {}, "Show all text in capital letters.")}
        checked={uppercase as boolean}
        onChange={(next) => {
          trackToggleEvent("Uppercase", next)
          setUppercase(next)
        }}
      />
    </SettingsSection>
  )
}
