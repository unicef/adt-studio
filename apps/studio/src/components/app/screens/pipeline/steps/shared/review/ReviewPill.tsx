import type { OutputStatus } from "@adt/types"
import { OutputReview } from "@/components/pipeline/components/OutputReview"
import { EditedTag } from "../pagebypage/EditedTag"

/** One item's review mark ("Out of sync", "Manual edit") with develop's popover; "Edited by you" when review doesn't list the item as an edit. */
export function ReviewPill({ label, output, edited }: { label: string; output: OutputStatus | undefined; edited: boolean }) {
  return (
    <>
      {output && <OutputReview bookLabel={label} id={output.identity.id} kinds={[output.identity.kind]} language={output.identity.language} compact showMissing={false} />}
      {edited && !output?.manual && <EditedTag />}
    </>
  )
}
