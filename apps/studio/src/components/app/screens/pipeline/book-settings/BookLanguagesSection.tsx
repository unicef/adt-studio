import { useMemo, useState } from "react"
import { Trans } from "@lingui/react/macro"
import { useRouter } from "@tanstack/react-router"
import type { BookDetail } from "@/api/client"
import { LanguagePicker } from "@/components/LanguagePicker"
import { useFloatingSave } from "@/components/pipeline/components/floating-save"
import { displayLang } from "@/components/pipeline/stages/languages/lib/display-lang"
import { SettingRow, SettingsCard, SettingsHeading, SettingsLead } from "@/components/app/screens/settings/ui"
import { useBookConfig, useUpdateBookConfig } from "@/hooks/use-book-config"
import { useActiveConfig } from "@/hooks/use-debug"
import { useRegisterDirtyTabs } from "@/hooks/use-settings-dirty-tabs"
import { normalizeLocale } from "@/lib/languages"
import { showBookSettingsSection } from "./bookSettingsSurface"

/** The book's language and the ones to add: the same `output_languages` list the Languages step edits. */
export function BookLanguagesSection({ label, book }: { label: string; book: BookDetail | undefined }) {
  const router = useRouter()
  const { data: bookConfig } = useBookConfig(label)
  const { data: activeConfig } = useActiveConfig(label)
  const updateConfig = useUpdateBookConfig()
  const [draft, setDraft] = useState<string[] | null>(null)

  const merged = activeConfig?.merged as Record<string, unknown> | undefined
  const bookLanguage = book?.languageCode ?? book?.metadata?.language_code ?? null
  // The language that is always in the book: the editing language when Extract's settings choose one.
  const baseLanguage = normalizeLocale((merged?.editing_language as string | undefined) ?? bookLanguage ?? "en")
  const saved = useMemo(
    () => (Array.isArray(merged?.output_languages) ? (merged.output_languages as string[]).map((code) => normalizeLocale(code)) : []),
    [merged?.output_languages],
  )
  const languages = draft ?? saved
  const dirty = draft !== null && (draft.length !== saved.length || draft.some((code) => !saved.includes(code)))
  const ready = !!bookConfig && !!activeConfig

  const save = async () => {
    if (!draft || !bookConfig) return
    await updateConfig.mutateAsync({ label, config: { ...bookConfig.config, output_languages: draft.length > 0 ? draft : undefined } })
    setDraft(null)
  }
  useRegisterDirtyTabs("settings:book:languages", "book", dirty ? ["languages"] : [], true)
  useFloatingSave({
    id: "settings:book:languages",
    dirty,
    saving: updateConfig.isPending,
    onSave: save,
    onSaveStay: save,
    onDiscard: () => setDraft(null),
  })

  const toggle = (code: string) => {
    const language = normalizeLocale(code)
    if (!ready || language === baseLanguage) return
    setDraft(languages.includes(language) ? languages.filter((other) => other !== language) : [...languages, language])
  }

  return (
    <>
      <SettingsHeading>
        <Trans>Languages</Trans>
      </SettingsHeading>
      <SettingsLead>
        <Trans>The book's own language and the ones added next to it.</Trans>
      </SettingsLead>
      <SettingsCard>
        <SettingRow
          title={<Trans>Book language</Trans>}
          subtitle={bookLanguage ? <Trans>{displayLang(normalizeLocale(bookLanguage))} · change it in Information.</Trans> : <Trans>Not known yet. Extract reads it from the PDF.</Trans>}
        >
          <button type="button" onClick={() => showBookSettingsSection(router, "information")} className="w-[300px] text-left text-[13px] font-medium text-brand-700 hover:underline">
            <Trans>Information</Trans> ›
          </button>
        </SettingRow>
        <SettingRow
          alignStart
          title={<Trans>Languages to add</Trans>}
          subtitle={<Trans>The same list as the Languages step; changing it here changes it there.</Trans>}
        >
          <div className="w-[300px]">
            <LanguagePicker selected={new Set(languages)} onSelect={toggle} multiple label="" size="default" />
          </div>
        </SettingRow>
      </SettingsCard>
    </>
  )
}
