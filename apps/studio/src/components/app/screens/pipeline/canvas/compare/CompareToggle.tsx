import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowLeftRight } from "lucide-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

export const COMPARE_TOGGLE_ID = "storyboard-compare-toggle"

/** "Compare with PDF" in the canvas toolbar: splits the canvas, the source PDF beside the built page. */
export function CompareToggle({ on, built, hasPdf = true, onChange }: { on: boolean; built: boolean; hasPdf?: boolean; onChange: (on: boolean) => void }) {
  const { t } = useLingui()
  const ready = built && hasPdf
  const button = (
    <button
      id={COMPARE_TOGGLE_ID}
      type="button"
      aria-pressed={on}
      aria-keyshortcuts={on ? "Escape" : undefined}
      aria-disabled={!ready || undefined}
      onClick={() => ready && onChange(!on)}
      className={cn(
        "flex h-8 items-center gap-2 whitespace-nowrap rounded-lg border px-2.5 text-[12px] font-medium shadow-sm backdrop-blur-sm transition-colors",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        on
          ? "border-[color-mix(in_oklab,var(--chrome-hex)_70%,transparent)] bg-[color-mix(in_oklab,var(--chrome-hex)_10%,var(--card))] text-[color-mix(in_oklab,var(--chrome-hex)_80%,black)] dark:text-[color-mix(in_oklab,var(--chrome-hex)_55%,white)]"
          : ready
            ? "bg-card/85 text-foreground/75 hover:bg-muted hover:text-foreground"
            : "cursor-not-allowed bg-card/85 text-foreground/40",
      )}
    >
      <ArrowLeftRight aria-hidden className="size-3.5" />
      <Trans>Compare with PDF</Trans>
      {on && (
        <kbd aria-hidden className="font-sans text-[10.5px] font-normal opacity-75">
          <Trans>Esc</Trans>
        </kbd>
      )}
    </button>
  )
  if (ready) return button
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="bottom">{hasPdf ? t`Available once this page is built` : t`This book has no PDF to compare with`}</TooltipContent>
    </Tooltip>
  )
}
