import { forwardRef, useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Check, Loader2, RotateCw, TriangleAlert } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { buildExportFormatConfig, type ExportFormat } from "@/components/pipeline/stages/export/export-formats"
import { useExportWatcher } from "@/hooks/use-export-watcher"
import { usePartInfo } from "@/hooks/use-parts"
import { cn } from "@/lib/utils"
import { AccentButton, EXPORT_FOCUS, EXPORT_LOOK } from "./ExportParts"
import { exportErrorText } from "./exportErrorText"
import { focusExportButton, openExportPopover } from "./exportPopover"

const READY_MS = 3000

type State = "preparing" | "ready" | "failed"

// Words that don't fit wrap out of sight and leave the icon: never a cut word.
// eslint-disable-next-line lingui/no-unlocalized-strings -- CSS, not UI text
const PILL = "flex h-8 min-w-8 max-w-full shrink-0 flex-wrap items-center justify-center gap-x-2 overflow-hidden rounded-full px-2 text-[13px] @min-[280px]:px-3 font-semibold ring-1 ring-inset animate-in fade-in-0 duration-200 motion-reduce:animate-none"

const TONES: Record<State, string> = {
  preparing: "bg-(--bar-tint) text-(--bar-ink) ring-(--bar-line) hover:bg-(--bar-tint-hover) dark:bg-(--bar-tint-dark) dark:text-(--bar-ink-dark) dark:hover:bg-(--bar-tint-dark-hover)",
  ready: "bg-emerald-50 text-emerald-800 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-500/30",
  failed: "bg-red-50 text-red-700 ring-red-200 hover:bg-red-100 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-500/30 dark:hover:bg-red-500/25",
}

const PillButton = forwardRef<HTMLButtonElement, ComponentPropsWithoutRef<"button">>(function PillButton(props, forwarded) {
  const own = useRef<HTMLButtonElement | null>(null)
  // When the export ends the button goes, and the focus it had would be lost.
  useLayoutEffect(() => {
    const node = own.current
    return () => {
      if (node && node === document.activeElement) queueMicrotask(focusExportButton)
    }
  }, [])
  return (
    <button
      type="button"
      ref={(node) => {
        own.current = node
        if (typeof forwarded === "function") forwarded(node)
        else if (forwarded) forwarded.current = node
      }}
      {...props}
    />
  )
})

function useMarkState(): { state: State; format: ExportFormat } | null {
  const { isPreparing, preparingFormat, error, saved } = useExportWatcher()
  const [finished, setFinished] = useState<ExportFormat | null>(null)

  // Ready only once the file is saved: the save dialog can still be cancelled.
  useEffect(() => {
    setFinished(saved?.format ?? null)
    if (!saved) return
    const timer = window.setTimeout(() => setFinished(null), READY_MS)
    return () => window.clearTimeout(timer)
  }, [saved])
  useEffect(() => {
    if (isPreparing || error) setFinished(null)
  }, [isPreparing, error])

  if (isPreparing && preparingFormat) return { state: "preparing", format: preparingFormat }
  if (finished) return { state: "ready", format: finished }
  return error ? { state: "failed", format: error.format } : null
}

/** Beside Export while a file is being made, for a moment once it is saved, and until a failure is dealt with. */
export function ExportMark({ label }: { label: string }) {
  const { t, i18n } = useLingui()
  const { data: partInfo } = usePartInfo(label)
  const { error, retry } = useExportWatcher()
  const mark = useMarkState()
  const [open, setOpen] = useState(false)
  const openingWindow = useRef(false)
  const panel = useRef<HTMLDivElement>(null)
  const name = mark ? buildExportFormatConfig(t, { isPart: !!partInfo })[mark.format].label : ""
  const text = !mark ? "" : mark.state === "preparing" ? t`Preparing ${name}` : mark.state === "ready" ? t`${name} ready` : t`${name} failed`
  // Where the bar is short of room, the state only, then its icon; the name is in the tooltip and the panel.
  const short = !mark ? "" : mark.state === "preparing" ? t`Preparing…` : mark.state === "ready" ? t`Ready` : t`Failed`
  const message = error ? exportErrorText(error.message, i18n) : ""
  const failed = mark?.state === "failed"
  const interactive = failed || mark?.state === "preparing"

  useEffect(() => {
    if (!interactive) setOpen(false)
  }, [interactive])

  const Icon = failed ? TriangleAlert : mark?.state === "ready" ? Check : Loader2
  const pill = mark && (
    <>
      <Icon aria-hidden className={cn("h-8 w-3.5 shrink-0", mark.state === "preparing" && "animate-spin motion-reduce:animate-none")} strokeWidth={2.25} />
      <span className="leading-8 whitespace-nowrap hidden @min-[280px]:inline">{text}</span>
      <span className="leading-8 whitespace-nowrap hidden @min-[120px]:inline @min-[280px]:hidden">{short}</span>
    </>
  )

  return (
    <>
      <span role="status" className="sr-only">
        {failed ? "" : text}
      </span>
      <span role="alert" className="sr-only">
        {failed ? `${text}. ${message}` : ""}
      </span>
      {mark && (
        <div className="@container flex w-[300px] min-w-8 justify-end">
          {mark.state === "ready" && (
            <span aria-hidden title={text} className={cn(PILL, TONES.ready)}>
              {pill}
            </span>
          )}
          {interactive && (
            <Popover open={open} onOpenChange={setOpen}>
              <PopoverTrigger asChild>
                <PillButton title={text} aria-label={text} className={cn(PILL, TONES[mark.state], "outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring")}>
                  {pill}
                </PillButton>
              </PopoverTrigger>
              <PopoverContent
                ref={panel}
                align="end"
                sideOffset={8}
                aria-label={text}
                onCloseAutoFocus={(event) => {
                  if (!openingWindow.current) return
                  openingWindow.current = false
                  event.preventDefault()
                }}
                className={cn("flex w-[330px] flex-col gap-2.5 rounded-xl p-4 text-[13px] leading-[18px]", EXPORT_LOOK)}
              >
                <p className="font-semibold">{failed ? text : name}</p>
                {!failed && (
                  <div aria-hidden className="relative h-1 overflow-hidden rounded-full bg-muted">
                    <div className="absolute inset-y-0 left-0 w-2/5 rounded-full bg-(--export) motion-safe:animate-indeterminate" />
                  </div>
                )}
                <p className="text-muted-foreground wrap-anywhere">{failed ? message : t`Preparing. The download starts when it's ready. You can keep working on the book.`}</p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      openingWindow.current = true
                      setOpen(false)
                      openExportPopover(label)
                    }}
                    className={cn("h-[30px] rounded-lg border px-3 font-semibold transition-colors hover:bg-muted", EXPORT_FOCUS)}
                  >
                    <Trans>Open Export</Trans>
                  </button>
                  {failed && (
                    <AccentButton
                      onClick={() => {
                        // The button goes while it prepares again: the panel keeps the focus.
                        panel.current?.focus()
                        retry()
                      }}
                      className="h-[30px] px-3"
                      icon={<RotateCw aria-hidden className="size-3.5" />}
                    >
                      <Trans>Try again</Trans>
                    </AccentButton>
                  )}
                </div>
              </PopoverContent>
            </Popover>
          )}
        </div>
      )}
    </>
  )
}
