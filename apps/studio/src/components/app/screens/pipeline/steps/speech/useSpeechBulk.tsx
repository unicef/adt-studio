import { useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Trash2, Type } from "lucide-react"
import type { ActionMenuEntry } from "@/components/ui/action-menu"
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

export interface SpeechBulkAction {
  onConfirm: () => void
  disabled: boolean
  reason: string | null
}

/**
 * Read aloud's two actions over many clips, for a ⋯ menu: word timing for every clip of the language, and deleting all
 * audio of the book. Each asks first. `note` says why word timing can't be added now.
 */
export function useSpeechBulk({ transcribeAll, deleteAll, languageName, hex }: { transcribeAll: SpeechBulkAction; deleteAll: SpeechBulkAction; languageName: string; hex: string }): {
  items: ActionMenuEntry[]
  note: ReactNode
  dialog: ReactNode
} {
  const { t } = useLingui()
  const [confirm, setConfirm] = useState<"transcribe" | "delete" | null>(null)
  // The words stay while the dialog fades out.
  const [last, setLast] = useState<"transcribe" | "delete">("transcribe")
  const ask = (which: "transcribe" | "delete") => {
    setLast(which)
    setConfirm(which)
  }
  const deleting = last === "delete"
  return {
    items: [
      { icon: Type, label: t`Add word timing to every clip in ${languageName}`, onClick: () => ask("transcribe"), disabled: transcribeAll.disabled },
      { separator: true },
      { icon: Trash2, label: t`Delete all audio`, onClick: () => ask("delete"), disabled: deleteAll.disabled, danger: true },
    ],
    note:
      transcribeAll.disabled && transcribeAll.reason ? (
        <p className="max-w-[260px] px-2 py-1.5 text-[11.5px] leading-snug text-muted-foreground">{transcribeAll.reason}</p>
      ) : null,
    dialog: (
      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>{deleting ? <Trans>Delete all audio?</Trans> : <Trans>Add word timing to every clip?</Trans>}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting ? (
                <Trans>This removes the audio for every language and voice in this book. You'll need to create it again before the book can be read aloud.</Trans>
              ) : (
                <Trans>Every clip in {languageName} is sent for transcription so each word can be highlighted as it's read. This can take a while.</Trans>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleting) deleteAll.onConfirm()
                else transcribeAll.onConfirm()
                setConfirm(null)
              }}
              className={deleting ? "bg-destructive text-white hover:bg-destructive/90" : "text-white hover:opacity-90"}
              style={deleting ? undefined : { backgroundColor: `color-mix(in oklab, ${hex} 80%, black)` }}
            >
              {deleting ? <Trans>Delete all audio</Trans> : <Trans>Add word timing</Trans>}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    ),
  }
}
