import type { ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { Check, Loader2, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { CheckItem } from "../usePageCheck"
import { Kbd } from "../../../shared/page-view/DecideParts"

export { Kbd, MoreMenu } from "../../../shared/page-view/DecideParts"

/** The page view's two button heights: 28 px on rows, 32 px on cards and the check bar. */
export type ButtonSize = "sm" | "md"
const SIZE = { sm: "xs", md: "compact" } as const

/** Keep it [K] · Leave it out [L] · … (design §2.4): both save at once. */
export function DecideButtons({
  entry,
  onKeep,
  onLeaveOut,
  more,
  size = "md",
  stretch = true,
  blocked,
  keys = true,
  className,
}: {
  entry: CheckItem
  onKeep: () => void
  onLeaveOut: () => void
  more?: ReactNode
  size?: ButtonSize
  stretch?: boolean
  blocked: boolean
  /** Show the K / L hints on the buttons. */
  keys?: boolean
  className?: string
}) {
  const { t } = useLingui()
  return (
    <div className={cn("flex min-w-0 items-center gap-2", className)}>
      <Button
        variant="stage"
        size={SIZE[size]}
        onClick={onKeep}
        disabled={entry.busy || blocked}
        title={blocked ? t`A run is in progress. You can keep pictures once it finishes.` : t`Use it in the book. Saves a new version of page ${entry.item.pageNumber}.`}
        className={cn(stretch && "min-w-0 flex-1")}
        data-decide="keep"
      >
        {entry.busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : null}
        <span className="truncate">{t`Keep it`}</span>
        {keys && <Kbd onPrimary>K</Kbd>}
      </Button>
      <Button variant="quiet" size={SIZE[size]} onClick={onLeaveOut} disabled={entry.busy} className={cn(stretch && "min-w-0 flex-1")} data-decide="leave-out">
        <span className="truncate">{t`Leave it out`}</span>
        {keys && <Kbd>L</Kbd>}
      </Button>
      {more}
    </div>
  )
}

/** A decided picture: "Kept by you" / "Left out by you" with Undo. */
export function DecidedLine({ entry, onUndo, compact = false, className }: { entry: CheckItem; onUndo: () => void; compact?: boolean; className?: string }) {
  const { t } = useLingui()
  const back = entry.decision === "back"
  return (
    <div className={cn("flex min-w-0 items-center gap-2", className)} role="status">
      <span className={cn("grid size-5 shrink-0 place-items-center rounded-full text-white motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-75 motion-safe:duration-200 motion-safe:ease-out", back ? "bg-emerald-600 dark:bg-emerald-500" : "bg-zinc-500")}>
        <Check className="size-3" aria-hidden strokeWidth={3} />
      </span>
      <span className="min-w-0 flex-1 leading-4">
        <b className="block truncate text-[12.5px] font-semibold">{back ? t`Kept by you` : t`Left out by you`}</b>
        {!compact && <small className="block truncate text-[11.5px] text-muted-foreground">{back ? t`It goes into the book. Sectioning will place it.` : t`It stays out of the book.`}</small>}
      </span>
      <Button variant="ghost" size="xs" onClick={onUndo} disabled={entry.busy} className="text-muted-foreground hover:bg-muted hover:text-foreground" data-decide="undo">
        {entry.busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Undo2 aria-hidden />}
        {t`Undo`}
      </Button>
    </div>
  )
}
