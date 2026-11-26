import { useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { ChevronDown } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { usePersistConfig } from "@/hooks/use-persist-config"

/**
 * The Pages lens action (extract-sectioning design §3.2, §2.7 "Pages to use"): `PDF pages 1–11 of 12 ▾` opens the
 * range, the cost in one line, and **Read pages a–b**, which saves the range and asks to read the PDF again (the
 * stage's own re-run confirm, so nothing runs without the user's OK).
 */
export function PageRangePopover({
  label,
  start,
  end,
  total,
  open,
  onOpenChange,
  onRead,
  disabled,
}: {
  label: string
  start: number
  end: number
  total: number
  open: boolean
  onOpenChange: (open: boolean) => void
  onRead: () => void
  disabled?: boolean
}) {
  const { t } = useLingui()
  const persist = usePersistConfig(label)
  const [from, setFrom] = useState(start)
  const [to, setTo] = useState(end)
  const [synced, setSynced] = useState(`${start}-${end}`)
  if (synced !== `${start}-${end}`) {
    setSynced(`${start}-${end}`)
    setFrom(start)
    setTo(end)
  }
  const valid = from >= 1 && to <= total && from <= to
  const field = "h-8 w-16 rounded-md border bg-card px-2 text-center font-mono text-[13px] tabular-nums focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button type="button" disabled={total === 0} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border bg-card px-2.5 text-[12px] font-medium text-foreground hover:bg-muted disabled:opacity-50">
          {t`PDF pages ${start}–${end} of ${total}`}
          <ChevronDown aria-hidden className="size-3.5 opacity-70" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="flex w-80 flex-col gap-3 p-4">
        <p className="text-[13px] font-semibold text-foreground">
          <Trans>Pages to use</Trans>
        </p>
        <p className="text-[12px] leading-relaxed text-muted-foreground">
          <Trans>Leave out pages you do not want in the book, like blank pages at the end.</Trans>
        </p>
        <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
          <input type="number" min={1} max={total} value={from} onChange={(event) => setFrom(Number(event.target.value))} aria-label={t`First PDF page`} className={field} />
          <Trans>to</Trans>
          <input type="number" min={1} max={total} value={to} onChange={(event) => setTo(Number(event.target.value))} aria-label={t`Last PDF page`} className={field} />
          <span>{t`of ${total}`}</span>
        </div>
        <p className="text-[12px] text-muted-foreground">
          <Trans>Reading again rebuilds everything made from this book.</Trans>
        </p>
        <button
          type="button"
          disabled={!valid || disabled || (from === start && to === end)}
          onClick={() => {
            persist({ start_page: from, end_page: to })
            onOpenChange(false)
            onRead()
          }}
          className="h-9 rounded-lg bg-[color:var(--chrome-hex)] px-3 text-[13px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
        >
          {t`Read pages ${from}–${to}`}
        </button>
      </PopoverContent>
    </Popover>
  )
}
