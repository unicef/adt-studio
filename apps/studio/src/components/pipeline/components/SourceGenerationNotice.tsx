import { Trans } from "@lingui/react/macro"
import { AlertCircle, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useBookRun } from "@/hooks/use-book-run"
import { useSourceGeneration } from "./use-source-generation"

/** Retained Quiz, Glossary or TOC content generated before a source edit.
 * Presented like the catalog stages' attention panel: Re-run regenerates the
 * whole stage; Keep accepts the content as current for today's inputs. */
export function SourceGenerationNotice({ bookLabel, stage }: { bookLabel: string; stage: string }) {
  const { sourceUpdateStages = [] } = useBookRun()
  return sourceUpdateStages.includes(stage) ? <UpdateNotice key={`${bookLabel}:${stage}`} bookLabel={bookLabel} stage={stage} /> : null
}

function UpdateNotice({ bookLabel, stage }: { bookLabel: string; stage: string }) {
  const { isPending, error, runKeep, keepDisabled, rerun, rerunDisabled, confirmation, hasProvider, hasUnsavedChanges } = useSourceGeneration(bookLabel, stage, true)
  return (
    <div className="px-4">
      <section role="status" className="my-2 min-w-0 rounded-lg border bg-background">
        <div className="space-y-1.5 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <div className="mr-auto flex flex-wrap items-center gap-x-2 gap-y-1">
              <AlertCircle className="h-4 w-4 text-amber-600" aria-hidden="true" />
              <span className="text-sm font-medium"><Trans>Generated before your latest edits</Trans></span>
            </div>
            <Button size="sm"
              className="h-8 border border-amber-600 bg-amber-500 text-xs text-amber-950 shadow-sm hover:bg-amber-400"
              disabled={rerunDisabled}
              onClick={rerun}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <Trans>Re-run</Trans>
            </Button>
            <Button size="sm" variant="outline" disabled={keepDisabled} onClick={runKeep}>
              <Trans>Keep existing content</Trans>
            </Button>
          </div>
          <p className="text-muted-foreground">
            <Trans>Your content is retained. Re-run this stage to update it from the edited book.</Trans>{" "}
            <Trans>Keep accepts existing content without regenerating it.</Trans>
          </p>
          {hasUnsavedChanges && <p><Trans>Save or discard your changes before re-running.</Trans></p>}
          {!hasProvider && <p><Trans>Configure an AI provider in Settings to re-run this stage.</Trans></p>}
          {confirmation.notice}
          {isPending && <p><Trans>Applying changes…</Trans></p>}
          {error && <p className="text-red-700">{error.message}</p>}
        </div>
      </section>
      {confirmation.dialog}
    </div>
  )
}
