import { useEffect, useId, useMemo, useState } from "react"
import { ArrowLeft, ArrowRight, Check, Puzzle } from "lucide-react"
import { Plural, Trans, useLingui } from "@lingui/react/macro"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ScrollArea } from "@/components/ui/scroll-area"
import { cn } from "@/lib/utils"

import { ActivityTypePanel } from "./ActivityTypePanel"
import {
  activityReviewKind,
  failsOnlyChecks,
  groupFailedChecks,
  hasDecision,
  pageName,
  useActivityCheckLabel,
  useActivityReasonLabel,
  useActivityTypeLabel,
  useControlsLabel,
  type ActivityReview,
} from "./activity-labels"

/** Outlines every control a learner can use, so the preview shows what made
 * ADT Studio ask. Added to the sanitized preview, which runs no scripts. */
const CONTROL_OUTLINE = "<style>input:not([type=hidden]),button,select,textarea,[draggable=true]{outline:2px solid #d97706!important;outline-offset:3px;border-radius:3px}</style>"

function withControlsOutlined(html: string): string {
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${CONTROL_OUTLINE}</head>`) : CONTROL_OUTLINE + html
}

/** The type a page whose checks failed already has. The server's suggestion is
 * the markup's type spelled as the import accepts it: a raw
 * `activity_custom-drag` would make the import fail. */
function keepType(item: ActivityReview["items"][number]): string {
  return item.suggestedType
}

export function ActivityClassificationDialog({
  open,
  onOpenChange,
  review,
  decisions,
  onDecision,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  review: ActivityReview
  decisions: Record<string, string | null>
  onDecision: (sectionId: string, type: string | null) => void
}) {
  const { t } = useLingui()
  const activityTypeLabel = useActivityTypeLabel()
  const controlsLabel = useControlsLabel()
  const reasonLabel = useActivityReasonLabel()
  const checkLabel = useActivityCheckLabel()
  const failedChecksId = useId()
  const items = useMemo(
    () => review.items.filter((item) => item.status === "needs-review"),
    [review.items],
  )
  const kind = activityReviewKind(review.items)
  const [activeSectionId, setActiveSectionId] = useState(items[0]?.sectionId ?? "")

  useEffect(() => {
    if (!items.some((item) => item.sectionId === activeSectionId)) {
      setActiveSectionId(items[0]?.sectionId ?? "")
    }
  }, [activeSectionId, items])

  const activeIndex = Math.max(0, items.findIndex((item) => item.sectionId === activeSectionId))
  const activeItem = items[activeIndex]
  const classifiedCount = items.filter((item) => hasDecision(decisions, item.sectionId)).length
  const allClassified = classifiedCount === items.length
  const options = activeItem
    // The server's own suggestion (often "Custom activity: external") goes last;
    // the panel puts types that fit the controls first.
    ? [...new Set([...review.typeOptions, activeItem.suggestedType])]
    : []
  const activeItemHasDecision = activeItem
    ? hasDecision(decisions, activeItem.sectionId)
    : false

  const selectItem = (index: number) => {
    const item = items[index]
    if (item) setActiveSectionId(item.sectionId)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(820px,calc(100vh-2rem))] w-[calc(100vw-2rem)] max-w-6xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="shrink-0 gap-1 border-b border-border px-6 py-5 pr-16 text-left">
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-300">
              <Puzzle className="size-4" />
            </span>
            <div>
              <DialogTitle className="text-base">
                {kind === "checks" ? <Trans>Confirm activity pages</Trans> : kind === "mixed" ? <Trans>Review activity pages</Trans> : <Trans>Choose activity types</Trans>}
              </DialogTitle>
              <DialogDescription className="mt-1 text-xs">
                {kind === "checks"
                  ? <Plural
                      value={items.length}
                      one="Its activity type is accepted, but the page fails accessibility checks for it. Keep the type, or choose another."
                      other="Their activity type is accepted, but they fail accessibility checks for it. Keep each type, or choose another."
                    />
                  : kind === "mixed"
                    ? <Trans>Some pages need an activity type, and others fail accessibility checks for theirs. Tell ADT Studio what each one is.</Trans>
                    : <Trans>These pages have controls a learner can use. Tell ADT Studio what each one is.</Trans>}
              </DialogDescription>
            </div>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <div
              role="progressbar"
              aria-label={t`Activity classification progress`}
              aria-valuemin={0}
              aria-valuemax={items.length}
              aria-valuenow={classifiedCount}
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
            >
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out motion-reduce:transition-none"
                style={{ width: `${items.length > 0 ? (classifiedCount / items.length) * 100 : 100}%` }}
              />
            </div>
            <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
              {kind === "checks"
                ? <Trans>{classifiedCount} of {items.length} confirmed</Trans>
                : kind === "mixed"
                  ? <Trans>{classifiedCount} of {items.length} reviewed</Trans>
                  : <Trans>{classifiedCount} of {items.length} classified</Trans>}
            </span>
          </div>
        </DialogHeader>

        <div className="flex min-h-0 flex-1">
          <aside className="flex w-60 shrink-0 flex-col border-r border-border bg-muted/40">
            <div className="border-b border-border px-4 py-3">
              <p className="flex items-center gap-2.5 text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                <span className="h-px w-6 shrink-0 bg-current opacity-50" />
                <Trans>Pages to review</Trans>
              </p>
            </div>
            <ScrollArea className="min-h-0 flex-1">
              <div className="space-y-1.5 p-2.5">
                {items.map((item, index) => {
                  const selected = item.sectionId === activeItem?.sectionId
                  const classified = hasDecision(decisions, item.sectionId)
                  return (
                    <Button
                      key={item.sectionId}
                      type="button"
                      variant="ghost"
                      aria-current={selected ? "page" : undefined}
                      onClick={() => setActiveSectionId(item.sectionId)}
                      className={cn(
                        "h-auto w-full justify-start whitespace-normal rounded-lg border px-3 py-2.5 text-left shadow-none",
                        selected
                          ? "border-primary/30 bg-primary/5 text-foreground hover:bg-primary/5"
                          : "border-transparent bg-transparent text-foreground/80 hover:border-border hover:bg-card",
                      )}
                    >
                      <span className={cn(
                        "flex size-6 shrink-0 items-center justify-center rounded-md text-[11px] font-semibold tabular-nums transition-colors duration-200",
                        classified
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                          : "bg-amber-500/15 text-amber-700 dark:text-amber-400",
                      )}>
                        {classified ? <Check className="size-3.5" /> : <span>{index + 1}</span>}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold">{pageName(item)}</span>
                        {/* The grey on the selected tint measured 4.33:1, under AA's 4.5:1. */}
                        <span className={cn("mt-0.5 block truncate text-[11px] font-normal", selected ? "text-foreground/75" : "text-muted-foreground")}>
                          {classified
                            ? decisions[item.sectionId] === null
                              ? t`Not an activity`
                              : activityTypeLabel(decisions[item.sectionId] ?? item.suggestedType)
                            : failsOnlyChecks(item)
                              ? <Plural value={item.validationErrors.length} one="# problem found" other="# problems found" />
                              : item.controls?.length
                                ? t`Has ${controlsLabel(item.controls)}`
                                : reasonLabel(item.reasons[0])}
                        </span>
                      </span>
                    </Button>
                  )
                })}
              </div>
            </ScrollArea>
          </aside>

          {activeItem ? (
            <>
              <section className="flex min-w-0 flex-1 flex-col bg-background">
                <div className="flex shrink-0 items-center justify-between gap-4 border-b border-border px-5 py-3">
                  <div className="flex min-w-0 items-baseline gap-2">
                    <span className="truncate text-sm font-semibold text-foreground">{pageName(activeItem)}</span>
                    <code className="truncate font-mono text-xs text-muted-foreground">{activeItem.href}</code>
                  </div>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    <Trans>Page {activeIndex + 1} of {items.length}</Trans>
                  </span>
                </div>
                <div className="min-h-0 flex-1 bg-muted p-4">
                  {activeItem.previewHtml ? (
                    <iframe
                      srcDoc={withControlsOutlined(activeItem.previewHtml)}
                      sandbox=""
                      title={t`Preview of ${activeItem.href}`}
                      className="h-full w-full rounded-lg border border-border bg-white shadow-sm"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-border bg-card text-sm text-muted-foreground">
                      <Trans>This page is unavailable in the imported archive.</Trans>
                    </div>
                  )}
                </div>
                <p className="shrink-0 border-t border-border px-5 py-2.5 text-xs text-muted-foreground">
                  {/* Say why this page is here; "no activity type" is only true
                      for controls found without a marker, and a page whose type
                      is accepted only failed its checks (#1155). */}
                  {failsOnlyChecks(activeItem)
                    ? <>
                        <Trans>Its type, {activityTypeLabel(keepType(activeItem))}, is accepted, but <Plural value={activeItem.validationErrors.length} one="# accessibility problem was found" other="# accessibility problems were found" /> for it. Keeping the type imports the page as it is.</Trans>
                        {activeItem.controls?.length ? <> <Trans>Outlined: {controlsLabel(activeItem.controls)} found on this page.</Trans></> : null}
                      </>
                    : activeItem.reasons.length === 0 || activeItem.reasons.includes("interactive-unmarked")
                      ? <Trans>Outlined: {controlsLabel(activeItem.controls)} found on this page, with no activity type.</Trans>
                      : activeItem.controls?.length
                        ? <>{reasonLabel(activeItem.reasons[0])} <Trans>Outlined: {controlsLabel(activeItem.controls)} found on this page.</Trans></>
                        : reasonLabel(activeItem.reasons[0])}
                </p>
                {activeItem.validationErrors.length > 0 ? (
                  <div className="max-h-32 shrink-0 overflow-y-auto border-t border-border px-5 py-2.5 text-xs">
                    <p id={failedChecksId} className="font-semibold text-foreground"><Trans>Failed checks</Trans></p>
                    <ul aria-labelledby={failedChecksId} className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground marker:text-muted-foreground">
                      {groupFailedChecks(activeItem).map((group) => (
                        <li key={group.check ?? group.message}>
                          {/* An unknown check keeps the pipeline's English message. */}
                          {group.check && checkLabel(group.check) ? checkLabel(group.check) : <span lang="en">{group.message}</span>}
                          {group.count > 1 ? <> <Plural value={group.count} one="(# time)" other="(# times)" /></> : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </section>
              <aside className="flex w-[22rem] shrink-0 flex-col border-l border-border bg-background">
                <ActivityTypePanel
                  key={activeItem.sectionId}
                  item={activeItem}
                  options={options}
                  keepType={failsOnlyChecks(activeItem) ? keepType(activeItem) : undefined}
                  hasSelection={activeItemHasDecision}
                  value={activeItemHasDecision ? decisions[activeItem.sectionId] : undefined}
                  onChange={(value) => onDecision(activeItem.sectionId, value)}
                />
              </aside>
            </>
          ) : null}
        </div>

        <DialogFooter className="shrink-0 flex-row items-center justify-between space-x-0 border-t border-border bg-muted/40 px-5 py-3">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={activeIndex === 0}
              onClick={() => selectItem(activeIndex - 1)}
            >
              <ArrowLeft className="size-4" />
              <Trans>Previous</Trans>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={activeIndex >= items.length - 1}
              onClick={() => selectItem(activeIndex + 1)}
            >
              <Trans>Next</Trans>
              <ArrowRight className="size-4" />
            </Button>
          </div>
          <Button
            type="button"
            size="sm"
            disabled={!allClassified}
            onClick={() => onOpenChange(false)}
          >
            <Check className="size-4" />
            {allClassified
              ? <Trans>Finish review</Trans>
              : kind === "checks"
                ? <Trans>Confirm every page</Trans>
                : kind === "mixed"
                  ? <Trans>Review every page</Trans>
                  : <Trans>Classify every page</Trans>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
