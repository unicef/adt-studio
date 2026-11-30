import { useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { Check, ChevronsUpDown } from "lucide-react"
import { READER_SIZES, type ReaderSizeValue } from "@adt/types"
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { formatSize, parseSize, type SizeScale } from "../lib/size-value"

interface SizeComboboxProps {
  label: string
  value: ReaderSizeValue | undefined
  scale: SizeScale
  onChange: (value: ReaderSizeValue) => void
}

export function SizeCombobox({ label, value, scale, onChange }: SizeComboboxProps) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState<string | null>(null)
  const presetLabels = { sm: t`Small`, md: t`Medium`, lg: t`Large` }
  const invalid = text !== null && parseSize(text, scale) === null
  const selected = value ?? "md"
  const { min, max, unit } = scale

  const commit = () => {
    if (text === null) return
    const parsed = parseSize(text, scale)
    if (parsed === null) return
    onChange(parsed)
    setText(null)
  }

  const pick = (next: ReaderSizeValue) => {
    onChange(next)
    setText(null)
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div className={cn("flex h-8 w-full items-center rounded-md border bg-background focus-within:ring-2 focus-within:ring-ring/40", invalid && "border-red-400")}>
          <input
            role="combobox"
            aria-label={label}
            aria-expanded={open}
            aria-invalid={invalid || undefined}
            value={text ?? formatSize(value, scale)}
            onChange={(e) => setText(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit()
              if (e.key === "Escape") setText(null)
              if (e.key === "ArrowDown") setOpen(true)
            }}
            className="h-full min-w-0 flex-1 bg-transparent px-2 font-mono text-xs outline-none"
          />
          <span className="truncate px-1 text-[11px] text-muted-foreground">
            {typeof selected === "string" ? presetLabels[selected] : t`Custom`}
          </span>
          <PopoverTrigger asChild>
            <button type="button" aria-label={t`Show sizes`} className="flex h-full w-7 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground">
              <ChevronsUpDown className="h-3.5 w-3.5" />
            </button>
          </PopoverTrigger>
        </div>
      </PopoverAnchor>
      <PopoverContent align="start" sideOffset={4} className="w-[var(--radix-popover-trigger-width)] min-w-48 p-1" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div role="listbox" aria-label={label}>
          {READER_SIZES.map((size) => (
            <button
              key={size}
              type="button"
              role="option"
              aria-selected={selected === size}
              onClick={() => pick(size)}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-accent"
            >
              <span className="w-4 shrink-0">{selected === size ? <Check className="h-3.5 w-3.5 text-purple-700" /> : null}</span>
              <span className="flex-1">{presetLabels[size]}</span>
              <span className="font-mono text-muted-foreground">{formatSize(size, scale)}</span>
            </button>
          ))}
        </div>
      </PopoverContent>
      {invalid ? <p className="mt-1 text-[11px] text-red-600">{t`Use a value from ${min} to ${max}${unit}.`}</p> : null}
    </Popover>
  )
}
