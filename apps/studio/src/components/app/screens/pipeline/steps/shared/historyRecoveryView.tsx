import { Trans } from "@lingui/react/macro"
import { HistoryRecoveryLink } from "@/components/pipeline/components/HistoryRecoveryLink"
import { Button } from "@/components/ui/button"
import { isLastingHistoryError } from "@/lib/query-retry"
import { FULL_BODY_CLASSNAME, type StepView } from "./StepShell"
import type { StepProps } from "./types"

/**
 * The step body when its output can't be read because the book's saved history is unreadable
 * (`HISTORY_REPAIR_REQUIRED`): develop's message, its "Inspect history" link to Book settings →
 * History recovery, and Retry. Shared by every step screen, so none of them sits on its skeleton.
 */
export function historyRecoveryView(props: StepProps, error: unknown, retry: () => void): StepView | null {
  if (!isLastingHistoryError(error)) return null
  const message = error instanceof Error ? error.message : String(error)
  return {
    chips: [],
    rail: null,
    railEmpty: true,
    bodyViewportClassName: FULL_BODY_CLASSNAME,
    children: (
      <div className="flex size-full items-center justify-center p-8">
        <div role="alert" data-history-recovery className="max-w-[520px] space-y-3 rounded-xl border bg-card p-5 text-[13.5px] leading-relaxed">
          <p>
            {message} <HistoryRecoveryLink bookLabel={props.label} error={message} code={(error as { code?: string | null }).code ?? null} />
          </p>
          <Button variant="outline" size="sm" onClick={retry}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      </div>
    ),
  }
}
