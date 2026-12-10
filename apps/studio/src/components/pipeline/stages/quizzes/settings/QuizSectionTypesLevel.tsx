import { Trans, useLingui } from "@lingui/react/macro"
import { Switch } from "@/components/ui/switch"
import { LevelIntro } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useLevelHeading, useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import {
  EmptyTableRow,
  TYPE_COL,
  TypeCell,
  TypeKey,
  TypeTable,
  TypeTableRow,
} from "@/components/pipeline/stages/sectioning/settings/TypeTable"
import { getSectionTypeDescription, getSectionTypeLabel } from "@/lib/section-constants"
import { cn } from "@/lib/utils"

/** Section types used for quizzes, one level down: Use · Type · What it is. */
export function QuizSectionTypesLevel({
  keys,
  descriptions,
  selected,
  onToggle,
}: {
  /** Section types a quiz can be written from (activities and hidden types are not listed). */
  keys: string[]
  /** Config descriptions, used when a type has no built-in one. */
  descriptions: Record<string, string>
  selected: Set<string>
  onToggle: (key: string) => void
}) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const stepName = dialog?.stepName ?? ""
  const used = keys.filter((key) => selected.has(key)).length
  const total = keys.length
  useLevelHeading(t`Section types used`, t`${stepName} · ${used} of ${total}`)

  return (
    <div className="flex flex-col gap-6">
      <LevelIntro>
        <Trans>Quizzes are written from these kinds of sections. Only pages with a type that is on count toward a quiz.</Trans>
      </LevelIntro>
      <TypeTable
        label={t`Section types used`}
        columns={[
          { key: "use", label: t`Use`, className: TYPE_COL.use },
          { key: "type", label: t`Type`, className: TYPE_COL.type },
          { key: "what", label: t`What it is`, className: TYPE_COL.what },
        ]}
      >
        {total === 0 && (
          <EmptyTableRow>
            <Trans>This book has no section types yet. Run Sectioning first.</Trans>
          </EmptyTableRow>
        )}
        {keys.map((key) => {
          const on = selected.has(key)
          return (
            <TypeTableRow key={key}>
              <TypeCell className={TYPE_COL.use}>
                <Switch checked={on} onCheckedChange={() => onToggle(key)} aria-label={t`Write quizzes from ${key}`} />
              </TypeCell>
              <TypeCell className={TYPE_COL.type}>
                <span title={getSectionTypeLabel(key)} className="min-w-0 truncate">
                  <TypeKey off={!on}>{key}</TypeKey>
                </span>
              </TypeCell>
              <TypeCell className={TYPE_COL.what}>
                <p className={cn("min-w-0 text-[13px]", on ? "text-foreground" : "text-muted-foreground")}>
                  {getSectionTypeDescription(key) ?? descriptions[key]}
                </p>
              </TypeCell>
            </TypeTableRow>
          )
        })}
      </TypeTable>
    </div>
  )
}
