import { useId, type ReactNode } from "react"
import { FieldLabelIdContext } from "@/components/ui/segmented-control"
import { cn } from "@/lib/utils"
import { TryThis } from "../nr-canvas/TryThis"
import { WasChip } from "./WasChip"

export function SettingsCard({
  title,
  description,
  className,
  children,
}: {
  title?: ReactNode
  description?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <div
      data-settings-card=""
      className={cn(
        "flex flex-col gap-5 rounded-xl border border-border bg-card p-5",
        className
      )}
    >
      {(title || description) && (
        <div className="flex flex-col gap-1">
          {title && (
            <h3 className="text-[15px] font-semibold text-foreground tracking-tight min-[2400px]:text-[17px]">{title}</h3>
          )}
          {description && (
            <p className="text-[12.5px] text-muted-foreground leading-relaxed min-[2400px]:text-[14px]">
              {description}
            </p>
          )}
        </div>
      )}

      <div className="flex flex-col gap-5">{children}</div>
    </div>
  )
}

export function SettingsField({
  label,
  labelAction,
  hint,
  htmlFor,
  suggest,
  was,
  children,
}: {
  label: ReactNode
  labelAction?: ReactNode
  hint?: ReactNode
  htmlFor?: string
  /** The key a nothing-found outcome uses to tag this setting "Try this". */
  suggest?: string
  /** In Settings: what the unsaved change replaces ("Was Standard"). */
  was?: string | null
  children: ReactNode
}) {
  // Composite controls inside (radio groups) name themselves with this id.
  const labelId = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1">
        {/* A heading too, so the settings show in the page outline (the label still names the control). */}
        <h3 className="contents">
          <label
            id={labelId}
            htmlFor={htmlFor}
            className="text-sm font-semibold leading-5 text-foreground min-[2400px]:text-[16px] min-[2400px]:leading-6"
          >
            {label}
          </label>
        </h3>
        <WasChip>{was}</WasChip>
        {labelAction}
        {suggest && <TryThis setting={suggest} />}
      </div>
      <FieldLabelIdContext.Provider value={labelId}>
        {children}
      </FieldLabelIdContext.Provider>
      {hint && <p className="text-xs text-muted-foreground leading-relaxed min-[2400px]:text-[14px]">{hint}</p>}
    </div>
  )
}
