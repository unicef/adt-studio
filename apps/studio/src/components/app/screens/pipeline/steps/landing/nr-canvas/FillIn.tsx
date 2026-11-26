import { createContext, useContext, useRef, type CSSProperties } from "react"
import { Check, Circle, Loader2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { isStepComplete } from "@/hooks/run-state"
import { useBookRun } from "@/hooks/use-book-run"
import { cn } from "@/lib/utils"
import type { RunStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { useOptionalStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { RunMeter } from "@/components/app/screens/pipeline/runs/view/RunMeter"
import { RunFinishedRow } from "@/components/app/screens/pipeline/runs/view/RunFinished"
import { useRunProgress } from "@/components/app/screens/pipeline/runs/view/useRunProgress"
import { useArmRunHold, useResultLine } from "@/components/app/screens/pipeline/runs/view/useRunHold"
import { stageStateKey } from "@/components/app/screens/pipeline/shared/stageMemory"
import { useRunEnd } from "@/components/app/screens/pipeline/runs/view/useRunEnd"
import { clamp, fillColumns, FILL_GAP as GAP, thumbBucket } from "./fitGrid"
import type { NrStageModel } from "./model"
import { isItemDone } from "./parts/DoneTile"
import { PlaceholderTile } from "./parts/Tiles"
import { useCanvasSize } from "./useFitGrid"
import { NrOutcomeContext } from "./outcomeModel"
import { OutcomeNotice } from "@/components/app/screens/pipeline/outcome/OutcomeNotice"
import { FailedMark } from "@/components/app/screens/pipeline/outcome/FailedMark"
import { useOutcomeCopy } from "@/components/app/screens/pipeline/outcome/describeOutcome"
import type { StageOutcome } from "@/components/app/screens/pipeline/outcome/outcome"

/** Which stage a Fill-in board belongs to (set by the step's run view; the models do not know their slug). */
export interface FillInRun {
  label: string
  slug: string
  activity?: RunStageActivity | null
  /** Whether the run ended with the stage done (Accessibility check runs as a task). */
  endedDone?: boolean
}

export const FillInContext = createContext<FillInRun | null>(null)

const LABEL_H = 30
const ASIDE_FROM = 1700

function StepList({ activity }: { activity: RunStageActivity }) {
  return (
    <ol className="flex flex-col gap-1.5 text-[12.5px]">
      {activity.steps.map((step) => {
        const done = isStepComplete(step.state)
        const running = step.state === "running"
        return (
          <li key={step.name} className={cn("flex items-center gap-2", done ? "text-foreground/80" : running ? "font-medium text-foreground" : "text-muted-foreground")}>
            {done ? (
              <Check aria-hidden className="size-3.5 shrink-0 text-[color:var(--run-hex)]" strokeWidth={2.8} />
            ) : running ? (
              <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin text-[color:var(--run-hex)] motion-reduce:animate-none" />
            ) : (
              <Circle aria-hidden className="size-3 shrink-0" />
            )}
            <span className="truncate">{step.label}</span>
          </li>
        )
      })}
    </ol>
  )
}

/** Page items read in book order: the spotlight's hero page goes back to its own place on the board. */
function inBookOrder<T>(items: readonly T[]): readonly T[] {
  const pageOf = (item: T) => (item as { pageNumber?: unknown }).pageNumber
  if (!items.every((item) => typeof pageOf(item) === "number")) return items
  return [...items].sort((a, b) => (pageOf(a) as number) - (pageOf(b) as number))
}

/**
 * Concept B of the running states, "Fill-in": the results layout from the first second of the run. Every
 * item the stage works on is already in its final place, built from the book's real input, and waits
 * in grey with a plain label until its own data says it is done. Header (36 px) and status row (52 px)
 * have fixed heights; the grid's columns come from the board width only; the run card appears from
 * 1700 px of body width and never during a run because of data.
 */
export function FillInBoard<T extends { key: string }>({ model }: { model: NrStageModel<T> }) {
  const { t } = useLingui()
  const run = useContext(FillInContext)
  // Lab `failview` b: the board after a run that failed, stopped or found nothing (design §4).
  const { outcome: rawOutcome, view } = useContext(NrOutcomeContext)
  const outcome = view === "b" ? rawOutcome : null
  const outcomeCopy = useOutcomeCopy()
  const { ref, width, height, dpr } = useCanvasSize<HTMLDivElement>()
  const rowRef = useRef<HTMLDivElement>(null)
  const { cancelRun, stageState } = useBookRun()
  const slug = run?.slug ?? ""
  const own = useOptionalStageActivity(slug)
  const activity = run?.activity ?? own
  const progress = useRunProgress(slug, run?.activity)
  const active = !!progress && progress.phase !== "idle"
  // R11: a task-run stage (Accessibility check) ends "done" when its pipeline stage does.
  const hold = useArmRunHold(slug, active, !!run, !!run?.endedDone || stageState(stageStateKey(slug)) === "done")
  const live = model.live
  const resultLine = live?.finishedLine ?? t`${getStageLabelI18n(slug)} finished`
  useRunEnd(slug, hold.status, useResultLine(slug), rowRef)

  const items: readonly T[] = model.fillItems ?? inBookOrder(model.heroItem ? [model.heroItem, ...model.items] : model.items)
  const wide = width >= ASIDE_FROM
  const asideW = clamp(380, width * 0.22, 520)
  const boardW = Math.max(0, width - 48 - (wide ? asideW + 24 : 0))
  // R05: text cards are content-sized (2-line clamp), at most two columns of 72ch, so wide screens
  // don't turn them into sparse 12 px cards; picture and page tiles follow the board width (200–640 px).
  const textMode = model.tileKind === "text"
  // R05 (round 2): a third 72ch column on boards of 2000 px and more, so 4K boards are not sparse.
  const cols = textMode ? Math.min(boardW >= 2000 ? 3 : 2, fillColumns(boardW)) : fillColumns(boardW)
  const tileW = cols > 0 ? (boardW - GAP * (cols - 1)) / cols : 0
  const rowH = Math.round(tileW / model.itemRatio + LABEL_H)
  // R11: an item that was done stays done after a stop (never derived again from a count that is gone).
  const everDone = useRef(new Set<string>())
  const thumb = thumbBucket(tileW, dpr)
  const waiting = live?.waitingLabel ?? (outcome ? t`Not done yet` : "")
  const doneCount = items.filter((item) => isItemDone(live, item, model.failedKeys)).length
  const style = { "--nr-hex": model.hex, "--run-hex": model.hex } as CSSProperties
  const stageName = getStageLabelI18n(slug)
  const loading = model.status === "loading"

  return (
    <div ref={ref} style={style} className="nr-root absolute inset-0 overflow-hidden bg-background">
      {width > 0 && (
        <div className="absolute inset-0 flex gap-6 px-6 pt-5" style={{ height }}>
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex h-9 shrink-0 items-center gap-3">
              <h2 className="truncate text-[18px] font-semibold tracking-tight text-foreground">{stageName}</h2>
              <span className="font-mono text-[12.5px] text-muted-foreground tabular-nums">
                {/* R07: the header shows the plain item count; progress lives only in the meter. */}
                {items.length}
              </span>
            </div>
            <div ref={rowRef} className="mt-3 h-[52px] shrink-0">
              {active && progress ? (
                <RunMeter label={run?.label ?? ""} progress={progress} shape="row" onCancel={cancelRun} autoFocus hint={<Trans>Editing opens when it finishes. You can work in other stages meanwhile.</Trans>} />
              ) : outcome ? (
                <OutcomeNotice outcome={outcome} shape="row" slim hex={model.hex} runButton={<BoardRunButton outcome={outcome} />} />
              ) : hold.status === "finished" ? (
                <RunFinishedRow label={run?.label ?? ""} slug={slug} hex={model.hex} result={resultLine} onReview={hold.dismiss} />
              ) : (
                <div className="flex h-[52px] items-center rounded-xl border bg-card px-3.5 text-[12.5px] text-muted-foreground">
                  <Trans>Stopped before it finished. Resume it from the stage's settings; everything already done is kept.</Trans>
                </div>
              )}
            </div>
            <ul
              aria-label={t`${stageName} items`}
              className="mt-4 grid min-h-0 flex-1 content-start overflow-y-auto overscroll-contain pb-[104px] [scrollbar-width:thin]"
              style={
                textMode
                  ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 72ch))`, justifyContent: "center", gridAutoRows: "min-content", gap: GAP, fontSize: typeof window !== "undefined" && window.innerWidth >= 2400 ? 17 : 14 }
                  : { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: `${rowH}px`, gap: GAP, fontSize: clamp(11, tileW * 0.055, 15) }
              }
            >
              {loading
                ? Array.from({ length: Math.max(cols, model.count ?? cols * 2) }, (_, index) => (
                    <li key={index}>
                      <PlaceholderTile />
                    </li>
                  ))
                : [
                    ...(outcome?.kind === "nothing" && outcome.canvas?.zero
                      ? [<NothingCell key="nothing-cell" outcome={outcome} textMode={textMode} cols={cols} />]
                      : []),
                    ...items.map((item) => {
                    const liveDone = isItemDone(live, item, model.failedKeys)
                    if (liveDone && live?.phase === "running") everDone.current.add(item.key)
                    const done = liveDone || (live?.phase === "stopped" && everDone.current.has(item.key))
                    const pageId = (item as { pageId?: unknown }).pageId
                    const itemFailed = !!outcome && typeof pageId === "string" && (model.failedKeys?.has(pageId) ?? false)
                    return (
                      <li key={item.key} className="flex min-h-0 min-w-0 flex-col [content-visibility:auto]">
                        <div aria-hidden className={cn("min-h-0 flex-1 transition-[opacity,filter] duration-300 motion-reduce:transition-none", !done && !itemFailed && "opacity-45 grayscale")}>
                          {model.renderItem(item, { where: textMode ? "fill" : "map", thumb, size: tileW })}
                        </div>
                        <p className={cn("flex h-[30px] shrink-0 items-center gap-1.5 text-[0.85em]", done ? "text-foreground/85" : "text-muted-foreground")}>
                          {done ? (
                            <>
                              <Check aria-hidden className="size-3.5 shrink-0 text-[color:var(--run-hex)]" strokeWidth={2.8} />
                              <Trans>Done</Trans>
                            </>
                          ) : itemFailed ? (
                            <span className="flex items-center gap-1.5 font-medium text-[#b45309] dark:text-[#fbbf24]">
                              <FailedMark />
                              {outcomeCopy.itemFailed(slug)}
                            </span>
                          ) : outcome?.kind === "nothing" ? (
                            (outcome.itemTag ?? waiting)
                          ) : (
                            waiting
                          )}
                        </p>
                      </li>
                    )
                  }),
                  ]}
            </ul>
          </div>
          {wide && (activity || outcome) && (
            <aside className="flex shrink-0 flex-col gap-4 pb-[104px]" style={{ width: asideW }}>
              {active && progress ? (
                <RunMeter label={run?.label ?? ""} progress={progress} shape="card" aside={activity ? <StepList activity={activity} /> : null} />
              ) : outcome ? (
                <OutcomeNotice outcome={outcome} shape="card" hex={model.hex} runButton={<BoardRunButton outcome={outcome} />} />
              ) : (
                <div className="flex flex-col gap-3 rounded-2xl border bg-card p-5">
                  <p className="text-[34px] leading-none font-semibold tracking-tight text-foreground tabular-nums">{doneCount}</p>
                  <p className="text-[13px] text-muted-foreground">{hold.status === "finished" ? resultLine : t`Stopped before it finished`}</p>
                  {activity && <StepList activity={activity} />}
                </div>
              )}
            </aside>
          )}
        </div>
      )}
    </div>
  )
}

/** The stage's run, on the board (concept B has no run slot): "Build again" after nothing-found. */
function BoardRunButton({ outcome }: { outcome: StageOutcome }) {
  if (!outcome.onRun) return null
  return (
    <button
      type="button"
      onClick={outcome.onRun}
      className="h-8 shrink-0 rounded-lg bg-[color:var(--run-hex)] px-3 text-[12.5px] font-semibold whitespace-nowrap text-white hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {outcome.runText}
    </button>
  )
}

/** Nothing-found, concept B: the first cell (2 × 2) explains the result and holds the way forward. */
function NothingCell({ outcome, textMode, cols }: { outcome: StageOutcome; textMode: boolean; cols: number }) {
  const zero = outcome.canvas?.zero
  if (!zero) return null
  const span = cols >= 3 && !textMode
  return (
    <li className={cn("flex min-h-0 min-w-0 flex-col justify-center gap-2 rounded-xl border bg-card p-4", span && "col-span-2 row-span-2")}>
      <span className="w-fit rounded-full bg-foreground/85 px-2 py-0.5 text-[11px] font-semibold text-background">{zero.tag}</span>
      <p className="text-[1.15em] font-semibold text-foreground">{outcome.title}</p>
      <p className="text-[0.95em] leading-relaxed text-muted-foreground">{outcome.body}</p>
      <ul className="flex flex-col gap-1 text-[0.95em] text-foreground/85">
        {zero.changes.map((change) => (
          <li key={change}>→ {change}</li>
        ))}
      </ul>
      <div className="mt-1 flex">
        {outcome.action === "run" ? (
          <BoardRunButton outcome={outcome} />
        ) : outcome.action ? (
          <button type="button" onClick={outcome.action.onClick} className="h-8 rounded-lg border px-3 text-[12.5px] font-semibold text-foreground hover:bg-muted">
            {outcome.action.label}
          </button>
        ) : null}
      </div>
    </li>
  )
}
