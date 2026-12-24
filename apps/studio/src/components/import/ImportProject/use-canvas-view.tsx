import { Trans, useLingui } from "@lingui/react/macro"
import { RotateCw, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { FriendlyError } from "@/hooks/use-archive-error"
import type { CanvasView } from "./ArchiveCanvas"
import { RepairRequest } from "../ImportReview/RepairRequest"
import { ErrorDetails } from "./ErrorDetails"
import { useArchiveView } from "../useArchiveView"
import { repairRequestFileName } from "./repair-prompt"

type DropOverlay = "idle" | "dragging" | "error" | null | undefined

/** Pick what the select-step canvas shows. Drag feedback wins over everything
 * else, so dropping a new file over an error reads the same as over an empty
 * canvas. */
export function useCanvasView({
  overlay,
  reading,
  file,
  error,
  rawError,
  onBrowse,
  onRetry,
}: {
  overlay: DropOverlay
  reading: boolean
  file: File | null
  error: FriendlyError | null
  rawError: string | null
  onBrowse: () => void
  onRetry: () => void
}): CanvasView {
  const { t } = useLingui()
  const chooseAnother = (label = t`Choose another ZIP`) => (
    <Button type="button" onClick={onBrowse} className="h-9 px-4">
      <Upload aria-hidden="true" className="size-4" />
      {label}
    </Button>
  )

  const view = useArchiveView({ overlay, reading, file, error, rawError })
  const { state, title, message } = view
  const base = { state, title, message, bodyKey: state, missingTypes: state === "not-recognized" }
  const details = view.rawError ? <ErrorDetails message={view.rawError} className="max-w-[640px]" /> : null
  if (state === "drag") return { ...base, tone: "drag", icon: "upload", iconTone: "brand", body: null }
  if (state === "reject") return { ...base, tone: "reject", icon: "reject", iconTone: "danger", body: null }
  if (state === "reading") {
    return {
      ...base, tone: "idle", icon: "archive", iconTone: "brand",
      body: (
        <div role="progressbar" aria-label={title} className="relative h-1.5 w-full max-w-[420px] overflow-hidden rounded-full bg-border">
          <div className="absolute inset-y-0 left-0 w-2/5 rounded-full bg-primary motion-safe:animate-indeterminate" />
        </div>
      ),
    }
  }
  if (state === "server") {
    return {
      ...base, tone: "idle", icon: "alert", iconTone: "neutral",
      body: (
        <>
          <div className="flex flex-wrap justify-center gap-2.5">
            <Button type="button" onClick={onRetry} className="h-9 px-4">
              <RotateCw aria-hidden="true" className="size-4" />
              <Trans>Try again</Trans>
            </Button>
            <Button type="button" variant="outline" onClick={onBrowse} className="h-9 px-4">
              <Upload aria-hidden="true" className="size-4" />
              <Trans>Choose another ZIP</Trans>
            </Button>
          </div>
          {details}
        </>
      ),
    }
  }
  if (state === "unreadable" && file) {
    return {
      ...base, tone: "error", icon: "warning", iconTone: "danger",
      body: (
        <>
          {view.rawError ? (
            <p className="max-w-[680px] whitespace-pre-line rounded-lg border border-destructive/40 bg-card px-3.5 py-2.5 text-left font-mono text-xs leading-relaxed text-destructive">
              {view.rawError}
            </p>
          ) : null}
          {view.repairRequest ? (
            <RepairRequest
              text={view.repairRequest}
              fileName={repairRequestFileName(file.name)}
              className="w-full max-w-[720px] rounded-xl border border-border bg-card p-4"
              textClassName="max-h-[240px]"
              actions={(
                <Button type="button" variant="outline" onClick={onBrowse} className="h-9 px-4">
                  <Upload aria-hidden="true" className="size-4" />
                  {t`Choose repaired ZIP`}
                </Button>
              )}
            />
          ) : (
            chooseAnother(t`Choose repaired ZIP`)
          )}
        </>
      ),
    }
  }
  if (state === "not-recognized" || state === "error") {
    return { ...base, tone: "error", icon: "warning", iconTone: "danger", body: <>{chooseAnother()}{details}</> }
  }
  return {
    ...base, tone: "idle", icon: "upload", iconTone: "neutral",
    body: (
      <>
        <Button type="button" variant="outline" onClick={onBrowse} className="h-9 px-4">
          <Upload aria-hidden="true" className="size-4" />
          <Trans>Browse files</Trans>
        </Button>
        <span className="text-xs text-muted-foreground"><Trans>One ZIP, up to 1 GiB</Trans></span>
      </>
    ),
  }
}
