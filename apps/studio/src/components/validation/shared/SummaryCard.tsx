import { cn } from "@/lib/utils"

/** A figure with its label; a button when it filters what is shown. */
export function SummaryCard({
  label,
  value,
  tone = "default",
  active = false,
  onClick,
  title,
  detail,
}: {
  label: React.ReactNode
  value: number | string
  tone?: "default" | "error" | "warning" | "caution" | "success" | "info" | "muted"
  active?: boolean
  onClick?: () => void
  /** What a click does, as the button's tooltip. */
  title?: string
  /** A second, smaller line under the value. */
  detail?: React.ReactNode
}) {
  const toneClass =
    tone === "error"
      ? "border-red-500 bg-muted/40"
      : tone === "warning"
        ? "border-orange-500 bg-muted/40"
        : tone === "caution"
          ? "border-yellow-500 bg-muted/40"
          : tone === "success"
            ? "border-emerald-500 bg-muted/40"
            : tone === "info"
              ? "border-blue-500 bg-muted/40"
              : tone === "muted"
                ? "border-gray-400 bg-muted/40"
                : "bg-card"

  const classes = cn(
    "min-w-[7rem] rounded-lg border-2 px-3 py-2 text-left transition-colors",
    toneClass,
    onClick ? "cursor-pointer hover:border-primary/40 hover:bg-muted/60" : "",
    active ? "ring-2 ring-primary/35 border-primary/40" : "",
  )

  const content = (
    <>
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      {detail ? <div className="text-[11px] text-muted-foreground">{detail}</div> : null}
    </>
  )

  if (onClick) {
    return (
      <button type="button" className={classes} title={title} onClick={onClick}>
        {content}
      </button>
    )
  }

  return <div className={classes}>{content}</div>
}
