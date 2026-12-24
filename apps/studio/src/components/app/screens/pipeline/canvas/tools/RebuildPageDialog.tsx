import { useId, useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"

export const MORE_TOOLS_ID = "storyboard-more-tools"

export interface RebuildPageDialogProps {
  pageNumber: number
  /** A fixed-layout page, or one built from templates, is built without AI: there is nothing to instruct. */
  takesInstruction: boolean
  blocked: string | null
  onRebuild: (instruction: string | undefined) => void
  onClose: () => void
}

/** "Rebuild this page…" from More storyboard tools, with develop's optional instruction. */
export function RebuildPageDialog({ pageNumber, takesInstruction, blocked, onRebuild, onClose }: RebuildPageDialogProps) {
  const { t } = useLingui()
  const [instruction, setInstruction] = useState("")
  const fieldId = useId()
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-w-md"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          document.getElementById(MORE_TOOLS_ID)?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{t`Rebuild page ${pageNumber}?`}</DialogTitle>
          <DialogDescription>
            <Trans>It is built again from its sections, and replaces changes made on the page by hand. The version you have now stays in the version list.</Trans>
          </DialogDescription>
        </DialogHeader>
        {takesInstruction && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={fieldId} className="text-[13px] font-medium">
              <Trans>Instructions for the AI (optional)</Trans>
            </label>
            <Textarea id={fieldId} value={instruction} onChange={(event) => setInstruction(event.target.value)} rows={3} placeholder={t`For example: put the picture beside the text`} />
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
          <Button size="sm" disabled={!!blocked} onClick={() => onRebuild(instruction.trim() || undefined)}>
            <RefreshCw />
            <Trans>Rebuild page</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
