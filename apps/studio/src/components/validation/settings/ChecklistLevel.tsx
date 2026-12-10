import { useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"
import { LevelIntro } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import {
  useLevelHeading,
  useRestoreDefaults,
  useSettingsDialog,
} from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { ChecklistSection } from "./ChecklistSection"
import { useChecklistCount } from "./useChecklistCount"
import type { ValidationSettingsDraft } from "./useValidationSettingsDraft"

/** Sections that start unfolded (the rest open on a click). */
const OPEN_BY_DEFAULT = 2

/** The reviewer checklist, one level down: sections that fold, with items that switch off. */
export function ChecklistLevel({ draft }: { draft: ValidationSettingsDraft }) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const count = useChecklistCount(draft.active)
  const [folds, setFolds] = useState<Record<string, boolean>>({})

  useLevelHeading(t`Checklist`, dialog ? t`${dialog.stepName} · ${count}` : undefined)
  useRestoreDefaults(
    "reviewer-checklist",
    draft.hasChecklistOverride
      ? {
          description: t`The checklist goes back to the default sections and items for this book.`,
          run: draft.restoreChecklist,
        }
      : null,
  )

  if (draft.catalog.isLoading) {
    return (
      <p className="text-[13px] text-muted-foreground">
        <Trans>Loading the checklist…</Trans>
      </p>
    )
  }

  if (draft.catalog.error || !draft.catalog.data) {
    return (
      <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-[13px] text-destructive">
        {draft.catalog.error instanceof Error ? draft.catalog.error.message : t`Unable to load reviewer checklist settings.`}
      </p>
    )
  }

  if (!draft.reviewerEnabled) {
    return (
      <div className="rounded-xl border border-dashed px-5 py-4 text-[13px] text-muted-foreground">
        <p className="font-medium text-foreground">
          <Trans>The reviewer checklist is off.</Trans>
        </p>
        <p className="mt-1">
          <Trans>Turn on “Use a reviewer checklist” to show the review in Preview and edit the checklist here.</Trans>
        </p>
      </div>
    )
  }

  const addSection = () => {
    const key = draft.addSection()
    setFolds((current) => ({ ...current, [key]: true }))
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="px-1">
        <LevelIntro
          action={
            <Button type="button" variant="outline" size="sm" className="h-8 shrink-0 rounded-lg px-3 text-[13px]" onClick={addSection}>
              <Trans>Add a section</Trans>
            </Button>
          }
        >
          <Trans>Turn a section or item off to leave it out of the review.</Trans>
        </LevelIntro>
      </div>
      {draft.sections.length === 0 && (
        <p className="rounded-xl border border-dashed px-5 py-4 text-[13px] text-muted-foreground">
          <Trans>No checklist sections yet.</Trans>
        </p>
      )}
      {draft.sections.map((section, index) => {
        const open = folds[section.key] ?? index < OPEN_BY_DEFAULT
        return (
          <ChecklistSection
            key={section.key}
            section={section}
            index={index}
            open={open}
            onToggleOpen={() => setFolds((current) => ({ ...current, [section.key]: !open }))}
            draft={draft}
          />
        )
      })}
      <p className="px-1 text-[12px] text-muted-foreground">
        <Trans>Reviews already started keep their own copy of the checklist. Changes apply to new reviews.</Trans>
      </p>
    </div>
  )
}
