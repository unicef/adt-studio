import { useEffect, useRef, useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Loader2 } from "lucide-react"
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
import type { RestoreAction } from "./dialogContext"
import { footerStatusKind, isEditEvent, type FooterStatus } from "./footerStatus"

const SAVED_MS = 2400

/**
 * 68px footer that never changes shape: Restore defaults · status (fixed 150px) ·
 * Cancel · Save. Save fades when there is nothing to save; it is never hidden.
 */
export function SettingsFooter({
  restore,
  onCancel,
  saveLabel,
}: {
  /** null disables "Restore defaults"; left out, there is no such button (Book settings). */
  restore?: RestoreAction | null
  onCancel: () => void
  saveLabel?: ReactNode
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
  // "Saved" goes away as soon as there is something new to save.
  useEffect(() => {
    if (footer.dirty && status === "saved") setStatus("idle")
  }, [footer.dirty, status])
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

  const save = async () => {
    setStatus("idle")
    try {
      await footer.save()
      flash("saved")
    } catch {
      flash("failed")
    }
  }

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

  return (
    <footer ref={footerRef} className="flex h-[68px] shrink-0 items-center gap-2.5 border-t px-6">
      {restore !== undefined && (
        <Button
          type="button"
          variant="ghost"
          onClick={() => setConfirming(true)}
          disabled={!restore || busy}
          className="h-9 rounded-lg px-3.5 text-[14px] font-medium"
        >
          <Trans>Restore defaults</Trans>
        </Button>
      )}
      <div className="min-w-0 flex-1" />
      <p
        role="status"
        aria-live="polite"
        title={footer.saveDisabledReason}
        className={cn(
          "w-[150px] shrink-0 truncate text-right text-[13px] text-muted-foreground",
          failed && "text-destructive",
        )}
      >
        {statusText}
      </p>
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
        className="h-9 min-w-[68px] rounded-lg bg-(--sd-accent) px-3.5 text-[14px] font-medium text-white hover:bg-[color-mix(in_oklab,var(--sd-accent)_88%,black)] disabled:opacity-45"
      >
        {footer.saving ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
        {failed && footer.dirty ? <Trans>Try again</Trans> : (saveLabel ?? <Trans>Save</Trans>)}
      </Button>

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
