import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import { AlertTriangle } from "lucide-react"
import { cn } from "@/lib/utils"

/** The window's main action. The brand's blue on every step: the window belongs to the book, not to the step under it. */
export const PRIMARY_BUTTON = "bg-brand-700 font-semibold text-white hover:bg-brand-800 dark:text-neutral-950"

export const FIELD_LABEL = "text-[12px] font-medium text-muted-foreground"

export function ColumnHeading({ id, icon: Icon, title, children }: { id: string; icon: LucideIcon; title: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 id={id} className="flex items-center gap-2 text-[14px] leading-5 font-semibold">
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        {title}
      </h3>
      <p className="text-[12px] leading-[17px] text-muted-foreground">{children}</p>
    </div>
  )
}

const NOTE_TONES = {
  success: "border-emerald-600/30 bg-emerald-50 dark:border-emerald-400/30 dark:bg-emerald-500/10",
  warning: "border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10",
  error: "border-red-300 bg-red-50 text-red-800 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200",
  plain: "border-border bg-muted/30",
} as const

export function Note({ tone, className, children }: { tone: keyof typeof NOTE_TONES; className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "rounded-xl border p-3.5 text-[12.5px] leading-[18px] animate-in fade-in-0 duration-200 motion-reduce:animate-none",
        NOTE_TONES[tone],
        className,
      )}
    >
      {children}
    </div>
  )
}

export function ErrorNote({ title, hint }: { title: ReactNode; hint?: ReactNode }) {
  return (
    <Note tone="error" className="flex items-start gap-2">
      <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span className="flex flex-col gap-0.5">
        <span className="font-semibold">{title}</span>
        {hint && <span>{hint}</span>}
      </span>
    </Note>
  )
}
