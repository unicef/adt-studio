import { useEffect, useRef, useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Loader2, Play, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { useFloatingSaveFooter } from "@/components/pipeline/components/floating-save"
import { cn } from "@/lib/utils"
import type { SettingsRerun } from "../choices/useSettingsRerun"
import type { RestoreAction } from "./dialogContext"
import { footerStatusKind, isEditEvent, type FooterStatus } from "./footerStatus"

const SAVED_MS = 2400
const FILLED = "bg-(--sd-fill,var(--sd-accent)) text-white hover:bg-[color-mix(in_oklab,var(--sd-fill,var(--sd-accent))_88%,black)]"

/**
 * 68px footer that never changes shape: Restore defaults · status (fixed 150px) ·
 * Cancel · Save. Save fades when there is nothing to save; it is never hidden. With
 * `rerun` the run button comes last, and while the step runs there is only Close.
 */
export function SettingsFooter({
  restore,
  onCancel,
  saveLabel,
  rerun = null,
  quietReason = false,
  onClose,
}: {
  /** null disables "Restore defaults"; left out, there is no such button (Book settings). */
  restore?: RestoreAction | null
  onCancel: () => void
  saveLabel?: ReactNode
  /** The step can run again from here (it has results): Save steps back and the coloured button runs. */
  rerun?: SettingsRerun | null
  /** The tab on screen says itself why the step can't run. */
  quietReason?: boolean
  /** Closes, asking about unsaved changes first. */
  onClose?: () => void
}) {
  const { t } = useLingui()
  const footer = useFloatingSaveFooter()
  const [status, setStatus] = useState<FooterStatus>("idle")
  const [confirming, setConfirming] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current)
  }, [])
  const footerRef = useRef<HTMLElement>(null)
  // "Saved" goes away as soon as there is something new to save (a tab may still count as unsaved just after its save).
  useEffect(() => {
    if (footer.dirty) setStatus((current) => (current === "saved" ? "idle" : current))
  }, [footer.dirty])
  // "Couldn't save" stays until the user changes a setting again (the form is still dirty after a failure).
  useEffect(() => {
    if (status !== "failed") return
    const dialog = footerRef.current?.closest("[role=dialog]")
    if (!dialog) return
    const onEdit = (event: Event) => {
      if (footerRef.current?.contains(event.target as Node)) return
      if (isEditEvent(event)) setStatus("idle")
    }
    const kinds = ["input", "change", "click"] as const
    for (const kind of kinds) dialog.addEventListener(kind, onEdit, true)
    return () => {
      for (const kind of kinds) dialog.removeEventListener(kind, onEdit, true)
    }
  }, [status])

  const flash = (next: "saved" | "failed") => {
    setStatus(next)
    if (timer.current) window.clearTimeout(timer.current)
    if (next === "saved") timer.current = window.setTimeout(() => setStatus("idle"), SAVED_MS)
  }

  const saveChanges = async () => {
    setStatus("idle")
    try {
      await footer.save()
      flash("saved")
    } catch (cause) {
      flash("failed")
      throw cause
    }
  }
  const save = () => saveChanges().catch(() => {})

  const runRestore = async () => {
    if (!restore) return
    setConfirming(false)
    setStatus("restoring")
    try {
      await restore.run()
      flash("saved")
    } catch {
      flash("failed")
    }
  }

  const busy = footer.saving || status === "restoring"
  const kind = footerStatusKind({ status, saving: footer.saving, dirty: footer.dirty })
  const failed = kind === "failed"
  const statusText =
    kind === "restoring"
      ? t`Restoring…`
      : kind === "saving"
        ? t`Saving…`
        : failed
          ? t`Couldn't save`
          : kind === "unsaved"
            ? t`Unsaved changes`
            : kind === "saved"
              ? t`Saved`
              : ""
  const saveDisabled = !footer.dirty || busy || !!footer.saveDisabledReason
  const running = !!rerun?.isRunning
  const reason = rerun && !running && !quietReason && !statusText ? rerun.disabledReason : null
  const RunIcon = rerun?.again ? RotateCcw : Play

  return (
    <footer ref={footerRef} className="flex h-[68px] shrink-0 items-center gap-2.5 border-t px-6">
      {restore !== undefined && (
        <Button
          type="button"
          variant="ghost"
          onClick={() => setConfirming(true)}
          disabled={!restore || busy || running}
          className="h-9 rounded-lg px-3.5 text-[14px] font-medium"
        >
          <Trans>Restore defaults</Trans>
        </Button>
      )}
      {!rerun && <div className="min-w-0 flex-1" />}
      <p
        role="status"
        aria-live="polite"
        title={footer.saveDisabledReason}
        className={cn(
          "text-[13px] text-muted-foreground",
          rerun ? "line-clamp-2 min-w-0 flex-1 leading-[18px]" : "w-[150px] shrink-0 truncate text-right",
          rerun && !reason && "text-right",
          failed && "text-destructive",
        )}
      >
        {running ? "" : statusText || reason}
      </p>
      {running ? (
        <Button type="button" variant="outline" onClick={onClose} className="h-9 rounded-lg px-3.5 text-[14px] font-medium">
          <Trans>Close</Trans>
        </Button>
      ) : (
        <>
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={busy}
            className="h-9 rounded-lg px-3.5 text-[14px] font-medium"
          >
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="button"
            onClick={() => void save()}
            disabled={saveDisabled}
            title={footer.saveDisabledReason}
            variant={rerun ? "outline" : "default"}
            className={cn("h-9 rounded-lg px-3.5 text-[14px] font-medium disabled:opacity-45", !rerun && cn("min-w-[68px]", FILLED))}
          >
            {footer.saving ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
            {failed && footer.dirty ? <Trans>Try again</Trans> : (saveLabel ?? <Trans>Save</Trans>)}
          </Button>
          {rerun && (
            <Button
              type="button"
              onClick={() => rerun.request(footer.dirty ? saveChanges : null)}
              disabled={!rerun.canRun || busy || !!footer.saveDisabledReason}
              title={rerun.disabledReason ?? undefined}
              className={cn("h-9 gap-2 rounded-lg px-3.5 text-[14px] font-medium disabled:opacity-45", FILLED)}
            >
              <RunIcon aria-hidden className="size-4" />
              {footer.dirty ? rerun.saveLabel : rerun.label}
            </Button>
          )}
        </>
      )}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Restore the defaults?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>{restore?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Keep my settings</Trans>
            </AlertDialogCancel>
            <AlertDialogAction onClick={() => void runRestore()}>
              <Trans>Restore defaults</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </footer>
  )
}
