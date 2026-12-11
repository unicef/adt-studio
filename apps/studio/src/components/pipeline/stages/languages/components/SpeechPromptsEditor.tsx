import { useState, useEffect } from "react"
import { useNavigate } from "@tanstack/react-router"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "@/api/client"
import { useFloatingSave } from "@/components/pipeline/components/floating-save"
import { useSettingsRemount } from "@/hooks/use-settings-remount"
import { useRegisterDirtyTabs } from "@/hooks/use-settings-dirty-tabs"
import { useBookRun } from "@/hooks/use-book-run"
import { useApiKey, useBookSpeechAvailability } from "@/hooks/use-api-key"
import { useLingui } from "@lingui/react/macro"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { LocaleTextList } from "../settings/LocaleTextList"

interface SpeechPromptsEditorProps {
  bookLabel: string
  headerTarget?: HTMLDivElement | null
}

export function SpeechPromptsEditor({ bookLabel }: SpeechPromptsEditorProps) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const remount = useSettingsRemount()
  const { queueRun } = useBookRun()
  const { apiKey } = useApiKey()
  const hasSpeechProvider = useBookSpeechAvailability(bookLabel)
  const navigate = useNavigate()
  const { data, isLoading } = useQuery({
    queryKey: ["speech-instructions"],
    queryFn: () => api.getSpeechInstructions(),
  })

  const [entries, setEntries] = useState<Record<string, string>>({})
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (data) setEntries(data)
  }, [data])

  const updateEntry = (key: string, value: string) => {
    setEntries((prev) => ({ ...prev, [key]: value }))
    setDirty(true)
  }

  const removeEntry = (key: string) => {
    setEntries((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    setDirty(true)
  }

  const addLanguage = (code: string) => {
    const key = code.trim().toLowerCase()
    if (!key || key in entries) return false
    setEntries((prev) => ({ ...prev, [key]: "" }))
    setDirty(true)
    return true
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.updateSpeechInstructions(entries)
      queryClient.invalidateQueries({ queryKey: ["speech-instructions"] })
      setDirty(false)
    } finally {
      setSaving(false)
    }
  }

  const inDialog = useSettingsDialog() != null
  // The dialog keeps this level mounted, so leaving it does not lose the draft.
  useRegisterDirtyTabs("settings:speech-prompts", "speech", dirty ? ["speech-prompts"] : [], !inDialog)
  // In the step settings dialog the footer saves in place (no re-run, no floating bar).
  useFloatingSave(
    inDialog
      ? {
          id: "settings:speech-prompts",
          dirty,
          saving,
          onSave: handleSave,
          onSaveStay: handleSave,
          onDiscard: remount,
          bar: false,
        }
      : {
          id: "settings:speech-prompts",
          dirty,
          saving,
          onSave: handleSave,
          onSaveAndRerun: async () => {
            await handleSave()
            queueRun({ fromStage: "speech", toStage: "speech", apiKey })
            navigate({
              to: "/books/$label/$step",
              params: { label: bookLabel, step: "speech" },
              ignoreBlocker: true,
            })
          },
          onSaveStay: async () => {
            await handleSave()
            queueRun({ fromStage: "speech", toStage: "speech", apiKey })
          },
          onDiscard: remount,
          rerunDisabledReason: hasSpeechProvider ? undefined : t`Add an API key to re-run`,
        },
  )

  if (isLoading) {
    return <p className="text-[13px] text-muted-foreground">{t`Loading speaking styles…`}</p>
  }

  return (
    <LocaleTextList
      intro={t`OpenAI reads these as voice notes and Gemini as accent notes. Azure and ElevenLabs do not use them. Shared by every book.`}
      entries={entries}
      onChange={updateEntry}
      onRemove={removeEntry}
      onAdd={addLanguage}
      defaultLabel={t`Default`}
      defaultHelp={t`Used for every language without its own style.`}
      listTitle={t`Per language`}
      emptyText={t`No language has its own style yet.`}
      addPlaceholder={t`e.g. fr, es-mx`}
    />
  )
}
