import { useEffect, useRef, useState } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { ArrowLeft, Info, Scissors, X } from "lucide-react"
import { keepOpenForLab } from "@/components/app/lab/keepOpen"
import { CoverageBar } from "@/components/parts/CoverageBar"
import { useExportPartState } from "@/components/parts/ExportPartControls"
import { useBookParts, waitsForPageOne, type BookParts } from "@/components/parts/useBookParts"
import { useMergePartFlow, type MergePartFlow } from "@/components/parts/useMergePartFlow"
import { Button } from "@/components/ui/button"
import { useExportPopoverOpen } from "@/components/app/screens/pipeline/export/surfaces/exportPopover"
import { useBooks } from "@/hooks/use-books"
import { cn } from "@/lib/utils"
import { PartsExport } from "./PartsExport"
import { PartsMerge } from "./PartsMerge"
import { PartsPagePicker } from "./PartsPagePicker"
import { markPartsWindowSeen, partsWindowReturnFocus, takePartsWindowRequest, usePartsWindowRequested, usePartsWindowSeen } from "./partsWindow"
import { partsMarkState } from "./usePartsMark"

/** Another window of the app (settings, preview, a question…), until it has left the screen. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- a CSS selector
const OTHER_WINDOW_SELECTOR = "[role=dialog][data-state],[role=alertdialog],[aria-modal=true]"

/** Calls `open` now, or once the windows already on screen are closed. Returns the way to stop waiting. */
function whenNoOtherWindow(open: () => void): (() => void) | undefined {
  if (!document.querySelector(OTHER_WINDOW_SELECTOR)) return void open()
  const observer = new MutationObserver(() => {
    if (document.querySelector(OTHER_WINDOW_SELECTOR)) return
    observer.disconnect()
    open()
  })
  observer.observe(document.body, { childList: true, subtree: true })
  return () => observer.disconnect()
}

/**
 * The Split & merge window of a book, over whatever step is open. It opens by itself the first time a split book is
 * opened, and after that when it is asked for. Mounted per book (give it the label as key).
 */
export function PartsWindowHost({ label }: { label: string }) {
  const parts = useBookParts(label)
  if (parts.loading) return null
  return <PartsWindowOfBook label={label} parts={parts} />
}

function PartsWindowOfBook({ label, parts }: { label: string; parts: BookParts }) {
  const { data: books } = useBooks()
  const book = books?.find((candidate) => candidate.label === label)
  const projectId = book?.projectId
  const { hasWindow, complete } = partsMarkState(parts)
  const requested = usePartsWindowRequested(label)
  const seen = usePartsWindowSeen(projectId)
  const [open, setOpen] = useState(false)
  // Here rather than in the window, so closing it does not lose a merge that is still running.
  const flow = useMergePartFlow(label, parts.status)

  useEffect(() => {
    // Taken even when there is nothing to open, or it would open on some later visit.
    if (requested && takePartsWindowRequest(label) && hasWindow) setOpen(true)
  }, [requested, label, hasWindow])

  const firstTime = hasWindow && !complete && projectId !== undefined && !seen
  // A visit that came for Export doesn't get this window on top of it: it opens by itself on the next one.
  const [exportOpen] = useExportPopoverOpen(label)
  const cameForExport = useRef(false)
  // A window that opens together with the book is on the page only one render later.
  const [settled, setSettled] = useState(false)
  useEffect(() => setSettled(true), [])
  useEffect(() => {
    if (exportOpen) cameForExport.current = true
    else if (settled && firstTime && !cameForExport.current) return whenNoOtherWindow(() => setOpen(true))
  }, [settled, firstTime, exportOpen])

  useEffect(() => {
    if (open && projectId) markPartsWindowSeen(projectId)
  }, [open, projectId])

  const close = () => {
    setOpen(false)
    if (!flow.isMerging) flow.reset()
  }

  return (
    <DialogPrimitive.Root open={open && hasWindow} onOpenChange={(next) => !next && close()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/35 animate-in fade-in-0 duration-200 ease-out motion-reduce:animate-none dark:bg-black/60" />
        <PartsWindow label={label} title={book?.title} parts={parts} flow={flow} />
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

function PartsWindow({ label, title, parts, flow }: { label: string; title: string | null | undefined; parts: BookParts; flow: MergePartFlow }) {
  const { t } = useLingui()
  const { status, started, pageCount } = parts
  const [picking, setPicking] = useState(false)
  const state = useExportPartState({ bookLabel: label, pageCount, spreadMode: parts.spreadMode, status })
  const contentRef = useRef<HTMLDivElement>(null)

  // Going to the pages and back replaces what had the focus.
  const wasPicking = useRef(picking)
  useEffect(() => {
    if (wasPicking.current === picking) return
    wasPicking.current = picking
    contentRef.current?.querySelector<HTMLElement>(picking ? "[data-parts-back]" : "[data-pick-pages]")?.focus()
  }, [picking])

  return (
    <DialogPrimitive.Content
      ref={contentRef}
      data-parts-window=""
      aria-modal="true"
      aria-describedby={undefined}
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        contentRef.current?.focus()
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault()
        partsWindowReturnFocus()?.focus()
      }}
      // Esc goes back one level: a larger page (it closes itself), then the pages, then the window.
      onEscapeKeyDown={(event) => {
        if (contentRef.current?.querySelector("[data-page-zoom]")) event.preventDefault()
        else if (picking) {
          event.preventDefault()
          setPicking(false)
        }
      }}
      onInteractOutside={keepOpenForLab}
      // A part dropped beside the drop area must not make the browser leave the book for the file.
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => event.preventDefault()}
      className={cn(
        "fixed left-1/2 z-50 flex -translate-x-1/2 flex-col overflow-hidden rounded-[20px] bg-background text-foreground shadow-[0_24px_64px_rgb(0_0_0/0.28)] outline-none animate-in fade-in-0 zoom-in-[0.98] duration-200 ease-out motion-reduce:animate-none dark:ring-1 dark:ring-border",
        picking ? "top-[25px] h-[calc(100dvh-50px)] w-[min(1380px,calc(100vw-60px))]" : "top-[5dvh] max-h-[90dvh] w-[min(1000px,75vw)] min-w-[min(880px,calc(100vw-32px))]",
      )}
    >
      <header className="flex h-[58px] shrink-0 items-center gap-2.5 border-b pr-4 pl-[22px]">
        {picking ? (
          <Button type="button" variant="ghost" size="icon-compact" data-parts-back="" onClick={() => setPicking(false)} aria-label={t`Back`} className="-ml-2">
            <ArrowLeft aria-hidden />
          </Button>
        ) : (
          <Scissors aria-hidden className="size-[17px] text-brand-700" />
        )}
        <DialogPrimitive.Title className="text-[17px] font-semibold">{picking ? <Trans>Split into parts</Trans> : <Trans>Split & merge</Trans>}</DialogPrimitive.Title>
        <span className="text-[13px] text-muted-foreground tabular-nums">
          {picking ? <Trans>See the book & pick pages</Trans> : !started && pageCount > 0 ? <Plural value={pageCount} one="# page" other="# pages" /> : null}
        </span>
        <DialogPrimitive.Close asChild>
          <Button type="button" variant="ghost" size="icon-compact" aria-label={t`Close`} className="ml-auto">
            <X aria-hidden />
          </Button>
        </DialogPrimitive.Close>
      </header>

      {picking ? (
        <PartsPagePicker label={label} state={state} pageCount={pageCount} status={status} started={started} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {started && status && (
            <div className="flex flex-col gap-2.5 border-b px-[22px] py-4">
              <CoverageBar status={status} titleClassName="text-[13px] font-semibold" />
              {waitsForPageOne(status, title) && (
                <p className="flex items-start gap-1.5 text-[12.5px] leading-[18px] text-muted-foreground">
                  <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  <Trans>
                    The book's title and metadata arrive with the part that
                    contains page 1 — merge that part to fill them in.
                  </Trans>
                </p>
              )}
            </div>
          )}
          <div className="grid grid-cols-2 divide-x">
            <div className="px-[22px] py-5">
              <PartsExport state={state} pageCount={pageCount} status={status} onPickPages={() => setPicking(true)} />
            </div>
            <div className="px-[22px] py-5">
              <PartsMerge label={label} status={status} flow={flow} />
            </div>
          </div>
        </div>
      )}
    </DialogPrimitive.Content>
  )
}
