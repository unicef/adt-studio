import { useEffect, useState } from "react"
import { useNavigate } from "@tanstack/react-router"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { api } from "@/api/client"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { PromptViewer, savePromptDraft, toPromptDraft, type PromptDraft } from "@/components/pipeline/components/PromptViewer"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useActiveConfig } from "@/hooks/use-debug"
import { useBookRun } from "@/hooks/use-book-run"
import { useFloatingSave } from "@/components/pipeline/components/floating-save"
import { useRegisterDirtyTabs } from "@/hooks/use-settings-dirty-tabs"
import { useSettingsRemount } from "@/hooks/use-settings-remount"
import { LocaleTextList } from "../settings/LocaleTextList"

export function CoreTtsProfilesEditor({ bookLabel }: { bookLabel: string }) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const remount = useSettingsRemount()
  const { queueRun } = useBookRun()
  const { apiKey } = useApiKey()
  const hasStructuredTextProvider = useBookStructuredTextAvailability(bookLabel)
  const { data, isLoading } = useQuery({
    queryKey: ["core-tts-profiles"],
    queryFn: () => api.getCoreTtsProfiles(),
  })
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const coreTtsConfig = (activeConfigData?.merged as { core_tts?: { prompt?: unknown } } | undefined)?.core_tts
  const promptName =
    typeof coreTtsConfig?.prompt === "string" ? coreTtsConfig.prompt : "core_tts_preparation"
  const [entries, setEntries] = useState<Record<string, string>>({})
  const [dirty, setDirty] = useState(false)
  const [promptDraft, setPromptDraft] = useState<PromptDraft | null>(null)
  const isDirty = dirty || promptDraft != null
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (data) setEntries(data)
  }, [data])

  const save = async () => {
    setSaving(true)
    try {
      if (dirty) {
        await api.updateCoreTtsProfiles(entries)
        await queryClient.invalidateQueries({ queryKey: ["core-tts-profiles"] })
      }
      if (promptDraft != null) {
        await savePromptDraft(queryClient, promptName, bookLabel, promptDraft)
      }
      setDirty(false)
      setPromptDraft(null)
    } finally {
      setSaving(false)
    }
  }

  const saveAndRerun = async () => {
    await save()
    queueRun({ fromStage: "translate", toStage: "translate", apiKey })
  }

  const inDialog = useSettingsDialog() != null
  useRegisterDirtyTabs(
    "settings:core-tts-profiles",
    "translate",
    isDirty ? ["core-tts-profiles"] : [],
    // The dialog keeps this level mounted, so leaving it does not lose the draft.
    !inDialog,
  )
  // In the step settings dialog the footer saves in place (no re-run, no floating bar).
  useFloatingSave(
    inDialog
      ? {
          id: "settings:core-tts-profiles",
          dirty: isDirty,
          saving,
          onSave: save,
          onSaveStay: save,
          onDiscard: remount,
          bar: false,
        }
      : {
          id: "settings:core-tts-profiles",
          dirty: isDirty,
          saving,
          onSave: save,
          onSaveAndRerun: async () => {
            await saveAndRerun()
            navigate({
              to: "/books/$label/$step",
              params: { label: bookLabel, step: "translate" },
              ignoreBlocker: true,
            })
          },
          onSaveStay: saveAndRerun,
          onDiscard: remount,
          rerunDisabledReason: hasStructuredTextProvider ? undefined : t`Add an API key to re-run`,
        },
  )

  if (isLoading) {
    return <p className="text-[13px] text-muted-foreground">{t`Loading text preparation…`}</p>
  }

  const update = (key: string, value: string) => {
    setEntries((current) => ({ ...current, [key]: value }))
    setDirty(true)
  }
  const remove = (key: string) => {
    setEntries((current) => {
      const next = { ...current }
      delete next[key]
      return next
    })
    setDirty(true)
  }
  const add = (code: string) => {
    const key = code.trim().toLowerCase().replaceAll("_", "-")
    if (!key || key in entries) return false
    setEntries((current) => ({ ...current, [key]: "" }))
    setDirty(true)
    return true
  }

  return (
    <div className="space-y-6">
      <LocaleTextList
        intro={t`Before reading aloud, numbers, dates and short forms are written out as words. Tell the AI how for each language. Shared by every book.`}
        entries={entries}
        onChange={update}
        onRemove={remove}
        onAdd={add}
        defaultLabel={t`Default`}
        defaultHelp={t`Used for a language without its own text. An exact locale wins, then its base language.`}
        listTitle={t`Per language`}
        emptyText={t`No language has its own text yet.`}
        addPlaceholder={t`e.g. sw, pt-br`}
      />

      {/* PromptViewer fills its parent's height; a form has none, so give it one. */}
      <div className="h-[44rem] border-t pt-4">
        <PromptViewer
          promptName={promptName}
          bookLabel={bookLabel}
          title={t`Speech Preparation Prompt`}
          description={t`The prompt that prepares text for speech. It turns math into spoken words on every run, and applies the text normalization guidance when text normalization is on, so an edit affects both.`}
          draft={promptDraft}
          hideModel
          onContentChange={(content, modelId) => setPromptDraft(toPromptDraft(content, modelId))}
        />
      </div>
    </div>
  )
}
