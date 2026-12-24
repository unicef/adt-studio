import type { ReactNode } from "react"
import { FileWarning, Scissors, type LucideIcon } from "lucide-react"
import { Trans } from "@lingui/react/macro"

/** Why the Accessibility check has no findings to show, in their place, with the way out. */
function CheckProblem({ icon: Icon, title, body, details, action, onAction, disabled }: { icon: LucideIcon; title: ReactNode; body: ReactNode; details?: string; action: ReactNode; onAction: () => void; disabled?: boolean }) {
  return (
    <div role="status" className="flex min-h-[320px] flex-col items-center justify-center gap-3 rounded-2xl border-[1.5px] border-dashed px-6 py-10 text-center">
      <span aria-hidden className="grid size-11 place-items-center rounded-xl bg-muted text-muted-foreground">
        <Icon className="size-5" />
      </span>
      <p className="text-[16px] font-semibold text-foreground">{title}</p>
      <p className="max-w-[56ch] text-[14px] leading-relaxed text-pretty text-muted-foreground">{body}</p>
      {details && <p className="max-w-[72ch] font-mono text-[12px] break-words text-muted-foreground">{details}</p>}
      <button
        type="button"
        onClick={onAction}
        disabled={disabled}
        className="mt-1 h-9 rounded-lg border bg-card px-3.5 text-[14px] font-medium text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
      >
        {action}
      </button>
    </div>
  )
}

export function AllPrunedProblem({ onOpenStoryboard }: { onOpenStoryboard: () => void }) {
  return (
    <CheckProblem
      icon={Scissors}
      title={<Trans>Every page is pruned</Trans>}
      body={<Trans>Every section in the Storyboard is pruned, so there's nothing to package or check. Restore at least one section to continue.</Trans>}
      action={<Trans>Review pruned sections</Trans>}
      onAction={onOpenStoryboard}
    />
  )
}

export function UnreadableReportProblem({ error, onCheck, disabled }: { error: string; onCheck: () => void; disabled: boolean }) {
  return (
    <CheckProblem
      icon={FileWarning}
      title={<Trans>Couldn't read the last check</Trans>}
      body={<Trans>The report on disk can't be opened. Check again to write a fresh one.</Trans>}
      details={error}
      action={<Trans>Check again</Trans>}
      onAction={onCheck}
      disabled={disabled}
    />
  )
}
