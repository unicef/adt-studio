import type { ReactNode, Ref } from "react"
import { cn } from "@/lib/utils"

/**
 * A reply the user can tap. `size="sm"`: the Look chat's answers, smaller and outlined, that wrap
 * when long. `data-*` props pass through (the chat's `data-look-next`).
 */
export function Chip({ ref, onClick, children, icon, primary, pressed, disabled, size = "md", className, ...data }: { ref?: Ref<HTMLButtonElement>; onClick: () => void; children: ReactNode; icon?: ReactNode; primary?: boolean; pressed?: boolean; disabled?: boolean; size?: "md" | "sm"; className?: string; [data: `data-${string}`]: string | boolean | undefined }) {
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      {...data}
      className={cn(
        size === "sm"
          ? "rounded-full border bg-background px-3 py-1.5 text-sm font-medium transition-colors hover:border-[var(--lc-accent)] disabled:opacity-60"
          : [
              "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full font-semibold transition-[transform,background-color,box-shadow,color] duration-150 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50",
              "h-11 px-4 text-[14.5px] font-medium",
              primary ? "rounded-full bg-[var(--lc-accent)] font-semibold text-[var(--lc-accent-ink)] hover:bg-[var(--lc-accent-hover)]" : "bg-[var(--lc-bubble)] text-foreground ring-1 ring-border hover:bg-[var(--lc-stage)]",
            ],
        className,
      )}
    >
      {icon}
      {children}
    </button>
  )
}
