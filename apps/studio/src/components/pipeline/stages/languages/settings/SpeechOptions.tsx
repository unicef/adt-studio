import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { useQuery } from "@tanstack/react-query"
import { api } from "@/api/client"
import { Input } from "@/components/ui/input"
import {
  OpenRow,
  SD_INPUT,
  SelectRow,
  SettingsGroup,
  SettingsGroups,
  SettingsRow,
  StatusPill,
  SwitchRow,
} from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { cn } from "@/lib/utils"
import { PROVIDER_LABELS } from "../lib/provider-labels"
import { SPEECH_PROVIDERS, type SpeechDraft } from "./speechDraft"

/** The kinds of text that can be left out of read aloud (`speech.excluded_categories`). */
const READ_ALOUD_CATEGORIES = ["text", "captions", "answers", "glossary", "easy-read"] as const

/** True when any Gemini or ElevenLabs option is set for this book. */
export function hasServiceSettings(draft: SpeechDraft): boolean {
  return (
    draft.geminiTemperature !== "" ||
    draft.geminiSeed !== "" ||
    draft.batchByPage ||
    draft.elevenLabsUseContext ||
    draft.elevenLabsApplyTextNormalization !== "" ||
    draft.elevenLabsStability !== "" ||
    draft.elevenLabsSimilarityBoost !== "" ||
    draft.elevenLabsStyle !== "" ||
    draft.elevenLabsUseSpeakerBoost !== "" ||
    draft.elevenLabsSpeed !== ""
  )
}

/**
 * Read aloud options level (Figma "Read aloud options"): Voices · What is read aloud ·
 * Audio · AI instructions.
 */
export function SpeechOptions({
  draft,
  update,
  languageCount,
}: {
  draft: SpeechDraft
  update: (change: (draft: SpeechDraft) => Partial<SpeechDraft>) => void
  /** The book language plus the languages it is translated into. */
  languageCount: number
}) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const { data: speechInstructions } = useQuery({
    queryKey: ["speech-instructions"],
    queryFn: () => api.getSpeechInstructions(),
  })
  const styleCount = speechInstructions
    ? Object.keys(speechInstructions).filter((key) => key !== "default").length
    : null

  const categories: Record<(typeof READ_ALOUD_CATEGORIES)[number], { label: string; help: string }> = {
    text: { label: t`Text`, help: t`The text of each page.` },
    captions: { label: t`Picture descriptions`, help: t`The description of each meaningful picture.` },
    answers: { label: t`Activity answers`, help: t`The answers of each activity.` },
    glossary: { label: t`Glossary`, help: t`Each word and its definition.` },
    "easy-read": { label: t`Easy Read`, help: t`The Easy Read version of each text.` },
  }

  const setReadAloud = (category: string, readAloud: boolean) =>
    update((current) => {
      const next = new Set(current.excludedCategories)
      if (readAloud) next.delete(category)
      else next.add(category)
      return { excludedCategories: next }
    })

  return (
    <SettingsGroups>
      <SettingsGroup title={t`Voices`}>
        {!dialog?.hasChoices && (
          <SelectRow
            label={t`Voice service`}
            help={t`Used for every language that does not pick its own.`}
            value={draft.defaultProvider}
            options={SPEECH_PROVIDERS.map((provider) => ({ value: provider, label: PROVIDER_LABELS[provider] }))}
            onValueChange={(defaultProvider) => update(() => ({ defaultProvider }))}
          />
        )}
        <OpenRow
          label={t`Voices per language`}
          help={t`Service, model and voice for each language.`}
          pill={
            <StatusPill kind="default">
              {t`${plural(languageCount, { one: "# language", other: "# languages" })}`}
            </StatusPill>
          }
          tab="voices"
        />
        {!dialog?.hasChoices && (
          <SwitchRow
            label={t`Highlight each word`}
            help={t`Highlights each word as it is read.`}
            checked={draft.wordHighlighting}
            onCheckedChange={(wordHighlighting) => update(() => ({ wordHighlighting }))}
          />
        )}
      </SettingsGroup>

      <SettingsGroup title={t`What is read aloud`}>
        {READ_ALOUD_CATEGORIES.map((category) => (
          <SwitchRow
            key={category}
            label={categories[category].label}
            help={categories[category].help}
            checked={!draft.excludedCategories.has(category)}
            onCheckedChange={(readAloud) => setReadAloud(category, readAloud)}
          />
        ))}
      </SettingsGroup>

      <SettingsGroup title={t`Audio`}>
        <SettingsRow
          label={t`Format`}
          help={t`File type for the audio.`}
          control={(ids) => (
            <Input
              id={ids.controlId}
              value={draft.format}
              onChange={(event) => update(() => ({ format: event.target.value }))}
              placeholder="mp3"
              className={cn(SD_INPUT, "w-60")}
            />
          )}
        />
        <SettingsRow
          label={t`Quality`}
          help={t`Bit rate and sample rate.`}
          control={(ids) => (
            <div role="group" aria-labelledby={ids.labelId} className="flex w-60 items-center gap-2">
              <Input
                value={draft.bitRate}
                onChange={(event) => update(() => ({ bitRate: event.target.value }))}
                placeholder="64k"
                aria-label={t`Bit rate`}
                className={cn(SD_INPUT, "min-w-0 flex-1")}
              />
              <Input
                value={draft.sampleRate}
                onChange={(event) => update(() => ({ sampleRate: event.target.value }))}
                placeholder="24000"
                inputMode="numeric"
                aria-label={t`Sample rate`}
                className={cn(SD_INPUT, "min-w-0 flex-1")}
              />
              <span className="text-[14px] text-muted-foreground">{t`Hz`}</span>
            </div>
          )}
        />
        <OpenRow
          label={t`Service settings`}
          help={t`Gemini and ElevenLabs options, like voice tuning.`}
          pill={<StatusPill kind={hasServiceSettings(draft) ? "edited" : "default"} />}
          tab="service-settings"
        />
      </SettingsGroup>

      <SettingsGroup title={t`AI instructions`} note={t`What the AI is told at each part`}>
        <OpenRow
          label={t`Speaking style`}
          help={t`How the voice should sound, with extra notes per language.`}
          pill={
            styleCount != null ? (
              <StatusPill kind="default">
                {t`${plural(styleCount, { one: "# language", other: "# languages" })}`}
              </StatusPill>
            ) : undefined
          }
          tab="speech-prompts"
        />
      </SettingsGroup>
    </SettingsGroups>
  )
}
