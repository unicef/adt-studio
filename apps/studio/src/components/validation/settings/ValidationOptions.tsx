import { useLingui } from "@lingui/react/macro"
import { Input } from "@/components/ui/input"
import {
  OpenRow,
  SD_INPUT,
  SettingsGroup,
  SettingsGroups,
  SettingsRow,
  StatusPill,
  SwitchRow,
} from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { useChecklistCount } from "./useChecklistCount"
import type { ValidationSettingsDraft } from "./useValidationSettingsDraft"

/** Accessibility check options: the automatic check, then the reviewer checklist. */
export function ValidationOptions({ draft }: { draft: ValidationSettingsDraft }) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const count = useChecklistCount(draft.active)
  const catalogReady = draft.catalog.data != null

  return (
    <SettingsGroups>
      <SettingsGroup title={t`Automatic check`}>
        <SettingsRow
          label={t`Standards to check`}
          help={t`Rule tags the checker runs, separated by commas.`}
          below={(ids) => (
            <Input
              id={ids.controlId}
              aria-describedby={ids.helpId}
              value={draft.runOnlyTags}
              onChange={(event) => draft.setRunOnlyTags(event.target.value)}
              placeholder={t`wcag2a, wcag2aa, best-practice`}
              spellCheck={false}
              className={SD_INPUT}
            />
          )}
        />
        <SettingsRow
          label={t`Checks to skip`}
          help={t`Rules the checker leaves out.`}
          below={(ids) => (
            <Input
              id={ids.controlId}
              aria-describedby={ids.helpId}
              value={draft.disabledRules}
              onChange={(event) => draft.setDisabledRules(event.target.value)}
              placeholder={t`color-contrast`}
              spellCheck={false}
              className={SD_INPUT}
            />
          )}
        />
      </SettingsGroup>

      <SettingsGroup title={t`Reviewer checklist`}>
        <SwitchRow
          label={t`Use a reviewer checklist`}
          help={t`People reviewing the book go through each item.`}
          checked={draft.reviewerEnabled}
          onCheckedChange={draft.setReviewerEnabled}
          disabled={!catalogReady}
        />
        {dialog && (
          <OpenRow
            label={t`Checklist`}
            help={t`Sections and items reviewers go through.`}
            tab="reviewer-checklist"
            disabled={!catalogReady || !draft.reviewerEnabled}
            pill={
              !catalogReady ? undefined : draft.reviewerEnabled ? (
                <StatusPill kind={draft.hasChecklistOverride || draft.sectionsDirty ? "edited" : "default"}>{count}</StatusPill>
              ) : (
                <StatusPill kind="off" />
              )
            }
          />
        )}
      </SettingsGroup>
    </SettingsGroups>
  )
}
