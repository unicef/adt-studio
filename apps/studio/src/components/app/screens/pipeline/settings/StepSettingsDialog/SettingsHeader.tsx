import type { ReactNode } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { ChevronLeft, X, type LucideIcon } from "lucide-react"
import { useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"

/**
 * 76px header. The 32px slot before the title holds the step icon on the options level
 * and the back button one level down, so the title never moves.
 */
export function SettingsHeader({
  title,
  subtitle,
  stepName,
  icon: Icon,
  onBack,
  onClose,
  tabs = false,
}: {
  title: ReactNode
  subtitle?: ReactNode
  stepName: string
  icon: LucideIcon
  /** Present one level down. */
  onBack?: () => void
  onClose: () => void
  /** A row of tabs follows, with the line under it. */
  tabs?: boolean
}) {
  const { t } = useLingui()
  return (
    <header className={cn("flex h-[76px] shrink-0 items-center gap-3 px-6", !tabs && "border-b")}>
      <div className="grid size-8 shrink-0 place-items-center">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            aria-label={t`Back to ${stepName} settings`}
            className="grid size-8 place-items-center rounded-lg border text-foreground transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-(--sd-accent)"
          >
            <ChevronLeft aria-hidden className="size-4" />
          </button>
        ) : (
          <span aria-hidden className="grid size-8 place-items-center rounded-lg bg-(--sd-accent) text-white">
            <Icon className="size-4" />
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <DialogPrimitive.Title className="truncate text-[18px] leading-[22px] font-semibold text-foreground">
          {title}
        </DialogPrimitive.Title>
        <DialogPrimitive.Description className="truncate text-[13px] leading-4 text-muted-foreground">
          {subtitle}
        </DialogPrimitive.Description>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label={t`Close ${stepName} settings`}
        className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-(--sd-accent)"
      >
        <X aria-hidden className="size-4" />
      </button>
    </header>
  )
}
