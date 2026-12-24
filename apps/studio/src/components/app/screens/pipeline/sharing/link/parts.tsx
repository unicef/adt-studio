import { useId, type ReactNode, type Ref } from "react"
import type { LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

/** The screen's one main action. */
export const PRIMARY = "rounded-lg bg-indigo-600 font-semibold text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 dark:hover:text-neutral-950"
export const QUIET = "h-8 rounded-lg px-2.5 text-[13px] font-semibold"
export const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring"

const TONE = {
  attention: "border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10",
  good: "border-emerald-200 bg-emerald-50 dark:border-emerald-500/35 dark:bg-emerald-500/10",
  info: "border-indigo-200 bg-indigo-50 dark:border-indigo-400/35 dark:bg-indigo-400/10",
  bad: "border-destructive/40 bg-destructive/5",
} as const
const TONE_ICON = {
  attention: "text-amber-700 dark:text-amber-300",
  good: "text-emerald-700 dark:text-emerald-300",
  info: "text-indigo-700 dark:text-indigo-300",
  bad: "text-destructive",
} as const

/** A part of the controls column, with a line under it. */
export function Block({ children, className, ref }: { children: ReactNode; className?: string; ref?: Ref<HTMLDivElement> }) {
  return <div ref={ref} className={cn("flex min-w-0 flex-col gap-2 border-b py-4 first:pt-0 last:border-b-0", className)}>{children}</div>
}

/** The title of a view. It takes the keyboard when the button that led here is gone. */
export function PanelTitle({ children }: { children: ReactNode }) {
  return (
    <h3 data-panel-title="" tabIndex={-1} className="rounded text-[18px] leading-6 font-semibold text-foreground outline-none">
      {children}
    </h3>
  )
}

export function BlockTitle({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h3 id={id} className="text-[14.5px] font-semibold text-foreground">
      {children}
    </h3>
  )
}

export function Small({ children, className, id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <p id={id} className={cn("text-[13px] leading-5 text-muted-foreground", className)}>
      {children}
    </p>
  )
}

/** Something to know about the link, with what to do about it. */
export function Note({
  tone,
  icon: Icon,
  title,
  body,
  actions,
  testId,
}: {
  tone: keyof typeof TONE
  icon: LucideIcon
  title: ReactNode
  body?: ReactNode
  actions?: ReactNode
  testId?: string
}) {
  return (
    <div data-testid={testId} className={cn("flex items-start gap-2.5 rounded-xl border px-3.5 py-3", TONE[tone])}>
      <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", TONE_ICON[tone])} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-[14px] leading-5 font-semibold text-foreground">{title}</p>
        {body && <p className="text-[13px] leading-5 text-foreground/75">{body}</p>}
        {actions && <div className="flex flex-wrap items-center gap-2 pt-1.5">{actions}</div>}
      </div>
    </div>
  )
}

export interface Choice<T extends string> {
  value: T
  label: string
  icon?: LucideIcon
}

/** One of a few answers, side by side. Real radio buttons: the arrow keys move between them. */
export function ChoiceRow<T extends string>({
  options,
  value,
  onChange,
  disabled,
  label,
  labelledBy,
  className,
}: {
  options: readonly Choice<T>[]
  value: T | null
  onChange: (value: T) => void
  disabled?: boolean
  label?: string
  labelledBy?: string
  className?: string
}) {
  const name = useId()
  return (
    <div role="radiogroup" aria-label={label} aria-labelledby={labelledBy} className={cn("grid auto-cols-fr grid-flow-col gap-2", className)}>
      {options.map(({ value: option, label: words, icon: Icon }) => {
        const on = option === value
        return (
          <label
            key={option}
            className={cn(
              "relative flex min-h-10 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-lg border px-2 py-1.5 text-center text-[13.5px] leading-[17px] font-medium text-foreground transition-colors duration-150 motion-reduce:transition-none",
              "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background",
              on ? "border-indigo-600 bg-indigo-50 shadow-[inset_0_0_0_1px_var(--color-indigo-600)] dark:border-indigo-400 dark:bg-indigo-400/15 dark:shadow-[inset_0_0_0_1px_var(--color-indigo-400)]" : "hover:bg-muted",
              disabled && "cursor-not-allowed opacity-50",
            )}
          >
            <input type="radio" name={name} value={option} checked={on} disabled={disabled} onChange={() => onChange(option)} className="absolute inset-0 cursor-[inherit] opacity-0" />
            {Icon && <Icon aria-hidden className={cn("size-4 shrink-0", on ? "text-indigo-600 dark:text-indigo-300" : "text-muted-foreground")} />}
            <span className="min-w-0">{words}</span>
          </label>
        )
      })}
    </div>
  )
}
