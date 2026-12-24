import type { ReactNode } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"

/** Over the page: its name, why it shows, and the arrows to the next place. */
export function PageHead({ title, sub, previous, next, actions }: { title: ReactNode; sub: ReactNode; previous?: PageStep; next?: PageStep; actions?: ReactNode }) {
  return (
    <header className="flex h-10 shrink-0 items-center gap-2 px-2">
      <h2 className="text-[16px] font-semibold whitespace-nowrap text-foreground">{title}</h2>
      <span className="min-w-0 truncate text-[14px] text-muted-foreground tabular-nums">{sub}</span>
      <span className="flex-1" />
      {actions}
      {previous && (
        <StepButton label={previous.label} disabled={!previous.go} onClick={() => previous.go?.()}>
          <ChevronLeft className="size-4" />
        </StepButton>
      )}
      {next && (
        <StepButton label={next.label} disabled={!next.go} onClick={() => next.go?.()}>
          <ChevronRight className="size-4" />
        </StepButton>
      )}
    </header>
  )
}

export interface PageStep {
  label: string
  /** Without it the arrow is off: there is no other place on that side. */
  go?: () => void
}

export function StepButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-8 place-items-center rounded-md text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-35"
    >
      {children}
    </button>
  )
}
