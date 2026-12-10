import { useLingui } from "@lingui/react/macro"
import { ChevronDown, RotateCcw, Sparkles } from "lucide-react"
import { cn } from "@/lib/utils"
import { DecisionCard } from "../../../shared/page-view/DecisionCard"
import { reasonLabel } from "../../prune-review/ReasonChip"
import { AiSlot } from "./AiLine"
import { DecideButtons, DecidedLine, MoreMenu } from "./Decide"
import { CHECKER, PictureViews } from "./PictureViews"
import { pictureOfItem } from "./pictureRef"
import { extractedImageUrl } from "../../useExtractImages"
import type { CheckItem, PageCheck } from "../usePageCheck"
import type { Width } from "../types"

export const SECTION_LABEL = "text-[10.5px] font-semibold tracking-[0.08em] text-muted-foreground uppercase"
export const NUM = "grid h-5 min-w-5 shrink-0 place-items-center rounded-[5px] px-1 font-mono text-[10.5px] font-bold tabular-nums"
export const NUM_AMBER = cn(NUM, "bg-[#f59e0b] text-white dark:bg-[#fbbf24] dark:text-black")
export const NUM_GREEN = cn(NUM, "bg-emerald-600 text-white")
export const NUM_BLUE = cn(NUM, "bg-[var(--chrome-hex)] text-white")
export const NUM_GREY = cn(NUM, "bg-muted text-muted-foreground")

export function SmallThumb({ label, imageId, className }: { label: string; imageId: string; className?: string }) {
  return (
    <span className={cn("relative block shrink-0 overflow-hidden rounded-md", CHECKER, className)}>
      {/* Pinned to the box (2 px inset) so tall or wide pictures always fit: a % max-height cannot resolve in an auto-height grid cell. */}
      <img src={extractedImageUrl(label, imageId)} alt="" loading="lazy" className="absolute inset-0.5 size-[calc(100%-4px)] object-contain" />
    </span>
  )
}

function useReason() {
  const { i18n } = useLingui()
  return (entry: CheckItem) => ({
    label: reasonLabel((descriptor) => i18n._(descriptor), entry.item.reason),
    explain: entry.item.reason.explain ? i18n._(entry.item.reason.explain) : undefined,
  })
}

/** The to-check section (design §3): one large card for the open picture, 56 px rows for the others, 62 px rows once decided. */
export function CheckCards({ label, check, width, openId, onOpen }: { label: string; check: PageCheck; width: Width; openId: string | null; onOpen: (imageId: string) => void }) {
  const { t } = useLingui()
  const reasonOf = useReason()
  const viewHeight = width === "compact" ? "h-[76px]" : width === "base" ? "h-[88px]" : width === "wide" ? "h-[120px]" : "h-[160px]"
  const allDecided = check.open === 0
  return (
    <section className="flex shrink-0 flex-col gap-2" aria-label={t`Pictures to check on this page`}>
      <header className="flex h-7 items-center gap-2">
        <h3 className={cn(SECTION_LABEL, "min-w-0 flex-1 truncate")}>{allDecided ? t`Checked on this page` : t`To check on this page`}</h3>
        <span key={check.decided} className="shrink-0 text-[11.5px] text-muted-foreground tabular-nums motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200">{t`${check.decided} of ${check.toCheck.length} decided`}</span>
      </header>
      {check.toCheck.map((entry) => {
        const reason = reasonOf(entry)
        const decided = entry.decision !== null
        if (entry.item.imageId !== openId)
          return (
            <button
              key={entry.item.key}
              type="button"
              onClick={() => onOpen(entry.item.imageId)}
              className={cn(
                "flex h-14 shrink-0 items-center gap-2.5 rounded-[10px] border px-2.5 text-left transition-[background-color,border-color,scale] duration-150 ease-out hover:bg-muted/60 active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100",
                !decided && "border-[#f5c77a] dark:border-[#7c5a1c]",
              )}
              data-check-row={decided ? "decided" : "closed"}
            >
              <SmallThumb label={label} imageId={entry.item.imageId} className="h-10 w-14" />
              <span className={decided ? (entry.decision === "back" ? NUM_GREEN : NUM_GREY) : NUM_AMBER}>{entry.item.number}</span>
              <span className="min-w-0 flex-1 leading-4">
                <b className="block truncate text-[12.5px] font-semibold">{decided ? (entry.decision === "back" ? t`Kept by you` : t`Left out by you`) : t`Left out`}</b>
                <small className="block truncate text-[11.5px] text-muted-foreground" title={reason.explain}>
                  {reason.label}
                </small>
              </span>
              {!decided && entry.opinion && <Sparkles className={cn("size-3.5 shrink-0", entry.opinion.verdict === "keep" ? "text-emerald-600" : "text-muted-foreground")} aria-hidden />}
              <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          )
        return (
          <DecisionCard
            key={entry.item.key}
            tone={decided ? (entry.decision === "back" ? "kept" : "left") : "open"}
            data-check-card={decided ? "decided" : "open"}
            header={
              <>
                <span className={decided ? (entry.decision === "back" ? NUM_GREEN : NUM_GREY) : NUM_AMBER}>{entry.item.number}</span>
                <b className="shrink-0 text-[13px] font-semibold">{t`Left out`}</b>
                <span className="min-w-0 truncate text-[12px] text-muted-foreground" title={reason.explain}>
                  {reason.label}
                </span>
              </>
            }
            foot={
              decided ? (
                <DecidedLine entry={entry} onUndo={() => check.undo(entry.item)} compact className="h-8" />
              ) : (
                <DecideButtons
                  entry={entry}
                  blocked={check.blocked}
                  onKeep={() => check.keep(entry.item)}
                  onLeaveOut={() => check.leaveOut(entry.item)}
                  more={
                    <MoreMenu
                      label={t`More for picture ${entry.item.number}`}
                      items={[
                        {
                          label: entry.opinion ? t`Ask the AI again` : t`Ask the AI about it`,
                          icon: <Sparkles className="size-3.5" aria-hidden />,
                          onClick: () => check.ai.ask([entry.item]),
                          disabled: check.ai.running,
                        },
                        {
                          label: t`Undo the last decision`,
                          icon: <RotateCcw className="size-3.5" aria-hidden />,
                          onClick: check.undoLast,
                          disabled: check.decided === 0,
                        },
                      ]}
                    />
                  }
                />
              )
            }
          >
            <PictureViews label={label} picture={pictureOfItem(entry.item)} height={viewHeight} zoomSide="left" tone={entry.decision === "back" ? "green" : "amber"} />
            <AiSlot check={check} entry={entry} lines={width === "compact" ? 0 : 2} />
          </DecisionCard>
        )
      })}
    </section>
  )
}
