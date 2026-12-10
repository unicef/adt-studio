import { useLingui } from "@lingui/react/macro"
import { DEFAULT_TRANSLATION_EVALUATION_JUDGE_MODEL } from "@adt/types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { LLM_MODEL_GROUPS, ModelSelect } from "@/components/pipeline/components/ModelSelect"
import {
  NumberRow,
  SD_INPUT,
  SettingsGroup,
  SettingsGroups,
  SettingsRow,
  SwitchRow,
} from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useLevelHeading, useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { cn } from "@/lib/utils"
import { SD_TEXTAREA, SegmentedSettingRow, UnclippedGroup } from "./parts"
import {
  DEFAULT_TRANSLATION_EVALUATION_JUDGE_INSTRUCTIONS,
  TRANSLATION_REVIEW_SEVERITIES,
  TRANSLATION_REVIEW_STRICTNESS,
  type TranslationCheckDraft,
  type TranslationEvaluationSeverity,
  type TranslationReviewStrictness,
} from "./translationCheck"

/**
 * Languages · More check settings: what used to be the translation review's Advanced
 * settings (model, strictness, context, guidance and the check's own instruction).
 */
export function MoreCheckSettingsLevel({
  check,
  onCheckChange,
}: {
  check: TranslationCheckDraft
  onCheckChange: (change: Partial<TranslationCheckDraft>) => void
}) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const stepName = dialog?.stepName ?? ""
  useLevelHeading(t`More check settings`, t`${stepName} · Translation check`)

  return (
    <SettingsGroups>
      <UnclippedGroup title={t`The check's AI`}>
        <SettingsRow
          label={t`AI model`}
          help={t`The model that reads each translation.`}
          control={(ids) => (
            <ModelSelect
              inputId={ids.controlId}
              value={check.model}
              onChange={(model) => onCheckChange({ model })}
              placeholder={DEFAULT_TRANSLATION_EVALUATION_JUDGE_MODEL}
              groups={LLM_MODEL_GROUPS}
              prefixProvider
              className="w-60"
              inputClassName={SD_INPUT}
            />
          )}
        />
        <NumberRow
          label={t`Attempts`}
          help={t`How many times to try again when the AI answer cannot be read.`}
          value={check.retries}
          onChange={(retries) => onCheckChange({ retries })}
          min={0}
          width="w-[88px]"
        />
        <NumberRow
          label={t`Creativity`}
          help={t`0 gives the same answer every time. Up to 2.`}
          value={check.temperature}
          onChange={(temperature) => onCheckChange({ temperature })}
          min={0}
          max={2}
          step={0.1}
          width="w-[88px]"
        />
      </UnclippedGroup>

      <SettingsGroup title={t`How strict`}>
        <SegmentedSettingRow<TranslationReviewStrictness>
          label={t`Strictness`}
          help={t`How readily tone, wording, terms and style are flagged.`}
          value={check.strictness}
          options={TRANSLATION_REVIEW_STRICTNESS.map((strictness) => ({
            value: strictness,
            label: strictness === "lenient" ? t`Lenient` : strictness === "balanced" ? t`Balanced` : t`Strict`,
          }))}
          onValueChange={(strictness) => onCheckChange({ strictness })}
        />
        <SegmentedSettingRow<TranslationEvaluationSeverity>
          label={t`Flag problems from`}
          help={t`Smaller problems than this are not flagged.`}
          value={check.severityThreshold}
          options={TRANSLATION_REVIEW_SEVERITIES.map((severity) => ({
            value: severity,
            label: severity === "low" ? t`Low` : severity === "medium" ? t`Medium` : t`High`,
          }))}
          onValueChange={(severityThreshold) => onCheckChange({ severityThreshold })}
        />
        <SwitchRow
          label={t`Only suggest sure fixes`}
          help={
            check.generateSuggestions
              ? t`Suggests a better translation only when the fix is clear.`
              : t`Turn on Suggest better translations to use this.`
          }
          checked={check.onlySuggestWhenConfident}
          onCheckedChange={(onlySuggestWhenConfident) => onCheckChange({ onlySuggestWhenConfident })}
          disabled={!check.generateSuggestions}
        />
      </SettingsGroup>

      <SettingsGroup title={t`What the check reads`}>
        <SwitchRow
          label={t`Book details`}
          help={t`Title, subject and reading level of the book.`}
          checked={check.includeBookMetadata}
          onCheckedChange={(includeBookMetadata) => onCheckChange({ includeBookMetadata })}
        />
        <SwitchRow
          label={t`Original language`}
          help={t`The name of the language the book is written in.`}
          checked={check.includeSourceLanguage}
          onCheckedChange={(includeSourceLanguage) => onCheckChange({ includeSourceLanguage })}
        />
        <SwitchRow
          label={t`Translated language`}
          help={t`The name of the language being checked.`}
          checked={check.includeTargetLanguage}
          onCheckedChange={(includeTargetLanguage) => onCheckChange({ includeTargetLanguage })}
        />
        <SwitchRow
          label={t`The rest of the page`}
          help={t`Always on: the other texts on the same page.`}
          checked
          onCheckedChange={() => {}}
          disabled
        />
      </SettingsGroup>

      <SettingsGroup title={t`Guidance`}>
        <SettingsRow
          label={t`Style`}
          help={t`The tone the translations should keep.`}
          below={(ids) => (
            <Input
              id={ids.controlId}
              value={check.styleGuidance}
              onChange={(event) => onCheckChange({ styleGuidance: event.target.value })}
              placeholder={t`e.g. keep a warm children's-book tone`}
              className={SD_INPUT}
            />
          )}
        />
        <SettingsRow
          label={t`Names and terms`}
          help={t`Terms, character names or phrases to keep or prefer.`}
          below={(ids) => (
            <textarea
              id={ids.controlId}
              value={check.terminologyGuidance}
              onChange={(event) => onCheckChange({ terminologyGuidance: event.target.value })}
              rows={3}
              className={cn(SD_TEXTAREA, "min-h-20 font-mono text-[13px]")}
            />
          )}
        />
      </SettingsGroup>

      <SettingsGroup title={t`The check's instruction`}>
        <SettingsRow
          label={t`Instruction`}
          help={t`What the check is told before it reads the translations.`}
          control={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 rounded-lg text-[13px]"
              disabled={check.judgeInstructions === DEFAULT_TRANSLATION_EVALUATION_JUDGE_INSTRUCTIONS}
              onClick={() => onCheckChange({ judgeInstructions: DEFAULT_TRANSLATION_EVALUATION_JUDGE_INSTRUCTIONS })}
            >
              {t`Use the default`}
            </Button>
          }
          below={
            <textarea
              aria-label={t`Instruction`}
              value={check.judgeInstructions}
              onChange={(event) => onCheckChange({ judgeInstructions: event.target.value })}
              rows={12}
              className={cn(SD_TEXTAREA, "min-h-56 font-mono text-[13px]")}
            />
          }
        />
      </SettingsGroup>
    </SettingsGroups>
  )
}
