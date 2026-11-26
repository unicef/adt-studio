import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { mapLayout, thumbBucket } from "./fitGrid"
import type { NrStageModel } from "./model"
import { HeroCard } from "./parts/Cards"
import { Headline } from "./parts/Headline"
import { ExampleTag } from "./parts/Tags"
import { DoneTile, isItemDone } from "./parts/DoneTile"
import { ResultTag } from "./live"
import { MoreTile, PlaceholderTile } from "./parts/Tiles"
import { TILE_MIN } from "./geometry"

/**
 * Concept B, "Book map": every item the stage works on, fitted to the canvas, each with the stage's mark.
 * The first cell is a 2×2 lens showing the example in full. Geometry: `mapLayout(width, height, count + 1)`,
 * which prefers hole-free column counts; it never scrolls (F29: "+N more" below the kind's minimum).
 */
export function BookMap<T extends { key: string }>({ model, width, height, dpr }: { model: NrStageModel<T>; width: number; height: number; dpr: number }) {
  const loading = model.status === "loading"
  if (model.status === "empty") {
    return (
      <div className="absolute inset-0 grid place-items-center px-8 pb-[104px]">
        <div className="w-full max-w-sm">{model.empty}</div>
      </div>
    )
  }
  const countKnown = model.count != null
  // F27 (round 2): no guessed board while the count is unknown (it would move when the count arrives).
  if (loading && !countKnown) return null
  const rest = model.count ?? 10
  const L = mapLayout(width, height, rest + 1, model.itemRatio)
  // F29: never scroll. Below the kind's minimum tile the board keeps the minimum and the last cell
  // says "+N more"; the closing "whole book" tile is gone (hole-free column counts are preferred).
  const min = TILE_MIN[model.tileKind]
  const tooSmall = L.fit.scroll || L.fit.tile < min
  const cols = tooSmall ? Math.max(2, Math.floor((L.board.width + L.board.gap) / (min + L.board.gap))) : L.fit.cols
  const rows = tooSmall ? Math.max(2, Math.floor((L.board.height + L.board.gap) / (min / model.itemRatio + L.board.gap))) : L.fit.rows
  const capacity = L.lens ? cols * rows - 4 : cols * rows
  const shown = tooSmall ? Math.max(0, Math.min(rest, capacity - 1)) : rest
  const more = rest - shown
  const cellW = (L.board.width - L.board.gap * (cols - 1)) / cols
  const rowH = null
  const thumb = thumbBucket(cellW, dpr)
  const lensThumb = thumbBucket(cellW * 2, dpr)
  const cellH = rowH ?? (L.board.height - L.board.gap * (rows - 1)) / rows
  const lensW = L.lens ? cellW * 2 + L.board.gap : cellW
  const lensH = L.lens ? cellH * 2 + L.board.gap : cellH
  const lensCtx = { thumb: lensThumb, portrait: lensH > lensW * 1.15, compact: lensH < (model.hero.emH ?? 0) * 12 }
  const lensResult = loading ? null : (model.live?.result?.(lensCtx) ?? null)

  return (
    <div className="absolute inset-0 flex flex-col" style={{ padding: `${L.padT}px ${L.padX}px ${L.padB}px`, gap: L.gap }}>
      <Headline
        height={L.head.height}
        h1={L.head.h1}
        sub={L.head.sub}
        showSub={L.head.showSub}
        loading={loading}
        headline={model.live?.headline ?? model.headline}
        subline={model.live ? model.live.sub : model.sub}
        aside={
          L.showLegend ? (
            <span className="flex shrink-0 items-center gap-1.5 pt-1 text-[clamp(11px,0.75cqw,14px)] text-muted-foreground">
              <span className="nr-dashed inline-block h-[0.9em] w-[1.3em] rounded-[3px]" />
              {model.legend ?? <Trans>Written when you run</Trans>}
            </span>
          ) : undefined
        }
      />
      {!countKnown ? (
        <div className="min-h-0 flex-1 rounded-[0.6em] bg-muted motion-safe:animate-pulse" />
      ) : (
        <div
          className={cn(
            "grid min-h-0 flex-1",
            !L.lens && "mx-auto w-full",
          )}
          style={{
            fontSize: L.board.font,
            gap: L.board.gap,
            maxWidth: L.lens ? undefined : 640,
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            gridTemplateRows: rowH ? undefined : `repeat(${rows}, minmax(0, 1fr))`,
            gridAutoRows: rowH ? `${rowH}px` : undefined,
          }}
        >
          <div className={cn("nr-lens-in flex min-h-0 min-w-0", L.lens && "col-span-2 row-span-2")} style={{ fontSize: L.board.font * 1.1 }}>
            <HeroCard
              tag={lensResult ? <ResultTag /> : (model.hero.exampleTag ?? <ExampleTag />)}
              content={lensResult ?? model.hero.after(lensCtx)}
              result={!!lensResult}
              footLines={model.hero.footLines}
              example
              className="flex-1 shadow-[0_14px_36px_-18px_var(--nr-hex)]"
            />
          </div>
          {Array.from({ length: shown }, (_, index) => {
            const item = loading ? undefined : model.items[index]
            return (
              <div key={item?.key ?? `p${index}`} className="min-h-0 min-w-0 [content-visibility:auto]">
                {item ? <DoneTile done={isItemDone(model.live, item, model.failedKeys)}>{model.renderItem(item, { where: "map", thumb, size: cellW })}</DoneTile> : <PlaceholderTile />}
              </div>
            )
          })}
          {more > 0 && (
            <div className="min-h-0 min-w-0">
              <MoreTile count={more} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
