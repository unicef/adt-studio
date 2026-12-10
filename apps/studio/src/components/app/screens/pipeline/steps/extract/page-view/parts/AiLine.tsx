import { useLingui } from "@lingui/react/macro"
import { Loader2, Sparkles } from "lucide-react"
import { FOCUS_RING_CLASSES } from "@/components/ui/segmented-control"
import { cn } from "@/lib/utils"
import type { Opinion } from "../../prune-review/second-opinion/opinionStore"
import type { CheckItem, PageCheck } from "../usePageCheck"

const TONE = {
  keep: "border-emerald-500/30 bg-emerald-500/8 text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-200",
  unsure: "border-amber-500/30 bg-amber-400/10 text-amber-900 dark:border-amber-400/30 dark:text-amber-200",
  remove: "border-border bg-muted/50 text-muted-foreground",
} as const

/**
 * The AI second look on one picture (design §2.4): a green / amber / grey line when it answered, a spinner row of
 * the same height while it looks, nothing otherwise. `lines` clamps the reasoning (0 = the verdict only, the
 * reasoning in a tooltip).
 */
export function AiLine({ opinion, pending, lines = 2, className }: { opinion: Opinion | null; pending: boolean; lines?: 0 | 1 | 2 | 3 | 4; className?: string }) {
  const { t } = useLingui()
  if (!opinion && !pending) return null
  const clamp = lines === 0 ? "line-clamp-1" : lines === 1 ? "line-clamp-1" : lines === 2 ? "line-clamp-2" : lines === 3 ? "line-clamp-3" : "line-clamp-4"
  if (!opinion)
    return (
      <p role="status" className={cn("flex items-start gap-1.5 rounded-lg border bg-muted/40 px-2.5 py-1.5 text-[12px] leading-[18px] text-muted-foreground", className)}>
        <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
        <span className={clamp}>{t`The AI is taking a second look…`}</span>
      </p>
    )
  const verdict = opinion.verdict === "keep" ? t`Keep` : opinion.verdict === "remove" ? t`Leave it out` : t`Not sure`
  return (
    <p
      className={cn("flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] leading-[18px]", TONE[opinion.verdict], className)}
      title={opinion.reasoning}
      data-ai-line={opinion.verdict}
    >
      <Sparkles className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span className={clamp} lang={opinion.language}>
        <b className="font-semibold">{t`AI second look: ${verdict}.`}</b>
        {lines > 0 && <span className="text-foreground/75"> {opinion.reasoning}</span>}
      </span>
    </p>
  )
}

/**
 * The AI line in a fixed slot, so an answer arriving never moves the buttons under it: the answer, the spinner
 * row, or a quiet "No second look yet · Ask" of the same height.
 */
export function AiSlot({ check, entry, lines = 2, className }: { check: PageCheck; entry: CheckItem; lines?: 0 | 2 | 3 | 4; className?: string }) {
  const { t } = useLingui()
  const height = lines === 0 ? "h-8" : lines === 2 ? "h-[50px]" : lines === 3 ? "h-[68px]" : "h-[86px]"
  if (entry.opinion || entry.asking) return <AiLine opinion={entry.opinion} pending={entry.asking} lines={lines} className={cn(height, "shrink-0 overflow-hidden", className)} />
  return (
    <p className={cn("flex shrink-0 items-center gap-1.5 rounded-lg border border-dashed px-2.5 text-[12px] text-muted-foreground", height, className)}>
      <Sparkles className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{t`No AI second look yet`}</span>
      <button
        type="button"
        onClick={() => check.ai.ask()}
        disabled={!check.ai.canAsk}
        className={cn("shrink-0 rounded px-1 font-semibold text-[var(--chrome-hex)] hover:underline disabled:pointer-events-none disabled:opacity-50", FOCUS_RING_CLASSES)}
      >
        {t`Ask`}
      </button>
    </p>
  )
}
