import { useMemo, useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { ArrowRight, Merge, Scissors } from "lucide-react"
import type { PageSectioningSection } from "@adt/types"
import type { PageDetail } from "@/api/client"
import { usePage, usePages } from "@/hooks/use-pages"
import { useActiveConfig } from "@/hooks/use-debug"
import { getSectionTypeLabel, SECTION_TYPES } from "@/lib/section-constants"
import { cn } from "@/lib/utils"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { CascadeResetDialog } from "@/components/pipeline/components/CascadeResetDialog"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { lowResThumbnail, pageViewThumbnailUrl } from "@/components/app/screens/pipeline/shared/page-thumbnail/pageThumbnail"
import { PageInspector } from "../../shared/results/inspector/PageInspector"
import { useReportSave } from "../../shared/results/SaveTick"
import type { InspectorNav } from "../../shared/results/types"
import { useBoxSelection } from "../../shared/page-inspector/useBoxSelection"
import type { PageSize } from "../../shared/page-inspector/types"
import { useSectioningEdits } from "../../sectioning/useSectioningEdits"
import { CHANGES, DECIDED } from "../copy"
import type { CheckStore } from "../checkStore"
import { partKindLabel, usePageName, type StoryboardNumbers } from "../lists/PartCards"

const CHOICE = "inline-flex h-[38px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[0.88em] whitespace-nowrap font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
const SMALL = "inline-flex h-7 items-center gap-1 rounded-md px-2 text-[0.82em] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
// eslint-disable-next-line lingui/no-unlocalized-strings -- a check-store key, not UI text
const LEFT_OUT = "pagesLeftOut" as const
const KIND_KEYS = new Set<string>(SECTION_TYPES.map((type) => type.value))

/** The AI's notes, readable: part ids become "part 2", kind keys become their labels (design §3.3, audit #17). */
export function readableReasoning(text: string, sectionIds: readonly string[], partWord: (n: number) => string): string {
  return text
    .replace(/\bpg\d{3,6}_sec(\d{3})\b/g, (id: string) => {
      const index = sectionIds.indexOf(id)
      return index >= 0 ? partWord(index + 1) : partWord(Number(id.slice(-3)) + 1)
    })
    .replace(/\b[a-z]+(?:_[a-z]+)+\b/g, (key: string) => (KIND_KEYS.has(key) ? getSectionTypeLabel(key) || key : key.replace(/_/g, " ")))
}

function WhyThisSplit({ reasoning, sectionIds }: { reasoning: string; sectionIds: readonly string[] }) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const text = useMemo(() => readableReasoning(reasoning, sectionIds, (n) => t`part ${n}`), [reasoning, sectionIds, t])
  if (!reasoning)
    return (
      <p className="text-[0.9em] text-muted-foreground">
        <Trans>No reasoning was saved for this page.</Trans>
      </p>
    )
  return (
    <div className="flex flex-col gap-1">
      <p className={cn("text-[0.92em] leading-relaxed text-foreground/85", !open && "line-clamp-2")}>{text}</p>
      {text.length > 160 && (
        <button type="button" onClick={() => setOpen((value) => !value)} className="self-start rounded-sm text-[0.85em] font-medium text-muted-foreground hover:text-foreground hover:underline">
          {open ? <Trans>Show less</Trans> : <Trans>Show all</Trans>}
        </button>
      )}
    </div>
  )
}

/** Why a part is left out, in words (design §3.3): its kind is left out by the book's settings, or it was left out here. */
function useLeftOutWhy(label: string) {
  const { t } = useLingui()
  const { data } = useActiveConfig(label)
  const prunedKinds = useMemo(() => new Set(((data?.merged as Record<string, unknown> | undefined)?.pruned_section_types as string[] | undefined) ?? []), [data])
  return (kind: string) =>
    prunedKinds.has(kind)
      ? t`Left out: ${partKindLabel(kind).toLowerCase()} parts are not shown to readers unless you turn this on.`
      : t`Left out of the book. Turn on In the book to show it to readers.`
}

function PartCard({
  section,
  index,
  count,
  storyboardPage,
  why,
  sectionTypes,
  busy,
  structuralDisabled,
  onChange,
  onJoinNext,
  onSplit,
}: {
  section: PageSectioningSection
  index: number
  count: number
  storyboardPage: number | null
  why: string
  sectionTypes: Record<string, string> | undefined
  busy: boolean
  structuralDisabled: boolean
  onChange: (next: PageSectioningSection) => void
  onJoinNext: () => void
  onSplit: () => void
}) {
  const { t } = useLingui()
  const inBook = !section.isPruned
  const preview = useMemo(() => {
    const words: string[] = []
    const walk = (nodes: readonly { text?: string; children?: unknown }[]) => {
      for (const node of nodes) {
        if (typeof node.text === "string" && node.text.trim()) words.push(node.text.trim())
        if (Array.isArray(node.children)) walk(node.children as { text?: string; children?: unknown }[])
        if (words.join(" ").length > 140) return
      }
    }
    walk(section.nodes as unknown as { text?: string; children?: unknown }[])
    return words.join(" ")
  }, [section.nodes])
  return (
    <article
      aria-label={t`Part ${index + 1}`}
      className={cn("flex flex-col gap-2 rounded-xl border bg-card p-3", !inBook && "border-dashed bg-transparent")}
    >
      <div className="flex items-center gap-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-[color-mix(in_oklab,var(--chrome-hex)_14%,transparent)] font-mono text-[0.8em] font-semibold text-[color-mix(in_oklab,var(--chrome-hex)_78%,black)] dark:text-[color-mix(in_oklab,var(--chrome-hex)_62%,white)]">
          {index + 1}
        </span>
        {sectionTypes ? (
          <Select value={section.sectionType} onValueChange={(value) => onChange({ ...section, sectionType: value })} disabled={busy}>
            <SelectTrigger aria-label={t`Kind of part ${index + 1}`} className="h-7 w-auto min-w-[8em] gap-1 px-2 py-0 text-[0.85em] font-medium">
              <SelectValue>{partKindLabel(section.sectionType)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {Object.keys(sectionTypes).map((key) => (
                <SelectItem key={key} value={key} className="text-xs">
                  {partKindLabel(key)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="text-[0.88em] font-medium text-foreground">{partKindLabel(section.sectionType)}</span>
        )}
        <span className="flex-1" />
        <label className="flex items-center gap-1.5 text-[0.85em] font-medium text-foreground">
          <Trans>In the book</Trans>
          <Switch checked={inBook} disabled={busy} onCheckedChange={(checked) => onChange({ ...section, isPruned: !checked })} />
        </label>
      </div>
      {preview && <p className="line-clamp-2 text-[0.85em] leading-snug text-muted-foreground">{preview}</p>}
      {inBook ? (
        <p className="flex items-center gap-1 text-[0.85em] font-medium text-[color-mix(in_oklab,var(--chrome-hex)_78%,black)] dark:text-[color-mix(in_oklab,var(--chrome-hex)_62%,white)]">
          <ArrowRight aria-hidden className="size-3.5 shrink-0" />
          {storyboardPage != null ? <Trans>Becomes Storyboard page {storyboardPage}</Trans> : <Trans>Becomes a Storyboard page</Trans>}
        </p>
      ) : (
        <p className="text-[0.85em] leading-snug text-muted-foreground">{why}</p>
      )}
      {/* Join and split need room: from 800 px of window height (design §3.3). */}
      <div className="hidden items-center gap-1 [@media(min-height:800px)]:flex">
        {index < count - 1 && (
          <button type="button" className={SMALL} disabled={busy || structuralDisabled} onClick={onJoinNext}>
            <Merge aria-hidden className="size-3.5" />
            <Trans>Join with the next part</Trans>
          </button>
        )}
        {section.nodes.length > 1 && (
          <button type="button" className={SMALL} disabled={busy || structuralDisabled} onClick={onSplit}>
            <Scissors aria-hidden className="size-3.5" />
            <Trans>Split this part</Trans>
          </button>
        )}
      </div>
    </article>
  )
}

/** The page's parts, editable, saving on their own into the header tick (Review desk save model). */
function PartList({ label, pageId, page, numbers, pageCheck }: { label: string; pageId: string; page: PageDetail; numbers: StoryboardNumbers; pageCheck: PageCheckProps | null }) {
  const { t } = useLingui()
  const { data: configData } = useActiveConfig(label)
  const merged = configData?.merged
  const sectionTypes = useMemo(() => {
    const all = merged?.section_types as Record<string, string> | undefined
    if (!all) return undefined
    const disabled = new Set((merged?.disabled_section_types as string[]) ?? [])
    return Object.fromEntries(Object.entries(all).filter(([key]) => !disabled.has(key)))
  }, [merged])
  const why = useLeftOutWhy(label)
  const edits = useSectioningEdits(label, pageId, page, { autoSave: true })
  useReportSave({
    saving: edits.saving || edits.structuralBusy,
    saveError: edits.saveError ? new Error(edits.saveError) : null,
    lastChange: edits.lastChange,
    retry: edits.saveNow,
  })
  const busy = edits.saving || edits.structuralBusy
  const sections = edits.mergedSections
  const bringBackFirst = () => {
    const first = sections[0]
    if (first) edits.changeSection({ ...first, isPruned: false })
  }
  const leaveAllOut = () => {
    for (const section of sections) if (!section.isPruned) edits.changeSection({ ...section, isPruned: true })
  }
  return (
    <div className="flex flex-col gap-3">
      {pageCheck && <PageCheck {...pageCheck} canBringBack={sections.length > 0} onBringBack={bringBackFirst} onLeaveOut={leaveAllOut} busy={busy} />}
      {sections.length === 0 ? (
        <p className="text-[0.9em] text-muted-foreground">
          <Trans>No parts on this page.</Trans>
        </p>
      ) : (
        sections.map((section, index) => (
          <PartCard
            key={section.sectionId}
            section={section}
            index={index}
            count={sections.length}
            storyboardPage={numbers.bySection.get(section.sectionId) ?? null}
            why={why(section.sectionType)}
            sectionTypes={sectionTypes}
            busy={busy}
            structuralDisabled={edits.structuralDisabled}
            onChange={edits.changeSection}
            onJoinNext={() => edits.requestSectionMerge(t`join part ${index + 1} with part ${index + 2}`, () => edits.mergeSection(index, "next"))}
            onSplit={() => edits.requestSplitSection(index, { beforeNodeIndex: Math.ceil(section.nodes.length / 2) })}
          />
        ))
      )}
      {edits.pendingOp && (
        <CascadeResetDialog
          open
          onOpenChange={(next) => {
            if (!next) edits.cancelPendingOp()
          }}
          affectedStages={edits.downstreamAffected}
          headerStageSlug="sectioning"
          title={edits.pendingOp.title}
          description={edits.pendingOp.description}
          confirmLabel={edits.pendingOp.confirmLabel}
          confirmColorClass={edits.pendingOp.colorClass}
          confirmIcon={edits.pendingOp.icon}
          onConfirm={edits.confirmPendingOp}
        />
      )}
    </div>
  )
}

interface PageCheckProps {
  pageId: string
  pageName: string
  store: CheckStore
  /** Every part is left out (else: the page has no parts). */
  allLeftOut: boolean
  onDecided?: () => void
}

/** The page check (design §2.2 row 4): should this page be in the book? Bring a part back, or leave it out on purpose. */
function PageCheck({
  pageId,
  pageName,
  store,
  allLeftOut,
  onDecided,
  canBringBack,
  onBringBack,
  onLeaveOut,
  busy,
}: PageCheckProps & { canBringBack: boolean; onBringBack: () => void; onLeaveOut: () => void; busy: boolean }) {
  const { t } = useLingui()
  const decided = store.has(LEFT_OUT, pageId)
  return (
    <section aria-label={t`Should ${pageName} be in the book?`} className="flex flex-col gap-2 rounded-xl border border-dashed border-[#d97706] bg-[#f59e0b]/6 p-3 dark:border-[#fbbf24]">
      <p className="text-[0.95em] font-semibold text-foreground">
        <Trans>Should {pageName} be in the book?</Trans>
      </p>
      <p className="text-[0.85em] leading-snug text-muted-foreground">
        {allLeftOut ? <Trans>Every part of this page is left out, so it is not in the Storyboard.</Trans> : <Trans>The split found no parts on this page, so it is not in the Storyboard.</Trans>}
      </p>
      {decided && <p className="text-[0.82em] font-semibold text-muted-foreground">{t(DECIDED.pageLeftOut)}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={!canBringBack || busy}
          onClick={() => {
            store.remove(LEFT_OUT, pageId)
            onBringBack()
            onDecided?.()
          }}
          className={cn(CHOICE, "border-transparent bg-[color:var(--chrome-hex)] text-white hover:opacity-90")}
        >
          <Trans>Bring back a part</Trans>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            store.add(LEFT_OUT, pageId)
            onLeaveOut()
            onDecided?.()
          }}
          className={cn(CHOICE, "bg-card text-foreground hover:bg-muted", decided && "border-foreground/40")}
        >
          <Trans>Leave this page out</Trans>
        </button>
      </div>
      <p className="flex items-start gap-1 text-[0.82em] leading-snug text-[color-mix(in_oklab,var(--chrome-hex)_78%,black)] dark:text-[color-mix(in_oklab,var(--chrome-hex)_62%,white)]">
        <ArrowRight aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        {t(CHANGES.part)}
      </p>
    </section>
  )
}

/**
 * Sectioning's pane (design §3.3): the page · one card per part (number, kind, **In the book**, where it goes in the
 * Storyboard; a left-out part dashed with why) · Join / Split from 800 px of height · `Why this split` in words. A page
 * that is a check opens with its question.
 */
export function PartDecision({
  label,
  hex,
  pageId,
  size,
  nav,
  pages,
  numbers,
  store,
  isCheck,
  onDecided,
}: {
  label: string
  hex: string
  pageId: string
  size: "peek" | "full"
  nav: InspectorNav
  pages: readonly PipelinePage[]
  numbers: StoryboardNumbers
  store: CheckStore
  isCheck: boolean
  onDecided?: () => void
}) {
  const { t } = useLingui()
  const pageName = usePageName()
  const query = usePage(label, pageId)
  const page = query.data
  const summary = usePages(label, { enabled: false }).data?.find((candidate) => candidate.pageId === pageId)
  const pipelinePage = pages.find((candidate) => candidate.pageId === pageId)
  const selection = useBoxSelection()
  const index = pages.findIndex((candidate) => candidate.pageId === pageId)
  const pageNumber = page?.pageNumber ?? summary?.pageNumber ?? 0
  const sections = page?.sectioningTree?.sections ?? []
  const status = query.isError && !page ? "error" : !page ? "loading" : "ready"
  const pageSize: PageSize | null = summary?.pageWidth && summary.pageHeight ? { w: summary.pageWidth, h: summary.pageHeight } : null
  const leftOut = sections.length > 0 && sections.every((section) => section.isPruned)
  const name = pipelinePage ? pageName(pipelinePage) : t`Page ${pageNumber}`
  const nextWithParts = pages.slice(index + 1).find((candidate) => candidate.sectionCount > 0)
  const sectionIds = useMemo(() => sections.map((section) => section.sectionId), [sections])
  const pageCheck: PageCheckProps | null = isCheck ? { pageId, pageName: name, store, allLeftOut: sections.length > 0, onDecided } : null
  return (
    <div style={{ ["--chrome-hex" as string]: hex }} className="contents">
      <PageInspector
        size={size}
        wideBody
        pageId={pageId}
        pageNumber={pageNumber}
        status={status}
        refreshFailed={!!page && query.isRefetchError}
        onRetry={() => void query.refetch()}
        errorDetails={query.error?.message ?? null}
        ratio={pageSize ? pageSize.w / pageSize.h : undefined}
        preview={{ src: pageViewThumbnailUrl(label, pageId), lowSrc: lowResThumbnail(label, pageId), size: pageSize, boxes: [], selection }}
        skeletonCount={summary?.sectionCount ?? 2}
        countChip={t`${plural(sections.length || (summary?.sectionCount ?? 0), { one: "# part", other: "# parts" })}`}
        leftOut={leftOut}
        onPrev={nav.onPrev}
        onNext={nav.onNext}
        onOpenPage={nav.onOpenPage}
        nothingHere={
          page && !page.sectioningTree && !isCheck
            ? {
                title: <Trans>This page has no parts</Trans>,
                body: <Trans>Sectioning hasn't split this page yet. Split again to include it.</Trans>,
                next: nextWithParts ? { label: <Trans>Next page with parts</Trans>, onClick: () => nav.goTo(nextWithParts.pageId) } : null,
              }
            : null
        }
        sections={
          page
            ? [
                {
                  key: "parts",
                  title: <Trans>Parts</Trans>,
                  count: sections.length,
                  content: <PartList label={label} pageId={pageId} page={page} numbers={numbers} pageCheck={pageCheck} />,
                },
                { key: "why", title: <Trans>Why this split</Trans>, content: <WhyThisSplit reasoning={page.sectioningTree?.reasoning ?? ""} sectionIds={sectionIds} /> },
              ]
            : []
        }
      />
    </div>
  )
}
