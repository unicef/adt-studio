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
 * starts. As develop's server does on a re-run, quizzes edited manually and older protected ones (any quiz whose
 * source is not "ai") are kept; only the AI-written ones are written again. `count` is the AI-written quizzes,
 * `kept` the rest.
 */
export function WriteAgainDialog({
  open,
  onOpenChange,
  count,
  kept,
  every,
  madeFrom = null,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  count: number
  kept: number
  every: number
  /** What was made from the quizzes that go: they get new ids, so it is made again. */
  madeFrom?: string | null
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
        {kept > 0 && (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-[13px] dark:border-emerald-500/40 dark:bg-emerald-500/10">
            <p className="font-semibold text-foreground">{t`Kept · ${plural(kept, { one: "# quiz", other: "# quizzes" })}`}</p>
            <p className="mt-1 text-muted-foreground">
              <Trans>Quizzes edited manually, and older protected ones, stay as they are, and no new quiz is written for their pages.</Trans>
            </p>
          </div>
        )}
        {count > 0 && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-[13px] dark:border-amber-500/40 dark:bg-amber-500/10">
            <p className="font-semibold text-foreground">{t`Written again · ${plural(count, { one: "# quiz", other: "# quizzes" })}`}</p>
            <p className="mt-1 text-muted-foreground">
              <Trans>The current AI quizzes stay on screen until the new set is saved, and stay in version history after.</Trans>
            </p>
          </div>
        )}
        <p className="text-[12.5px] text-muted-foreground">
          {madeFrom ?? <Trans>Translations and audio of the new quizzes are made the next time Translate and Read aloud run.</Trans>}
        </p>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{count > 0 ? t`${plural(count, { one: "Write # again", other: "Write # again" })}` : t`Write again`}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
