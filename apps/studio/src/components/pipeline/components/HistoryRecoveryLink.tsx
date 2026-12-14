import { Link } from "@tanstack/react-router"
import { Trans } from "@lingui/react/macro"
import { needsHistoryRecovery } from "@/lib/sectioning-error"
import { historyRecoveryRoute } from "@/lib/history-recovery-route"

/** Links an error to the book's History recovery settings when recovery can
 * resolve it; renders nothing for every other error. */
export function HistoryRecoveryLink({ bookLabel, error, code }: { bookLabel?: string; error?: string | null; code?: string | null }) {
  if (!bookLabel || !needsHistoryRecovery(error, code)) return null
  return (
    <Link
      {...historyRecoveryRoute(bookLabel)}
      className="font-medium underline underline-offset-2"
    >
      <Trans>Inspect history</Trans>
    </Link>
  )
}
