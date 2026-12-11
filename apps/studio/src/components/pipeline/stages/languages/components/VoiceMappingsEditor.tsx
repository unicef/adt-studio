import { useState, useEffect } from "react"
import { useNavigate } from "@tanstack/react-router"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { api, type VoiceMapEntry } from "@/api/client"
import { useBookConfig, useUpdateBookConfig } from "@/hooks/use-book-config"
import { useActiveConfig } from "@/hooks/use-debug"
import { useFloatingSave } from "@/components/pipeline/components/floating-save"
import { useSettingsRemount } from "@/hooks/use-settings-remount"
import { useRegisterDirtyTabs } from "@/hooks/use-settings-dirty-tabs"
import { useBookRun } from "@/hooks/use-book-run"
import { useApiKey, useBookSpeechAvailability } from "@/hooks/use-api-key"
import { useLingui } from "@lingui/react/macro"
import {
  LevelIntro,
  SD_INPUT,
} from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { cn } from "@/lib/utils"
import { PROVIDER_LABELS } from "../lib/provider-labels"
import { ProviderVoicePicker } from "./ProviderVoicePicker"

interface VoiceMappingsEditorProps {
  bookLabel: string
  headerTarget?: HTMLDivElement | null
}

const PROVIDER_ORDER = ["openai", "azure", "gemini", "elevenlabs"] as const

type VoiceProviderKey = (typeof PROVIDER_ORDER)[number]

interface VoiceRow {
  lang: string
  openai: VoiceCell
  azure: VoiceCell
  gemini: VoiceCell
  elevenlabs: VoiceCell
}

interface VoiceCell {
  voice: string
  label?: string
}

const primaryVoice = (entry?: VoiceMapEntry): VoiceCell =>
  typeof entry === "string"
    ? { voice: entry }
    : {
        voice: entry?.primary.voice ?? "",
        label: entry?.primary.label,
      }

export function VoiceMappingsEditor({ bookLabel }: VoiceMappingsEditorProps) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const remount = useSettingsRemount()
  const { queueRun } = useBookRun()
  const { apiKey } = useApiKey()
  const hasSpeechProvider = useBookSpeechAvailability(bookLabel)
  const navigate = useNavigate()
  const inDialog = useSettingsDialog() != null
  const { data: bookConfigData, isLoading: isBookConfigLoading } = useBookConfig(bookLabel)
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const updateConfig = useUpdateBookConfig()
  const { data, isLoading } = useQuery({
    queryKey: ["voice-mappings"],
    queryFn: () => api.getVoiceMappings(),
  })

  const [rows, setRows] = useState<VoiceRow[]>([])
  const [defaultVoice, setDefaultVoice] = useState("")
  const [dirtyMappings, setDirtyMappings] = useState(false)
  const [dirtyDefaultVoice, setDirtyDefaultVoice] = useState(false)
  const [saving, setSaving] = useState(false)
  const [newLangKey, setNewLangKey] = useState("")
  const [showAddLang, setShowAddLang] = useState(false)

  useEffect(() => {
    if (!data) return
    const openai = data.openai ?? {}
    const azure = data.azure ?? {}
    const gemini = data.gemini ?? {}
    const elevenlabs = data.elevenlabs ?? {}
    const allLangs = new Set([
      ...Object.keys(openai),
      ...Object.keys(azure),
      ...Object.keys(gemini),
      ...Object.keys(elevenlabs),
    ])
    const built: VoiceRow[] = []
    for (const lang of allLangs) {
      built.push({
        lang,
        openai: primaryVoice(openai[lang]),
        azure: primaryVoice(azure[lang]),
        gemini: primaryVoice(gemini[lang]),
        elevenlabs: primaryVoice(elevenlabs[lang]),
      })
    }
    // Sort with "default" first, then alphabetical
    built.sort((a, b) => {
      if (a.lang === "default") return -1
      if (b.lang === "default") return 1
      return a.lang.localeCompare(b.lang)
    })
    setRows(built)
  }, [data])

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

  const updateVoice = (
    index: number,
    provider: VoiceProviderKey,
    voice: string,
    label?: string,
  ) => {
    setRows((prev) => prev.map((row, i) => {
      if (i !== index) return row
      return {
        ...row,
        [provider]: {
          voice,
          ...(label && label !== voice ? { label } : {}),
        },
      }
    }))
    setDirtyMappings(true)
  }

  const removeRow = (index: number) => {
    setRows((prev) => prev.filter((_, i) => i !== index))
    setDirtyMappings(true)
  }

  const addLanguage = () => {
    const key = newLangKey.trim().toLowerCase()
    if (!key || rows.some((r) => r.lang === key)) return
    setRows((prev) => [...prev, {
      lang: key,
      openai: { voice: "" },
      azure: { voice: "" },
      gemini: { voice: "" },
      elevenlabs: { voice: "" },
    }])
    setNewLangKey("")
    setShowAddLang(false)
    setDirtyMappings(true)
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      const saves: Promise<unknown>[] = []

      if (dirtyMappings) {
        const nextMappings: Record<string, Record<string, VoiceMapEntry>> = {}
        for (const key of PROVIDER_ORDER) {
          const values: Record<string, VoiceMapEntry> = {}
          for (const row of rows) {
            const voice = row[key].voice.trim()
            if (!voice) continue
            const label =
              key === "elevenlabs" ? row[key].label?.trim() : undefined
            values[row.lang] = label
              ? { primary: { voice, label } }
              : voice
          }
          if (Object.keys(values).length > 0) {
            nextMappings[key] = values
          }
        }
        saves.push(api.updateVoiceMappings(nextMappings))
      }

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
      if (dirtyMappings) {
        queryClient.invalidateQueries({ queryKey: ["voice-mappings"] })
      }
      setDirtyMappings(false)
      setDirtyDefaultVoice(false)
    } finally {
      setSaving(false)
    }
  }

  useRegisterDirtyTabs(
    "settings:voice-mappings",
    "speech",
    dirtyMappings || dirtyDefaultVoice ? ["default-voices"] : [],
    // The dialog keeps this level mounted, so leaving it does not lose the draft.
    !inDialog,
  )
  // In the step settings dialog the footer saves in place (no re-run, no floating bar).
  useFloatingSave(
    inDialog
      ? {
          id: "settings:voice-mappings",
          dirty: dirtyMappings || dirtyDefaultVoice,
          saving: saving || updateConfig.isPending,
          onSave: handleSave,
          onSaveStay: handleSave,
          onDiscard: remount,
          bar: false,
        }
      : {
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
        },
  )

  if (isLoading) {
    return <p className="text-[13px] text-muted-foreground">{t`Loading voices…`}</p>
  }

  return (
    <div className="flex flex-col gap-6">
      {/* The dialog edits the book's fallback voice with the other Read aloud options. */}
      {!inDialog && (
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
      )}

      <LevelIntro
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 rounded-lg text-[13px]"
            onClick={() => setShowAddLang(true)}
          >
            <Plus aria-hidden className="size-3.5" />
            {t`Add a language`}
          </Button>
        }
      >
        {t`The voice each service uses for a language when a book does not pick its own. Shared by every book.`}
      </LevelIntro>

      {showAddLang && (
        <div className="flex items-center gap-2 rounded-xl border bg-background px-5 py-3">
          <Input
            value={newLangKey}
            onChange={(e) => setNewLangKey(e.target.value)}
            placeholder={t`e.g. fr, es-mx`}
            aria-label={t`Language code`}
            className={cn(SD_INPUT, "w-48")}
            onKeyDown={(e) => e.key === "Enter" && addLanguage()}
            autoFocus
          />
          <Button type="button" size="sm" className="h-9 rounded-lg" onClick={addLanguage}>
            {t`Add`}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-9 rounded-lg"
            onClick={() => { setShowAddLang(false); setNewLangKey("") }}
          >
            {t`Cancel`}
          </Button>
        </div>
      )}

      <div role="table" aria-label={t`Default voice per language`} className="flex flex-col rounded-xl border bg-background">
        <div role="row" className="flex items-center gap-3 rounded-t-[11px] bg-muted px-4 py-2 text-[12px] font-semibold text-muted-foreground">
          <span role="columnheader" className="w-24 shrink-0">{t`Language`}</span>
          {PROVIDER_ORDER.map((key) => (
            <span role="columnheader" key={key} className="min-w-0 flex-1">
              {PROVIDER_LABELS[key]}
            </span>
          ))}
          <span role="columnheader" className="w-7 shrink-0">
            <span className="sr-only">{t`Actions`}</span>
          </span>
        </div>
        {rows.map((row, i) => (
          <div role="row" key={row.lang} className="flex items-center gap-3 border-t px-4 py-2.5">
            <span role="cell" className="w-24 shrink-0 truncate text-[13px] font-medium">
              {row.lang === "default" ? t`Default` : row.lang}
            </span>
            {PROVIDER_ORDER.map((key) => (
              <span role="cell" key={key} className="min-w-0 flex-1">
                {/* The "default" row applies to every language, so its
                    Azure voices must not be filtered to one locale. */}
                <ProviderVoicePicker
                  provider={key}
                  language={row.lang === "default" ? undefined : row.lang}
                  value={row[key].voice}
                  onChange={(voice, voiceLabel) => updateVoice(i, key, voice, voiceLabel)}
                  className="h-8 rounded-lg px-2.5 text-[13px]"
                />
              </span>
            ))}
            <span role="cell" className="w-7 shrink-0">
              {row.lang !== "default" ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 text-muted-foreground hover:text-destructive"
                  aria-label={t`Remove ${row.lang}`}
                  onClick={() => removeRow(i)}
                >
                  <X className="size-3.5" />
                </Button>
              ) : null}
            </span>
          </div>
        ))}
        {rows.length === 0 && (
          <p className="border-t px-4 py-4 text-center text-[13px] text-muted-foreground">
            {t`No voices set yet.`}
          </p>
        )}
      </div>
    </div>
  )
}
