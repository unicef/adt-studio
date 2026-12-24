import { Trans } from "@lingui/react/macro"
import { AlertTriangle, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { SharingScreenState } from "../useSharingScreen"
import { Note, QUIET } from "./parts"

/** The book's sharing couldn't be read, or its link didn't come back with it. */
export function TroublePanel({ screen }: { screen: SharingScreenState }) {
  const missing = screen.view === "link-missing"
  return (
    <Note
      tone="attention"
      icon={AlertTriangle}
      testId={missing ? "sharing-link-missing" : "sharing-check-failed"}
      title={missing ? <Trans>We couldn't find this book's link</Trans> : <Trans>We couldn't check this book</Trans>}
      body={
        missing ? (
          <Trans>The book is shared, but its link didn't come back just now. The link people already have keeps working.</Trans>
        ) : (
          <Trans>Nothing is wrong with your book. The Studio couldn't reach its list of shared books.</Trans>
        )
      }
      actions={
        <Button variant="outline" size="sm" className={QUIET} aria-disabled={screen.checking || undefined} onClick={screen.checkAgain}>
          <RefreshCw aria-hidden className={cn(screen.checking && "motion-safe:animate-spin")} />
          <Trans>Try again</Trans>
        </Button>
      }
    />
  )
}

export function LoadingPanel() {
  return (
    <div role="status" data-skeleton="sharing" className="flex flex-col gap-4 motion-safe:animate-pulse">
      <span className="sr-only">
        <Trans>Checking whether this book is shared…</Trans>
      </span>
      {["w-2/5", "w-3/5", "w-1/2"].map((width) => (
        <div key={width} aria-hidden className="flex flex-col gap-3 border-b pb-5">
          <span className={cn("h-4 rounded bg-muted-foreground/15", width)} />
          <span className="h-10 rounded-lg bg-muted" />
        </div>
      ))}
    </div>
  )
}
