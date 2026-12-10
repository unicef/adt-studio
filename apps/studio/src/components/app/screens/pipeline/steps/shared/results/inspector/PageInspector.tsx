import { useEffect, useRef, useState, type ReactNode } from "react"
import { ArrowRight, ChevronLeft, ChevronRight, Hourglass, Maximize2, RotateCcw, TriangleAlert, X } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { OutcomeDetails } from "@/components/app/screens/pipeline/outcome/OutcomeDetails"
import { PagePreview } from "../../page-inspector/PagePreview"
import type { PageBox, PageSize } from "../../page-inspector/types"
import type { BoxSelection } from "../../page-inspector/useBoxSelection"
import { LeftOutTag } from "../ItemCard"

export interface InspectorSection {
  key: string
  title: ReactNode
  count?: number
  content: ReactNode
}

export interface InspectorPreview {
  src: string | null
  lowSrc?: string | null
  size: PageSize | null
  boxes: PageBox[]
  selection: BoxSelection
}

export interface InspectorNothing {
  title: ReactNode
  body: ReactNode
  next?: { label: ReactNode; onClick: () => void } | null
  action?: ReactNode
}

export interface PageInspectorProps {
  size: "peek" | "full"
  pageId: string
  pageNumber: number
  status: "loading" | "ready" | "error"
  /** Older data is on screen and the refresh failed. */
  refreshFailed?: boolean
  onRetry?: () => void
  errorDetails?: string | null
  preview: InspectorPreview
  /** The page's aspect while its detail loads (known from the page list). */
  ratio?: number
  sections: InspectorSection[]
  /** How many of the stage's items the loading skeleton shows (the page summary's count). */
  skeletonCount?: number
  nothingHere?: InspectorNothing | null
  leftOut?: boolean
  countChip?: ReactNode
  problemChip?: ReactNode
  versionPicker?: ReactNode
  onPrev?: (() => void) | null
  onNext?: (() => void) | null
  onOpenPage?: () => void
  /** Sectioning and Easy Read: the body is wider in the page view. */
  wideBody?: boolean
  /** A close button at the header's end (the Old grid+ page panel). */
  onClose?: () => void
}

const HEADER_BUTTON =
  "grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40"
const BAR = "rounded bg-muted-foreground/20 dark:bg-muted-foreground/25 motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]"

function useBox() {
  const ref = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const measure = () => setBox({ width: node.clientWidth, height: node.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return { ref, ...box }
}

function NotUpToDate({ onRetry }: { onRetry?: () => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="flex h-6 shrink-0 items-center gap-1 rounded-full border border-[#b45309]/40 px-2 text-[11.5px] font-semibold text-[#b45309] dark:border-[#fbbf24]/40 dark:text-[#fbbf24]">
          <Hourglass aria-hidden className="size-3" />
          <Trans>Not up to date</Trans>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-72 flex-col gap-2 p-3 text-[12.5px]">
        <p className="text-muted-foreground">
          <Trans>Couldn't refresh this page. You're seeing the last loaded copy.</Trans>
        </p>
        {onRetry && (
          <button type="button" onClick={onRetry} className="flex h-8 items-center gap-1.5 self-end rounded-md bg-foreground px-3 text-[12px] font-semibold text-background">
            <RotateCcw aria-hidden className="size-3.5" />
            <Trans>Try again</Trans>
          </button>
        )}
      </PopoverContent>
    </Popover>
  )
}

/** The stage's own items as skeletons, as many as the page summary says. */
function BodySkeleton({ count }: { count: number }) {
  return (
    <div aria-hidden className="flex flex-col gap-3 p-4">
      <span className={cn(BAR, "h-3 w-28")} />
      {Array.from({ length: Math.max(1, Math.min(6, count)) }, (_, index) => (
        <div key={index} className="flex flex-col gap-2 rounded-lg border p-3">
          <span className={cn(BAR, "h-2.5 w-20")} />
          <span className={cn(BAR, "h-2.5 w-full opacity-70")} />
          <span className={cn(BAR, "h-2.5 w-3/4 opacity-70")} />
        </div>
      ))}
    </div>
  )
}

function LoadError({ pageNumber, onRetry, details }: { pageNumber: number; onRetry?: () => void; details?: string | null }) {
  const { t } = useLingui()
  return (
    <div className="m-4 flex flex-col gap-2 rounded-xl border border-destructive/40 bg-card p-4">
      <p className="flex items-center gap-2 text-[13.5px] font-semibold text-foreground">
        <TriangleAlert aria-hidden className="size-4 text-destructive" />
        {t`Couldn't load page ${pageNumber}`}
      </p>
      <p className="text-[12.5px] text-muted-foreground">
        <Trans>The other pages are fine. Nothing was changed.</Trans>
      </p>
      <div className="flex items-center justify-end gap-1.5">
        {details && <OutcomeDetails details={details} title={t`Couldn't load page ${pageNumber}`} />}
        {onRetry && (
          <button type="button" onClick={onRetry} className="flex h-8 items-center gap-1.5 rounded-lg bg-destructive px-3 text-[12.5px] font-semibold text-white hover:bg-destructive/90">
            <RotateCcw aria-hidden className="size-3.5" />
            <Trans>Try again</Trans>
          </button>
        )}
      </div>
    </div>
  )
}

function NothingHere({ nothing }: { nothing: InspectorNothing }) {
  return (
    <div className="m-4 flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border-[1.5px] border-dashed p-6 text-center">
      <p className="text-[1.05em] font-semibold text-foreground">{nothing.title}</p>
      <p className="max-w-[48ch] text-[0.92em] text-muted-foreground">{nothing.body}</p>
      <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
        {nothing.next && (
          <button type="button" onClick={nothing.next.onClick} className="flex h-8 items-center gap-1.5 rounded-lg border bg-card px-3 text-[12.5px] font-medium text-foreground hover:bg-muted">
            {nothing.next.label}
            <ArrowRight aria-hidden className="size-3.5" />
          </button>
        )}
        {nothing.action}
      </div>
    </div>
  )
}

/** Body sections: stacked (the last takes the rest) or tabs when they don't all fit. */
function Body({ sections, tabs }: { sections: InspectorSection[]; tabs: boolean }) {
  const [active, setActive] = useState(sections[0]?.key ?? "")
  const current = sections.find((section) => section.key === active) ?? sections[0]
  if (!current) return null
  if (tabs && sections.length > 1)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div role="tablist" className="flex shrink-0 gap-1 border-b px-3 pt-2">
          {sections.map((section) => {
            const on = section.key === current.key
            return (
              <button
                key={section.key}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setActive(section.key)}
                className={cn(
                  "-mb-px flex h-8 items-center gap-1.5 border-b-2 px-2 text-[12.5px] font-medium transition-colors",
                  on ? "border-[color:var(--chrome-hex)] text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {section.title}
                {section.count != null && <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{section.count}</span>}
              </button>
            )
          })}
        </div>
        <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 [scrollbar-width:thin]">
          {current.content}
        </div>
      </div>
    )
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain [scrollbar-width:thin]">
      {sections.map((section, index) => (
        <section key={section.key} className={cn("flex flex-col gap-2 p-4", index > 0 && "border-t", index === sections.length - 1 && "flex-1")}>
          <h3 className="flex items-center gap-1.5 text-[0.85em] font-semibold tracking-wide text-muted-foreground uppercase">
            {section.title}
            {section.count != null && <span className="font-mono tabular-nums">{section.count}</span>}
          </h3>
          {section.content}
        </section>
      ))}
    </div>
  )
}

/**
 * The one page inspector for the seven page stages (results design §2.5): header · page preview · body, as
 * `peek` (A's pane) or `full` (the page view). It lays itself out by its own width: under 1000 px (760 in
 * the page view) the preview is on top (the body at most 64 %); from there they sit side by side. Every state (loading,
 * nothing here, load error, refresh failed, left out) keeps the header and the boxes the same size.
 */
export function PageInspector(props: PageInspectorProps) {
  const { t } = useLingui()
  const { size, pageId, pageNumber, status, preview, sections, nothingHere, leftOut = false } = props
  const box = useBox()
  // Side by side from 1000 px of the inspector's own width (760 px in the page view, which has the room).
  const side = box.width >= (size === "full" ? 760 : 1000)
  const tabs = size === "peek" ? box.width < 520 || box.height < 560 : !side && box.height < 560
  const bodyWidth = props.wideBody ? "clamp(420px,34cqw,860px)" : "clamp(380px,26cqw,640px)"
  const ratio = preview.size ? preview.size.w / preview.size.h : (props.ratio ?? 0.75)

  const previewNode =
    status === "loading" ? (
      <div className="relative grid size-full place-items-center overflow-hidden">
        <div className="relative max-h-full max-w-full overflow-hidden rounded-md bg-card shadow-sm" style={{ aspectRatio: ratio, height: "100%" }}>
          {preview.lowSrc && <img aria-hidden src={preview.lowSrc} alt="" className="size-full scale-105 object-contain blur-sm" />}
        </div>
      </div>
    ) : (
      <div className={cn("relative size-full", leftOut && "opacity-60")}>
        <div className="absolute inset-0 flex items-center justify-center overflow-hidden [container-type:size]">
        <PagePreview
          src={preview.src}
          lowSrc={preview.lowSrc}
          pageNumber={pageNumber}
          size={preview.size}
          entries={preview.boxes}
          hoverId={preview.selection.hoverId}
          selectedId={preview.selection.selectedId}
          onHover={preview.selection.hover}
          onSelect={preview.selection.select}
        />
        </div>
      </div>
    )

  const body =
    status === "loading" ? (
      <BodySkeleton count={props.skeletonCount ?? 2} />
    ) : status === "error" ? (
      <LoadError pageNumber={pageNumber} onRetry={props.onRetry} details={props.errorDetails} />
    ) : nothingHere ? (
      <NothingHere nothing={nothingHere} />
    ) : (
      <Body key={pageId} sections={sections} tabs={tabs} />
    )

  return (
    <section data-page-inspector="" aria-label={t`Page ${pageNumber}`} className="flex size-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card">
      <header className="@container/ihead flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <h2 className="shrink-0 text-[14px] font-semibold text-foreground">
          <Trans>Page {pageNumber}</Trans>
        </h2>
        {props.countChip && <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11.5px] text-muted-foreground @max-[360px]/ihead:hidden">{props.countChip}</span>}
        {leftOut && <LeftOutTag />}
        {props.problemChip}
        {props.refreshFailed && <NotUpToDate onRetry={props.onRetry} />}
        <span className="flex-1" />
        {props.versionPicker}
        {(props.onPrev !== undefined || props.onNext !== undefined) && (
          <>
            <button type="button" aria-label={t`Previous page`} onClick={props.onPrev ?? undefined} disabled={!props.onPrev} className={HEADER_BUTTON}>
              <ChevronLeft aria-hidden className="size-4" />
            </button>
            <button type="button" aria-label={t`Next page`} onClick={props.onNext ?? undefined} disabled={!props.onNext} className={HEADER_BUTTON}>
              <ChevronRight aria-hidden className="size-4" />
            </button>
          </>
        )}
        {size === "peek" && props.onOpenPage && (
          <button type="button" onClick={props.onOpenPage} aria-label={t`Open page`} className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-semibold text-foreground hover:bg-muted">
            <Maximize2 aria-hidden className="size-3.5" />
            <span className="@max-[440px]/ihead:hidden">
              <Trans>Open page</Trans>
            </span>
          </button>
        )}
        {props.onClose && (
          <button type="button" aria-label={t`Close`} title={t`Close (Esc)`} onClick={props.onClose} className={HEADER_BUTTON}>
            <X aria-hidden className="size-4" />
          </button>
        )}
      </header>
      <div ref={box.ref} className="@container/inspector min-h-0 flex-1">
        {side ? (
          <div className="grid size-full" style={{ gridTemplateColumns: size === "full" ? `minmax(0,1fr) ${bodyWidth}` : "minmax(0,1.15fr) minmax(0,1fr)" }}>
            <div className="min-h-0 min-w-0 bg-muted p-4">{previewNode}</div>
            <div className="flex min-h-0 min-w-0 flex-col border-l">{body}</div>
          </div>
        ) : (
          <div className="flex size-full flex-col">
            <div className="min-h-[36%] flex-1 bg-muted p-3">{previewNode}</div>
            <div className="flex max-h-[64%] min-h-0 shrink-0 flex-col border-t">{body}</div>
          </div>
        )}
      </div>
    </section>
  )
}
