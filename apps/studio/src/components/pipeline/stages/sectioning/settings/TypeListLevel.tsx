import { useMemo, useState } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { X } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { LevelIntro } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useLevelHeading, useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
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
  type TypeTableColumn,
} from "./TypeTable"

export interface TypeListLevelProps {
  /** Header title and the table's accessible name ("Box types"). */
  title: string
  intro: string
  types: Record<string, string>
  /** With a pruned set, the table gets a "Use" switch column (off = left out of the book). */
  pruned?: Set<string>
  onTogglePruned?: (key: string) => void
  onDescriptionChange: (key: string, description: string) => void
  onRemove: (key: string) => void
  onAdd: (key: string, description: string) => void
}

/** A list of types one level down (Box types, Text types): [Use] · Type · What it is · remove. */
export function TypeListLevel({
  title,
  intro,
  types,
  pruned,
  onTogglePruned,
  onDescriptionChange,
  onRemove,
  onAdd,
}: TypeListLevelProps) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const [adding, setAdding] = useState(false)
  const [newKey, setNewKey] = useState("")
  const [newDescription, setNewDescription] = useState("")

  const entries = useMemo(() => Object.entries(types).sort(([a], [b]) => a.localeCompare(b)), [types])
  const hasUse = pruned != null && onTogglePruned != null
  const leftOut = hasUse ? entries.filter(([key]) => pruned.has(key)).length : 0
  const stepName = dialog?.stepName ?? ""
  const count = t`${plural(entries.length, { one: "# type", other: "# types" })}`
  useLevelHeading(title, leftOut > 0 ? t`${stepName} · ${count} · ${leftOut} left out` : t`${stepName} · ${count}`)

  const exists = toTypeKey(newKey) in types
  const add = () => {
    const key = toTypeKey(newKey)
    if (!key || exists) return
    onAdd(key, newDescription.trim())
    setNewKey("")
    setNewDescription("")
    setAdding(false)
  }

  const columns: TypeTableColumn[] = [
    ...(hasUse ? [{ key: "use", label: t`Use`, className: TYPE_COL.use }] : []),
    { key: "type", label: t`Type`, className: TYPE_COL.type },
    { key: "what", label: t`What it is`, className: TYPE_COL.what },
    { key: "action", className: TYPE_COL.action },
  ]

  return (
    <div className="flex flex-col gap-6">
      <LevelIntro action={<AddTypeButton onClick={() => setAdding(true)} disabled={adding} />}>{intro}</LevelIntro>
      <TypeTable label={title} columns={columns}>
        {entries.length === 0 && !adding && (
          <EmptyTableRow>
            <Trans>No types yet.</Trans>
          </EmptyTableRow>
        )}
        {entries.map(([key, description]) => {
          const isPruned = hasUse && pruned.has(key)
          return (
            <TypeTableRow key={key}>
              {hasUse && (
                <TypeCell className={TYPE_COL.use}>
                  <Switch
                    checked={!isPruned}
                    onCheckedChange={() => onTogglePruned(key)}
                    aria-label={t`Use ${key} in the book`}
                  />
                </TypeCell>
              )}
              <TypeCell className={TYPE_COL.type}>
                <TypeKey off={isPruned}>{key}</TypeKey>
              </TypeCell>
              <TypeCell className={TYPE_COL.what}>
                <DescriptionField
                  value={description}
                  onChange={(value) => onDescriptionChange(key, value)}
                  label={t`What ${key} is`}
                  muted={isPruned}
                />
              </TypeCell>
              <TypeCell className={TYPE_COL.action}>
                <button
                  type="button"
                  onClick={() => onRemove(key)}
                  aria-label={t`Remove ${key}`}
                  title={t`Remove type`}
                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-colors outline-none group-hover:opacity-100 hover:bg-muted hover:text-destructive focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-(--sd-accent)"
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              </TypeCell>
            </TypeTableRow>
          )
        })}
        {adding && (
          <AddTypeRow
            leading={hasUse}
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
