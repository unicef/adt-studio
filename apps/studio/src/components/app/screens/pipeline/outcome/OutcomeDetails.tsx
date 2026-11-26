import { useState } from "react"
import { Check, ChevronDown, Copy } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

export const QUIET =
  "flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"

/** The raw text with Copy. Shared by the popover and the open-in-place card. */
export function DetailsText({ details }: { details: string }) {
  const { t } = useLingui()
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard?.writeText(details).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <div className="flex flex-col gap-2">
      <pre className="max-h-[40vh] min-w-0 overflow-auto rounded-lg bg-muted/60 p-2.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap break-words text-foreground/85">{details}</pre>
      <button type="button" onClick={copy} aria-label={t`Copy details`} className={cn(QUIET, "self-end")}>
        {copied ? <Check aria-hidden className="size-3.5" /> : <Copy aria-hidden className="size-3.5" />}
        {copied ? <Trans>Copied</Trans> : <Trans>Copy</Trans>}
      </button>
    </div>
  )
}

/**
 * Details (design §2.2): a button that opens the technical text in a popover. It never pushes the page;
 * Esc closes it and returns focus to the button (Radix).
 */
export function OutcomeDetails({ details, title, className }: { details: string; title: string; className?: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={cn(QUIET, "data-[state=open]:bg-muted data-[state=open]:text-foreground", className)}>
          <Trans>Details</Trans>
          <ChevronDown aria-hidden className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} aria-label={title} className="flex w-[min(520px,calc(100vw-32px))] flex-col gap-2 p-3">
        <p className="text-[12.5px] font-semibold text-foreground">{title}</p>
        <DetailsText details={details} />
      </PopoverContent>
    </Popover>
  )
}
