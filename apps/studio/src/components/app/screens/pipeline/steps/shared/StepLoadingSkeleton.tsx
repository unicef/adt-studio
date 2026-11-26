import { useLayoutEffect, type ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { isLandscapeRatio, pageGridClass } from "@/components/app/screens/pipeline/shared/usePageAspect"
import { cn } from "@/lib/utils"
import { BODY_WIDTH, type StepBodyWidth } from "./ui"

/**
 * Loading rule for the whole pipeline (one loader language): a loading screen is a plain pulse
 * skeleton in the exact shape of the view it stands for — same rail, columns, card shapes and rows,
 * using the same width tokens (`BODY_WIDTH`, `pageGridClass`). Spinners only for actions in progress;
 * the scan band only for a page that is being built. A stage that never ran gets the not-run frame.
 */
export type StepLoadingShape = "grid" | "list" | "report" | "video" | "pairs" | "clips" | "textcards" | "rules" | "toc" | "notrun"

const STEP_SHAPES: Record<string, StepLoadingShape> = {
  quizzes: "list",
  glossary: "list",
  toc: "toc",
  translate: "textcards",
  speech: "clips",
  "easy-read": "pairs",
  validation: "rules",
  "sign-language": "notrun",
}

/** Stages whose loaded view has a 256 px left rail (Blocks by page, Output languages, Checks…). */
const RAIL_STAGES = new Set(["easy-read", "translate", "speech", "validation"])
/** Of those, the ones whose rail rows have a page thumbnail. */
const RAIL_THUMBS = new Set(["easy-read"])

/** The body width each shape's loaded view uses (the same tokens as `StepBody`). */
const SHAPE_WIDTH: Record<Exclude<StepLoadingShape, "notrun">, StepBodyWidth> = {
  grid: "full",
  list: "reading",
  report: "reading",
  video: "full",
  pairs: "wide",
  clips: "full",
  textcards: "full",
  rules: "reading",
  toc: "reading",
}

export function stepLoadingShape(slug: string): StepLoadingShape {
  return STEP_SHAPES[slug] ?? "grid"
}

export function stepHasRail(slug: string): boolean {
  return RAIL_STAGES.has(slug)
}

export function railThumbs(slug: string): boolean {
  return RAIL_THUMBS.has(slug)
}

/** Skeleton tokens, shared by every loader (boot, stage, page inspector). Readable on the muted canvas. */
export const SKELETON_BAR = "rounded bg-muted-foreground/20 dark:bg-muted-foreground/25"
export const SKELETON_LINE = "rounded bg-muted-foreground/14 dark:bg-muted-foreground/18"
const BAR = SKELETON_BAR
const LINE = SKELETON_LINE
const CHIP = "rounded-md border bg-card"

export function StepRailSkeleton({ thumbClassName }: { thumbClassName: string }) {
  const { t } = useLingui()
  return (
    <div role="status" aria-busy className="flex flex-col gap-2 motion-safe:animate-pulse">
      <span className="sr-only">{t`Loading…`}</span>
      <div className={`mb-1 h-2.5 w-20 ${BAR}`} />
      <div className="h-8 rounded-lg border bg-card" />
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className="flex items-center gap-2.5 rounded-lg p-1.5">
          {thumbClassName !== "hidden" && <div className={`${thumbClassName} shrink-0 rounded bg-muted`} />}
          <div className="flex flex-1 flex-col gap-1.5">
            <div className={`h-2.5 w-14 ${BAR}`} />
            <div className={`h-2 w-full ${LINE}`} />
          </div>
        </div>
      ))}
    </div>
  )
}

const HEADER_ACTIONS: Record<string, number[]> = {
  extract: [131, 145],
  sectioning: [131, 145],
}

function Heading({ slug, search = false }: { slug?: string; search?: boolean }) {
  return (
    <div className="flex h-9 items-center gap-3">
      <div className={`h-5 w-28 ${BAR}`} />
      <div className={`h-2.5 w-14 ${LINE}`} />
      <div className="ml-auto flex items-center gap-2">
        {search && <div className="h-8 w-[240px] rounded-lg border bg-card" />}
        {(HEADER_ACTIONS[slug ?? ""] ?? []).map((width, index) => (
          <div key={index} className="h-9 rounded-[10px] border bg-card shadow-sm" style={{ width }} />
        ))}
      </div>
    </div>
  )
}

/** The finished banner (44 px) and the notes row (40 px) every finished stage shows above its content. */
function DoneRows() {
  return (
    <>
      <div className="h-11 rounded-xl border bg-card" />
      <div className="h-10 rounded-xl border bg-card" />
    </>
  )
}

function Chips({ widths = [64, 72, 52], right = true }: { widths?: number[]; right?: boolean }) {
  return (
    <div className="flex items-center gap-2 py-1">
      {widths.map((width, index) => (
        <div key={index} className={`h-7 ${CHIP}`} style={{ width }} />
      ))}
      {right && <div className="ml-auto h-8 w-[120px] rounded-lg border bg-card" />}
    </div>
  )
}

/**
 * F31: while a results-shaped loader is on screen it isn't known yet whether the stage opens on its results
 * (dock at the window centre) or on its Spotlight (dock at the canvas centre), so the dock stays invisible;
 * the screen that follows shows it in its place (appearing, not jumping).
 */
function useDockPending() {
  useLayoutEffect(() => {
    const html = document.documentElement
    html.dataset.dockPending = ""
    return () => {
      delete html.dataset.dockPending
    }
  }, [])
}

function Body({ shape, slug, done, children }: { shape: Exclude<StepLoadingShape, "notrun">; slug?: string; done: boolean; children: ReactNode }) {
  useDockPending()
  return (
    <div aria-hidden className={cn("mx-auto flex flex-col gap-4 px-4 pt-7 pb-24 motion-safe:animate-pulse", BODY_WIDTH[SHAPE_WIDTH[shape]])}>
      <Heading slug={slug} search={shape !== "grid" && shape !== "rules"} />
      {done && <DoneRows />}
      {children}
    </div>
  )
}

function GridCards({ ratio }: { ratio: number | null }) {
  if (ratio == null) return <AspectPending />
  return (
    <div className={pageGridClass(isLandscapeRatio(ratio))}>
      {Array.from({ length: 12 }, (_, index) => (
        <div key={index} className="flex flex-col overflow-hidden rounded-xl border bg-card">
          <div className="border-b bg-muted" style={{ aspectRatio: ratio }} />
          <div className="flex flex-col gap-0.5 px-2.5 py-2">
            <div className="flex h-[18px] items-center justify-between gap-2">
              <div className={`h-2.5 w-12 ${BAR}`} />
              <div className={`h-2 w-8 ${LINE}`} />
            </div>
            <div className="flex h-9 flex-col justify-center gap-2.5">
              <div className={`h-2 w-full ${LINE}`} />
              <div className={`h-2 w-3/4 ${LINE}`} />
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

function ListRows() {
  return (
    <>
      <Chips />
      <div className="flex flex-col gap-1.5">
        {Array.from({ length: 9 }, (_, index) => (
          <div key={index} className="flex min-h-10 items-center gap-3 rounded-xl border bg-card px-3 py-2">
            <div className={`h-3 w-28 ${BAR}`} />
            <div className={`h-2.5 flex-1 ${LINE}`} />
            <div className={`h-2.5 w-12 ${LINE}`} />
          </div>
        ))}
      </div>
    </>
  )
}

/** Easy Read: a page header card, then sections of Original / Easy Read card pairs. */
function Pairs() {
  return (
    <>
      <div className="flex justify-end">
        <div className="h-8 w-[160px] rounded-lg border bg-card" />
      </div>
      {[0, 1].map((group) => (
        <div key={group} className="flex flex-col gap-3">
          <div className="flex h-14 items-center gap-3 rounded-xl border bg-card px-3">
            <div className="h-10 w-8 rounded bg-muted" />
            <div className={`h-3 w-32 ${BAR}`} />
            <div className="ml-auto h-8 w-24 rounded-lg border bg-card" />
          </div>
          <div className="flex flex-col gap-3 rounded-xl border bg-card p-3.5">
            <div className={`h-3 w-40 ${BAR}`} />
            {[0, 1, 2].map((row) => (
              <div key={row} className="grid grid-cols-2 gap-3">
                <div className="h-16 rounded-lg bg-muted/70" />
                <div className="h-16 rounded-lg border" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  )
}

/** Languages: filter chips, then full-width text cards. */
function TextCards() {
  return (
    <>
      <Chips widths={[56, 64, 120, 72, 80]} />
      <div className="flex flex-col gap-2">
        <div className="h-20 rounded-xl border bg-card" />
        {Array.from({ length: 8 }, (_, index) => (
          <div key={index} className="flex h-14 flex-col justify-center gap-2 rounded-xl border bg-card px-3">
            <div className={`h-2 w-12 ${LINE}`} />
            <div className={`h-2.5 w-1/3 ${BAR}`} />
          </div>
        ))}
      </div>
    </>
  )
}

/** Read aloud: filter chips, then tall clip cards with a waveform. */
function Clips() {
  return (
    <>
      <Chips widths={[56, 72, 88, 56, 64, 120]} />
      {Array.from({ length: 4 }, (_, index) => (
        <div key={index} className="flex h-[180px] flex-col justify-between rounded-xl border bg-card p-3.5">
          <div className="flex flex-col gap-2">
            <div className={`h-2 w-32 ${LINE}`} />
            <div className={`h-2.5 w-full ${BAR}`} />
            <div className={`h-2.5 w-5/6 ${BAR}`} />
          </div>
          <div className="h-8 rounded-full bg-muted" />
        </div>
      ))}
    </>
  )
}

/** Accessibility check: the 3-number strip, filter rows, then rule cards. */
function Rules() {
  return (
    <>
      <div className="grid grid-cols-3 divide-x rounded-xl border bg-card">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="flex flex-col gap-2 p-4">
            <div className={`h-6 w-10 ${BAR}`} />
            <div className={`h-2.5 w-24 ${LINE}`} />
          </div>
        ))}
      </div>
      <Chips widths={[48, 88, 72]} />
      <Chips widths={[80, 140, 140]} right={false} />
      {Array.from({ length: 3 }, (_, index) => (
        <div key={index} className="flex h-[150px] flex-col gap-2.5 rounded-xl border bg-card p-3.5">
          <div className={`h-2.5 w-24 ${LINE}`} />
          <div className={`h-3 w-1/2 ${BAR}`} />
          <div className={`h-2.5 w-3/4 ${LINE}`} />
          <div className="mt-2 h-1.5 w-full rounded-full bg-muted" />
          <div className={`h-2.5 w-20 ${LINE}`} />
        </div>
      ))}
    </>
  )
}

/** Table of contents: level chips, then the entry list beside the "What readers see" card. */
function Toc() {
  return (
    <>
      <Chips widths={[40, 64, 64]} right={false} />
      <div className="grid grid-cols-[1fr_320px] gap-4">
        <div className="flex flex-col gap-1.5">
          {Array.from({ length: 8 }, (_, index) => (
            <div key={index} className="flex h-12 items-center gap-3 rounded-xl border bg-card px-3">
              <div className={`h-4 w-6 ${LINE}`} />
              <div className={`h-3 w-1/3 ${BAR}`} />
              <div className="ml-auto h-5 w-28 rounded-full bg-muted" />
            </div>
          ))}
        </div>
        <div className="flex h-56 flex-col gap-2.5 rounded-xl border bg-card p-3.5">
          <div className={`h-2 w-24 ${LINE}`} />
          <div className={`h-3 w-20 ${BAR}`} />
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className={`h-2.5 w-2/3 ${LINE}`} />
          ))}
        </div>
      </div>
    </>
  )
}

export function StageContentSkeleton({
  shape = "grid",
  ratio,
  slug,
  done = false,
}: {
  shape?: StepLoadingShape
  /** The book's page ratio; `null` while it isn't known (the grid draws one neutral block, F05). */
  ratio: number | null
  slug?: string
  /** The stage has finished: its banner and notes rows are reserved above the content. */
  done?: boolean
}) {
  if (shape === "notrun") return null
  const inner =
    shape === "list" ? (
      <ListRows />
    ) : shape === "pairs" ? (
      <Pairs />
    ) : shape === "textcards" ? (
      <TextCards />
    ) : shape === "clips" ? (
      <Clips />
    ) : shape === "rules" || shape === "report" ? (
      <Rules />
    ) : shape === "toc" ? (
      <Toc />
    ) : (
      <GridCards ratio={ratio} />
    )
  return (
    <Body shape={shape} slug={slug} done={done}>
      {inner}
    </Body>
  )
}

/**
 * F05: a page grid before the book's page shape is known. One neutral block instead of cards of a guessed
 * shape, so the cards that follow appear (no card ever changes shape or column count under the reader).
 */
export function AspectPending() {
  return <div aria-hidden className="h-[min(70vh,900px)] w-full rounded-xl bg-muted/50 motion-safe:animate-[pulse_1.2s_ease-in-out_infinite]" />
}
