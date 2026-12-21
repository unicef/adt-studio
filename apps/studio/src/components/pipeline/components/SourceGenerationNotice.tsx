import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Trans } from "@lingui/react/macro"
import { AlertCircle, RefreshCw } from "lucide-react"
import { api, type RunStagesOptions } from "@/api/client"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useBookRun } from "@/hooks/use-book-run"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useHasUnsavedChanges } from "./floating-save"
import { useStageRunConfirmation } from "./use-stage-run-confirmation"

interface NoticeProps {
  bookLabel: string
  stage: string
  /** Open the classic stage view as the run starts; the new pipeline screens pass false and stay where they are. */
  follow?: boolean
  /** "band": the new pipeline's amber band (Keep, then Re-run, beside the title). */
  look?: "card" | "band"
}

/** Retained Quiz, Glossary or TOC content generated before a source edit.
 * Presented like the catalog stages' attention panel: Re-run regenerates the
 * whole stage; Keep accepts the content as current for today's inputs. */
export function SourceGenerationNotice({ bookLabel, stage, follow = true, look = "card" }: NoticeProps) {
  const { sourceUpdateStages = [] } = useBookRun()
  return sourceUpdateStages.includes(stage) ? <UpdateNotice key={`${bookLabel}:${stage}`} bookLabel={bookLabel} stage={stage} follow={follow} look={look} /> : null
}

function UpdateNotice({ bookLabel, stage, follow, look }: Required<NoticeProps>) {
  const queryClient = useQueryClient()
  const { isRunning, isCancelling, queueRun } = useBookRun()
  const { apiKey } = useApiKey()
  const hasProvider = useBookStructuredTextAvailability(bookLabel)
  const hasUnsavedChanges = useHasUnsavedChanges()
  const keep = useMutation({
    mutationFn: () => api.keepSourceGeneration(bookLabel, stage),
    // Step status carries the warning and the stage's completed state.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["books", bookLabel] }),
  })
  const busy = isRunning || isCancelling || hasUnsavedChanges || keep.isPending
  const confirmation = useStageRunConfirmation({ bookLabel, stage, available: !busy && hasProvider, colorClass: "bg-amber-600 hover:bg-amber-700" })
  const rerunDisabled = busy || !hasProvider || !!confirmation.disabledReason
  const queue = (options: Pick<RunStagesOptions, "replaceManual" | "protectedReplacements"> = {}) =>
    queueRun({ fromStage: stage, toStage: stage, apiKey, viewAfter: follow, ...options })
  const rerun = () => {
    if (rerunDisabled) return
    void confirmation.requestRun(options => queue(options))
  }
  const band = look === "band"
  const rerunButton = (
    <Button size="sm"
      className="h-8 border border-amber-600 bg-amber-500 text-xs text-amber-950 shadow-sm hover:bg-amber-400"
      disabled={rerunDisabled}
      onClick={rerun}>
      {!band && <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
      <Trans>Re-run</Trans>
    </Button>
  )
  const keepButton = (
    <Button size="sm" variant="outline" className={band ? "h-8 text-xs" : undefined} disabled={busy || confirmation.busy} onClick={() => { if (!busy && !confirmation.busy) keep.mutate() }}>
      <Trans>Keep existing content</Trans>
    </Button>
  )
  return (
    <div className={band ? undefined : "px-4"}>
      <section role="status" className={cn("min-w-0 border", band ? "rounded-xl border-amber-200 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10" : "my-2 rounded-lg bg-background")}>
        <div className={cn("space-y-1.5 text-xs", band ? "px-3.5 py-2.5" : "px-3 py-2")}>
          <div className="flex flex-wrap items-center gap-2">
            <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-1", band ? "mr-5" : "mr-auto")}>
              {band ? (
                <AlertCircle className="size-5 fill-amber-500 text-amber-500 [&>:not(circle)]:stroke-white" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-4 w-4 text-amber-600" aria-hidden="true" />
              )}
              <span className={band ? "text-sm font-semibold" : "text-sm font-medium"}><Trans>Generated before your latest edits</Trans></span>
            </div>
            {band ? <>{keepButton}{rerunButton}</> : <>{rerunButton}{keepButton}</>}
          </div>
          <p className="text-muted-foreground">
            <Trans>Your content is retained. Re-run this stage to update it from the edited book.</Trans>{" "}
            <Trans>Keep accepts existing content without regenerating it.</Trans>
          </p>
          {hasUnsavedChanges && <p><Trans>Save or discard your changes before re-running.</Trans></p>}
          {!hasProvider && <p><Trans>Configure an AI provider in Settings to re-run this stage.</Trans></p>}
          {confirmation.notice}
          {keep.isPending && <p><Trans>Applying changes…</Trans></p>}
          {keep.error && <p className="text-red-700">{keep.error.message}</p>}
        </div>
      </section>
      {confirmation.dialog}
    </div>
  )
}
