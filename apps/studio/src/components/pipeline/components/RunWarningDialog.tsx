import { useRef, type ReactNode } from "react"
import { Play, TriangleAlert } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/**
 * Confirmation modal shown before running a stage when the current settings are
 * likely to produce poor results (e.g. running a feature that doesn't support
 * the book's fixed-layout rendering mode). Purely advisory — the user can
 * always proceed. The caller supplies the warning copy; the confirm button
 * reuses the stage accent color so it reads as "run this stage anyway".
 */
export function RunWarningDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmColorClass,
  confirmLabel,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description: ReactNode
  confirmColorClass: string
  confirmLabel?: ReactNode
  onConfirm: () => void
}) {
  const cancelRef = useRef<HTMLButtonElement>(null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="gap-5 p-6 sm:max-w-md"
        // Focus the safe choice first, so Enter or Space never confirms by accident.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          cancelRef.current?.focus()
        }}
      >
        <DialogHeader className="flex-row items-start gap-3.5 space-y-0 text-left">
          <span
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 shadow-sm"
            aria-hidden
          >
            <TriangleAlert className="h-5 w-5 text-amber-600 dark:text-amber-400" strokeWidth={2} />
          </span>
          <div className="flex min-w-0 flex-col gap-1 pt-0.5">
            <DialogTitle className="text-[16px] font-semibold leading-tight tracking-tight text-foreground">
              {title}
            </DialogTitle>
            <DialogDescription className="text-[13px] leading-snug text-muted-foreground">
              {description}
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="-mx-6 border-t border-border" aria-hidden />
        <DialogFooter className="-mt-1 gap-2">
          <Button
            ref={cancelRef}
            variant="ghost"
            onClick={() => onOpenChange(false)}
            className="h-10 px-4 font-medium text-muted-foreground hover:text-foreground"
          >
            <Trans>Cancel</Trans>
          </Button>
          <Button
            onClick={onConfirm}
            className={cn(
              "h-10 px-5 font-medium text-white border-0 shadow-sm",
              confirmColorClass,
            )}
          >
            <Play className="w-4 h-4 mr-2" />
            {confirmLabel ?? <Trans>Run anyway</Trans>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
