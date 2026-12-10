import { useId, useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Pencil, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { SD_INPUT } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { cn } from "@/lib/utils"
import type { EditableCriterion } from "./checklistModel"

/** What a reviewer must add when an item fails, in one plain line. */
function FailureNeeds({ criterion }: { criterion: EditableCriterion }) {
  const comment = criterion.requires_comment_on_failure
  const fix = criterion.requires_suggested_modification_on_failure
  if (comment && fix) return <Trans>Needs a comment and a fix if it fails</Trans>
  if (comment) return <Trans>Needs a comment if it fails</Trans>
  if (fix) return <Trans>Needs a fix if it fails</Trans>
  return <Trans>Nothing needed if it fails</Trans>
}

/** One checklist item: a switch, the item and what failing needs; the pencil opens its editor. */
export function ChecklistItem({
  criterion,
  sectionOn,
  onChange,
  onIdFromLabel,
  onRemove,
}: {
  criterion: EditableCriterion
  /** The item's section is on (an item of an off section reads as off). */
  sectionOn: boolean
  onChange: (updater: (criterion: EditableCriterion) => EditableCriterion) => void
  /** New id when the label changes (keeps the existing renumbering of new items). */
  onIdFromLabel: (criterion: EditableCriterion) => string
  onRemove: () => void
}) {
  const { t } = useLingui()
  const [editing, setEditing] = useState(false)
  const base = useId()
  const editorId = `${base}-editor`
  const on = criterion.enabled && sectionOn

  return (
    <div className="border-t">
      <div className="flex items-start gap-3 py-2.5 pr-4 pl-16">
        <Switch
          checked={criterion.enabled}
          onCheckedChange={(checked) => onChange((current) => ({ ...current, enabled: checked }))}
          aria-label={t`Use ${criterion.label}`}
          className="mt-px"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className={cn("text-[13px] text-foreground", !on && "text-muted-foreground")}>{criterion.label}</p>
          <p className="text-[12px] text-muted-foreground">
            <FailureNeeds criterion={criterion} />
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn("-my-1 size-7 shrink-0 text-muted-foreground", editing && "bg-muted text-foreground")}
          onClick={() => setEditing((open) => !open)}
          aria-expanded={editing}
          aria-controls={editorId}
          aria-label={t`Edit ${criterion.label}`}
        >
          <Pencil aria-hidden className="size-3.5" />
        </Button>
      </div>
      {editing && (
        <div id={editorId} className="flex flex-col gap-3 pr-4 pb-3.5 pl-16">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${base}-label`} className="text-[13px] font-medium">
              <Trans>Item</Trans>
            </label>
            <Input
              id={`${base}-label`}
              value={criterion.label}
              onChange={(event) => {
                const label = event.target.value
                onChange((current) => ({ ...current, label, id: onIdFromLabel(current) }))
              }}
              className={SD_INPUT}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${base}-guidance`} className="text-[13px] font-medium">
              <Trans>What to look for</Trans>
            </label>
            <Textarea
              id={`${base}-guidance`}
              value={criterion.guidance}
              onChange={(event) => {
                const guidance = event.target.value
                onChange((current) => ({ ...current, guidance }))
              }}
              className="min-h-20 rounded-lg px-3 text-[13px] leading-relaxed md:text-[13px]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <label className="flex items-center gap-2.5 text-[13px]">
              <Switch
                checked={criterion.requires_comment_on_failure}
                onCheckedChange={(checked) => onChange((current) => ({ ...current, requires_comment_on_failure: checked }))}
              />
              <Trans>Needs a comment if it fails</Trans>
            </label>
            <label className="flex items-center gap-2.5 text-[13px]">
              <Switch
                checked={criterion.requires_suggested_modification_on_failure}
                onCheckedChange={(checked) =>
                  onChange((current) => ({ ...current, requires_suggested_modification_on_failure: checked }))
                }
              />
              <Trans>Needs a suggested fix if it fails</Trans>
            </label>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="ml-auto h-8 rounded-lg px-2.5 text-[13px] text-muted-foreground hover:text-destructive"
              onClick={onRemove}
            >
              <Trash2 aria-hidden className="mr-1.5 size-3.5" />
              <Trans>Remove item</Trans>
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
