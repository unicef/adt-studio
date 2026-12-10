import { useId } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { ChevronDown, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { StatusPill } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { cn } from "@/lib/utils"
import { criterionIdFor, type EditableCriterion, type EditableSection } from "./checklistModel"
import { ChecklistItem } from "./ChecklistItem"
import type { ValidationSettingsDraft } from "./useValidationSettingsDraft"

/** One checklist section card: switch, name, "n of m on", and its items when unfolded. */
export function ChecklistSection({
  section,
  index,
  open,
  onToggleOpen,
  draft,
}: {
  section: EditableSection
  index: number
  open: boolean
  onToggleOpen: () => void
  draft: ValidationSettingsDraft
}) {
  const { t } = useLingui()
  const base = useId()
  const bodyId = `${base}-items`
  const total = section.criteria.length
  const on = section.criteria.filter((criterion) => criterion.enabled).length

  // New items are numbered after their section; keep that numbering when they are renamed.
  const idFromLabel = (criterionIndex: number) => (current: EditableCriterion) =>
    current.id.startsWith(criterionIdFor(section.id, ""))
      ? criterionIdFor(section.id, criterionIndex + 1)
      : current.id

  return (
    <section
      aria-label={section.label}
      className="flex flex-col overflow-hidden rounded-xl border bg-background"
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <Switch
          checked={section.enabled}
          onCheckedChange={(checked) => draft.setSection(section.id, (current) => ({ ...current, enabled: checked }))}
          aria-label={t`Use ${section.label}`}
        />
        <button
          type="button"
          onClick={onToggleOpen}
          aria-expanded={open}
          aria-controls={bodyId}
          className="-my-1 flex min-w-0 flex-1 items-center gap-3 rounded-md py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-(--sd-accent)"
        >
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-[14px] font-semibold text-foreground",
              !section.enabled && "text-muted-foreground",
            )}
          >
            {section.label}
          </span>
          <StatusPill kind={section.enabled ? "default" : "off"}>
            {section.enabled ? t`${on} of ${total} on` : undefined}
          </StatusPill>
          <ChevronDown
            aria-hidden
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
              open && "rotate-180",
            )}
          />
        </button>
      </div>

      {open && (
        <div id={bodyId}>
          {section.criteria.map((criterion, criterionIndex) => (
            <ChecklistItem
              key={criterion.key}
              criterion={criterion}
              sectionOn={section.enabled}
              onChange={(updater) => draft.setCriterion(section.id, criterion.id, updater)}
              onIdFromLabel={idFromLabel(criterionIndex)}
              onRemove={() => draft.removeCriterion(section.id, criterion.id)}
            />
          ))}
          <div className="flex flex-wrap items-center gap-2 border-t bg-muted/30 py-2.5 pr-4 pl-16">
            <label htmlFor={`${base}-name`} className="text-[13px] text-muted-foreground">
              <Trans>Section name</Trans>
            </label>
            <Input
              id={`${base}-name`}
              value={section.label}
              onChange={(event) => draft.renameSection(section.id, index, event.target.value)}
              className="h-8 w-64 rounded-lg px-2.5 text-[13px] md:text-[13px]"
            />
            <div className="ml-auto flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 rounded-lg px-2.5 text-[13px]"
                onClick={() => draft.addCriterion(section.id)}
              >
                <Plus aria-hidden className="mr-1.5 size-3.5" />
                <Trans>Add an item</Trans>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 rounded-lg px-2.5 text-[13px] text-muted-foreground hover:text-destructive"
                onClick={() => draft.removeSection(section.id)}
              >
                <Trash2 aria-hidden className="mr-1.5 size-3.5" />
                <Trans>Remove section</Trans>
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
