import { useLingui } from "@lingui/react/macro"
import { Check, EyeOff } from "lucide-react"
import { cn } from "@/lib/utils"
import { FOCUS_RING_CLASSES } from "@/components/ui/segmented-control"

/** In the book / Left out (design §4): a chip that is also the button; a click toggles it and saves at once. */
export function StateChip({ out, onToggle, disabled, reason, compact = false, className }: { out: boolean; onToggle: () => void; disabled?: boolean; reason?: string | null; compact?: boolean; className?: string }) {
  const { t } = useLingui()
  const title = reason ?? (out ? t`Left out of the book. Click to put it back (L).` : t`In the book. Click to leave it out (L).`)
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-pressed={!out}
      title={title}
      data-state-chip={out ? "out" : "in"}
      className={cn(
        FOCUS_RING_CLASSES,
        "flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[11.5px] font-semibold whitespace-nowrap transition-[background-color,border-color,color,scale] duration-150 ease-out active:not-disabled:scale-[0.97] disabled:opacity-55 motion-reduce:transition-none",
        out
          ? "border border-dashed border-zinc-400 text-muted-foreground hover:bg-muted dark:border-zinc-500"
          : "border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300",
        className,
      )}
    >
      {out ? <EyeOff className="size-3" aria-hidden /> : <Check className="size-3" aria-hidden strokeWidth={3} />}
      {compact ? null : out ? t`Left out` : t`In the book`}
    </button>
  )
}
