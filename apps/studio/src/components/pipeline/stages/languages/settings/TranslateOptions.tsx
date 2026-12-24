import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { useQuery } from "@tanstack/react-query"
import { Lock } from "lucide-react"
import { api } from "@/api/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { LanguagePicker } from "@/components/LanguagePicker"
import { IMAGE_MODEL_GROUPS, ModelSelect } from "@/components/pipeline/components/ModelSelect"
import type { PromptDraft } from "@/components/pipeline/components/PromptViewer"
import {
  OpenRow,
  SD_INPUT,
  SettingsGroups,
  SettingsRow,
  StatusPill,
  SwitchRow,
} from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { InstructionPill } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/InstructionView"
import { cn } from "@/lib/utils"
import { displayLang } from "../lib/display-lang"
import { SD_TEXTAREA, SegmentedSettingRow, UnclippedGroup, Warning } from "./parts"
import {
  TRANSLATION_REVIEW_STYLES,
  VISIBLE_TRANSLATION_REVIEW_ISSUE_TYPES,
  type TranslationCheckDraft,
  type TranslationReviewStyle,
} from "./translationCheck"

export interface TranslateOptionsProps {
  bookLabel: string
  baseLanguage: string
  outputLanguages: Set<string>
  onToggleLanguage: (code: string) => void
  check: TranslationCheckDraft
  onCheckChange: (change: Partial<TranslationCheckDraft>) => void
  reviewStyle: TranslationReviewStyle
  onReviewStyleChange: (style: Exclude<TranslationReviewStyle, "custom">) => void
  pictures: {
    enabled: boolean
    onEnabledChange: (value: boolean) => void
    model: string
    onModelChange: (value: string) => void
    defaultModel: string
    selectedCount: number
    /** Chosen pictures that are no longer in the storyboard. */
    staleCount: number
    onRemoveStale: () => void
    onChoose: () => void
  }
  translationModel: string
  translationDraft: PromptDraft | null
  pictureTranslationModel: string
  pictureTranslationDraft: PromptDraft | null
}

/**
 * Languages options level (Figma "Languages options"): Languages · Translation check ·
 * Pictures · Read aloud · AI instructions.
 */
export function TranslateOptions({
  bookLabel,
  baseLanguage,
  outputLanguages,
  onToggleLanguage,
  check,
  onCheckChange,
  reviewStyle,
  onReviewStyleChange,
  pictures,
  translationModel,
  translationDraft,
  pictureTranslationModel,
  pictureTranslationDraft,
}: TranslateOptionsProps) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const { data: ttsProfiles } = useQuery({
    queryKey: ["core-tts-profiles"],
    queryFn: () => api.getCoreTtsProfiles(),
  })
  const profileCount = ttsProfiles ? Object.keys(ttsProfiles).filter((key) => key !== "default").length : null
  const checkedCount = VISIBLE_TRANSLATION_REVIEW_ISSUE_TYPES.filter((issueType) => check.issueTypes.has(issueType)).length
  const totalChecks = VISIBLE_TRANSLATION_REVIEW_ISSUE_TYPES.length

  return (
    <SettingsGroups>
      <UnclippedGroup title={t`Languages`}>
        <SettingsRow
          label={t`Book language`}
          help={t`Set when the book was added.`}
          control={
            <div
              className={cn(SD_INPUT, "flex w-60 items-center gap-2 border border-input bg-muted text-foreground")}
              aria-label={t`Book language: ${displayLang(baseLanguage)}`}
            >
              <span className="min-w-0 flex-1 truncate">{displayLang(baseLanguage)}</span>
              <Lock aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            </div>
          }
        />
        {!dialog?.hasChoices && (
          <SettingsRow
            label={t`Translate into`}
            help={t`Each language adds a full translated copy of the book.`}
            below={(ids) => (
              <LanguagePicker
                selected={outputLanguages}
                onSelect={onToggleLanguage}
                multiple
                label=""
                size="default"
                inputId={ids.controlId}
              />
            )}
          />
        )}
      </UnclippedGroup>

      <UnclippedGroup title={t`Translation check`}>
        <SwitchRow
          label={t`Check translations`}
          help={t`A second AI reads each translation and flags problems.`}
          checked={check.enabled}
          onCheckedChange={(enabled) => onCheckChange({ enabled })}
        />
        <SegmentedSettingRow<Exclude<TranslationReviewStyle, "custom">>
          label={t`How thorough`}
          help={
            reviewStyle === "custom"
              ? t`Set by hand in More check settings.`
              : t`Detailed also checks wording, terms and tone.`
          }
          value={reviewStyle === "custom" ? "" : reviewStyle}
          options={TRANSLATION_REVIEW_STYLES.map((style) => ({
            value: style,
            label: style === "light" ? t`Light` : style === "standard" ? t`Standard` : t`Detailed`,
          }))}
          onValueChange={onReviewStyleChange}
        />
        <OpenRow
          label={t`What to check`}
          help={t`Meaning, natural wording, names and terms, and more.`}
          pill={<StatusPill kind="default">{t`${checkedCount} of ${totalChecks}`}</StatusPill>}
          tab="what-to-check"
        />
        <SwitchRow
          label={t`Suggest better translations`}
          help={t`Shows a fix when an entry needs attention.`}
          checked={check.generateSuggestions}
          onCheckedChange={(generateSuggestions) => onCheckChange({ generateSuggestions })}
        />
        <SettingsRow
          label={t`Audience or reading level`}
          below={(ids) => (
            <Input
              id={ids.controlId}
              value={check.targetAudience}
              onChange={(event) => onCheckChange({ targetAudience: event.target.value })}
              placeholder={t`e.g. early readers`}
              className={SD_INPUT}
            />
          )}
        />
        <SettingsRow
          label={t`Guidance for this book`}
          below={(ids) => (
            <textarea
              id={ids.controlId}
              value={check.additionalGuidance}
              onChange={(event) => onCheckChange({ additionalGuidance: event.target.value })}
              placeholder={t`Anything the check should keep in mind for this book.`}
              rows={3}
              className={cn(SD_TEXTAREA, "min-h-20")}
            />
          )}
        />
        <OpenRow
          label={t`More check settings`}
          help={t`Model, strictness, context and the check's own instruction.`}
          pill={<StatusPill kind={reviewStyle === "custom" ? "edited" : "default"} />}
          tab="more-check-settings"
        />
      </UnclippedGroup>

      <UnclippedGroup title={t`Pictures`}>
        {!dialog?.hasChoices && (
          <SwitchRow
            label={t`Translate text in pictures`}
            help={t`Makes a translated copy of the pictures you choose.`}
            checked={pictures.enabled}
            onCheckedChange={pictures.onEnabledChange}
          />
        )}
        <SettingsRow
          label={t`Picture model`}
          help={t`The AI model that redraws the text.`}
          control={(ids) => (
            <ModelSelect
              inputId={ids.controlId}
              value={pictures.model}
              onChange={pictures.onModelChange}
              placeholder={pictures.defaultModel}
              groups={IMAGE_MODEL_GROUPS}
              prefixProvider
              className="w-60"
              inputClassName={SD_INPUT}
            />
          )}
        />
        {!dialog?.hasChoices && (
          <OpenRow
            label={t`Pictures to translate`}
            help={t`Choose which pictures get a translated copy.`}
            pill={
              <StatusPill kind="default">
                {pictures.selectedCount === 0
                  ? t`None chosen`
                  : t`${pictures.selectedCount} chosen`}
              </StatusPill>
            }
            onOpen={pictures.onChoose}
          />
        )}
        {pictures.staleCount > 0 && (
          <div className="flex items-center gap-3 px-5 py-3">
            <Warning className="min-w-0 flex-1">
              {t`${plural(pictures.staleCount, {
                one: "# chosen picture is no longer in the storyboard.",
                other: "# chosen pictures are no longer in the storyboard.",
              })}`}
            </Warning>
            <Button type="button" variant="outline" size="sm" className="h-8 rounded-lg text-[13px]" onClick={pictures.onRemoveStale}>
              {t`Remove them`}
            </Button>
          </div>
        )}
      </UnclippedGroup>

      <UnclippedGroup title={t`Read aloud`}>
        <OpenRow
          label={t`Text preparation`}
          help={t`How numbers and short forms are spelled out per language.`}
          pill={
            profileCount != null ? (
              <StatusPill kind="default">
                {t`${plural(profileCount, { one: "# language", other: "# languages" })}`}
              </StatusPill>
            ) : undefined
          }
          tab="core-tts-profiles"
        />
      </UnclippedGroup>

      <UnclippedGroup title={t`AI instructions`} note={t`What the AI is told at each part`}>
        <OpenRow
          label={t`Translation`}
          help={t`Translates each piece of text.`}
          pill={<InstructionPill promptName="translation" bookLabel={bookLabel} model={translationModel} draft={translationDraft} />}
          tab="prompt"
        />
        <OpenRow
          label={t`Picture translation`}
          help={t`Rewrites the text inside a picture.`}
          pill={
            <InstructionPill
              promptName="image_translation"
              bookLabel={bookLabel}
              model={pictureTranslationModel}
              draft={pictureTranslationDraft}
            />
          }
          tab="image-translation"
        />
      </UnclippedGroup>
    </SettingsGroups>
  )
}
