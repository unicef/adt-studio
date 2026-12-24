import { useRef } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { keepOpenForLab } from "@/components/app/lab/keepOpen"
import { cn } from "@/lib/utils"
import { EXPORT_LOOK } from "../ExportParts"
import { focusExportButton } from "../exportPopover"
import { ExportSteps } from "./ExportSteps"
import type { ExportFlow } from "../useExportFlow"

export function ExportOptionsDialog({
  flow,
  label,
  open,
  onOpenChange,
}: {
  flow: ExportFlow
  label: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useLingui()
  const content = useRef<HTMLDivElement>(null)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={content}
        aria-modal="true"
        tabIndex={-1}
        overlayClassName="bg-black/45"
        onInteractOutside={keepOpenForLab}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          content.current?.focus()
        }}
        // It opens from the bar's Export, the mark beside it, the Library and Handoffs: only the first is sure to be there after.
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          focusExportButton()
        }}
        className={cn("flex h-[min(640px,88vh)] w-[94vw] max-w-[1080px] flex-col gap-0 overflow-hidden p-0 outline-none sm:rounded-2xl [&>button]:top-2", EXPORT_LOOK)}
      >
        <DialogTitle className="sr-only">{t`Export`}</DialogTitle>
        <DialogDescription className="sr-only">
          <Trans>Choose a format and what goes in, then export.</Trans>
        </DialogDescription>
        <ExportSteps flow={flow} label={label} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
