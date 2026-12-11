import { useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { X } from "lucide-react"
import { Toggle } from "@/components/ui/toggle"
import { Count } from "./Count"

export interface ToCheck {
  /** null while not known yet (never drawn as 0). */
  count: number | null
  /** The grid shows only those pages. */
  active: boolean
  onToggle: () => void
}

/** The amber "n to check" pill of the status line: pressed, the grid shows only the pages to check (✕ shows all again). */
export function ToCheckChip({ toCheck }: { toCheck: ToCheck & { count: number } }) {
  const { t } = useLingui()
  const words = t`${plural(toCheck.count, { one: "# to check", other: "# to check" })}`
  return (
    <Toggle
      variant="attention"
      size="xs"
      pressed={toCheck.active}
      onPressedChange={toCheck.onToggle}
      title={toCheck.active ? t`Show all pages` : t`Show only the pages to check`}
      className="h-7 shrink-0 px-2.5 text-[12px]"
      data-to-check-chip=""
    >
      {/* The words fade in place when the count changes. */}
      <Count value={words} />
      {toCheck.active && <X aria-hidden className="size-3 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-75 motion-safe:duration-150" />}
    </Toggle>
  )
}
