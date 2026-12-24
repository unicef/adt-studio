import { useEffect, useRef } from "react"
import { Link, useNavigate } from "@tanstack/react-router"
import { Plural, Trans } from "@lingui/react/macro"
import { ArrowLeft, Download, Puzzle, RotateCw, Upload } from "lucide-react"
import { useArchiveView } from "@/components/import/useArchiveView"
import { useImportFlow, type ImportFlow } from "@/components/import/useImportFlow"
import { TopBar } from "@/components/title-bar/TopBar"
import { Button } from "@/components/ui/button"
import { FileDropOverlay } from "@/components/ui/file-drop-overlay"
import { cn } from "@/lib/utils"
import { ActivitiesWindow } from "./activities/ActivitiesWindow"
import { ArchiveTypes } from "./ArchiveTypes"
import { DropArea } from "./DropArea"
import { ImportSteps, type ImportStep } from "./ImportSteps"
import { BUTTON, MAIN_BUTTON } from "./importLook"
import { UnreadableReview } from "./review/Repair"
import { Review } from "./review/Review"
import { useStateFocus } from "./useStateFocus"

/** Import a book: choose a ZIP, see what is in it, and add it as a new project. */
export function ImportScreen() {
  const flow = useImportFlow()
  const { file, reading, reviewing, unreadable, importState, activities } = flow
  const picker = useRef<HTMLInputElement>(null)
  const page = useRef<HTMLDivElement>(null)
  const mainButton = useRef<HTMLButtonElement>(null)
  const browse = () => picker.current?.click()
  const showsBook = reviewing !== null || unreadable !== null
  // Over a book, dropping has its own overlay.
  const view = useArchiveView({ overlay: showsBook ? null : flow.overlay, reading, file, error: flow.error, rawError: flow.rawError })
  const step: ImportStep = importState !== "idle" ? 3 : showsBook ? 2 : 1
  const failed: ImportStep | null = importState === "failed" ? 3 : flow.error && !reading && !unreadable ? 1 : null
  const repairs = flow.action === "repair"
  useStateFocus(page, importState !== "idle" ? importState : reviewing ? "review" : unreadable ? "unreadable" : reading ? "reading" : flow.error ? "error" : "idle")

  // What opened the page is gone. Someone working in the sidebar keeps the focus.
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (!document.activeElement || document.activeElement === document.body) title.current?.focus()
  }, [])

  return (
    <div ref={page} className="relative flex h-full flex-col bg-background">
      <TopBar className="shrink-0 drag-region" />
      {showsBook && (
        <FileDropOverlay
          overlay={flow.overlay}
          dropLabel={<Trans>Drop ZIP here</Trans>}
          errorLabel={<Trans>Only ZIP files are supported</Trans>}
          accent="blue"
        />
      )}
      <input
        ref={picker}
        type="file"
        accept=".zip"
        disabled={importState === "importing"}
        className="hidden"
        onChange={(event) => {
          const picked = event.target.files?.[0]
          if (picked) flow.choose(picked)
          event.target.value = ""
        }}
      />
      {activities.review && activities.review.needsReviewCount > 0 && (
        <ActivitiesWindow
          open={activities.open}
          onOpenChange={activities.setOpen}
          review={activities.review}
          decisions={activities.decisions}
          onDecision={activities.decide}
          fallbackFocus={() => mainButton.current}
        />
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        <main
          aria-busy={reading || importState === "importing"}
          className={cn(
            "@container mx-auto flex w-full max-w-[1440px] flex-col gap-3.5 px-8 pt-1 pb-4",
            // Two sides that scroll by themselves need a page that doesn't grow with them.
            repairs ? "h-full min-h-[640px]" : "min-h-full",
          )}
        >
          <header className="flex shrink-0 flex-col gap-3 pb-1.5">
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
              <h1 ref={title} tabIndex={-1} className="rounded-sm text-2xl leading-8 font-bold tracking-[-0.02em] outline-none focus-visible:ring-2 focus-visible:ring-ring"><Trans>Import a book</Trans></h1>
              <ImportSteps current={step} failed={failed} />
            </div>
            {!showsBook && (
              <p className="text-[13.5px] leading-5 text-muted-foreground">
                <Trans>Bring in a project, a book part, or an ADT Web export.</Trans>{" "}
                <Trans>Starting from a PDF?</Trans>{" "}
                <Link to="/books/new" className="ml-0.5 rounded-sm font-semibold text-brand-700 underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                  <Trans>Create a new book</Trans>
                </Link>
              </p>
            )}
          </header>
          {reviewing ? (
            <Review key={reviewing.file.name} flow={flow} file={reviewing.file} preview={reviewing.preview} onReplace={browse} />
          ) : unreadable ? (
            <UnreadableReview key={unreadable.file.name} {...unreadable} onReplace={browse} />
          ) : (
            <>
              <DropArea view={view} fileName={file?.name} onBrowse={browse} onRetry={flow.retryReading} />
              <ArchiveTypes missing={view.state === "not-recognized"} />
            </>
          )}
        </main>
      </div>

      <ImportFooter flow={flow} mainButton={mainButton} onBrowse={browse} />
    </div>
  )
}

function ImportFooter({ flow, mainButton, onBrowse }: { flow: ImportFlow; mainButton: React.Ref<HTMLButtonElement>; onBrowse: () => void }) {
  const navigate = useNavigate()
  const { action } = flow
  const importing = action === "importing"
  const Icon = action === "repair" ? Upload : action === "activities" ? Puzzle : action === "retry" ? RotateCw : Download
  return (
    <footer className="shrink-0 border-t">
      <div className="mx-auto flex w-full max-w-[1440px] items-center justify-between gap-4 px-8 py-4">
        <Button type="button" variant="outline" disabled={importing} onClick={() => navigate({ to: "/" })} className={BUTTON}>
          <ArrowLeft aria-hidden />
          <Trans>Back</Trans>
        </Button>
        <Button
          ref={mainButton}
          type="button"
          disabled={action === "none" || action === "blocked" || importing}
          onClick={action === "repair" ? onBrowse : flow.submit}
          className={MAIN_BUTTON}
        >
          {action !== "none" && !importing && <Icon aria-hidden />}
          {importing
            ? <Trans>Importing...</Trans>
            : action === "none"
              ? <Trans>Import</Trans>
              : action === "repair"
                ? <Trans>Choose repaired ZIP</Trans>
                : action === "activities"
                  ? <Plural value={flow.activities.undecided.length} one="Review # activity" other="Review # activities" />
                  : action === "retry" ? <Trans>Try import again</Trans> : <Trans>Import as new project</Trans>}
        </Button>
      </div>
    </footer>
  )
}
