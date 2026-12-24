import { Trans } from "@lingui/react/macro"
import { CircleAlert, FileArchive, FileX, FolderOpen, RotateCw, TriangleAlert, Upload } from "lucide-react"
import { repairRequestFileName } from "@/components/import/ImportProject/repair-prompt"
import type { ArchiveView, ArchiveViewState } from "@/components/import/useArchiveView"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { ErrorDetails } from "./ErrorDetails"
import { BUTTON, CARD, MAIN_BUTTON, STATE_HEADING, STATE_NOTE_ID } from "./importLook"
import { RepairRequest } from "./review/RepairRequest"

/** A click beside the button opens the files too; on an error's text it must not, or it couldn't be selected. */
const OPENS_FILES: ArchiveViewState[] = ["idle", "reading", "server"]
// eslint-disable-next-line lingui/no-unlocalized-strings -- a CSS selector
const NOT_THE_AREA = "button, a, [data-drop-body]:not([data-drop-body=idle])"

const RED_STATES: ArchiveViewState[] = ["reject", "unreadable", "not-recognized", "error"]

/** Where a file is dropped or chosen, and what came of reading it. */
export function DropArea({ view, fileName, onBrowse, onRetry }: {
  view: ArchiveView
  fileName: string | undefined
  onBrowse: () => void
  onRetry: () => void
}) {
  const { state } = view
  const red = RED_STATES.includes(state)
  const Icon = state === "reject" ? FileX : red ? TriangleAlert : state === "server" ? CircleAlert : FileArchive
  return (
    <section
      onClick={(event) => {
        if (OPENS_FILES.includes(state) && !(event.target as Element).closest(NOT_THE_AREA)) onBrowse()
      }}
      className={cn(
        OPENS_FILES.includes(state) && "cursor-pointer",
        "flex min-h-[340px] flex-1 flex-col items-center justify-center gap-4 rounded-2xl border border-dashed px-6 py-8 text-center transition-colors duration-200 motion-reduce:transition-none",
        red
          ? "border-red-300 bg-red-50/70 dark:border-red-500/50 dark:bg-red-500/10"
          : state === "drag" ? "border-brand-600 bg-brand-50" : "border-foreground/25 bg-muted/40",
      )}
    >
      <span
        className={cn(
          "grid size-[60px] shrink-0 place-items-center rounded-2xl border bg-card shadow-md",
          red ? "text-red-700 dark:text-red-300" : state === "server" ? "text-muted-foreground" : "text-brand-700",
        )}
      >
        <Icon aria-hidden className="size-7" strokeWidth={1.75} />
      </span>
      <div className="flex max-w-[560px] flex-col gap-1.5">
        <h2 {...STATE_HEADING} aria-describedby={STATE_NOTE_ID} className="text-xl leading-7 font-semibold tracking-[-0.01em] text-balance outline-none">{view.title}</h2>
        <p id={STATE_NOTE_ID} className="text-[13.5px] leading-5 break-words text-pretty text-foreground/70">{view.message}</p>
      </div>
      <div data-drop-body={state} className="flex w-full flex-col items-center gap-4 empty:hidden">
        <Body view={view} fileName={fileName} onBrowse={onBrowse} onRetry={onRetry} />
      </div>
    </section>
  )
}

function Body({ view, fileName, onBrowse, onRetry }: { view: ArchiveView; fileName: string | undefined; onBrowse: () => void; onRetry: () => void }) {
  const { state, rawError, repairRequest } = view
  if (state === "drag" || state === "reject") return null
  if (state === "reading") {
    return (
      <div role="progressbar" aria-label={view.title} className="relative h-1.5 w-[360px] max-w-full overflow-hidden rounded-full bg-border">
        <div className="absolute inset-y-0 left-0 w-2/5 rounded-full bg-brand-700 motion-safe:animate-indeterminate" />
      </div>
    )
  }
  if (state === "idle") {
    return (
      <>
        <Button type="button" onClick={onBrowse} className={MAIN_BUTTON}>
          <FolderOpen aria-hidden />
          <Trans>Browse files</Trans>
        </Button>
        <span className="text-[12.5px] text-muted-foreground"><Trans>One ZIP, up to 1 GiB</Trans></span>
      </>
    )
  }
  if (repairRequest && fileName) {
    return (
      <>
        {rawError && <ErrorDetails message={rawError} />}
        <RepairRequest
          text={repairRequest}
          fileName={repairRequestFileName(fileName)}
          className={cn(CARD, "h-[380px] w-full max-w-[720px] p-[18px]")}
          actions={(
            <Button type="button" variant="outline" onClick={onBrowse} className={BUTTON}>
              <Upload aria-hidden />
              <Trans>Choose repaired ZIP</Trans>
            </Button>
          )}
        />
      </>
    )
  }
  return (
    <>
      <div className="flex flex-wrap justify-center gap-2.5">
        {state === "server" && (
          <Button type="button" onClick={onRetry} className={MAIN_BUTTON}>
            <RotateCw aria-hidden />
            <Trans>Try again</Trans>
          </Button>
        )}
        <Button type="button" variant={state === "server" ? "outline" : "default"} onClick={onBrowse} className={state === "server" ? BUTTON : MAIN_BUTTON}>
          <Upload aria-hidden />
          {state === "unreadable" ? <Trans>Choose repaired ZIP</Trans> : <Trans>Choose another ZIP</Trans>}
        </Button>
      </div>
      {rawError && <ErrorDetails message={rawError} />}
    </>
  )
}
