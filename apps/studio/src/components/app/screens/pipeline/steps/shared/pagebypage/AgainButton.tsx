import { useId, useRef, useState, type ReactNode } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { RefreshCw } from "lucide-react"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import type { StageReview } from "../review/useStageReview"
import { useAgainWords, type AgainStage } from "../review/useAgainWords"
import { HeaderButton } from "./headerFold"

interface AgainButtonProps {
  stage: AgainStage
  review: StageReview
  /** The run (with its own questions). */
  run: () => void
  disabled: boolean
  /** "Describe again". */
  tip: string
  main?: boolean
  children: ReactNode
}

/**
 * The header's "… again". The run makes only what is missing or out of date; when that is nothing it doesn't start, and
 * a small popover under the button says why: everything is up to date, or only the person's own answers are left.
 */
export function AgainButton({ stage, review, run, disabled, tip, main = true, children }: AgainButtonProps) {
  const { t } = useLingui()
  const words = useAgainWords(stage)
  const titleId = useId()
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [checking, setChecking] = useState(false)
  const { rerun } = review
  const upToDate = rerun.waiting === 0
  // The list under the page is this language's and voice's; the count is the whole step's.
  const elsewhere = !upToDate && review.issues.size === 0

  const click = async () => {
    if (checking) return
    if (open) return setOpen(false)
    if (!review.nothingToRun) return run()
    // Asked again first: a setting may have changed since the screen read it.
    setChecking(true)
    const idle = await review.recheck().finally(() => setChecking(false))
    if (idle) setOpen(true)
    else run()
  }

  return (
    <Popover open={open && !disabled} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <span className="flex">
          <HeaderButton
            ref={button}
            main={main}
            icon={RefreshCw}
            tip={tip}
            title={review.nothingToRun && upToDate ? t`Up to date: nothing to redo` : undefined}
            onClick={() => void click()}
            disabled={disabled}
            aria-haspopup={review.nothingToRun ? "dialog" : undefined}
            aria-expanded={review.nothingToRun ? open : undefined}
          >
            {children}
          </HeaderButton>
        </span>
      </PopoverAnchor>
      <PopoverContent
        align="end"
        sideOffset={6}
        aria-labelledby={titleId}
        // The button closes it itself.
        onInteractOutside={(event) => button.current?.contains(event.target as Node) && event.preventDefault()}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          button.current?.focus()
        }}
        className="flex w-[min(340px,calc(100vw-32px))] flex-col gap-2 p-4"
      >
        <p id={titleId} className="text-[13.5px] font-semibold text-foreground">
          {upToDate ? <Trans>Already up to date</Trans> : <Trans>Only your answers are left</Trans>}
        </p>
        <p className="text-[12.5px] leading-relaxed text-muted-foreground">
          {upToDate
            ? words.upToDate(rerun.current)
            : t`${plural(rerun.waiting, { one: "# item waits for you: an edit of yours or older content.", other: "# items wait for you: your edits or older content." })} A run leaves them alone.`}
        </p>
        <p className="text-[12.5px] leading-relaxed text-muted-foreground">
          {upToDate ? (
            words.one
          ) : elsewhere ? (
            <Trans>They are in another language or voice. Pick it, then answer them in the list under the page.</Trans>
          ) : (
            <Trans>You can answer them in the list under the page.</Trans>
          )}
        </p>
        <button type="button" onClick={() => setOpen(false)} className="self-end rounded-md px-2 py-1 text-[12px] font-semibold text-foreground hover:bg-muted">
          <Trans>OK</Trans>
        </button>
      </PopoverContent>
    </Popover>
  )
}
