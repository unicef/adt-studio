import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { useQuery } from "@tanstack/react-query"
import { Plus, X } from "lucide-react"
import type { SpeechProvider } from "@adt/types"
import { api } from "@/api/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ActionMenu } from "@/components/ui/action-menu"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  ELEVENLABS_TTS_MODELS,
  AZURE_TTS_MODELS,
  GEMINI_TTS_MODELS,
  ModelSelect,
  OPENAI_TTS_MODELS,
} from "@/components/pipeline/components/ModelSelect"
import {
  LevelIntro,
  OpenRow,
  SD_INPUT,
  SettingsRow,
  SettingsGroups,
  StatusPill,
} from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useLevelHeading, useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { cn } from "@/lib/utils"
import { displayLang } from "../lib/display-lang"
import { PROVIDER_LABELS } from "../lib/provider-labels"
import { ProviderVoicePicker } from "../components/ProviderVoicePicker"
import { UnclippedGroup, Warning } from "./parts"
import { SPEECH_PROVIDERS, type SpeechDraft } from "./speechDraft"
import type { SpeechRouting } from "./useSpeechRouting"

const MODEL_GROUPS_BY_PROVIDER: Record<string, typeof OPENAI_TTS_MODELS> = {
  openai: OPENAI_TTS_MODELS,
  azure: AZURE_TTS_MODELS,
  gemini: GEMINI_TTS_MODELS,
  elevenlabs: ELEVENLABS_TTS_MODELS,
}

/** Shared column widths (Figma "Read aloud · Voices per language"). */
const COL = {
  language: "w-[140px] shrink-0",
  service: "w-[150px] shrink-0",
  model: "w-[190px] shrink-0",
  voice: "min-w-0 flex-1",
  action: "w-7 shrink-0",
} as const

const CELL_INPUT = "h-8 rounded-lg text-[13px] md:text-[13px]"

/**
 * Read aloud · Voices per language: the service, model and voice of each book language,
 * a second voice where one is added, and the shared voices for every other language.
 */
export function VoicesLevel({
  draft,
  onDefaultVoiceChange,
  routing,
  baseLanguage,
}: {
  draft: SpeechDraft
  onDefaultVoiceChange: (voice: string) => void
  routing: SpeechRouting
  baseLanguage: string
}) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const languages = routing.allLanguages
  const languagesText = t`${plural(languages.length, { one: "# language", other: "# languages" })}`
  const stepName = dialog?.stepName ?? ""
  useLevelHeading(t`Voices per language`, t`${stepName} · ${languagesText}`)

  const { data: voiceMappings } = useQuery({
    queryKey: ["voice-mappings"],
    queryFn: () => api.getVoiceMappings(),
  })
  const sharedCount = voiceMappings
    ? new Set(Object.values(voiceMappings).flatMap((map) => Object.keys(map ?? {}))).size
    : null

  const withoutSecondVoice = languages.filter((lang) => !draft.secondaryVoices[lang])

  return (
    <SettingsGroups>
      <LevelIntro
        action={
          <ActionMenu
            trigger={
              <>
                <Plus aria-hidden className="size-3.5" />
                {t`Add a second voice`}
              </>
            }
            triggerDisabled={withoutSecondVoice.length === 0}
            triggerClassName="inline-flex h-8 items-center gap-1.5 rounded-lg border bg-background px-3 text-[13px] font-medium transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            menuClassName="text-[13px]"
            items={withoutSecondVoice.map((lang) => ({
              label: displayLang(lang),
              onClick: () => routing.addSecondaryVoice(lang, routing.providerFor(lang)),
            }))}
          />
        }
      >
        {t`Each language can use its own service and voice.`}
      </LevelIntro>

      <div
        role="table"
        aria-label={t`Voices per language`}
        className="flex flex-col rounded-xl border bg-background"
      >
        <div role="row" className="flex items-center gap-4 rounded-t-[11px] bg-muted px-4 py-2 text-[12px] font-semibold text-muted-foreground">
          <span role="columnheader" className={COL.language}>{t`Language`}</span>
          <span role="columnheader" className={COL.service}>{t`Service`}</span>
          <span role="columnheader" className={COL.model}>{t`Model`}</span>
          <span role="columnheader" className={COL.voice}>{t`Voice`}</span>
          <span role="columnheader" className={COL.action}>
            <span className="sr-only">{t`Actions`}</span>
          </span>
        </div>

        {languages.map((lang) => {
          const provider = routing.providerFor(lang)
          const second = draft.secondaryVoices[lang]
          const isBase = lang === baseLanguage
          const accent = routing.resolveInstruction(lang)
          return (
            <div key={lang} role="rowgroup" className="flex flex-col border-t">
              <div role="row" className="flex items-center gap-4 px-4 py-2.5">
                <span role="cell" className={cn(COL.language, "flex min-w-0 flex-col")}>
                  <span className="truncate text-[13px] font-medium text-foreground">{displayLang(lang)}</span>
                  <span className="truncate text-[12px] text-muted-foreground">
                    {isBase ? t`${lang} · book language` : lang}
                  </span>
                </span>
                <span role="cell" className={COL.service}>
                  <ServiceSelect
                    value={provider}
                    defaultProvider={draft.defaultProvider}
                    disabledFor={(option) => routing.providerOptionDisabled(option, provider)}
                    onChange={(next) => routing.routeLanguageTo(lang, next)}
                    label={t`Service for ${displayLang(lang)}`}
                  />
                </span>
                <span role="cell" className={COL.model}>
                  <ModelSelect
                    value={routing.getProviderModel(provider)}
                    onChange={(value) => routing.setProviderModel(provider, value)}
                    placeholder={t`Default model`}
                    groups={MODEL_GROUPS_BY_PROVIDER[provider] ?? OPENAI_TTS_MODELS}
                    prefixProvider={false}
                    className="w-full"
                    inputClassName={CELL_INPUT}
                  />
                </span>
                <span role="cell" className={COL.voice}>
                  {/* Overrides this book only. Clearing it falls back to the shared voices. */}
                  <ProviderVoicePicker
                    provider={provider}
                    language={lang}
                    value={routing.resolveVoice(lang, provider)}
                    onChange={(voice, label) => routing.updatePrimaryVoice(lang, provider, voice, label)}
                    className="h-8 rounded-lg px-2.5 text-[13px]"
                  />
                </span>
                <span role="cell" className={COL.action} />
              </div>

              {second && (
                <div role="row" className="flex items-center gap-4 px-4 pb-2.5">
                  <span role="cell" className={cn(COL.language, "pl-3 text-[13px] text-muted-foreground")}>
                    {t`Second voice`}
                  </span>
                  <span role="cell" className={COL.service}>
                    <ServiceSelect
                      value={second.provider}
                      disabledFor={(option) => routing.providerOptionDisabled(option, second.provider)}
                      onChange={(next) =>
                        routing.updateSecondaryVoice(lang, {
                          provider: next as SpeechProvider,
                          model: undefined,
                          voice: "",
                          label: undefined,
                        })
                      }
                      label={t`Second voice service for ${displayLang(lang)}`}
                    />
                  </span>
                  <span role="cell" className={COL.model}>
                    <ModelSelect
                      value={second.model ?? ""}
                      onChange={(model) => routing.updateSecondaryVoice(lang, { model: model || undefined })}
                      placeholder={t`Default model`}
                      groups={MODEL_GROUPS_BY_PROVIDER[second.provider] ?? OPENAI_TTS_MODELS}
                      prefixProvider={false}
                      className="w-full"
                      inputClassName={CELL_INPUT}
                    />
                  </span>
                  <span role="cell" className={COL.voice}>
                    <ProviderVoicePicker
                      provider={second.provider}
                      language={lang}
                      value={second.voice}
                      onChange={(voice, label) =>
                        routing.updateSecondaryVoice(lang, {
                          voice,
                          label: label && label !== voice ? label : undefined,
                        })
                      }
                      className={cn("h-8 rounded-lg px-2.5 text-[13px]", !second.voice.trim() && "border-amber-500")}
                    />
                  </span>
                  <span role="cell" className={COL.action}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-7 text-muted-foreground hover:text-destructive"
                      aria-label={t`Remove the second voice for ${displayLang(lang)}`}
                      onClick={() => routing.removeSecondaryVoice(lang)}
                    >
                      <X className="size-3.5" />
                    </Button>
                  </span>
                </div>
              )}

              {(second || routing.usesEnglishDefaultVoice(lang, provider)) && (
                <div className="flex flex-col gap-1 px-4 pb-2.5 pl-[172px]">
                  {second && !second.voice.trim() && <Warning>{t`Pick the second voice before saving.`}</Warning>}
                  {second && (
                    <Warning>{t`A second voice reads every line again, so it doubles the cost for this language.`}</Warning>
                  )}
                  {routing.usesEnglishDefaultVoice(lang, provider) && (
                    <Warning>
                      {t`No ${PROVIDER_LABELS[provider] ?? provider} voice is set for this language, so it uses the English default and reads with an English accent. Pick a voice above.`}
                    </Warning>
                  )}
                </div>
              )}

              {/* Read-only, as develop: the text itself is changed under Speaking style. */}
              {accent && (
                <div className="flex flex-col gap-1 px-4 pb-3 pl-[172px]">
                  <span className="text-[12px] text-muted-foreground">{t`Accent Prompt`}</span>
                  <p className="line-clamp-3 text-[12px] leading-relaxed whitespace-pre-wrap text-muted-foreground" title={accent}>
                    {accent}
                  </p>
                </div>
              )}
            </div>
          )
        })}

        {languages.length === 0 && (
          <p className="border-t px-4 py-4 text-center text-[13px] text-muted-foreground">
            {t`No languages yet. Add languages in the Languages settings.`}
          </p>
        )}
      </div>

      <UnclippedGroup title={t`Every other language`}>
        <SettingsRow
          label={t`Fallback voice`}
          help={t`Used when no voice is set for a language.`}
          control={(ids) => (
            <Input
              id={ids.controlId}
              value={draft.defaultVoice}
              onChange={(event) => onDefaultVoiceChange(event.target.value)}
              placeholder={t`e.g. alloy`}
              className={cn(SD_INPUT, "w-60")}
            />
          )}
        />
        <OpenRow
          label={t`Default voice per language`}
          help={t`Voices used when a language is not in the table above. Shared by every book.`}
          pill={
            sharedCount != null ? (
              <StatusPill kind="default">
                {t`${plural(sharedCount, { one: "# language", other: "# languages" })}`}
              </StatusPill>
            ) : undefined
          }
          tab="default-voices"
        />
      </UnclippedGroup>
    </SettingsGroups>
  )
}

/** The voice service picker in a table cell. */
function ServiceSelect({
  value,
  defaultProvider,
  disabledFor,
  onChange,
  label,
}: {
  value: string
  /** Marks the book's default service in the list. */
  defaultProvider?: string
  disabledFor: (option: string) => boolean
  onChange: (value: string) => void
  label: string
}) {
  const { t } = useLingui()
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className={cn(CELL_INPUT, "w-full px-2.5 text-left")}>
        <SelectValue>{PROVIDER_LABELS[value] ?? value}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {SPEECH_PROVIDERS.map((option) => (
          <SelectItem key={option} value={option} disabled={disabledFor(option)}>
            {PROVIDER_LABELS[option]}
            {option === defaultProvider ? ` (${t`default`})` : ""}
            {disabledFor(option) ? ` · ${t`no API key`}` : ""}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
