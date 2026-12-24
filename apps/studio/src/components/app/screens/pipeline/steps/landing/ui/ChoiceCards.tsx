import type { ComponentType, ReactNode, SVGProps } from "react"
import { Check } from "lucide-react"
import { cn } from "@/lib/utils"

export interface ChoiceCard<T extends string> {
  value: T
  Icon: ComponentType<SVGProps<SVGSVGElement> & { className?: string }>
  label: ReactNode
  description: ReactNode
}

/** One choice as cards side by side, for the wide Settings window (the start page's column lists the same options). */
export function ChoiceCards<T extends string>({ name, labelledBy, options, value, onChange }: { name: string; labelledBy: string; options: readonly ChoiceCard<T>[]; value: string; onChange: (value: T) => void }) {
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className="grid grid-cols-3 gap-2.5">
      {options.map(({ value: option, Icon, label, description }) => {
        const checked = option === value
        return (
          <label
            key={option}
            className={cn(
              "relative flex cursor-pointer flex-col gap-2.5 rounded-xl border p-3.5 transition-colors duration-100 has-focus-visible:ring-2 has-focus-visible:ring-[color:var(--ring)] has-focus-visible:ring-offset-2 has-focus-visible:ring-offset-background",
              checked ? "border-[color:var(--accent-color)] bg-[var(--accent-color-soft)]" : "border-border bg-card hover:bg-muted/60",
            )}
          >
            <input type="radio" name={name} value={option} checked={checked} onChange={() => onChange(option)} className="sr-only" />
            <span className="flex items-start justify-between">
              <span aria-hidden className={cn("grid size-8 place-items-center rounded-md", checked ? "bg-[var(--accent-color)] text-white" : "bg-muted text-muted-foreground")}>
                <Icon className="size-4" strokeWidth={2} />
              </span>
              <span
                aria-hidden
                className={cn("grid size-4 place-items-center rounded-full border", checked ? "border-[color:var(--accent-color)] bg-[var(--accent-color)] text-white" : "border-muted-foreground/50 bg-background")}
              >
                {checked && <Check className="size-3" strokeWidth={2.5} />}
              </span>
            </span>
            <span className="flex flex-col gap-1">
              <span className={cn("flex items-center gap-1.5 text-[14px] leading-[18px] font-semibold", checked ? "text-[color:var(--accent-ink)]" : "text-foreground")}>{label}</span>
              <span className="text-[13px] leading-[17px] text-muted-foreground">{description}</span>
            </span>
          </label>
        )
      })}
    </div>
  )
}
