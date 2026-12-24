import { useId, useState } from "react"
import { Trans } from "@lingui/react/macro"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"
import { CopyButton } from "./CopyButton"

/** The server's own words, closed until they are asked for, with Copy for a bug report. */
export function ErrorDetails({ message, align = "center" }: { message: string; align?: "center" | "start" }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  return (
    <div className={cn("w-full max-w-[560px] text-left", open && "rounded-xl border border-red-200 bg-card px-3.5 py-2.5 dark:border-red-500/40")}>
      <div className={cn("flex min-h-7 items-center gap-3", open ? "justify-between" : align === "center" && "justify-center")}>
        <ErrorDetailsToggle open={open} panelId={panelId} onToggle={() => setOpen(!open)} className="rounded-sm text-[12.5px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        {open && <CopyButton value={message} className="h-7 text-[12.5px]"><Trans>Copy</Trans></CopyButton>}
      </div>
      <ErrorText id={panelId} open={open} message={message} />
    </div>
  )
}

export function ErrorDetailsToggle({ open, panelId, onToggle, className }: { open: boolean; panelId: string; onToggle: () => void; className?: string }) {
  return (
    <button type="button" aria-expanded={open} aria-controls={panelId} onClick={onToggle} className={cn("inline-flex cursor-pointer items-center gap-1.5", className)}>
      <ChevronDown aria-hidden className={cn("size-3.5 transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")} />
      {open ? <Trans>Hide error details</Trans> : <Trans>Show error details</Trans>}
    </button>
  )
}

export function ErrorText({ id, open, message }: { id: string; open: boolean; message: string }) {
  return (
    <p id={id} hidden={!open} className="mt-1.5 max-h-40 overflow-y-auto font-mono text-[12px] leading-[18px] break-words whitespace-pre-line text-red-700 dark:text-red-300">
      {message}
    </p>
  )
}
