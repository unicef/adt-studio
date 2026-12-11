import { PenLine } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"

/** "✎ Edited by you": the item was changed by a person (kept across reloads by the step's saved data). */
export function EditedTag({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 text-[11.5px] font-medium whitespace-nowrap text-[color:var(--chrome-hex)]", className)}>
      <PenLine aria-hidden className="size-3" />
      <Trans>Edited by you</Trans>
    </span>
  )
}
