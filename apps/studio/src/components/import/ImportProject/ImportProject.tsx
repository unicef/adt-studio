import { useRef } from "react"
import { useNavigate } from "@tanstack/react-router"
import { ArrowLeft, Loader2, Upload } from "lucide-react"
import { Plural, Trans } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"
import { ActivityClassificationDialog } from "@/components/import/ActivityClassificationDialog"
import { ImportReview } from "@/components/import/ImportReview/ImportReview"
import { UnreadableReview } from "@/components/import/ImportReview/UnreadableReview"
import { useImportFlow } from "@/components/import/useImportFlow"
import { FileDropOverlay } from "@/components/ui/file-drop-overlay"
import { cn } from "@/lib/utils"
import { ArchiveCanvas } from "./ArchiveCanvas"
import { ImportHeader } from "./ImportHeader"
import type { ImportStep } from "./ImportProgress"
import { useCanvasView } from "./use-canvas-view"

const ENTER = "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:fill-mode-both motion-safe:duration-300"

export function ImportProject() {
  const navigate = useNavigate()
  const flow = useImportFlow()
  const { file, overlay, reading, reviewing, unreadable, importState, activities, action } = flow
  const fileInputRef = useRef<HTMLInputElement>(null)
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0]
    if (picked) flow.choose(picked)
    e.target.value = ""
  }
  const openPicker = () => fileInputRef.current?.click()
  const showsBook = reviewing !== null || unreadable !== null
  const importing = action === "importing"
  const canvasView = useCanvasView({
    overlay: showsBook ? null : overlay,
    reading,
    file,
    error: flow.error,
    rawError: flow.rawError,
    onBrowse: openPicker,
    onRetry: flow.retryReading,
  })
  const step: ImportStep = importState !== "idle" ? 3 : reading || showsBook ? 2 : 1
  const failedStep: ImportStep | null = importState === "failed" ? 3 : flow.error && !reading && !unreadable ? 1 : null

  return (
    <>
      {showsBook ? (
        <FileDropOverlay
          overlay={overlay}
          dropLabel={<Trans>Drop ZIP here</Trans>}
          errorLabel={<Trans>Only ZIP files are supported</Trans>}
          accent="blue"
        />
      ) : null}

      <input
        ref={fileInputRef}
        type="file"
        accept=".zip"
        disabled={importing}
        className="hidden"
        onChange={handleFileChange}
      />

      {activities.review && activities.review.needsReviewCount > 0 ? (
        <ActivityClassificationDialog
          open={activities.open}
          onOpenChange={activities.setOpen}
          review={activities.review}
          decisions={activities.decisions}
          onDecision={activities.decide}
        />
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col overflow-auto bg-background">
        <main
          className={cn(
            "mx-auto flex w-full max-w-[max(72rem,72vw)] flex-1 flex-col gap-5 px-4 pb-6 pt-7 sm:px-8 2xl:px-16",
            // The review fits the window and scrolls inside its columns; the select
            // step keeps its natural height and scrolls the page in short windows.
            showsBook && "min-h-0",
            ENTER,
          )}
        >
          <ImportHeader step={step} failedStep={failedStep} />
          {reviewing ? (
            <ImportReview
              key={reviewing.file.name}
              preview={reviewing.preview}
              file={reviewing.file}
              unresolvedActivityCount={activities.undecided.length}
              decidedSectionIds={activities.decidedSectionIds}
              onReviewActivities={() => activities.setOpen(true)}
              validationError={flow.validationError}
              rawValidationError={flow.rawValidationError}
              importState={importState}
              importError={flow.importError}
              rawImportError={flow.rawImportError}
              onReplace={openPicker}
            />
          ) : unreadable ? (
            <UnreadableReview
              key={unreadable.file.name}
              file={unreadable.file}
              details={unreadable.details}
              rawError={unreadable.rawError}
              onReplace={openPicker}
            />
          ) : (
            <ArchiveCanvas view={canvasView} onBrowse={openPicker} />
          )}
        </main>

        <footer className="sticky bottom-0 shrink-0 border-t border-border bg-background py-4">
          <div className="mx-auto flex w-full max-w-[max(72rem,72vw)] items-center justify-between gap-4 px-4 sm:px-8 2xl:px-16">
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate({ to: "/" })}
              disabled={importing}
              className="h-10 px-4 font-medium"
            >
              <ArrowLeft className="h-4 w-4" />
              <Trans>Back</Trans>
            </Button>
            <Button
              type="button"
              disabled={action === "none" || action === "blocked" || importing}
              onClick={action === "repair" ? openPicker : flow.submit}
              className="h-10 min-w-[180px] px-4 font-medium"
            >
              {importing ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <Upload className="h-4 w-4" />}
              {action === "importing"
                ? <Trans>Importing...</Trans>
                : action === "none"
                  ? <Trans>Import</Trans>
                  : action === "repair"
                    ? <Trans>Choose repaired ZIP</Trans>
                    : action === "activities"
                      ? <Plural value={activities.undecided.length} one="Review # activity" other="Review # activities" />
                      : action === "retry"
                        ? <Trans>Try import again</Trans>
                        : <Trans>Import as new project</Trans>}
            </Button>
          </div>
        </footer>
      </div>
    </>
  )
}
