import { useState, useEffect } from "react"
import { useNavigate } from "@tanstack/react-router"
import { Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useBookConfig, useUpdateBookConfig } from "@/hooks/use-book-config"
import { useActiveConfig } from "@/hooks/use-debug"
import { useFloatingSave } from "@/components/pipeline/components/floating-save"
import { useSettingsRemount } from "@/hooks/use-settings-remount"
import { useRegisterDirtyTabs } from "@/hooks/use-settings-dirty-tabs"
import { useBookRun } from "@/hooks/use-book-run"
import { useApiKey, useBookSpeechAvailability } from "@/hooks/use-api-key"
import { useLingui } from "@lingui/react/macro"
import { ProviderVoicePicker } from "./ProviderVoicePicker"
import { useVoiceMapDraft } from "./speech-choices"
import { RemovedShippedEntries, SpeechChoiceError, SpeechChoiceReset } from "./SpeechChoiceControls"

interface VoiceMappingsEditorProps {
  bookLabel: string
  headerTarget?: HTMLDivElement | null
}

const PROVIDER_ORDER = ["openai", "azure", "gemini", "elevenlabs"] as const

export function VoiceMappingsEditor({ bookLabel }: VoiceMappingsEditorProps) {
  const { t } = useLingui()
  const remount = useSettingsRemount()
  const { queueRun } = useBookRun()
  const { apiKey } = useApiKey()
  const hasSpeechProvider = useBookSpeechAvailability(bookLabel)
  const navigate = useNavigate()
  const { data: bookConfigData, isLoading: isBookConfigLoading } = useBookConfig(bookLabel)
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const updateConfig = useUpdateBookConfig()
  const draft = useVoiceMapDraft(PROVIDER_ORDER)
  const dirtyMappings = draft.dirty
  // The catalog's existing product-name messages.
  const providerName = (provider: string) =>
    provider === "openai" ? t`OpenAI` : provider === "azure" ? t`Azure` : provider === "gemini" ? t`Gemini` : provider === "elevenlabs" ? t`ElevenLabs` : provider

  const [defaultVoice, setDefaultVoice] = useState("")
  const [dirtyDefaultVoice, setDirtyDefaultVoice] = useState(false)
  const [saving, setSaving] = useState(false)
  const [newLangKey, setNewLangKey] = useState("")
  const [showAddLang, setShowAddLang] = useState(false)

  useEffect(() => {
    if (dirtyDefaultVoice || !activeConfigData) return
    const merged = activeConfigData.merged as Record<string, unknown>
    const speech = merged.speech
    if (!speech || typeof speech !== "object") {
      setDefaultVoice("")
      return
    }
    const voice = (speech as Record<string, unknown>).voice
    setDefaultVoice(typeof voice === "string" ? voice : "")
  }, [activeConfigData, dirtyDefaultVoice])

  const addLanguage = () => {
    const key = newLangKey.trim().toLowerCase()
    if (!key || draft.languages.includes(key)) return
    draft.addLanguage(key)
    setNewLangKey("")
    setShowAddLang(false)
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      const saves: Promise<unknown>[] = []

      if (dirtyMappings) saves.push(draft.save())

      if (dirtyDefaultVoice) {
        const existingConfig = (bookConfigData?.config ?? {}) as Record<string, unknown>
        const existingSpeech = existingConfig.speech
        const speechObject = (existingSpeech && typeof existingSpeech === "object")
          ? (existingSpeech as Record<string, unknown>)
          : {}
        const nextSpeech = {
          ...speechObject,
          voice: defaultVoice.trim() || undefined,
        }
        const cleanSpeech = Object.fromEntries(
          Object.entries(nextSpeech).filter(([, value]) => value !== undefined)
        )
        const nextConfig: Record<string, unknown> = { ...existingConfig }
        if (Object.keys(cleanSpeech).length > 0) nextConfig.speech = cleanSpeech
        else delete nextConfig.speech

        saves.push(updateConfig.mutateAsync({ label: bookLabel, config: nextConfig }))
      }

      if (saves.length > 0) await Promise.all(saves)
      setDirtyDefaultVoice(false)
    } finally {
      setSaving(false)
    }
  }

  useRegisterDirtyTabs(
    "settings:voice-mappings",
    "speech",
    dirtyMappings || dirtyDefaultVoice ? ["voices"] : [],
    true,
  )
  useFloatingSave({
    id: "settings:voice-mappings",
    dirty: dirtyMappings || dirtyDefaultVoice,
    saving: saving || updateConfig.isPending,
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
    rerunDisabledReason: !hasSpeechProvider
      ? t`Add an API key to re-run`
      : dirtyDefaultVoice && isBookConfigLoading
        ? t`Loading book config…`
        : undefined,
  })

  if (draft.isLoading) {
    return <div className="p-4 text-sm text-muted-foreground">{t`Loading voice mappings...`}</div>
  }

  return (
    <div className="p-4 space-y-4">
      <SpeechChoiceError message={draft.error} />
      <div className="space-y-1.5">
        <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t`Default Voice`}
        </Label>
        <Input
          value={defaultVoice}
          onChange={(e) => {
            setDefaultVoice(e.target.value)
            setDirtyDefaultVoice(true)
          }}
          placeholder={t`e.g. alloy`}
          className="w-72 h-8 text-xs"
        />
        <p className="text-xs text-muted-foreground">
          {t`Default voice used when not specified for a language.`}
        </p>
      </div>

      <div className="flex items-center justify-between">
        <div>
          <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t`Voice Mappings`}
          </Label>
          <p className="text-xs text-muted-foreground mt-0.5">
            {t`Map language codes to voice names for each TTS provider.`}
          </p>
        </div>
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

      {/* Table. Scrolls horizontally rather than compressing: with six columns
          a narrow settings pane would otherwise squeeze the voice cells until
          names like `en-US-JennyNeural` are unreadable. */}
      <div className="rounded-md border overflow-x-auto">
        <table className="w-full min-w-[860px] text-xs">
          <thead>
            <tr className="bg-muted/50 border-b">
              <th className="text-left font-medium px-3 py-2 w-28">{t`Language`}</th>
              {PROVIDER_ORDER.map((key) => (
                <th key={key} className="text-left font-medium px-3 py-2">
                  {key === "openai"
                    ? t`OpenAI Voice`
                    : key === "azure"
                      ? t`Azure Voice`
                      : key === "gemini"
                        ? t`Gemini Voice`
                        : t`ElevenLabs Voice`}
                </th>
              ))}
              <th className="w-10 px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {draft.languages.map((lang) => (
              <tr key={lang} className="border-b last:border-b-0 hover:bg-muted/30">
                <td className="px-3 py-2 align-top font-medium text-muted-foreground">
                  {lang}
                </td>
                {PROVIDER_ORDER.map((key) => (
                  <td key={key} className="px-3 py-2 align-top">
                    <div className="flex items-start gap-1">
                      {/* The "default" row applies to every language, so its
                          Azure voices must not be filtered to one locale. */}
                      <ProviderVoicePicker
                        provider={key}
                        language={lang === "default" ? undefined : lang}
                        value={draft.cell(key, lang).voice}
                        onChange={(voice, voiceLabel) =>
                          draft.update(key, lang, voice, voiceLabel)
                        }
                      />
                      {draft.canReset(key, lang) ? (
                        <SpeechChoiceReset
                          description={t`Use the shipped ${providerName(key)} voice for ${lang}`}
                          disabled={draft.resetting}
                          onReset={() => void draft.reset(key, lang)}
                        />
                      ) : null}
                    </div>
                  </td>
                ))}
                <td className="px-2 py-1.5 align-top">
                  {lang !== "default" ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 text-muted-foreground hover:text-destructive"
                      aria-label={t`Remove ${lang}`}
                      onClick={() => draft.removeLanguage(lang)}
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
            {draft.languages.length === 0 && (
              <tr>
                <td colSpan={1 + PROVIDER_ORDER.length + 1} className="px-3 py-4 text-center text-muted-foreground italic">
                  {t`No voice mappings configured.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <RemovedShippedEntries
        disabled={draft.resetting}
        items={draft.removedShipped.map(({ provider, language }) => ({
          key: `${provider}:${language}`,
          name: t`${language} (${providerName(provider)})`,
          restore: () => void draft.reset(provider, language),
        }))}
      />
    </div>
  )
}
