import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowLeftRight } from "lucide-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

export const COMPARE_TOGGLE_ID = "storyboard-compare-toggle"

/** "Compare with PDF" in the canvas toolbar: splits the canvas, the source PDF beside the built page. */
export function CompareToggle({ on, built, onChange }: { on: boolean; built: boolean; onChange: (on: boolean) => void }) {
  const { t } = useLingui()
  const button = (
    <button
      id={COMPARE_TOGGLE_ID}
      type="button"
      aria-pressed={on}
      aria-keyshortcuts={on ? "Escape" : undefined}
      aria-disabled={!built || undefined}
      onClick={() => built && onChange(!on)}
      className={cn(
        "flex h-8 items-center gap-2 whitespace-nowrap rounded-lg border px-2.5 text-[12px] font-medium shadow-sm backdrop-blur-sm transition-colors",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        on
          ? "border-[color-mix(in_oklab,var(--chrome-hex)_70%,transparent)] bg-[color-mix(in_oklab,var(--chrome-hex)_10%,var(--card))] text-[color-mix(in_oklab,var(--chrome-hex)_80%,black)] dark:text-[color-mix(in_oklab,var(--chrome-hex)_55%,white)]"
          : built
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
  if (built) return button
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="bottom">{t`Available once this page is built`}</TooltipContent>
    </Tooltip>
  )
}
