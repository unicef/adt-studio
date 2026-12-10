import { Children, isValidElement, useId, type ReactNode } from "react"
import { ChevronRight } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { SegmentedControl, type SegmentedControlOption } from "@/components/ui/segmented-control"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import { useSettingsDialog } from "./dialogContext"

/* ----------------------------------------------------------------------------
 * Options level: groups of rows in bordered cards (Figma kit "SD / Row").
 * A row is a name and one line of help on the left, the control on the right.
 * --------------------------------------------------------------------------*/

/** Shared input look: 36px tall, 8px corners, 14px text. */
export const SD_INPUT = "h-9 rounded-lg px-3 text-[14px] md:text-[14px]"

export function SettingsGroups({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex flex-col gap-6", className)}>{children}</div>
}

export function SettingsGroup({
  title,
  note,
  children,
  id,
}: {
  title: ReactNode
  /** Right-aligned muted note next to the heading. */
  note?: ReactNode
  children: ReactNode
  id?: string
}) {
  const headingId = useId()
  const rows = Children.toArray(children).filter(Boolean)
  return (
    <section id={id} aria-labelledby={headingId} className="flex scroll-mt-6 flex-col gap-2">
      <div className="flex items-baseline gap-2 px-1 text-[13px] text-muted-foreground">
        <h3 id={headingId} className="font-semibold">{title}</h3>
        {note && <p className="min-w-0 flex-1 text-right">{note}</p>}
      </div>
      {/* Not overflow-hidden: pickers that open in place must show over the card's edge. */}
      <div className="flex flex-col divide-y rounded-xl border bg-background [&>*:first-child]:rounded-t-xl [&>*:last-child]:rounded-b-xl">
        {rows.map((row, index) => (isValidElement(row) ? row : <div key={index}>{row}</div>))}
      </div>
    </section>
  )
}

interface RowTextProps {
  label: ReactNode
  help?: ReactNode
  /** Id of the element the label names (the row's control). */
  htmlFor?: string
  labelId?: string
  helpId?: string
  muted?: boolean
}

function RowText({ label, help, htmlFor, labelId, helpId, muted }: RowTextProps) {
  const Label = htmlFor ? "label" : "p"
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <Label id={labelId} htmlFor={htmlFor} className={cn("text-[14px] leading-[18px] font-medium text-foreground", muted && "text-muted-foreground")}>
        {label}
      </Label>
      {help && (
        <p id={helpId} className="text-[13px] leading-4 text-muted-foreground">
          {help}
        </p>
      )}
    </div>
  )
}

export interface SettingsRowProps {
  label: ReactNode
  help?: ReactNode
  /** Control on the right. A render function receives ids to wire the label and help. */
  control?: ReactNode | ((ids: RowIds) => ReactNode)
  /** A field below the label (text field, textarea, list). */
  below?: ReactNode | ((ids: RowIds) => ReactNode)
  id?: string
  className?: string
  muted?: boolean
}

export interface RowIds {
  controlId: string
  labelId: string
  helpId: string
}

/** One setting: name and help on the left, control on the right (or a field below). */
export function SettingsRow({ label, help, control, below, id, className, muted }: SettingsRowProps) {
  const base = useId()
  const ids: RowIds = { controlId: `${base}-control`, labelId: `${base}-label`, helpId: `${base}-help` }
  const renderedControl = typeof control === "function" ? control(ids) : control
  const renderedBelow = typeof below === "function" ? below(ids) : below
  return (
    <div id={id} className={cn("flex scroll-mt-6 flex-col gap-3 px-5 py-3.5", className)}>
      <div className="flex min-h-9 items-center gap-6">
        <RowText
          label={label}
          help={help}
          htmlFor={typeof control === "function" || typeof below === "function" ? ids.controlId : undefined}
          labelId={ids.labelId}
          helpId={help ? ids.helpId : undefined}
          muted={muted}
        />
        {renderedControl != null && <div className="flex shrink-0 items-center gap-2">{renderedControl}</div>}
      </div>
      {renderedBelow}
    </div>
  )
}

/* ---- Row types ------------------------------------------------------------ */

export function SwitchRow({
  label,
  help,
  checked,
  onCheckedChange,
  disabled,
  id,
}: {
  label: ReactNode
  help?: ReactNode
  checked: boolean
  onCheckedChange: (value: boolean) => void
  disabled?: boolean
  id?: string
}) {
  return (
    <SettingsRow
      id={id}
      label={label}
      help={help}
      control={(ids) => (
        <Switch
          id={ids.controlId}
          checked={checked}
          onCheckedChange={onCheckedChange}
          disabled={disabled}
          aria-describedby={help ? ids.helpId : undefined}
        />
      )}
    />
  )
}

export function NumberRow({
  label,
  help,
  value,
  onChange,
  placeholder,
  min = 0,
  max,
  step,
  unit,
  disabled,
  id,
  width = "w-24",
}: {
  label: ReactNode
  help?: ReactNode
  value: string
  onChange: (value: string) => void
  placeholder?: string
  min?: number
  max?: number
  step?: number
  unit?: ReactNode
  disabled?: boolean
  id?: string
  width?: string
}) {
  return (
    <SettingsRow
      id={id}
      label={label}
      help={help}
      control={(ids) => (
        <>
          <Input
            id={ids.controlId}
            type="number"
            min={min}
            max={max}
            step={step}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder}
            disabled={disabled}
            aria-describedby={help ? ids.helpId : undefined}
            className={cn(SD_INPUT, width)}
          />
          {unit && <span className="text-[14px] text-muted-foreground">{unit}</span>}
        </>
      )}
    />
  )
}

/** Two numbers with "to" and a unit (e.g. 100 to 5000 px). */
export function RangeRow({
  label,
  help,
  from,
  to,
  onFromChange,
  onToChange,
  fromLabel,
  toLabel,
  fromPlaceholder,
  toPlaceholder,
  unit,
  id,
}: {
  label: ReactNode
  help?: ReactNode
  from: string
  to: string
  onFromChange: (value: string) => void
  onToChange: (value: string) => void
  /** Accessible names for the two fields (e.g. "Smallest", "Largest"). */
  fromLabel: string
  toLabel: string
  fromPlaceholder?: string
  toPlaceholder?: string
  unit?: ReactNode
  id?: string
}) {
  return (
    <SettingsRow
      id={id}
      label={label}
      help={help}
      control={(ids) => (
        <div role="group" aria-labelledby={ids.labelId} className="flex items-center gap-2">
          <Input
            type="number"
            min={0}
            value={from}
            onChange={(event) => onFromChange(event.target.value)}
            placeholder={fromPlaceholder}
            aria-label={fromLabel}
            className={cn(SD_INPUT, "w-[88px]")}
          />
          <span className="text-[14px] text-muted-foreground">
            <Trans comment="Between two numbers in a range, as in “100 to 5000 px”">to</Trans>
          </span>
          <Input
            type="number"
            min={0}
            value={to}
            onChange={(event) => onToChange(event.target.value)}
            placeholder={toPlaceholder}
            aria-label={toLabel}
            className={cn(SD_INPUT, "w-[88px]")}
          />
          {unit && <span className="text-[14px] text-muted-foreground">{unit}</span>}
        </div>
      )}
    />
  )
}

export function SegmentedRow<T extends string>({
  label,
  help,
  value,
  options,
  onValueChange,
  id,
}: {
  label: ReactNode
  help?: ReactNode
  value: T | ""
  options: SegmentedControlOption<T>[]
  onValueChange: (value: T) => void
  id?: string
}) {
  const dialog = useSettingsDialog()
  return (
    <SettingsRow
      id={id}
      label={label}
      help={help}
      control={(ids) => (
        <SegmentedControl
          options={options}
          value={value}
          onValueChange={onValueChange}
          color={dialog?.hex}
          ariaLabelledBy={ids.labelId}
          className="[&_button]:whitespace-nowrap"
        />
      )}
    />
  )
}

export interface SelectRowOption {
  value: string
  label: ReactNode
}

/** A select, 240px wide. Use `control` on SettingsRow for richer pickers. */
export function SelectRow({
  label,
  help,
  value,
  options,
  onValueChange,
  placeholder,
  disabled,
  id,
  width = "w-60",
}: {
  label: ReactNode
  help?: ReactNode
  value: string
  options: SelectRowOption[]
  onValueChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  id?: string
  width?: string
}) {
  return (
    <SettingsRow
      id={id}
      label={label}
      help={help}
      control={(ids) => (
        <Select value={value} onValueChange={onValueChange} disabled={disabled}>
          <SelectTrigger
            id={ids.controlId}
            aria-describedby={help ? ids.helpId : undefined}
            className={cn(SD_INPUT, width, "text-left")}
          >
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    />
  )
}

/* ---- Pills and the "open" row ------------------------------------------- */

export type PillKind = "default" | "edited" | "optional" | "off" | "read-only"

export function StatusPill({ kind, children }: { kind: PillKind; children?: ReactNode }) {
  const text =
    children ??
    (kind === "edited" ? (
      <Trans comment="Pill: this AI instruction or list was changed for this book">Edited</Trans>
    ) : kind === "optional" ? (
      <Trans comment="Pill: this setting is optional">Optional</Trans>
    ) : kind === "off" ? (
      <Trans comment="Pill: this feature is switched off">Off</Trans>
    ) : kind === "read-only" ? (
      <Trans comment="Pill: this AI instruction can be read but not changed">Read only</Trans>
    ) : (
      <Trans comment="Pill: this AI instruction or list is the default one">Default</Trans>
    ))
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[12px] font-medium whitespace-nowrap",
        kind === "edited"
          ? "bg-[color-mix(in_oklab,var(--sd-accent)_10%,var(--background))] text-(--sd-accent)"
          : "bg-muted text-muted-foreground",
      )}
    >
      {text}
    </span>
  )
}

/**
 * Goes one level down: an AI instruction, a list or a table. With `tab`, it opens that
 * level of the dialog; with `onOpen`, it runs a custom action instead.
 */
export function OpenRow({
  label,
  help,
  pill,
  value,
  tab,
  onOpen,
  id,
  disabled,
}: {
  label: ReactNode
  help?: ReactNode
  /** Default / Edited / Off … pill. */
  pill?: ReactNode
  /** A short value shown instead of (or before) the pill, e.g. "3 languages". */
  value?: ReactNode
  tab?: string
  onOpen?: () => void
  id?: string
  disabled?: boolean
}) {
  const dialog = useSettingsDialog()
  const helpId = useId()
  const open = onOpen ?? (tab && dialog ? () => dialog.open(tab) : undefined)
  return (
    <button
      type="button"
      id={id}
      onClick={open}
      disabled={disabled || !open}
      aria-describedby={help ? helpId : undefined}
      className="group flex w-full scroll-mt-6 items-center gap-6 px-5 py-3.5 text-left transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-(--sd-accent) focus-visible:ring-inset disabled:cursor-not-allowed disabled:opacity-60"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[14px] leading-[18px] font-medium text-foreground">{label}</span>
        {help && (
          <span id={helpId} className="text-[13px] leading-4 text-muted-foreground">
            {help}
          </span>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-2.5">
        {value != null && <span className="text-[13px] text-muted-foreground">{value}</span>}
        {pill}
        <ChevronRight aria-hidden className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
      </span>
    </button>
  )
}

/** A short line of help that sits above a list or table one level down. */
export function LevelIntro({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center gap-4">
      <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">{children}</p>
      {action}
    </div>
  )
}
