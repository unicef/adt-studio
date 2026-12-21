import { useLingui } from "@lingui/react/macro"
import type { OutputStatus } from "@adt/types"
import { OutputReview } from "@/components/pipeline/components/OutputReview"
import { identityKey, needsAttention } from "@/components/pipeline/components/output-review/review-plan"
import { EditedTag } from "../pagebypage/EditedTag"

/** Whether an output's own state says something the other outputs of its card don't already say. */
function hasOwnIssue(output: OutputStatus, shown: ReadonlySet<string>) {
  return output.updateNeeded || output.warnings.some((warning) => !warning.source || !shown.has(identityKey(warning.source)))
}

/**
 * One item's review mark ("Out of sync", "Manual edit") with develop's popover; "Edited by you" when review doesn't
 * list the item as an edit. `onlyAttention`, for an item with several outputs (a clip): only those that may need attention,
 * not the ones that only wait for another of its own.
 */
export function ReviewPill({ label, outputs = [], edited = false, onlyAttention = false, className }: { label: string; outputs?: readonly OutputStatus[]; edited?: boolean; onlyAttention?: boolean; className?: string }) {
  const { t } = useLingui()
  const open = outputs.filter((output) => needsAttention(output) && !output.missing)
  const openKeys = new Set(open.map((output) => identityKey(output.identity)))
  const shown = onlyAttention ? open.filter((output) => hasOwnIssue(output, openKeys)) : outputs
  return (
    <>
      {shown.map((output) => (
        <OutputReview
          key={identityKey(output.identity)}
          bookLabel={label}
          id={output.identity.id}
          kinds={[output.identity.kind]}
          language={output.identity.language}
          voiceSlot={output.identity.voiceSlot}
          outOfSyncLabel={output.identity.kind === "timestamps" ? t`Timing out of sync` : undefined}
          compact
          showMissing={false}
        />
      ))}
      {edited && !outputs.some((output) => output.manual) && <EditedTag className={className} />}
    </>
  )
}
