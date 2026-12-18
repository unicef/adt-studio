import { type ReactNode, type Ref } from "react"
import { Trans } from "@lingui/react/macro"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"

export const RESCALE_MS = 450

export const RESCALE = "duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"

export function Fold({ open, id, children, className }: { open: boolean; id?: string; children: ReactNode; className?: string }) {
  return (
    <div id={id} className={cn("grid transition-[grid-template-rows,opacity]", RESCALE, open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0", className)} aria-hidden={!open || undefined} inert={!open || undefined}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  )
}

export function OthersToggle({ ref, open, onToggle, controls }: { ref?: Ref<HTMLButtonElement>; open: boolean; onToggle: () => void; controls: string }) {
  return (
    <div className="border-t border-border pt-2">
      <button
        ref={ref}
        type="button"
        aria-expanded={open}
        aria-controls={controls}
        onClick={onToggle}
        className="group -mx-3 flex w-[calc(100%+1.5rem)] items-center gap-3 rounded-[14px] px-3 py-2.5 text-left transition-colors duration-150 hover:bg-[var(--lc-stage,var(--muted))] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
      >
        <span className="flex flex-col">
          <span className="text-[15px] font-medium text-foreground">
            <Trans>Other options</Trans>
          </span>
          <span className="text-[13px] text-muted-foreground">{open ? <Trans>Pick one if it fits your book better.</Trans> : <Trans>Most books keep the recommended one.</Trans>}</span>
        </span>
        <ChevronDown aria-hidden className={cn("ml-auto size-5 shrink-0 text-muted-foreground transition-transform duration-300 group-hover:text-foreground", open && "rotate-180")} />
      </button>
    </div>
  )
}
