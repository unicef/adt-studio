import { useEffect, type ReactNode } from "react"
import { BOARD_GAP, spotlightGeometry, TILE_MIN, type Board } from "./geometry"
import { thumbBucket } from "./fitGrid"
import type { NrStageModel } from "./model"
import { Arrow } from "./parts/Arrow"
import { HeroCard } from "./parts/Cards"
import { Headline } from "./parts/Headline"
import { ExampleTag, NowTag } from "./parts/Tags"
import { MoreTile, PlaceholderTile } from "./parts/Tiles"
import { DoneTile, isItemDone } from "./parts/DoneTile"
import { ResultTag } from "./live"
import { recordLabMeasure } from "@/components/app/lab/verify/measureLog"

/** Strip and board label ("The other 10 pictures"). */
function RestLabel({ children, height }: { children: ReactNode; height: number }) {
  return (
    <p className="truncate text-[clamp(11.5px,0.8cqw,15px)] font-semibold text-muted-foreground" style={{ height, lineHeight: `${height - 6}px` }}>
      {children}
    </p>
  )
}

/**
 * The rest of the book as a fitted board under the hero (design §7): fixed tile size from `fitBoard`,
 * `flex-wrap` so a short last row is centred, never scrolls — when even the minimum size won't fit, the
 * last cell says "+N more".
 */
export function FittedBoard<T extends { key: string }>({
  model,
  board,
  width,
  dpr,
  loading,
}: {
  model: NrStageModel<T>
  board: Board
  width: number
  dpr: number
  loading: boolean
}) {
  const count = model.count ?? 0
  const shown = board.capped != null ? Math.min(board.capped, count) : count
  const more = count - shown
  const tileW = board.tile
  const tileH = board.tileH
  const thumb = thumbBucket(tileW, dpr)
  const font = model.tileKind === "text" ? Math.max(12, tileW / 18) : Math.max(11, Math.min(15, tileW * 0.06))
  return (
    <div className="flex flex-wrap content-start justify-center" style={{ width, gap: BOARD_GAP, fontSize: font }}>
      {Array.from({ length: shown }, (_, index) => {
        const item = loading ? undefined : model.items[index]
        return (
          <div key={item?.key ?? `p${index}`} className="shrink-0" style={{ width: tileW, height: tileH }}>
            {item ? (
              <DoneTile done={isItemDone(model.live, item, model.failedKeys)}>{model.renderItem(item, { where: "rail", thumb, size: tileW })}</DoneTile>
            ) : (
              <PlaceholderTile />
            )}
          </div>
        )
      })}
      {more > 0 && (
        <div className="shrink-0" style={{ width: tileW, height: tileH }}>
          <MoreTile count={more} />
        </div>
      )}
    </div>
  )
}

/**
 * Concept A, "Spotlight" (Revision 1): one stack at every size — the headline, the before → after pair
 * at its content's own ratio, then the rest of the book as a fitted board. Every box comes from
 * `spotlightGeometry(canvas size, viewport width, counts)`, so loading and loaded draw the same geometry.
 */
export function Spotlight<T extends { key: string }>({ model, width, height, dpr }: { model: NrStageModel<T>; width: number; height: number; dpr: number }) {
  const loading = model.status === "loading"
  const empty = model.status === "empty"
  const countKnown = model.count != null
  // While the page list is still on its way the board keeps a typical size, so its arrival barely moves anything.
  const rest = empty ? 0 : (model.count ?? 10)
  const vw = typeof window === "undefined" ? width : window.innerWidth
  const g = spotlightGeometry({
    cw: width,
    ch: height,
    vw,
    ratios: model.hero.ratios,
    emH: model.hero.emH,
    emHMin: model.hero.emHMin,
    nRest: rest,
    tileRatio: model.itemRatio,
    tileMin: TILE_MIN[model.tileKind],
  })

  useEffect(() => {
    // eslint-disable-next-line lingui/no-unlocalized-strings -- lab measurement log (dev only), not UI text
    if (!loading && !empty) recordLabMeasure(`emptyShare ${g.emptyShare.toFixed(2)} · ${width}×${height}`)
  }, [g.emptyShare, width, height, loading, empty])

  if (empty) {
    return (
      <div className="absolute inset-0 grid place-items-center px-8 pb-[104px]">
        <div className="w-full max-w-sm">{model.empty}</div>
      </div>
    )
  }

  // F27 (round 2): with the item count unknown the stack's size would be a guess that moves when the count
  // arrives; draw nothing until then (content appearing is not a shift).
  if (loading && !countKnown) return null

  const heroCtx = { thumb: thumbBucket(Math.max(...g.cards), dpr), portrait: false, compact: g.compact }
  const result = loading ? null : (model.live?.result?.(heroCtx) ?? null)

  return (
    <div className="absolute flex flex-col" style={{ left: g.left, top: g.top, width: g.W, gap: g.gap }}>
      <Headline
        height={g.headH}
        h1={g.headFont}
        sub={g.font}
        showSub={g.showSub}
        lines={g.W < 900 ? 2 : 1}
        loading={loading}
        headline={model.live?.headline ?? model.headline}
        subline={model.live ? model.live.sub : model.sub}
      />
      <div className="flex shrink-0 items-center justify-center" style={{ height: g.cardH, fontSize: g.font }}>
        <HeroCard
          className="shrink-0"
          style={{ width: g.cards[0], height: g.cardH }}
          tag={model.hero.nowTag ?? <NowTag />}
          content={loading ? null : model.hero.before(heroCtx)}
          footLines={model.hero.footLines}
          loading={loading}
        />
        <div className="grid shrink-0 place-items-center" style={{ width: g.arrowW }}>
          <Arrow />
        </div>
        <HeroCard
          className="shrink-0"
          style={{ width: g.cards[1], height: g.cardH }}
          tag={result ? <ResultTag /> : (model.hero.exampleTag ?? <ExampleTag />)}
          content={result ?? model.hero.after(heroCtx)}
          footLines={model.hero.footLines}
          example={!model.hero.afterPlain}
          result={!!result}
        />
      </div>
      {g.board && (
        <div className="flex shrink-0 flex-col">
          <RestLabel height={g.labelH}>{loading || !countKnown ? null : model.restLabel}</RestLabel>
          {countKnown ? (
            <FittedBoard model={model} board={g.board} width={g.W} dpr={dpr} loading={loading} />
          ) : (
            <div className="rounded-[0.6em] bg-muted motion-safe:animate-pulse" style={{ height: g.board.h }} />
          )}
        </div>
      )}
    </div>
  )
}
