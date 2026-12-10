import { RotateCcw } from "lucide-react"
import { useLingui } from "@lingui/react/macro"
import { DEFAULT_ELEVENLABS_VOICE_SETTINGS } from "@adt/types"
import { Slider } from "@/components/ui/slider"
import { Button } from "@/components/ui/button"
import {
  SettingsGroup,
  SettingsRow,
  SwitchRow,
} from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"

interface TuningSliderProps {
  label: string
  help: string
  /** Empty string means "unset": the default applies. */
  value: string
  onChange: (value: string) => void
  min: number
  max: number
  step: number
  /** Shown when the value is unset, so the user sees what will actually apply. */
  defaultValue?: number
}

/** One slider row: name and help on the left; slider, value and Reset on the right. */
function TuningSlider({ label, help, value, onChange, min, max, step, defaultValue }: TuningSliderProps) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const numeric = value === "" ? (defaultValue ?? min) : Number(value)

  return (
    <SettingsRow
      label={label}
      help={help}
      control={(ids) => (
        <div className="flex w-72 items-center gap-2">
          <Slider
            id={ids.controlId}
            aria-labelledby={ids.labelId}
            aria-describedby={ids.helpId}
            value={[numeric]}
            min={min}
            max={max}
            step={step}
            color={dialog?.hex}
            onValueChange={([next]) => onChange(String(next))}
            className="min-w-0 flex-1"
          />
          <span className="w-12 shrink-0 text-right font-mono text-[12px] text-muted-foreground">
            {numeric.toFixed(2)}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0 text-muted-foreground"
            disabled={value === ""}
            aria-label={t`Reset ${label} to the default`}
            title={value === "" ? t`Default` : t`Reset to the default`}
            onClick={() => onChange("")}
          >
            <RotateCcw aria-hidden className="size-3.5" />
          </Button>
        </div>
      )}
    />
  )
}

interface ElevenLabsVoiceTuningProps {
  stability: string
  setStability: (v: string) => void
  similarityBoost: string
  setSimilarityBoost: (v: string) => void
  style: string
  setStyle: (v: string) => void
  useSpeakerBoost: string
  setUseSpeakerBoost: (v: string) => void
  speed: string
  setSpeed: (v: string) => void
}

/**
 * ElevenLabs `voice_settings` controls, as a group of settings rows.
 *
 * These exist because ElevenLabs applies the *voice's own stored settings* when the
 * request omits `voice_settings`, which for community and cloned voices can mean the model
 * invents filler sounds ("ehm") that aren't in the text. We always send a resolved block
 * using the narration defaults shown here; these controls let a book deliberately trade
 * that stability for expressiveness. Values are strings (empty = unset, default applies).
 */
export function ElevenLabsVoiceTuning({
  stability,
  setStability,
  similarityBoost,
  setSimilarityBoost,
  style,
  setStyle,
  useSpeakerBoost,
  setUseSpeakerBoost,
  speed,
  setSpeed,
}: ElevenLabsVoiceTuningProps) {
  const { t } = useLingui()
  const speakerBoostEnabled =
    useSpeakerBoost === "" ? DEFAULT_ELEVENLABS_VOICE_SETTINGS.use_speaker_boost : useSpeakerBoost === "true"

  return (
    <SettingsGroup
      title={t`ElevenLabs voice tuning`}
      note={t`Lower steadiness or more style can add sounds like "ehm".`}
    >
      <TuningSlider
        label={t`Steadiness`}
        help={t`Higher keeps the tone the same across sentences.`}
        value={stability}
        onChange={setStability}
        min={0}
        max={1}
        step={0.05}
        defaultValue={DEFAULT_ELEVENLABS_VOICE_SETTINGS.stability}
      />
      <TuningSlider
        label={t`Closeness to the voice`}
        help={t`How closely to match the original recording. Lower it if you hear noise.`}
        value={similarityBoost}
        onChange={setSimilarityBoost}
        min={0}
        max={1}
        step={0.05}
        defaultValue={DEFAULT_ELEVENLABS_VOICE_SETTINGS.similarity_boost}
      />
      <TuningSlider
        label={t`Style`}
        help={t`Makes the speaker's style stronger. ElevenLabs suggests 0.`}
        value={style}
        onChange={setStyle}
        min={0}
        max={1}
        step={0.05}
        defaultValue={DEFAULT_ELEVENLABS_VOICE_SETTINGS.style}
      />
      <TuningSlider
        label={t`Speed`}
        help={t`Leave it on the default to keep ElevenLabs' own pace.`}
        value={speed}
        onChange={setSpeed}
        min={0.7}
        max={1.2}
        step={0.05}
        defaultValue={1}
      />
      <SwitchRow
        label={t`Speaker boost`}
        help={t`Sounds more like the original speaker, but takes a little longer.`}
        checked={speakerBoostEnabled}
        onCheckedChange={(value) => setUseSpeakerBoost(String(value))}
      />
    </SettingsGroup>
  )
}
