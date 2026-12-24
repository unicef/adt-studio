import { useId, useRef } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { ArrowLeft, ArrowRight, Check, Puzzle, X } from "lucide-react"
import {
  failsOnlyChecks,
  groupFailedChecks,
  hasDecision,
  pageName,
  useActivityCheckLabel,
  useActivityReasonLabel,
  useActivityTypeLabel,
  useControlsLabel,
  type ActivityReview,
  type ActivityReviewItem,
} from "@/components/import/ActivityClassificationDialog/activity-labels"
import { keepType, useActivityPages, withControlsOutlined } from "@/components/import/ActivityClassificationDialog/useActivityPages"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { BUTTON, MAIN_BUTTON } from "../importLook"
import { TypePanel } from "./TypePanel"

/** Off at the first and last page, but still there for the keyboard: turning to the last page must not lose the focus. */
const TURN_BUTTON = cn(BUTTON, "aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-background")

export interface ActivitiesWindowProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  review: ActivityReview
  decisions: Record<string, string | null>
  onDecision: (sectionId: string, type: string | null) => void
  /** Focused when what opened the window is gone, which is so once every page is answered. */
  fallbackFocus: () => HTMLElement | null
}

/** The activity pages, one at a time: what the page looks like, and what a learner does on it. */
export function ActivitiesWindow(props: ActivitiesWindowProps) {
  const opener = useRef<Element | null>(null)
  return (
    <DialogPrimitive.Root open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/35 animate-in fade-in-0 duration-200 ease-out motion-reduce:animate-none dark:bg-black/60" />
        <DialogPrimitive.Content
          aria-modal="true"
          onOpenAutoFocus={() => { opener.current = document.activeElement }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            const back = opener.current instanceof HTMLElement && opener.current.isConnected ? opener.current : props.fallbackFocus()
            back?.focus()
          }}
          className="fixed top-1/2 left-1/2 z-50 flex h-[min(800px,calc(100vh-48px))] w-[min(1240px,calc(100vw-120px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[20px] bg-card shadow-2xl ring-1 ring-foreground/10 outline-none animate-in fade-in-0 zoom-in-[0.98] duration-200 ease-out motion-reduce:animate-none"
        >
          <Contents {...props} />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

function Contents({ onOpenChange, review, decisions, onDecision }: ActivitiesWindowProps) {
  const { t } = useLingui()
  const { items, kind, activeIndex, activeItem, activeItemHasDecision, options, classifiedCount, allClassified, selectItem } = useActivityPages(review, decisions)
  const total = items.length
  return (
    <>
      <header className="flex shrink-0 items-center gap-3 border-b px-5 py-4">
        <span className="grid size-[34px] shrink-0 place-items-center rounded-[10px] bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
          <Puzzle aria-hidden className="size-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <DialogPrimitive.Title className="text-[15.5px] leading-5 font-semibold">
            {kind === "checks" ? <Trans>Confirm activity pages</Trans> : kind === "mixed" ? <Trans>Review activity pages</Trans> : <Trans>Choose activity types</Trans>}
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="text-[12.5px] leading-[18px] text-muted-foreground">
            {kind === "checks"
              ? <Plural
                  value={total}
                  one="Its activity type is accepted, but the page fails accessibility checks for it. Keep the type, or choose another."
                  other="Their activity type is accepted, but they fail accessibility checks for it. Keep each type, or choose another."
                />
              : kind === "mixed"
                ? <Trans>Some pages need an activity type, and others fail accessibility checks for theirs. Tell ADT Studio what each one is.</Trans>
                : <Trans>These pages have controls a learner can use. Tell ADT Studio what each one is.</Trans>}
          </DialogPrimitive.Description>
        </div>
        <div
          role="progressbar"
          aria-label={t`Activity classification progress`}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={classifiedCount}
          className="h-1.5 w-[150px] shrink-0 overflow-hidden rounded-full bg-border"
        >
          <div
            className="h-full rounded-full bg-brand-700 transition-[width] duration-300 ease-out motion-reduce:transition-none"
            style={{ width: `${total > 0 ? (classifiedCount / total) * 100 : 100}%` }}
          />
        </div>
        <span role="status" className="shrink-0 text-[12.5px] font-semibold tabular-nums">
          {kind === "checks"
            ? <Trans>{classifiedCount} of {total} confirmed</Trans>
            : kind === "mixed"
              ? <Trans>{classifiedCount} of {total} reviewed</Trans>
              : <Trans>{classifiedCount} of {total} classified</Trans>}
        </span>
        <DialogPrimitive.Close aria-label={t`Close`} className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <X aria-hidden className="size-4" />
        </DialogPrimitive.Close>
      </header>

      <div className="flex min-h-0 flex-1">
        <PageList items={items} activeIndex={activeIndex} decisions={decisions} onSelect={selectItem} />
        {activeItem && (
          <>
            <PagePreview item={activeItem} index={activeIndex} total={total} />
            <TypePanel
              key={activeItem.sectionId}
              item={activeItem}
              options={options}
              keepType={failsOnlyChecks(activeItem) ? keepType(activeItem) : undefined}
              value={activeItemHasDecision ? decisions[activeItem.sectionId] : undefined}
              onChange={(value) => onDecision(activeItem.sectionId, value)}
            />
          </>
        )}
      </div>

      <footer className="flex shrink-0 items-center gap-2 border-t px-5 py-3">
        <Button type="button" variant="outline" aria-disabled={activeIndex === 0 || undefined} onClick={() => selectItem(activeIndex - 1)} className={TURN_BUTTON}>
          <ArrowLeft aria-hidden />
          <Trans>Previous</Trans>
        </Button>
        <Button type="button" variant="outline" aria-disabled={activeIndex >= total - 1 || undefined} onClick={() => selectItem(activeIndex + 1)} className={TURN_BUTTON}>
          <Trans>Next</Trans>
          <ArrowRight aria-hidden />
        </Button>
        <Button type="button" disabled={!allClassified} onClick={() => onOpenChange(false)} className={cn(MAIN_BUTTON, "ml-auto")}>
          <Check aria-hidden />
          {allClassified
            ? <Trans>Finish review</Trans>
            : kind === "checks"
              ? <Trans>Confirm every page</Trans>
              : kind === "mixed" ? <Trans>Review every page</Trans> : <Trans>Classify every page</Trans>}
        </Button>
      </footer>
    </>
  )
}

function PageList({ items, activeIndex, decisions, onSelect }: { items: ActivityReviewItem[]; activeIndex: number; decisions: Record<string, string | null>; onSelect: (index: number) => void }) {
  const { t } = useLingui()
  const titleId = useId()
  const typeLabel = useActivityTypeLabel()
  const controlsLabel = useControlsLabel()
  const reasonLabel = useActivityReasonLabel()
  const about = (item: ActivityReviewItem) => {
    if (hasDecision(decisions, item.sectionId)) {
      const type = decisions[item.sectionId]
      return type === null ? t`Not an activity` : typeLabel(type)
    }
    if (failsOnlyChecks(item)) return <Plural value={item.validationErrors.length} one="# problem found" other="# problems found" />
    return item.controls?.length ? t`Has ${controlsLabel(item.controls)}` : reasonLabel(item.reasons[0])
  }
  return (
    <nav aria-labelledby={titleId} className="flex w-[250px] shrink-0 flex-col border-r bg-muted/40">
      <h3 id={titleId} className="shrink-0 px-[18px] pt-3.5 pb-2 text-[13px] leading-[18px] font-semibold"><Trans>Pages to review</Trans></h3>
      <ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-3">
        {items.map((item, index) => {
          const selected = index === activeIndex
          const answered = hasDecision(decisions, item.sectionId)
          return (
            <li key={item.sectionId}>
              <button
                type="button"
                aria-current={selected ? "page" : undefined}
                onClick={() => onSelect(index)}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2.5 rounded-xl border-[1.5px] px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selected ? "border-brand-600 bg-card" : "border-transparent hover:bg-muted",
                )}
              >
                <span
                  className={cn(
                    "grid size-6 shrink-0 place-items-center rounded-md text-[12px] font-semibold tabular-nums",
                    answered
                      ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                      : "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
                  )}
                >
                  {answered ? <Check aria-hidden className="size-3.5" /> : index + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] leading-[18px] font-semibold">{pageName(item)}</span>
                  <span className="block truncate text-[12px] leading-4 text-foreground/70">{about(item)}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

function PagePreview({ item, index, total }: { item: ActivityReviewItem; index: number; total: number }) {
  const { t } = useLingui()
  const checksId = useId()
  const checkLabel = useActivityCheckLabel()
  return (
    <section aria-label={pageName(item)} className="flex min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-baseline gap-2.5 border-b px-[18px] py-3 text-[12.5px] leading-[18px]">
        <span className="truncate text-[13px] font-semibold">{pageName(item)}</span>
        <span className="truncate text-muted-foreground">{item.href}</span>
        <span className="ml-auto shrink-0 text-muted-foreground tabular-nums"><Trans>Page {index + 1} of {total}</Trans></span>
      </div>
      <div className="min-h-0 flex-1 bg-muted/60 p-4">
        {item.previewHtml ? (
          <iframe
            srcDoc={withControlsOutlined(item.previewHtml)}
            sandbox=""
            title={t`Preview of ${item.href}`}
            className="size-full rounded-xl border bg-white shadow-sm"
          />
        ) : (
          <div className="grid h-full place-items-center rounded-xl border border-dashed bg-card text-[13px] text-muted-foreground">
            <Trans>This page is unavailable in the imported archive.</Trans>
          </div>
        )}
      </div>
      <div className="max-h-40 shrink-0 overflow-y-auto border-t px-[18px] py-3 text-[12.5px] leading-[18px]">
        <WhyHere item={item} />
        {item.validationErrors.length > 0 && (
          <div className="mt-2 rounded-xl border px-3 py-2">
            <p id={checksId} className="font-semibold"><Trans>Failed checks</Trans></p>
            <ul aria-labelledby={checksId} className="mt-0.5 list-disc pl-4 text-foreground/80">
              {groupFailedChecks(item).map((group) => (
                <li key={group.check ?? group.message}>
                  {/* A check this app has no words for keeps the server's English. */}
                  {(group.check && checkLabel(group.check)) || <span lang="en">{group.message}</span>}
                  {group.count > 1 && <> <Plural value={group.count} one="(# time)" other="(# times)" /></>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
}

/** Why ADT Studio asks about this page. "No activity type" is only true of controls found without a marker (#1155). */
function WhyHere({ item }: { item: ActivityReviewItem }) {
  const typeLabel = useActivityTypeLabel()
  const controlsLabel = useControlsLabel()
  const reasonLabel = useActivityReasonLabel()
  const outlined = item.controls?.length ? <> <Trans>Outlined: {controlsLabel(item.controls)} found on this page.</Trans></> : null
  if (failsOnlyChecks(item)) {
    return (
      <p>
        <Trans>Its type, {typeLabel(keepType(item))}, is accepted, but <Plural value={item.validationErrors.length} one="# accessibility problem was found" other="# accessibility problems were found" /> for it. Keeping the type imports the page as it is.</Trans>
        {outlined}
      </p>
    )
  }
  if (item.reasons.length === 0 || item.reasons.includes("interactive-unmarked")) {
    return <p><Trans>Outlined: {controlsLabel(item.controls)} found on this page, with no activity type.</Trans></p>
  }
  return <p>{reasonLabel(item.reasons[0])}{outlined}</p>
}
