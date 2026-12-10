import { useState } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { Ban } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { LevelIntro } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useLevelHeading, useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { getSectionTypeLabel } from "@/lib/section-constants"
import { cn } from "@/lib/utils"
import {
  AddTypeButton,
  AddTypeRow,
  DescriptionField,
  EmptyTableRow,
  TYPE_COL,
  TypeCell,
  TypeKey,
  TypeTable,
  TypeTableRow,
  toTypeKey,
} from "./TypeTable"

export interface SectionTypesLevelProps {
  sectionTypes: Record<string, string>
  pruned: Set<string>
  disabled: Set<string>
  /** Activity types are off as a group when "Find activities" is off. */
  generateActivities: boolean
  renderOverrides: Record<string, string>
  strategyNames: string[]
  strategyLabel: (slug: string) => string
  onTogglePruned: (key: string) => void
  onToggleDisabled: (key: string) => void
  onDescriptionChange: (key: string, description: string) => void
  onRenderOverrideChange: (key: string, strategy: string) => void
  onAdd: (key: string, description: string) => void
}

// eslint-disable-next-line lingui/no-unlocalized-strings -- select value, not UI copy
const DEFAULT_LAYOUT = "__default__"

/** Section types, one level down: Use · Type · What it is · Layout. */
export function SectionTypesLevel({
  sectionTypes,
  pruned,
  disabled,
  generateActivities,
  renderOverrides,
  strategyNames,
  strategyLabel,
  onTogglePruned,
  onToggleDisabled,
  onDescriptionChange,
  onRenderOverrideChange,
  onAdd,
}: SectionTypesLevelProps) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const [adding, setAdding] = useState(false)
  const [newKey, setNewKey] = useState("")
  const [newDescription, setNewDescription] = useState("")

  const entries = Object.entries(sectionTypes)
  const leftOut = entries.filter(([key]) => pruned.has(key)).length
  const stepName = dialog?.stepName ?? ""
  const count = t`${plural(entries.length, { one: "# type", other: "# types" })}`
  useLevelHeading(
    t`Section types`,
    leftOut > 0 ? t`${stepName} · ${count} · ${leftOut} left out` : t`${stepName} · ${count}`,
  )

  const exists = toTypeKey(newKey) in sectionTypes
  const add = () => {
    const key = toTypeKey(newKey)
    if (!key || exists) return
    onAdd(key, newDescription.trim())
    setNewKey("")
    setNewDescription("")
    setAdding(false)
  }

  return (
    <div className="flex flex-col gap-6">
      <LevelIntro action={<AddTypeButton onClick={() => setAdding(true)} disabled={adding} />}>
        <Trans>Turn a type off to leave those sections out of the book. Layout sets how each one is built.</Trans>
      </LevelIntro>
      <TypeTable
        label={t`Section types`}
        columns={[
          { key: "use", label: t`Use`, className: TYPE_COL.use },
          { key: "type", label: t`Type`, className: TYPE_COL.type },
          { key: "what", label: t`What it is`, className: TYPE_COL.what },
          { key: "layout", label: t`Layout`, className: TYPE_COL.layout },
          { key: "action", className: TYPE_COL.action },
        ]}
      >
        {entries.length === 0 && !adding && (
          <EmptyTableRow>
            <Trans>No section types yet.</Trans>
          </EmptyTableRow>
        )}
        {entries.map(([key, description]) => {
          const isPruned = pruned.has(key)
          const activityOff = !generateActivities && key.startsWith("activity_")
          const hidden = disabled.has(key) || activityOff
          const override = renderOverrides[key] ?? ""
          const name = getSectionTypeLabel(key)
          return (
            <TypeTableRow key={key} dimmed={hidden}>
              <TypeCell className={TYPE_COL.use}>
                <Switch
                  checked={!isPruned}
                  onCheckedChange={() => onTogglePruned(key)}
                  aria-label={t`Use ${key} in the book`}
                />
              </TypeCell>
              <TypeCell className={TYPE_COL.type}>
                <span title={name} className="min-w-0 truncate">
                  <TypeKey off={isPruned || hidden}>{key}</TypeKey>
                </span>
              </TypeCell>
              <TypeCell className={TYPE_COL.what}>
                <DescriptionField
                  value={description}
                  onChange={(value) => onDescriptionChange(key, value)}
                  label={t`What ${key} is`}
                  muted={isPruned}
                />
              </TypeCell>
              <TypeCell className={TYPE_COL.layout}>
                <Select
                  value={override || DEFAULT_LAYOUT}
                  onValueChange={(value) => onRenderOverrideChange(key, value === DEFAULT_LAYOUT ? "" : value)}
                >
                  <SelectTrigger aria-label={t`Layout for ${key}`} className="h-8 w-[150px] rounded-lg px-2.5 text-left text-[13px]">
                    <SelectValue>{override ? strategyLabel(override) : <Trans>Default</Trans>}</SelectValue>
                  </SelectTrigger>
                  <SelectContent align="end">
                    <SelectItem value={DEFAULT_LAYOUT}>
                      <Trans>Default</Trans>
                    </SelectItem>
                    {strategyNames.map((strategy) => (
                      <SelectItem key={strategy} value={strategy}>
                        {strategyLabel(strategy)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </TypeCell>
              <TypeCell className={TYPE_COL.action}>
                <button
                  type="button"
                  onClick={() => onToggleDisabled(key)}
                  disabled={activityOff && !disabled.has(key)}
                  aria-pressed={disabled.has(key)}
                  aria-label={disabled.has(key) ? t`Let the AI use ${key} again` : t`Hide ${key} from the AI`}
                  title={disabled.has(key) ? t`Let the AI use it again` : t`Hide from the AI`}
                  className={cn(
                    "flex size-7 items-center justify-center rounded-md transition-colors outline-none focus-visible:ring-2 focus-visible:ring-(--sd-accent)",
                    disabled.has(key)
                      ? "text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-500/10"
                      : "text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100",
                  )}
                >
                  <Ban aria-hidden className="size-3.5" />
                </button>
              </TypeCell>
            </TypeTableRow>
          )
        })}
        {adding && (
          <AddTypeRow
            leading
            keyValue={newKey}
            description={newDescription}
            onKeyChange={setNewKey}
            onDescriptionChange={setNewDescription}
            onAdd={add}
            onCancel={() => {
              setAdding(false)
              setNewKey("")
              setNewDescription("")
            }}
            exists={exists}
          />
        )}
      </TypeTable>
    </div>
  )
}
