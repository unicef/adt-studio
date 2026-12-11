import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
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

/**
 * "Write the quizzes again?" (Quizzes · Idea 3, frame 10927:14205): names what is written again before the run
 * starts. On this branch a run writes every quiz again (develop keeps the hand-edited ones, ledger B13), so the
 * "Kept" box is left out and every quiz is listed as written again.
 */
export function WriteAgainDialog({
  open,
  onOpenChange,
  count,
  every,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  count: number
  every: number
  onConfirm: () => void
}) {
  const { t } = useLingui()
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-w-[520px]">
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Write the quizzes again?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>{t`The AI writes a new set from the pages, ${plural(every, { one: "one quiz after every page", other: "one quiz every # pages" })}.`}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-[13px] dark:border-amber-500/40 dark:bg-amber-500/10">
          <p className="font-semibold text-foreground">{t`Written again · ${plural(count, { one: "# quiz", other: "# quizzes" })}`}</p>
          <p className="mt-1 text-muted-foreground">
            <Trans>Quizzes you edited are written again too. The current ones stay on screen until the new set is saved, and stay in version history after.</Trans>
          </p>
        </div>
        <p className="text-[12.5px] text-muted-foreground">
          <Trans>Translations and audio of the new quizzes are made the next time Translate and Read aloud run.</Trans>
        </p>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{t`Write ${count} again`}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
