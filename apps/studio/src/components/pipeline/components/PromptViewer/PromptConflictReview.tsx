import { useId } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { PromptFamilyReadState, PromptLegacyCopySource } from "@adt/types"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/**
 * SPEC-0011 D: the latest saved prompt shown beside a refused draft, with the
 * book's prompt files changed outside the editor and, for an unresolved
 * family, its saved candidates (none is selected). "Keep my draft" only lets
 * the next Save build on the latest shown revision, accepting the changes
 * shown; nothing is merged or written here. Without a draft (a Reset or
 * Restore that was not settled) the action is that explicit Reset or Restore
 * of the same target on the latest shown revision.
 */
export type PromptConflictReviewState =
  | { status: "loading" }
  | { status: "ready"; action: "keep" | "reset" | "restore"; latestContent: string; draftContent: string | null; family?: PromptFamilyReadState }
  | { status: "stale" }
  | { status: "error"; message: string }

/** An outside (legacy) prompt file by its typed location: a versions-folder file, a prompt file, or a model folder. */
export function PromptLegacySourceLabel({ source }: { source: PromptLegacyCopySource }) {
  const { t } = useLingui()
  const variant = source.location === "model-folder" ? source.folder : source.variant ?? t`base prompt`
  if (source.location === "versions") return <>{t`Version history file ${source.name} (${variant})`}</>
  if (source.location === "flat") return <>{t`Prompt file (${variant})`}</>
  return <>{t`Model folder ${variant}`}</>
}

/** The family facts a review shows: outside changes, and an unresolved family's candidates as a conflict. */
function PromptFamilyFacts({ family }: { family: PromptFamilyReadState }) {
  const { t } = useLingui()
  return (
    <>
      {family.diverged && (
        <div role="status" className="space-y-1 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <p className="font-medium"><Trans>The book's prompt files were changed outside the editor.</Trans></p>
          {family.outsideChanges.length > 0 && (
            <ul className="list-disc pl-4">
              {family.outsideChanges.map((change) => (
                <li key={JSON.stringify(change.source)}><PromptLegacySourceLabel source={change.source} /></li>
              ))}
            </ul>
          )}
        </div>
      )}
      {family.candidates && (
        <div role="status" className="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs text-foreground">
          <p className="font-medium"><Trans>Conflict: no saved version of this prompt is selected. Saved candidates:</Trans></p>
          <ul className="list-disc pl-4">
            {family.candidates.map((entry) => (
              <li key={entry.versionId}>
                {entry.candidate.kind === "generic" ? t`Generic prompt` : t`Model ${entry.candidate.modelId}`}
                {" "}<span className="font-mono text-muted-foreground">{entry.versionId}</span>
              </li>
            ))}
          </ul>
          <p><Trans>Save, Reset or restore a version to resolve it.</Trans></p>
        </div>
      )}
    </>
  )
}

export { PromptFamilyFacts }

export function PromptConflictReview({
  state,
  onCancel,
  onKeep,
  onReviewAgain,
}: {
  state: PromptConflictReviewState | null
  onCancel: () => void
  onKeep: () => void
  onReviewAgain: () => void
}) {
  const latestId = useId()
  const draftId = useId()
  return (
    <Dialog open={state != null} onOpenChange={(open) => { if (!open) onCancel() }}>
      <DialogContent className="max-w-5xl">
        <DialogHeader>
          <DialogTitle>
            <Trans>Latest saved prompt</Trans>
          </DialogTitle>
          <DialogDescription>
            {state?.status === "ready" && state.action === "reset"
              ? <Trans>This is the latest saved prompt. Reset replaces it with the default prompt. Nothing changes until you choose Reset.</Trans>
              : state?.status === "ready" && state.action === "restore"
                ? <Trans>This is the latest saved prompt. Use as current restores the version you chose. Nothing changes until you choose Use as current.</Trans>
                : <Trans>Compare the latest saved prompt with your draft. Keep my draft to save it over the latest version with your next Save. Nothing is saved until then.</Trans>}
          </DialogDescription>
        </DialogHeader>

        {state?.status === "loading" && (
          <p className="text-sm text-muted-foreground"><Trans>Loading prompt...</Trans></p>
        )}
        {state?.status === "stale" && (
          <p role="status" className="text-sm text-foreground">
            <Trans>Your draft or this prompt changed while you were reviewing. Review the latest again.</Trans>
          </p>
        )}
        {state?.status === "error" && (
          <p role="status" className="text-sm text-destructive">{state.message}</p>
        )}
        {state?.status === "ready" && state.family && <PromptFamilyFacts family={state.family} />}
        {state?.status === "ready" && (
          <div className={state.draftContent == null ? "flex min-h-0 flex-col" : "grid min-h-0 grid-cols-1 gap-3 md:grid-cols-2"}>
            <div className="flex min-w-0 flex-col gap-1">
              <span id={latestId} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Trans>Latest saved</Trans>
              </span>
              <pre aria-labelledby={latestId} className="max-h-[50vh] overflow-auto whitespace-pre-wrap rounded-md border bg-muted/30 p-3 font-mono text-xs">{state.latestContent}</pre>
            </div>
            {state.draftContent != null && <div className="flex min-w-0 flex-col gap-1">
              <span id={draftId} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {state.action === "restore" ? <Trans>Version to restore</Trans> : <Trans>Your draft</Trans>}
              </span>
              <pre aria-labelledby={draftId} className="max-h-[50vh] overflow-auto whitespace-pre-wrap rounded-md border bg-background p-3 font-mono text-xs">{state.draftContent}</pre>
            </div>}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            <Trans>Cancel</Trans>
          </Button>
          {(state?.status === "stale" || state?.status === "error") && (
            <Button type="button" onClick={onReviewAgain}>
              <Trans>Review latest</Trans>
            </Button>
          )}
          {state?.status === "ready" && (
            <Button type="button" onClick={onKeep}>
              {state.action === "reset" ? <Trans>Reset</Trans> : state.action === "restore" ? <Trans>Use as current</Trans> : <Trans>Keep my draft</Trans>}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
