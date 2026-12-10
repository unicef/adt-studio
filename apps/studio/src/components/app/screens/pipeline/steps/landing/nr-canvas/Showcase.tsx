import type { NrStageModel } from "./model"
import { clamp, DOCK_ZONE } from "./geometry"
import { isItemDone } from "./parts/DoneTile"
import { MarkupSkeleton } from "./parts/MarkupPage"
import { deviceSize } from "./parts/ReaderDevice"

/** Gap between the stage and the reader aside. */
const GAP = 18

export interface ShowcaseGeometry {
  pad: number
  W: number
  stageW: number
  stageH: number
  asideW: number
}

/**
 * The showcase's boxes from the canvas size alone, so loading, ready and running draw the same layout:
 * the stage fills the canvas above the dock, with a short aside beside a reader tablet on wide canvases.
 */
export function showcaseGeometry(cw: number, ch: number, kind: "reader" | "markup"): ShowcaseGeometry {
  const pad = Math.round(clamp(16, cw * 0.025, 40))
  const W = Math.max(0, cw - pad * 2)
  const asideW = kind === "reader" ? (W >= 980 ? 280 : W >= 760 ? 220 : 0) : 0
  const stageW = Math.max(0, W - (asideW ? asideW + GAP * 2 : 0))
  const stageH = Math.max(0, ch - pad - DOCK_ZONE)
  return { pad, W, stageW, stageH, asideW }
}

/**
 * Lab `nrart` "showcase", minimal (10 Dec): one real page is the whole picture (see `NrShowcase`). No
 * headline (kept for screen readers) and no strip. During a run a small status pill in the corner says
 * how far it got, without moving anything.
 */
export function Showcase<T extends { key: string }>({ model, width, height, dpr }: { model: NrStageModel<T>; width: number; height: number; dpr: number }) {
  const showcase = model.showcase
  if (!showcase) return null
  const loading = model.status === "loading"
  if (model.status === "empty") {
    return (
      <div className="absolute inset-0 grid place-items-center px-8 pb-[104px]">
        <div className="w-full max-w-sm">{model.empty}</div>
      </div>
    )
  }
  const done = !!model.live && (showcase.done ?? (model.heroItem ? isItemDone(model.live, model.heroItem, model.failedKeys) : model.live.phase === "finished"))
  const g = showcaseGeometry(width, height, showcase.kind)
  const live = model.live
  const sub = live ? live.sub : model.sub
  return (
    <>
      <h2 className="sr-only">
        {live?.headline ?? model.headline}
        {sub && <> {sub}</>}
      </h2>
      <div className="absolute flex items-center" style={{ left: g.pad, top: g.pad, width: g.W, height: g.stageH, gap: GAP * 2 }}>
        <div className="relative shrink-0" style={{ width: g.stageW, height: g.stageH }}>
          {loading ? (
            showcase.kind === "markup" ? (
              <MarkupSkeleton width={g.stageW} height={g.stageH} ratio={showcase.pageRatio ?? 0.75} />
            ) : (
              <TabletSkeleton width={g.stageW} height={g.stageH} />
            )
          ) : (
            showcase.stage({ width: g.stageW, height: g.stageH, dpr, done })
          )}
        </div>
        {g.asideW > 0 && showcase.aside && (
          <div className="min-w-0 shrink-0 text-[15px] leading-[1.45]" style={{ width: g.asideW }}>
            {loading ? null : showcase.aside}
          </div>
        )}
      </div>
      {live && (
        <p
          role="status"
          className="absolute flex max-w-[min(520px,60%)] items-center gap-2 truncate rounded-full bg-card/95 px-3 py-1.5 text-[13px] text-foreground shadow-[0_6px_16px_-10px_rgba(15,23,42,0.4)] ring-1 ring-border tabular-nums"
          style={{ left: g.pad, top: g.pad }}
        >
          <span
            aria-hidden
            className={
              live.phase === "running" || live.phase === "queued"
                ? "size-2 shrink-0 rounded-full bg-[color:var(--nr-hex)] motion-safe:animate-pulse"
                : "size-2 shrink-0 rounded-full bg-[color:var(--nr-hex)]"
            }
          />
          <span className="truncate">{live.headline}</span>
        </p>
      )}
    </>
  )
}

/** The reader tablet's place and shape while the page is unknown. Visible without the pulse (reduced motion). */
function TabletSkeleton({ width, height }: { width: number; height: number }) {
  const { w, h } = deviceSize(width, height - 26)
  return (
    <div aria-hidden className="absolute inset-0 flex flex-col items-center justify-center motion-safe:animate-pulse">
      <div className="h-[26px] shrink-0" style={{ width: w }} />
      <div className="shrink-0 rounded-[1.6em] bg-foreground/[0.08] ring-1 ring-foreground/5" style={{ width: w, height: h, fontSize: Math.max(10, w / 46) }} />
    </div>
  )
}
