import { useId, type ReactNode } from "react"
import { BrandedSwitch } from "@/components/ui/branded-switch"
import { FOCUS_RING_CLASSES } from "@/components/ui/segmented-control"
import { cn } from "@/lib/utils"

export function ToggleCard({
  title,
  description,
  checked,
  onCheckedChange,
  disabled = false,
  className,
}: {
  title: ReactNode
  description: ReactNode
  checked: boolean
  onCheckedChange: (next: boolean) => void
  disabled?: boolean
  className?: string
}) {
  const id = useId()
  const titleId = `${id}-title`
  const subtitleId = `${id}-subtitle`

  const toggle = () => {
    if (disabled) return
    onCheckedChange(!checked)
  }

  return (
    <div
      data-settings-card=""
      role="switch"
      id={id}
      aria-checked={checked}
      aria-disabled={disabled}
      aria-labelledby={titleId}
      aria-describedby={subtitleId}
      tabIndex={disabled ? -1 : 0}
      onClick={toggle}
      onKeyDown={(e) => {
        if (disabled) return
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault()
          toggle()
        }
      }}
      className={cn(
        "flex w-full select-none items-center justify-center gap-2.5 rounded-lg border px-4 py-3 shadow-sm",
        "transition-[color,background-color,border-color,scale] duration-100 ease-out",
        "bg-card border-border",
        FOCUS_RING_CLASSES,
        disabled
          ? "cursor-not-allowed opacity-60"
          : "cursor-pointer hover:bg-muted/60 hover:border-input active:scale-[0.98] motion-reduce:active:scale-100",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col items-start justify-center gap-0.5">
        <p
          id={titleId}
          className="select-none text-sm font-semibold leading-5 text-foreground"
        >
          {title}
        </p>
        <p
          id={subtitleId}
          className="w-full select-none text-xs font-normal leading-4 text-muted-foreground"
        >
          {description}
        </p>
      </div>
      <BrandedSwitch checked={checked} decorative disabled={disabled} />
    </div>
  )
}
