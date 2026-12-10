import { useLingui } from "@lingui/react/macro"
import {
  LevelIntro,
  SettingsGroup,
  SettingsGroups,
  SwitchRow,
} from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useLevelHeading, useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import {
  VISIBLE_TRANSLATION_REVIEW_ISSUE_TYPES,
  type TranslationEvaluationIssueType,
} from "./translationCheck"

/** Languages · What to check (Figma "Languages · What to check"): one switch per issue type. */
export function WhatToCheckLevel({
  issueTypes,
  onToggle,
}: {
  issueTypes: Set<TranslationEvaluationIssueType>
  onToggle: (issueType: TranslationEvaluationIssueType, checked: boolean) => void
}) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const on = VISIBLE_TRANSLATION_REVIEW_ISSUE_TYPES.filter((issueType) => issueTypes.has(issueType)).length
  const total = VISIBLE_TRANSLATION_REVIEW_ISSUE_TYPES.length
  const stepName = dialog?.stepName ?? ""
  useLevelHeading(t`What to check`, t`${stepName} · Translation check · ${on} of ${total} on`)

  const copy: Record<Exclude<TranslationEvaluationIssueType, "other">, { label: string; help: string }> = {
    meaning: { label: t`Meaning is kept`, help: t`The translation says the same thing as the original.` },
    fluency: { label: t`Sounds natural`, help: t`Reads as if it was written in that language.` },
    terminology: { label: t`Names and terms stay the same`, help: t`The same word is used for the same thing every time.` },
    "omission-or-addition": { label: t`Nothing missing or added`, help: t`No part of the text is left out or made up.` },
    formatting: { label: t`Formatting is kept`, help: t`Bold, lists, numbers and maths stay as they were.` },
    context: { label: t`Fits the page`, help: t`Makes sense next to the rest of the page.` },
  }

  return (
    <SettingsGroups>
      <LevelIntro>{t`The check flags an entry when any of these goes wrong.`}</LevelIntro>
      <SettingsGroup title={t`The check looks for`}>
        {VISIBLE_TRANSLATION_REVIEW_ISSUE_TYPES.map((issueType) => {
          const text = copy[issueType as Exclude<TranslationEvaluationIssueType, "other">]
          return (
            <SwitchRow
              key={issueType}
              label={text.label}
              help={text.help}
              checked={issueTypes.has(issueType)}
              onCheckedChange={(checked) => onToggle(issueType, checked)}
            />
          )
        })}
      </SettingsGroup>
    </SettingsGroups>
  )
}
