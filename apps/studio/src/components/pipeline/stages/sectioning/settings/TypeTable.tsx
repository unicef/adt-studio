import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

/*
 * Tables one level down in the step settings dialog (Figma "Sectioning · Section types"):
 * a rounded bordered card, a muted head row with 12px semibold column names, and rows
 * split by dividers. Column widths are shared so every table lines up the same way.
 */

export const TYPE_COL = {
  use: "w-10 shrink-0",
  type: "w-[200px] shrink-0",
  what: "min-w-0 flex-1",
  layout: "w-[150px] shrink-0",
  action: "w-7 shrink-0",
} as const

export interface TypeTableColumn {
  key: string
  label?: ReactNode
  className: string
}

export function TypeTable({
  columns,
  label,
  children,
}: {
  columns: TypeTableColumn[]
  /** Accessible name of the table. */
  label: string
  children: ReactNode
}) {
  return (
    <div role="table" aria-label={label} className="flex flex-col overflow-hidden rounded-xl border bg-background">
      <div role="row" className="flex items-center gap-4 bg-muted px-4 py-2">
        {columns.map((column) => (
          <div
            key={column.key}
            role="columnheader"
            className={cn("text-[12px] font-semibold text-muted-foreground", column.className)}
          >
            {column.label}
          </div>
        ))}
      </div>
      {children}
    </div>
  )
}

export function TypeTableRow({
  children,
  className,
  dimmed,
}: {
  children: ReactNode
  className?: string
  /** The type is hidden from the AI: the whole row fades. */
  dimmed?: boolean
}) {
  return (
    <div role="row" className={cn("group flex min-h-[52px] items-center gap-4 border-t px-4 py-2.5", dimmed && "opacity-50", className)}>
      {children}
    </div>
  )
}

export function TypeCell({ className, children }: { className: string; children?: ReactNode }) {
  return (
    <div role="cell" className={cn("flex items-center", className)}>
      {children}
    </div>
  )
}

/** The type key in mono; crossed out and muted when it is left out. */
export function TypeKey({ children, off }: { children: ReactNode; off?: boolean }) {
  return (
    <span
      className={cn(
        "min-w-0 truncate font-mono text-[12.5px]",
        off ? "text-muted-foreground line-through" : "text-foreground",
      )}
    >
      {children}
    </span>
  )
}

/**
 * The "What it is" text. It reads as plain text, two lines at most like the Figma table,
 * and opens as a field to edit when clicked or focused.
 */
export function DescriptionField({
  value,
  onChange,
  label,
  muted,
}: {
  value: string
  onChange: (value: string) => void
  label: string
  muted?: boolean
}) {
  const { t } = useLingui()
  const [editing, setEditing] = useState(false)
  const tone = muted ? "text-muted-foreground" : "text-foreground"
  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        onFocus={() => setEditing(true)}
        aria-label={label}
        title={value || undefined}
        className={cn(
          "w-full rounded-lg border border-transparent px-2 py-1.5 text-left text-[13px] leading-[1.35] transition-colors outline-none hover:border-input",
          tone,
        )}
      >
        <span className={cn("line-clamp-2", !value && "text-muted-foreground")}>{value || t`Say what it is…`}</span>
      </button>
    )
  }
  return (
    <textarea
      autoFocus
      value={value}
      rows={1}
      onChange={(event) => onChange(event.target.value.replace(/\n/g, " "))}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
      onBlur={() => setEditing(false)}
      aria-label={label}
      placeholder={t`Say what it is…`}
      className={cn(
        "field-sizing-content min-h-8 w-full resize-none rounded-lg border border-input bg-background px-2 py-1.5 text-[13px] leading-[1.35] outline-none focus-visible:ring-2 focus-visible:ring-(--sd-accent)/30",
        tone,
      )}
    />
  )
}

/** The row at the bottom of a table where a new type is typed in. */
export function AddTypeRow({
  keyValue,
  description,
  onKeyChange,
  onDescriptionChange,
  onAdd,
  onCancel,
  exists,
  leading,
}: {
  keyValue: string
  description: string
  onKeyChange: (value: string) => void
  onDescriptionChange: (value: string) => void
  onAdd: () => void
  onCancel: () => void
  /** The typed key is already in the table. */
  exists: boolean
  /** Keeps the columns aligned when the table has a "Use" column. */
  leading?: boolean
}) {
  const { t } = useLingui()
  const keyRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    keyRef.current?.focus()
  }, [])
  const canAdd = keyValue.trim().length > 0 && !exists
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && canAdd) onAdd()
  }
  return (
    <div role="row" className="flex items-center gap-4 border-t bg-muted/30 px-4 py-2.5">
      {leading && <div role="cell" className={TYPE_COL.use} />}
      <div role="cell" className={TYPE_COL.type}>
        <Input
          ref={keyRef}
          value={keyValue}
          onChange={(event) => onKeyChange(event.target.value)}
          onKeyDown={onKeyDown}
          aria-label={t`New type name`}
          aria-invalid={exists || undefined}
          placeholder={t`new_type_name`}
          className="h-8 rounded-lg px-2 font-mono text-[12.5px] md:text-[12.5px]"
        />
      </div>
      <div role="cell" className={cn("flex items-center gap-2", TYPE_COL.what)}>
        <Input
          value={description}
          onChange={(event) => onDescriptionChange(event.target.value)}
          onKeyDown={onKeyDown}
          aria-label={t`What the new type is`}
          placeholder={t`Say what it is…`}
          className="h-8 rounded-lg px-2 text-[13px] md:text-[13px]"
        />
        <Button type="button" size="sm" variant="outline" className="h-8 shrink-0 rounded-lg text-[13px]" onClick={onAdd} disabled={!canAdd}>
          <Trans>Add</Trans>
        </Button>
        <Button type="button" size="sm" variant="ghost" className="h-8 shrink-0 rounded-lg text-[13px]" onClick={onCancel}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
    </div>
  )
}

/** A short line under the table when there is nothing to list. */
export function EmptyTableRow({ children }: { children: ReactNode }) {
  return (
    <div role="row" className="border-t px-4 py-6 text-center text-[13px] text-muted-foreground">
      <span role="cell">{children}</span>
    </div>
  )
}

/** The "Add a type" button on the intro line. */
export function AddTypeButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <Button type="button" variant="outline" size="sm" className="h-8 shrink-0 rounded-lg px-3 text-[13px]" onClick={onClick} disabled={disabled}>
      <Trans>Add a type</Trans>
    </Button>
  )
}

/** Turns a typed name into a type key: lower case, spaces as underscores. */
export function toTypeKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "_")
}
