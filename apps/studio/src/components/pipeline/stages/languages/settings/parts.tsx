import { Children, isValidElement, useId, useState, type ReactNode } from "react"
import { useLevelHeading, useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { SettingsRow } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { SegmentedControl, type SegmentedControlOption } from "@/components/ui/segmented-control"
import { cn } from "@/lib/utils"

/*
 * Small pieces the Languages and Read aloud settings share on top of the dialog kit.
 */

/**
 * The kit's group card, without clipping: the language and model pickers here open their
 * lists inline (not in a portal), and the kit card's `overflow-hidden` would cut them off.
 * Rounded corners are kept by rounding the first and last rows instead.
 */
export function UnclippedGroup({
  title,
  note,
  children,
}: {
  title: ReactNode
  note?: ReactNode
  children: ReactNode
}) {
  const headingId = useId()
  const rows = Children.toArray(children).filter(Boolean)
  return (
    <section aria-labelledby={headingId} className="flex scroll-mt-6 flex-col gap-2">
      <div className="flex items-baseline gap-2 px-1 text-[13px] text-muted-foreground">
        <h3 id={headingId} className="font-semibold">{title}</h3>
        {note && <p className="min-w-0 flex-1 text-right">{note}</p>}
      </div>
      <div className="flex flex-col divide-y rounded-xl border bg-background [&>*:first-child]:rounded-t-[11px] [&>*:last-child]:rounded-b-[11px]">
        {rows.map((row, index) => (isValidElement(row) ? row : <div key={index}>{row}</div>))}
      </div>
    </section>
  )
}

/** Sets the dialog header while the level that renders it is on screen. */
export function LevelHeading({ title, subtitle }: { title: ReactNode; subtitle?: ReactNode }) {
  useLevelHeading(title, subtitle)
  return null
}

/**
 * The levels visited so far. Editors that keep their own unsaved draft stay mounted (and
 * hidden) after a visit, so going back to the options level does not throw the draft away.
 */
export function useVisitedLevels(tab: string): Set<string> {
  const [visited, setVisited] = useState<Set<string>>(() => new Set([tab]))
  if (!visited.has(tab)) {
    const next = new Set(visited)
    next.add(tab)
    setVisited(next)
    return next
  }
  return visited
}

/** A level that stays mounted once visited; hidden while another level is on screen. */
export function KeptLevel({ active, children }: { active: boolean; children: ReactNode }) {
  return (
    <div hidden={!active} className={cn(active && "flex flex-col gap-6")}>
      {children}
    </div>
  )
}

/** Textarea in the kit's input look. */
export const SD_TEXTAREA =
  "w-full resize-y rounded-lg border border-input bg-background px-3 py-2.5 text-[14px] leading-relaxed shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"

/** One-line warning under a row or table. */
export function Warning({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("text-[13px] text-amber-700 dark:text-amber-500", className)}>{children}</p>
}

/**
 * The kit's segmented row with a set width. The kit row sizes the control to its labels,
 * which leaves short labels ("Light", "Low") with no padding between them.
 */
export function SegmentedSettingRow<T extends string>({
  label,
  help,
  value,
  options,
  onValueChange,
  width = "w-60",
}: {
  label: ReactNode
  help?: ReactNode
  value: T | ""
  options: SegmentedControlOption<T>[]
  onValueChange: (value: T) => void
  width?: string
}) {
  const dialog = useSettingsDialog()
  return (
    <SettingsRow
      label={label}
      help={help}
      control={(ids) => (
        <SegmentedControl
          options={options}
          value={value}
          onValueChange={onValueChange}
          color={dialog?.hex}
          ariaLabelledBy={ids.labelId}
          className={width}
        />
      )}
    />
  )
}
