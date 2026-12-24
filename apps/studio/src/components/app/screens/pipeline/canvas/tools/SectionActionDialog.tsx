import { Trans } from "@lingui/react/macro"
import { TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { MORE_TOOLS_ID } from "./RebuildPageDialog"
import type { SectionQuestion } from "./useSectionActions"

/** Asks before a section is merged or deleted. */
export function SectionActionDialog({ title, body, warnings = [], confirm, danger, onConfirm, blocked, onClose }: SectionQuestion & { blocked: string | null; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-w-[480px]"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          document.getElementById(MORE_TOOLS_ID)?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle className="pr-8">{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        {warnings.length > 0 && (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-[12.5px] leading-snug text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
            <TriangleAlert aria-hidden className="mt-px size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="flex flex-col gap-1.5">
              {warnings.map((warning) => (
                <p key={warning}>{warning}</p>
              ))}
            </div>
          </div>
        )}
        {blocked && (
          <p role="status" className="text-[12.5px] text-amber-700 dark:text-amber-400">
            {blocked}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            variant={danger ? "destructive" : "default"}
            size="sm"
            className={danger ? undefined : "bg-foreground text-background hover:bg-foreground/90"}
            disabled={!!blocked}
            onClick={() => {
              onClose()
              onConfirm()
            }}
          >
            {confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
