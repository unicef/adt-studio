import { memo } from "react"
import { ChevronDown } from "lucide-react"
import {
  VersionPicker,
  type VersionedStep,
} from "@/components/pipeline/components/VersionPicker"
import type { VersionDiffDescriptor } from "@/components/pipeline/components/VersionCompareDialog"
import { useRestoreConfirm } from "./useRestoreConfirm"
import { useRestoreLock } from "./RestoreLock"

const NOOP = () => undefined

export interface StepVersionPickerProps {
  label: string
  step: VersionedStep
  itemId?: string
  currentVersion: number | null
  historyVersion?: number | null
  currentVersionInactive?: boolean
  isSaving?: boolean
  dirty?: boolean
  onRestored?: () => void
  triggerClassName?: string
  triggerLabel?: string
  diff: VersionDiffDescriptor
  /**
   * The step's data is still loading: keeps the picker's place (an empty box of its size) so the header's buttons
   * before it do not move left when the version arrives.
   */
  pending?: boolean
}

export const StepVersionPicker = memo(function StepVersionPicker({
  label,
  step,
  itemId = "book",
  currentVersion,
  historyVersion,
  currentVersionInactive = false,
  isSaving = false,
  dirty = false,
  onRestored = NOOP,
  triggerClassName,
  triggerLabel,
  diff,
  pending = false,
}: StepVersionPickerProps) {
  const { confirmRestore, dialog } = useRestoreConfirm(dirty)
  const onRestoringChange = useRestoreLock()
  if (pending && (historyVersion ?? currentVersion) == null)
    return (
      <span aria-hidden className={`invisible flex items-center gap-0.5 rounded px-1.5 py-0.5 ${triggerClassName ?? ""}`}>
        v1
        <ChevronDown className="h-2.5 w-2.5" />
      </span>
    )
  return (
    <>
      <VersionPicker
        step={step}
        itemId={itemId}
        currentVersion={historyVersion ?? currentVersion}
        currentVersionInactive={currentVersionInactive}
        bookLabel={label}
        saving={isSaving}
        dirty={dirty}
        renderSaveBar={false}
        onRestored={onRestored}
        onRestoringChange={onRestoringChange}
        onDiscard={onRestored}
        confirmRestore={confirmRestore}
        triggerClassName={triggerClassName}
        triggerLabel={triggerLabel}
        diff={diff}
      />
      {dialog}
    </>
  )
})
