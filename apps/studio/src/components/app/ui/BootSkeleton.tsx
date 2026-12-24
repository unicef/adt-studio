import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { stageOutputQuery } from "@/components/app/screens/pipeline/shared/stageOutput"
import { Trans } from "@lingui/react/macro"
import { api, getSourcePdfThumbnailUrl } from "@/api/client"
import { STAGES } from "@/components/pipeline/stage-config"
import {
  SKELETON_BAR,
  StageContentSkeleton,
  stepHasRail,
  stepLoadingShape,
} from "@/components/app/screens/pipeline/steps/shared/StepLoadingSkeleton"
import { hasPickedChrome, STEP_CARD } from "@/components/app/screens/pipeline/steps/shared/stepCard"
import { NotRunSkeleton } from "@/components/app/screens/pipeline/steps/shared/NotRunSkeleton"
import { Globe, LayoutGrid } from "lucide-react"
import { SHARING_HEX } from "@/components/app/screens/pipeline/sharing/sharingStage"
import { BookRunProvider, useBookRunStatus } from "@/hooks/use-book-run"
import { PipelineChrome, TopBar, useInChrome } from "@/components/app/screens/pipeline/chrome/PipelineChrome"
import { findDockEntry, STORYBOARD_HEX } from "@/components/app/screens/pipeline/shared/plugins"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { useChromeRoot } from "@/components/app/lab/chrome"
import { rememberedPageRatio, rememberedSingleRatio } from "@/components/app/screens/pipeline/shared/usePageAspect"
import { bootNotRun, rememberStageStates, rememberedStageOutput, rememberedStageState, stageStateKey } from "@/components/app/screens/pipeline/shared/stageMemory"
import { stageShape } from "@/components/app/screens/pipeline/shared/stageShape"
import { stageTraits } from "@/components/app/screens/pipeline/shared/stageTraits"
import { RIGHT_PANEL_WIDTH_CLASS } from "@/components/app/screens/pipeline/shared/panelLayout"
import { cn } from "@/lib/utils"
import { canvasContentWidth, type CanvasPane } from "@/components/app/screens/pipeline/canvas/canvasLayout"
import { useCanvasViewport, useCanvasZoom } from "@/components/app/screens/pipeline/shared/workspacePrefs"
import { useVariant } from "@/components/app/lab/variants"
import { StageRailBoot, StoryboardRailBoot } from "@/components/app/screens/pipeline/rail/RailBoot"
import { ResultsSkeleton } from "@/components/app/screens/pipeline/steps/shared/results/ResultsSkeleton"
import { PageByPageSkeleton } from "@/components/app/screens/pipeline/steps/shared/pagebypage/PageByPageSkeleton"

function Bar({ className }: { className: string }) {
  return <div className={cn(SKELETON_BAR, className)} />
}

export function AppBootSkeleton() {
  if (typeof window !== "undefined" && window.location.pathname.startsWith("/pipeline/")) {
    return <PipelineBootSkeleton />
  }
  return (
    <div data-skeleton="app-boot" role="status" aria-busy className="flex h-full w-full bg-background motion-safe:animate-pulse">
      <span className="sr-only">
        <Trans>Loading ADT Studio…</Trans>
      </span>
      <aside className="flex w-64 shrink-0 flex-col gap-3 border-r p-4">
        <div className="flex items-center gap-2.5">
          <div className="size-9 rounded-xl bg-brand-500/20" />
          <Bar className="h-3 w-24" />
        </div>
        <div className="h-9 rounded-lg bg-brand-500/15" />
        <div className="h-8 rounded-lg bg-muted" />
        {[0, 1, 2].map((row) => (
          <Bar key={row} className="h-3 w-32" />
        ))}
      </aside>
      <main className="flex flex-1 flex-col gap-5 p-10">
        <Bar className="h-6 w-56" />
        <Bar className="h-3 w-80" />
        <div className="h-60 rounded-2xl border bg-card" />
        <div className="grid grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((card) => (
            <div key={card} className="aspect-[3/4] rounded-xl border bg-card" />
          ))}
        </div>
      </main>
    </div>
  )
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function bookFromPath(): string {
  if (typeof window === "undefined") return ""
  return decodeSegment(window.location.pathname.split("/")[2] ?? "")
}

function stageFromPath(): { slug: string; hex: string; label: string } | null {
  if (typeof window === "undefined") return null
  const [, , label = "", segment] = window.location.pathname.split("/")
  const stage = STAGES.find((candidate) => candidate.slug === segment)
  return stage && stage.slug !== "storyboard" ? { slug: stage.slug, hex: stage.hex, label: decodeSegment(label) } : null
}

function sharingPath(): boolean {
  return typeof window !== "undefined" && window.location.pathname.split("/")[3] === "sharing"
}

/**
 * F02: a book this profile has never seen has no remembered stage states, so boot asks the step status
 * itself (one small request, not held by the book list) and picks the frame from it.
 */
function useBootStageState(label: string, slug: string): string | null {
  const remembered = rememberedStageState(label, slug)
  const [fetched, setFetched] = useState<string | null>(null)
  useEffect(() => {
    if (remembered != null || !label) return
    let cancelled = false
    api
      .getStepStatus(label)
      .then((status) => {
        if (cancelled) return
        rememberStageStates(label, status.stages)
        setFetched(status.stages[stageStateKey(slug)] ?? "idle")
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [label, slug, remembered])
  return remembered ?? fetched
}

/**
 * F05: the grid's page ratio before any page data: the remembered ratio, else the book's own PDF page
 * (its first page thumbnail, doubled for spread books), and only then portrait.
 */
function useBootPageRatio(label: string): number | null {
  const stored = rememberedSingleRatio(label) != null ? rememberedPageRatio(label) : null
  const [measured, setMeasured] = useState<number | null>(null)
  useEffect(() => {
    if (stored != null || !label) return
    let cancelled = false
    let single: number | null = null
    let spread: boolean | null = null
    const settle = () => {
      if (!cancelled && single != null && spread != null) setMeasured(spread ? single * 2 : single)
    }
    const image = new Image()
    image.onload = () => {
      if (image.naturalWidth > 0 && image.naturalHeight > 0) single = image.naturalWidth / image.naturalHeight
      settle()
    }
    image.src = getSourcePdfThumbnailUrl(label, 2, 100)
    api
      .getBookConfig(label)
      .then((response) => {
        spread = (response as { config?: { spread_mode?: unknown } }).config?.spread_mode === true
        settle()
      })
      .catch(() => {
        spread = false
        settle()
      })
    return () => {
      cancelled = true
      image.onload = null
    }
  }, [label, stored])
  return stored ?? measured
}

function StageBootSkeleton({ hex, slug, label }: { hex: string; slug: string; label: string }) {
  const chrome = useChromeRoot(hex)
  const bootState = useBootStageState(label, slug)
  const ratio = useBootPageRatio(label)
  // R01 (round 2): an idle stage that has results (Easy Read, Accessibility check…) boots on its results frame.
  const output = stageOutputQuery(label, slug)
  const outputQuery = useQuery({ queryKey: output?.queryKey ?? ["boot-none"], queryFn: output?.queryFn ?? (() => Promise.resolve(null)), enabled: !!output && !!label })
  const resultsview = useVariant("resultsview")
  const pageOpen = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("page")
  // The same rules as the step's own loader (`stageShape`), so boot → step never swaps one skeleton for another.
  const shape = stageShape(stageTraits(slug), {
    state: bootState,
    output: !output || outputQuery.data === undefined ? "unknown" : output.hasOutput(outputQuery.data) ? "results" : "empty",
    lastSeen: rememberedStageOutput(label, slug),
    pageOpen,
    resultsview,
  })
  const rail = shape === "rail" && stepHasRail(slug)
  const picked = hasPickedChrome(slug)
  return (
    <div role="status" aria-busy data-skeleton="stage-boot" {...chrome} data-step-card={picked || undefined} className="flex h-full w-full flex-col">
      <span className="sr-only">
        <Trans>Opening the book…</Trans>
      </span>
      {/* The real top bar (its location from the path) and the real dock are on screen from the first frame;
          only the content below shows a skeleton. */}
      <StageBootLocation slug={slug} hex={hex} />
      <div className={cn("flex min-h-0 flex-1 p-2", shape === "oldgrid" && "pl-0")}>
        {rail && <StageRailBoot label={label} slug={slug} hex={hex} ratio={ratio ?? rememberedPageRatio(label)} />}
        {/* Picked chrome: the content boots in the same white card the step draws (STEP_CARD), so the card is
            there from the first frame and nothing moves when the step mounts. */}
        <div data-chrome="center" className="flex h-full min-w-0 flex-1 flex-col overflow-hidden rounded-xl">
          <div className={cn("relative min-h-0 flex-1", picked && STEP_CARD)}>
            {shape === "neutral" ? null : shape === "landing" || shape === "picked-grid" ? (
              <NotRunSkeleton hex={hex} announce={false} slug={slug} canvas={shape === "picked-grid" ? "grid" : undefined} />
            ) : shape === "page-by-page" ? (
              <PageByPageSkeleton slug={slug} hex={hex} />
            ) : shape === "results" ? (
              <ResultsSkeleton slug={slug} hex={hex} />
            ) : (
              <StageContentSkeleton shape={stepLoadingShape(slug)} ratio={ratio} slug={slug} done={bootState !== "running"} />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

/** The stage's place in the real top bar (icon, colour, name), known from the path before any data. */
function StageBootLocation({ slug, hex }: { slug: string; hex: string }) {
  const entry = findDockEntry(slug)
  if (!entry) return null
  return <TopBar tone={{ hex, stage: true }} location={{ icon: entry.icon, hex, area: getStageLabelI18n(slug) }} />
}

/** Sharing isn't a stage: its own place in the bar, over the empty white card its screen draws. */
function SharingBootSkeleton() {
  const chrome = useChromeRoot(SHARING_HEX)
  return (
    <div role="status" aria-busy data-skeleton="sharing-boot" {...chrome} data-step-card className="flex h-full w-full flex-col">
      <span className="sr-only">
        <Trans>Opening the book…</Trans>
      </span>
      <TopBar tone={{ hex: SHARING_HEX, stage: true }} location={{ icon: Globe, hex: SHARING_HEX, area: <Trans>Sharing</Trans> }} />
      <div className={cn("min-h-0 flex-1", STEP_CARD)} />
    </div>
  )
}

/** Storyboard: the same widths the workspace chrome uses (rail, AI panel), the canvas toolbar and a page fitted to the canvas. */
/** The canvas opens on the Desktop viewport: a built web page is about 16:10 whatever the PDF's shape. */
const DESKTOP_PAGE_RATIO = 1.6

/**
 * F06: the page placeholder has the width the canvas will give the page — the same fit (pane width,
 * viewport, saved zoom) as `canvasContentWidth` — and sits where the page sits (top, 64 px down).
 */
function useBootPageWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [pane, setPane] = useState<CanvasPane>({ width: 0, height: 0 })
  const [viewport] = useCanvasViewport()
  const [zoom] = useCanvasZoom()
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const measure = () => setPane({ width: node.clientWidth, height: node.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return { ref, width: pane.width > 0 ? canvasContentWidth(viewport, pane, zoom) : 0 }
}

function StoryboardBootFrame({ label, hex }: { label: string; hex?: string }) {
  const ratio = DESKTOP_PAGE_RATIO
  const page = useBootPageWidth()
  return (
    <div className="flex min-h-0 flex-1">
      <StoryboardRailBoot label={label} hex={hex ?? "#7c3aed"} ratio={rememberedPageRatio(label)} />
      <div className="flex min-w-0 flex-1 flex-col rounded-xl bg-accent">
        <div className="flex h-10 shrink-0 items-center gap-2 px-3 pt-3">
          <div className="h-7 w-16 rounded-md border bg-card" />
          <div className="flex-1" />
          <div className="h-7 w-56 rounded-md border bg-card" />
          <div className="h-7 w-24 rounded-md border bg-card" />
        </div>
        <div ref={page.ref} className="flex min-h-0 flex-1 justify-center overflow-hidden px-6 pt-16">
          {page.width > 0 && <div className="shrink-0 self-start rounded-lg bg-card shadow-sm" style={{ width: page.width, aspectRatio: ratio.toFixed(4) }} />}
        </div>
      </div>
      <aside className={cn(RIGHT_PANEL_WIDTH_CLASS, "flex shrink-0 flex-col gap-3 p-3")}>
        <div className="flex gap-2">
          <div className="h-8 flex-1 rounded-lg border bg-card" />
          <div className="h-8 flex-1 rounded-lg bg-muted" />
        </div>
        <Bar className="mx-auto h-2.5 w-40" />
      </aside>
    </div>
  )
}

/**
 * The pipeline's loader (route pending). F03 / F06 / F09 (user): no placeholder for the top bar or the dock — the
 * REAL ones are on screen from the first frame, with what is known (the title from the books cache, the stages from
 * PIPELINE, neutral states until the status arrives); only the content area shows a skeleton. Outside the book
 * layout (its own `beforeLoad` pending) this renders the real chrome around the skeleton body; inside it (a stage
 * route's pending) only the body.
 */
export function PipelineBootSkeleton() {
  const inChrome = useInChrome()
  const label = bookFromPath()
  if (inChrome || !label) return <PipelineBootBody />
  return (
    <BootChrome label={label}>
      <PipelineBootBody />
    </BootChrome>
  )
}

function BootChrome({ label, children }: { label: string; children: React.ReactNode }) {
  const bookRun = useBookRunStatus(label)
  return (
    <BookRunProvider value={bookRun}>
      <PipelineChrome label={label} boot>{children}</PipelineChrome>
    </BookRunProvider>
  )
}

function PipelineBootBody() {
  const stage = stageFromPath()
  if (stage) return <StageBootSkeleton {...stage} />
  if (sharingPath()) return <SharingBootSkeleton />
  const label = bookFromPath()
  const notRun = !!label && bootNotRun(label, "storyboard")
  return (
    <div role="status" aria-busy data-skeleton="pipeline-boot" className="flex h-full w-full flex-col bg-background">
      <span className="sr-only">
        <Trans>Opening the book…</Trans>
      </span>
      <TopBar tone={{ hex: STORYBOARD_HEX }} location={{ icon: LayoutGrid, hex: STORYBOARD_HEX, area: <Trans>Storyboard</Trans> }} />
      {notRun ? (
        <div className="relative flex min-h-0 flex-1 pl-2">
          <NotRunSkeleton hex={STORYBOARD_HEX} announce={false} />
        </div>
      ) : (
        <StoryboardBootFrame label={label ?? ""} hex={STORYBOARD_HEX} />
      )}
    </div>
  )
}
