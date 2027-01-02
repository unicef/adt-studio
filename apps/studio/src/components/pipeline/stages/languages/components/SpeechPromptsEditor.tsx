import { useState } from "react"
import { useNavigate } from "@tanstack/react-router"
import { Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useTextMapDraft } from "./speech-choices"
import { RemovedShippedEntries, SpeechChoiceError, SpeechChoiceReset } from "./SpeechChoiceControls"
import { useFloatingSave } from "@/components/pipeline/components/floating-save"
import { useSettingsRemount } from "@/hooks/use-settings-remount"
import { useRegisterDirtyTabs } from "@/hooks/use-settings-dirty-tabs"
import { useBookRun } from "@/hooks/use-book-run"
import { useApiKey, useBookSpeechAvailability } from "@/hooks/use-api-key"
import { useLingui } from "@lingui/react/macro"

interface SpeechPromptsEditorProps {
  bookLabel: string
  headerTarget?: HTMLDivElement | null
}

export function SpeechPromptsEditor({ bookLabel }: SpeechPromptsEditorProps) {
  const { t } = useLingui()
  const remount = useSettingsRemount()
  const { queueRun } = useBookRun()
  const { apiKey } = useApiKey()
  const hasSpeechProvider = useBookSpeechAvailability(bookLabel)
  const navigate = useNavigate()
  const draft = useTextMapDraft("instructions")
  const entries = draft.entries
  const dirty = draft.dirty
  const [newLangKey, setNewLangKey] = useState("")
  const [showAddLang, setShowAddLang] = useState(false)

  const updateEntry = draft.update
  const removeEntry = draft.remove

  const addLanguage = () => {
    const key = newLangKey.trim().toLowerCase()
    if (!key || Object.prototype.hasOwnProperty.call(entries, key)) return
    draft.add(key)
    setNewLangKey("")
    setShowAddLang(false)
  }

  const [saving, setSaving] = useState(false)
  const handleSave = async () => {
    setSaving(true)
    try {
      await draft.save()
    } finally {
      setSaving(false)
    }
  }

  const resetFor = (key: string) => draft.canReset(key) ? (
    <SpeechChoiceReset
      description={t`Use the shipped prompt for ${key}`}
      disabled={draft.resetting}
      onReset={() => void draft.reset(key)}
    />
  ) : null

  useRegisterDirtyTabs("settings:speech-prompts", "speech", dirty ? ["speech-prompts"] : [], true)
  useFloatingSave({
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
  })

  if (draft.isLoading) {
    return <div className="p-4 text-sm text-muted-foreground">{t`Loading speech instructions...`}</div>
  }

  const defaultEntry = entries["default"] ?? ""
  const languageKeys = Object.keys(entries).filter((k) => k !== "default").sort()

  return (
    <div className="p-4 max-w-2xl space-y-6">
      <SpeechChoiceError message={draft.error} />

      {/* Default prompt */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t`Default Prompt`}
          </Label>
          {resetFor("default")}
        </div>
        <p className="text-xs text-muted-foreground">
          {t`The default TTS instruction applied to every language unless overridden below. OpenAI uses it as a voice instruction and Gemini as in-prompt accent steering; Azure and ElevenLabs ignore it.`}
        </p>
        <textarea
          value={defaultEntry}
          onChange={(e) => updateEntry("default", e.target.value)}
          rows={3}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring resize-y"
        />
      </div>

      {/* Per-language prompts */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t`Language-Specific Prompts`}
          </Label>
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            onClick={() => setShowAddLang(true)}
          >
            <Plus className="mr-1 h-3 w-3" />
            {t`Add Language`}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {t`Each prompt is applied to whichever provider its language is routed to — for example, Albanian (sq) routed to Gemini receives this as its accent steering.`}
        </p>

        {showAddLang && (
          <div className="flex items-center gap-2">
            <Input
              value={newLangKey}
              onChange={(e) => setNewLangKey(e.target.value)}
              placeholder={t`e.g. fr, es-mx`}
              className="w-40 h-7 text-xs"
              onKeyDown={(e) => e.key === "Enter" && addLanguage()}
              autoFocus
            />
            <Button size="sm" className="h-7 text-xs" onClick={addLanguage}>
              {t`Add`}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs"
              onClick={() => { setShowAddLang(false); setNewLangKey("") }}
            >
              {t`Cancel`}
            </Button>
          </div>
        )}

        <RemovedShippedEntries
          disabled={draft.resetting}
          items={draft.removedShipped.filter((key) => key !== "default").map((key) => ({ key, name: key, restore: () => void draft.reset(key) }))}
        />

        {languageKeys.length === 0 && !showAddLang && (
          <p className="text-xs text-muted-foreground italic">
            {t`No language-specific prompts configured.`}
          </p>
        )}

        {languageKeys.map((key) => (
          <div key={key} className="space-y-1 rounded-md border p-3">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-medium">{key.toUpperCase()}</Label>
              <div className="flex items-center">
                {resetFor(key)}
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 text-muted-foreground hover:text-destructive"
                  aria-label={t`Remove ${key}`}
                  onClick={() => removeEntry(key)}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            <textarea
              value={entries[key] ?? ""}
              onChange={(e) => updateEntry(key, e.target.value)}
              rows={4}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring resize-y"
            />
          </div>
        ))}
      </div>
    </div>
  )
}
