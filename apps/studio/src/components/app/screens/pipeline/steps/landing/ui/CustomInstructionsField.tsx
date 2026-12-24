import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
} from "react"
import { Pencil, Plus, Sparkles } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FOCUS_RING_CLASSES } from "@/components/ui/segmented-control"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"

/** How long the "Undo" button stays after Auto-fill replaced text. */
const UNDO_WINDOW_MS = 5000

export function CustomInstructionsField({
  value,
  onChange,
  compose,
  canAutoFill,
  accentHex,
  dialogDescription,
  placeholder,
  describedBy,
}: {
  value: string
  onChange: (value: string) => void
  compose: () => string
  canAutoFill: boolean
  accentHex: string
  dialogDescription: ReactNode
  placeholder: string
  /** Id of the text that says what the note does. */
  describedBy?: string
}) {
  const { t } = useLingui()
  const confirmTextId = useId()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState("")
  // Text the editor opened with; the draft is "dirty" when it differs.
  const [initialDraft, setInitialDraft] = useState("")
  const [confirmingDiscard, setConfirmingDiscard] = useState(false)
  // Text Auto-fill replaced, kept for UNDO_WINDOW_MS so it can be restored.
  const [undoText, setUndoText] = useState<string | null>(null)
  const undoTimerRef = useRef<number | null>(null)
  // Whichever trigger is rendered right now ("Add custom instructions" or the
  // filled preview). After saving, the trigger may be swapped for the other
  // one; the ref then points at the new element, so focus lands there.
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const isDirty = draft !== initialDraft

  const clearUndo = useCallback(() => {
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current)
      undoTimerRef.current = null
    }
    setUndoText(null)
  }, [])

  useEffect(() => clearUndo, [clearUndo])

  const openEditor = () => {
    setDraft(value)
    setInitialDraft(value)
    setConfirmingDiscard(false)
    clearUndo()
    setOpen(true)
  }

  const closeEditor = () => {
    setConfirmingDiscard(false)
    clearUndo()
    setOpen(false)
  }

  // Esc, the close button, overlay click and Cancel all land here.
  const requestClose = () => {
    if (confirmingDiscard) {
      // A second Esc while asking means "Keep editing".
      keepEditing()
      return
    }
    if (isDirty) {
      setConfirmingDiscard(true)
      return
    }
    closeEditor()
  }

  const keepEditing = () => {
    setConfirmingDiscard(false)
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const handleAutoFill = () => {
    const composed = compose()
    if (!composed) return
    if (draft.trim() && draft !== composed) {
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current)
      setUndoText(draft)
      undoTimerRef.current = window.setTimeout(() => {
        undoTimerRef.current = null
        setUndoText(null)
      }, UNDO_WINDOW_MS)
    }
    setDraft(composed)
  }

  const handleUndo = () => {
    if (undoText === null) return
    setDraft(undoText)
    clearUndo()
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const handleSave = () => {
    onChange(draft)
    closeEditor()
  }

  const dialogStyle = {
    "--accent-color": accentHex,
    "--ring": accentHex,
  } as CSSProperties

  return (
    <>
      {value.trim() ? (
        <button
          ref={triggerRef}
          type="button"
          aria-describedby={describedBy}
          onClick={openEditor}
          className={cn(
            "group flex w-full items-start gap-3 rounded-md border border-border bg-card px-3 py-2.5 text-left transition-colors hover:border-border hover:bg-muted",
            FOCUS_RING_CLASSES,
          )}
        >
          <p className="line-clamp-3 flex-1 text-[12.5px] leading-relaxed text-foreground">
            {value}
          </p>
          <Pencil
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
            strokeWidth={2}
            aria-hidden
          />
        </button>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          aria-describedby={describedBy}
          onClick={openEditor}
          className={cn(
            "flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-border bg-muted px-3 py-3 text-[12px] font-medium text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground",
            FOCUS_RING_CLASSES,
          )}
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={2.25} aria-hidden />
          <Trans>Add custom instructions</Trans>
        </button>
      )}

      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next) setOpen(true)
          else requestClose()
        }}
      >
        <DialogContent
          style={dialogStyle}
          onCloseAutoFocus={(e) => {
            // Radix would focus the trigger captured at open time, which may
            // have been swapped out by now. Focus the current one instead.
            e.preventDefault()
            requestAnimationFrame(() => triggerRef.current?.focus())
          }}
        >
          <DialogHeader>
            <DialogTitle>{t`Custom instructions`}</DialogTitle>
            <DialogDescription>{dialogDescription}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Textarea
              ref={textareaRef}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value)
                // Typing after Auto-fill makes the old text stale to restore.
                if (undoText !== null) clearUndo()
              }}
              rows={12}
              placeholder={placeholder}
              className="resize-none text-[13px] leading-relaxed"
              autoFocus
            />
            <div className="flex items-center gap-2" aria-live="polite">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!canAutoFill}
                onClick={handleAutoFill}
                title={t`Auto-fill from book context`}
                className="h-8 gap-1.5 px-2 text-[12px] font-medium text-muted-foreground hover:text-[var(--accent-color,#525252)]"
              >
                <Sparkles className="h-4 w-4" strokeWidth={2} aria-hidden />
                <Trans>Auto-fill</Trans>
              </Button>
              {undoText !== null && (
                <button
                  type="button"
                  onClick={handleUndo}
                  className={cn(
                    "rounded-sm px-1 text-[12px] font-semibold text-[var(--accent-color,#525252)] underline-offset-2 hover:underline",
                    FOCUS_RING_CLASSES,
                  )}
                >
                  <Trans>Undo</Trans>
                </button>
              )}
            </div>
          </div>
          {confirmingDiscard ? (
            <div
              role="group"
              aria-labelledby={confirmTextId}
              className="flex flex-col gap-3 rounded-md border border-border bg-muted/60 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <p
                id={confirmTextId}
                className="text-[13px] font-medium text-foreground"
              >
                <Trans>Discard your changes?</Trans>
              </p>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={closeEditor}
                >
                  <Trans>Discard</Trans>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  autoFocus
                  onClick={keepEditing}
                  style={{ backgroundColor: accentHex }}
                  className="border-0 text-white hover:brightness-95"
                >
                  <Trans>Keep editing</Trans>
                </Button>
              </div>
            </div>
          ) : (
            <DialogFooter>
              <Button variant="outline" onClick={requestClose}>
                {t`Cancel`}
              </Button>
              <Button
                onClick={handleSave}
                style={{ backgroundColor: accentHex }}
                className="border-0 text-white hover:brightness-95"
              >
                {t`Save`}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
