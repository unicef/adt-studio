import { useEffect, useState, type ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { RefreshCw } from "lucide-react"
import type { OutputStatus } from "@adt/types"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { getStageLabelI18n } from "../../pipeline-i18n"
import { identityKey, outputLocationCount } from "./review-plan"
import { useReviewActions } from "./useReviewActions"

export function ReviewActions({ bookLabel, outputs, catalog, filtered, heading, detailsButton, scopeKey }: {
  bookLabel: string; outputs: OutputStatus[]; catalog: OutputStatus[]; filtered: boolean
  heading: ReactNode; detailsButton: ReactNode; scopeKey: string
}) {
  const { t } = useLingui()
  const [confirmReplace, setConfirmReplace] = useState(false)
  // Changing filters closes replacement confirmation without remounting the
  // focused filter controls or losing the pending state of a bulk action.
  useEffect(() => setConfirmReplace(false), [scopeKey])
  const { plan, mutation, updating, dirty, isRunning, disabled } = useReviewActions(bookLabel, outputs, catalog, () => setConfirmReplace(false))
  const sources = plan.sourceStages.map(getStageLabelI18n).join(", ")
  const sharedEasyRead = [...plan.update, ...plan.replacement].some((output) => output.identity.kind === "easy-read" && outputLocationCount(output) > 1)
  const usesContext = [...plan.update, ...plan.replacement].some((output) => ["easy-read", "preparation", "audio", "caption"].includes(output.identity.kind))
  const count = plan.replace.length
  return <div className="space-y-1.5 px-3 py-2 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <div className="mr-auto">{heading}</div>
      {(plan.update.length > 0 || updating) && <Button size="sm"
        className="h-8 border border-amber-600 bg-amber-500 text-xs text-amber-950 shadow-sm hover:bg-amber-400 aria-disabled:cursor-default aria-disabled:hover:bg-amber-500"
        disabled={disabled && !updating} aria-disabled={updating || undefined} aria-busy={updating || undefined}
        onClick={() => { if (updating) return; mutation.mutate("update") }}>
        <RefreshCw className={cn("h-3.5 w-3.5", updating && "motion-safe:animate-spin")} aria-hidden="true" />
        {updating ? t`Updating…` : filtered ? t`Update filtered items` : t`Update all`}
      </Button>}
      {plan.keep.length > 0 && <Button size="sm" variant="outline" disabled={disabled} onClick={() => mutation.mutate("keep")}>{filtered ? t`Keep filtered content` : t`Keep all existing content`}</Button>}
      {count > 0 && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setConfirmReplace(!confirmReplace)} aria-expanded={confirmReplace}>{t`Replace edits…`}</Button>}
      {detailsButton}
    </div>
    <p className="text-muted-foreground">
      {plan.update.length > 0 && <>{t`Updates preserve manual edits.`} </>}
      {plan.keep.length > 0 && <>{t`Keep accepts existing content without regenerating it.`} </>}
      {sources && t`Includes linked source items in: ${sources}.`}
    </p>
    {usesContext && <p className="text-muted-foreground">{t`Generation uses required section or page context and publishes only selected outputs. Current and protected outputs are kept.`}</p>}
    {sharedEasyRead && <p className="text-muted-foreground">{t`Selected Easy Read text is shared across sections. Updating it changes every referring section, including sections outside the current filter.`}</p>}
    {dirty && <p>{t`Save or cancel your draft before reviewing outputs.`}</p>}
    {isRunning && <p role="status">{t`Updates are running. You can continue reviewing the book.`}</p>}
    {mutation.isPending && !isRunning && <p role="status">{t`Applying changes…`}</p>}
    {confirmReplace && <div className="space-y-2 rounded border p-3">
      <p>{t`Regenerate and replace ${count} protected items? This replaces the edits listed below and updates their affected outputs.`}</p>
      <ul className="max-h-32 list-disc overflow-auto pl-4 text-muted-foreground">{plan.replace.map((output) => <li key={identityKey(output.identity)}>{output.text || output.sourceText || output.identity.id} {output.identity.language && <span>({output.identity.language})</span>}</li>)}</ul>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => mutation.mutate("replace")}>{t`Regenerate and replace edits`}</Button>
        <Button size="sm" variant="ghost" disabled={mutation.isPending} onClick={() => setConfirmReplace(false)}>{t`Cancel`}</Button>
      </div>
    </div>}
    {mutation.error && <p role="alert" className="text-red-700">{t`Some items could not be updated. The list has been refreshed; completed changes are kept.`} {mutation.error.message}</p>}
  </div>
}
