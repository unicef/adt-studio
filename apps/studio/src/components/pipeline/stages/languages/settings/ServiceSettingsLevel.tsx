import { useLingui } from "@lingui/react/macro"
import { Input } from "@/components/ui/input"
import {
  LevelIntro,
  SD_INPUT,
  SelectRow,
  SettingsGroup,
  SettingsGroups,
  SettingsRow,
  SwitchRow,
} from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useLevelHeading, useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { cn } from "@/lib/utils"
import { ElevenLabsVoiceTuning } from "../components/ElevenLabsVoiceTuning"
import { Warning } from "./parts"
import type { SpeechDraft } from "./speechDraft"
import type { SpeechRouting } from "./useSpeechRouting"

/** Radix Select items can't hold "", so the unset normalization is stored under this key. */
const NORMALIZATION_DEFAULT = "default"

/**
 * Read aloud · Service settings: the book-wide options of the Gemini and ElevenLabs voice
 * services. They apply to every language routed to that service.
 */
export function ServiceSettingsLevel({
  draft,
  update,
  routing,
}: {
  draft: SpeechDraft
  update: (change: (draft: SpeechDraft) => Partial<SpeechDraft>) => void
  routing: SpeechRouting
}) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const stepName = dialog?.stepName ?? ""
  useLevelHeading(t`Service settings`, t`${stepName} · Gemini and ElevenLabs`)

  const usesGemini = routing.providersInUse.has("gemini")
  const usesElevenLabs = routing.providersInUse.has("elevenlabs")
  const notUsed = t`No language uses this service now.`

  return (
    <SettingsGroups>
      <LevelIntro>
        {t`These apply to every language that uses the service. Changing them makes new audio on the next run.`}
      </LevelIntro>

      <SettingsGroup title={t`Gemini`} note={usesGemini ? undefined : notUsed}>
        <SettingsRow
          label={t`Creativity`}
          help={t`Each sentence is a new request, so the tone can drift. Lower (e.g. 0.4) keeps it steady. Empty uses Gemini's default.`}
          control={(ids) => (
            <Input
              id={ids.controlId}
              value={draft.geminiTemperature}
              onChange={(event) => update(() => ({ geminiTemperature: event.target.value }))}
              placeholder="0.4"
              inputMode="decimal"
              aria-describedby={ids.helpId}
              className={cn(SD_INPUT, "w-[88px]")}
            />
          )}
        />
        <SettingsRow
          label={t`Seed`}
          help={t`A fixed number makes each run sound the same. Empty turns it off.`}
          control={(ids) => (
            <Input
              id={ids.controlId}
              value={draft.geminiSeed}
              onChange={(event) => update(() => ({ geminiSeed: event.target.value }))}
              placeholder="42"
              inputMode="numeric"
              aria-describedby={ids.helpId}
              className={cn(SD_INPUT, "w-[88px]")}
            />
          )}
        />
        <SwitchRow
          label={t`Read a whole page at once (experimental)`}
          help={t`One request per page so the tone flows, then split back into sentences. Needs an OpenAI key. Chinese and Thai stay per sentence.`}
          checked={draft.batchByPage}
          onCheckedChange={(batchByPage) => update(() => ({ batchByPage }))}
        />
      </SettingsGroup>

      <SettingsGroup title={t`ElevenLabs`} note={usesElevenLabs ? undefined : notUsed}>
        {routing.formatUnsupportedByElevenLabs && (
          <div className="px-5 py-3">
            <Warning>
              {t`ElevenLabs cannot make "${routing.normalizedFormat}" files, so every ElevenLabs entry will fail. Set the format to mp3, opus, wav or pcm.`}
            </Warning>
          </div>
        )}
        <SwitchRow
          label={t`Use the text around each sentence`}
          help={t`Sends the next and previous sentence so the intonation carries across.`}
          checked={draft.elevenLabsUseContext}
          onCheckedChange={(elevenLabsUseContext) => update(() => ({ elevenLabsUseContext }))}
        />
        <SelectRow
          label={t`Spell out numbers and short forms`}
          help={t`On reads "N.º" as "Número". Off reads the text as written, safer for codes.`}
          value={draft.elevenLabsApplyTextNormalization || NORMALIZATION_DEFAULT}
          options={[
            { value: NORMALIZATION_DEFAULT, label: t`Default` },
            { value: "auto", label: t`Auto` },
            { value: "on", label: t`On` },
            { value: "off", label: t`Off` },
          ]}
          onValueChange={(value) =>
            update(() => ({ elevenLabsApplyTextNormalization: value === NORMALIZATION_DEFAULT ? "" : value }))
          }
        />
        {routing.normalizationNeedsEnterprise && (
          <div className="px-5 py-3">
            <Warning>
              {t`Turning this on with ${draft.providerModels.elevenlabs} needs an ElevenLabs Enterprise plan. Use Off, or switch to eleven_multilingual_v2.`}
            </Warning>
          </div>
        )}
      </SettingsGroup>

      <ElevenLabsVoiceTuning
        stability={draft.elevenLabsStability}
        setStability={(elevenLabsStability) => update(() => ({ elevenLabsStability }))}
        similarityBoost={draft.elevenLabsSimilarityBoost}
        setSimilarityBoost={(elevenLabsSimilarityBoost) => update(() => ({ elevenLabsSimilarityBoost }))}
        style={draft.elevenLabsStyle}
        setStyle={(elevenLabsStyle) => update(() => ({ elevenLabsStyle }))}
        useSpeakerBoost={draft.elevenLabsUseSpeakerBoost}
        setUseSpeakerBoost={(elevenLabsUseSpeakerBoost) => update(() => ({ elevenLabsUseSpeakerBoost }))}
        speed={draft.elevenLabsSpeed}
        setSpeed={(elevenLabsSpeed) => update(() => ({ elevenLabsSpeed }))}
      />
    </SettingsGroups>
  )
}
