import { useState } from "react"
import { useNavigate } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import { Plus, X } from "lucide-react"
import { useLingui } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PromptViewer, savePromptDraft, toPromptDraft, type PromptDraft } from "@/components/pipeline/components/PromptViewer"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useActiveConfig } from "@/hooks/use-debug"
import { useBookRun } from "@/hooks/use-book-run"
import { useFloatingSave } from "@/components/pipeline/components/floating-save"
import { useRegisterDirtyTabs } from "@/hooks/use-settings-dirty-tabs"
import { useSettingsRemount } from "@/hooks/use-settings-remount"
import { useTextMapDraft } from "./speech-choices"
import { RemovedShippedEntries, SpeechChoiceError, SpeechChoiceReset } from "./SpeechChoiceControls"

export function CoreTtsProfilesEditor({ bookLabel }: { bookLabel: string }) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const remount = useSettingsRemount()
  const { queueRun } = useBookRun()
  const { apiKey } = useApiKey()
  const hasStructuredTextProvider = useBookStructuredTextAvailability(bookLabel)
  const draft = useTextMapDraft("core_tts_profiles")
  const entries = draft.entries
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const coreTtsConfig = (activeConfigData?.merged as { core_tts?: { prompt?: unknown } } | undefined)?.core_tts
  const promptName =
    typeof coreTtsConfig?.prompt === "string" ? coreTtsConfig.prompt : "core_tts_preparation"
  const dirty = draft.dirty
  const [promptDraft, setPromptDraft] = useState<PromptDraft | null>(null)
  const isDirty = dirty || promptDraft != null
  const [saving, setSaving] = useState(false)
  const [newLocale, setNewLocale] = useState("")
  const [adding, setAdding] = useState(false)

  const save = async () => {
    setSaving(true)
    try {
      if (dirty) await draft.save()
      if (promptDraft != null) {
        await savePromptDraft(queryClient, promptName, bookLabel, promptDraft)
      }
      setPromptDraft(null)
    } finally {
      setSaving(false)
    }
  }

  const saveAndRerun = async () => {
    await save()
    queueRun({ fromStage: "translate", toStage: "translate", apiKey })
  }

  useRegisterDirtyTabs(
    "settings:core-tts-profiles",
    "translate",
    isDirty ? ["core-tts-profiles"] : [],
    true,
  )
  useFloatingSave({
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
  })

  if (draft.isLoading) {
    return <div className="p-4 text-sm text-muted-foreground">{t`Loading speech preparation...`}</div>
  }

  const update = draft.update
  const remove = draft.remove
  const add = () => {
    const key = newLocale.trim().toLowerCase().replaceAll("_", "-")
    if (!key || Object.prototype.hasOwnProperty.call(entries, key)) return
    draft.add(key)
    setNewLocale("")
    setAdding(false)
  }
  const resetFor = (key: string) => draft.canReset(key) ? (
    <SpeechChoiceReset
      description={t`Use the shipped guidance for ${key}`}
      disabled={draft.resetting}
      onReset={() => void draft.reset(key)}
    />
  ) : null
  const keys = Object.keys(entries).filter((key) => key !== "default").sort()

  return (
    <div className="max-w-2xl space-y-6 p-4">
      <SpeechChoiceError message={draft.error} />
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t`Default guidance`}</Label>
          {resetFor("default")}
        </div>
        <p className="text-xs text-muted-foreground">
          {t`Applies only to text normalization. Math read aloud runs either way. Preparation resolves an exact locale first, then its base language, then this default. Guidance is included in the cached, inspectable LLM call.`}
        </p>
        <textarea
          value={entries.default ?? ""}
          onChange={(event) => update("default", event.target.value)}
          rows={5}
          className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t`Language profiles`}</Label>
          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setAdding(true)}>
            <Plus className="mr-1 h-3 w-3" />
            {t`Add Language`}
          </Button>
        </div>
        {adding ? (
          <div className="flex items-center gap-2">
            <Input
              value={newLocale}
              onChange={(event) => setNewLocale(event.target.value)}
              placeholder={t`e.g. sw, pt-br`}
              className="h-7 w-40 text-xs"
              onKeyDown={(event) => event.key === "Enter" && add()}
              autoFocus
            />
            <Button size="sm" className="h-7 text-xs" onClick={add}>{t`Add`}</Button>
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setAdding(false)}>{t`Cancel`}</Button>
          </div>
        ) : null}
        <RemovedShippedEntries
          disabled={draft.resetting}
          items={draft.removedShipped.filter((key) => key !== "default").map((key) => ({ key, name: key, restore: () => void draft.reset(key) }))}
        />
        {keys.map((key) => (
          <div key={key} className="space-y-1 rounded-md border p-3">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-medium">{key}</Label>
              <div className="flex items-center">
                {resetFor(key)}
                <Button variant="ghost" size="icon" className="h-6 w-6 text-muted-foreground hover:text-destructive" aria-label={t`Remove ${key}`} onClick={() => remove(key)}>
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            <textarea
              value={entries[key] ?? ""}
              onChange={(event) => update(key, event.target.value)}
              rows={4}
              className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </div>
        ))}
      </div>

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
