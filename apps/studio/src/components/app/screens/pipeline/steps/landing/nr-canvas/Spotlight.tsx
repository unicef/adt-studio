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
import { Trans, useLingui } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { useRunFocus, type RunFocus } from "./useRunFocus"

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
  focus,
}: {
  model: NrStageModel<T>
  board: Board
  width: number
  dpr: number
  loading: boolean
  /** Lab `runfocus`: the focused tile's ring (a), New chips (b), the lens (c). */
  focus?: RunFocus
}) {
  const count = model.count ?? 0
  const shown = board.capped != null ? Math.min(board.capped, count) : count
  const more = count - shown
  const tileW = board.tile
  const tileH = board.tileH
  const thumb = thumbBucket(tileW, dpr)
  const font = model.tileKind === "text" ? Math.max(12, tileW / 18) : Math.max(11, Math.min(15, tileW * 0.06))
  return (
    <div className="relative flex flex-wrap content-start justify-center" style={{ width, gap: BOARD_GAP, fontSize: font }}>
      {Array.from({ length: shown }, (_, index) => {
        const item = loading ? undefined : model.items[index]
        // Lab `runfocus`: a 2.5px ring drawn outside the tile (no size change) on the focused (a) or newest (b) tile.
        const ringed = !!item && !!focus?.on && ((focus.mode === "a" && focus.focusKey === item.key) || (focus.mode === "b" && focus.arrivals.has(item.key)))
        const fresh = !!item && focus?.on && focus.mode === "b" && focus.arrivals.has(item.key)
        return (
          <div
            key={item?.key ?? `p${index}`}
            className={cn("relative shrink-0 rounded-[0.6em] transition-[outline-color] duration-150 motion-reduce:transition-none", ringed ? "outline-[2.5px] outline-offset-2 outline-[color:var(--nr-ink)] outline-solid" : "outline-transparent")}
            style={{ width: tileW, height: tileH }}
          >
            {item ? (
              <DoneTile done={isItemDone(model.live, item, model.failedKeys)}>{model.renderItem(item, { where: "rail", thumb, size: tileW })}</DoneTile>
            ) : (
              <PlaceholderTile />
            )}
            {fresh && (
              <span className="nr-pill absolute top-[0.4em] right-[0.4em] z-10 rounded-full px-[0.5em] py-[0.1em] text-[0.8em] font-semibold">
                <Trans>New</Trans>
              </span>
            )}
          </div>
        )
      })}
      {more > 0 && (
        <div className="shrink-0" style={{ width: tileW, height: tileH }}>
          <MoreTile count={more} />
        </div>
      )}
      {focus?.on && focus.mode === "c" && <Lens model={model} latest={focus.latest} shown={shown} width={width} tileW={tileW} tileH={tileH} thumb={thumb} />}
    </div>
  )
}

/**
 * Lab `runfocus` c (quiz-streaming design §3, Lens): the newest arrival magnified over its tile (1.75 ×, capped at
 * 22em), clamped inside the board box so it never covers the hero or the dock. Overlay only.
 */
function Lens<T extends { key: string }>({ model, latest, shown, width, tileW, tileH, thumb }: { model: NrStageModel<T>; latest: string | null; shown: number; width: number; tileW: number; tileH: number; thumb: number }) {
  const index = latest ? model.items.findIndex((item) => item.key === latest) : -1
  if (index < 0 || index >= shown) return null
  const item = model.items[index]
  const cols = Math.max(1, Math.floor((width + BOARD_GAP) / (tileW + BOARD_GAP)))
  const rows = Math.ceil(shown / cols)
  const row = Math.floor(index / cols)
  const inRow = row === rows - 1 ? shown - row * cols : cols
  const offset = (width - (inRow * (tileW + BOARD_GAP) - BOARD_GAP)) / 2
  const centerX = offset + (index % cols) * (tileW + BOARD_GAP) + tileW / 2
  const centerY = row * (tileH + BOARD_GAP) + tileH / 2
  const lensW = Math.min(tileW * 1.75, 22 * 16)
  const lensH = (lensW / tileW) * tileH
  const boardH = rows * (tileH + BOARD_GAP) - BOARD_GAP
  const left = Math.max(0, Math.min(width - lensW, centerX - lensW / 2))
  const top = Math.max(0, Math.min(Math.max(0, boardH - lensH), centerY - lensH / 2))
  return (
    <div
      key={item.key}
      aria-hidden
      className="pointer-events-none absolute z-20 overflow-hidden rounded-[0.8em] bg-card shadow-[0_18px_40px_-16px_rgba(0,0,0,0.55)] ring-2 ring-[color:var(--nr-ink)] animate-in fade-in zoom-in-95 duration-200 motion-reduce:animate-none"
      style={{ left, top, width: lensW, height: lensH }}
    >
      {model.renderItem(item, { where: "rail", thumb: Math.min(1600, thumb * 2), size: lensW })}
    </div>
  )
}

/**
 * Concept A, "Spotlight" (Revision 1): one stack at every size — the headline, the before → after pair
 * at its content's own ratio, then the rest of the book as a fitted board. Every box comes from
 * `spotlightGeometry(canvas size, viewport width, counts)`, so loading and loaded draw the same geometry.
 */
export function Spotlight<T extends { key: string }>({ model, width, height, dpr }: { model: NrStageModel<T>; width: number; height: number; dpr: number }) {
  const { t } = useLingui()
  const focus = useRunFocus(model)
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
  // Lab `runfocus` a: the pair follows the latest arrival inside the same boxes; only content swaps.
  const liveFocus = model.live?.focus
  const following = focus.on && focus.mode === "a" && !!liveFocus
  const focusItem = following && focus.focusKey ? ([model.heroItem, ...model.items].find((item) => item?.key === focus.focusKey) ?? null) : null
  const pair = focusItem && liveFocus ? liveFocus.heroFor(focusItem, heroCtx) : null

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
        subline={following && liveFocus ? liveFocus.sub : model.live ? model.live.sub : model.sub}
      />
      <div className="flex shrink-0 items-center justify-center" style={{ height: g.cardH, fontSize: g.font }}>
        {following && (
          <span className="sr-only">
            <Trans>The preview shows the latest finished item as the run goes on. Use Pause to hold it.</Trans>
          </span>
        )}
        <HeroCard
          key={pair ? `focus-${focus.focusKey}` : "hero"}
          className={cn("shrink-0", pair && "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-200")}
          style={{ width: g.cards[0], height: g.cardH }}
          tag={model.hero.nowTag ?? <NowTag />}
          content={loading ? null : pair ? pair.before : model.hero.before(heroCtx)}
          footLines={model.hero.footLines}
          loading={loading}
        />
        <div className="grid shrink-0 place-items-center" style={{ width: g.arrowW }}>
          <Arrow />
        </div>
        <div className="relative shrink-0" style={{ width: g.cards[1], height: g.cardH }}>
          <HeroCard
            key={pair ? `focus-${focus.focusKey}` : "hero"}
            className={cn("size-full", pair && "shadow-[0_0_0_4px_color-mix(in_oklab,var(--nr-ink)_18%,transparent)] motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-200")}
            tag={
              pair && focusItem && liveFocus ? (
                <span className="nr-pill inline-flex items-center gap-[0.4em] rounded-full px-[0.6em] py-[0.25em] text-[max(10.5px,0.78em)] font-semibold whitespace-nowrap">
                  <span aria-hidden className={cn("size-[0.55em] rounded-full bg-current", !focus.paused && "motion-safe:animate-pulse")} />
                  {liveFocus.tag(focusItem)}
                </span>
              ) : result ? (
                <ResultTag />
              ) : (
                (model.hero.exampleTag ?? <ExampleTag />)
              )
            }
            content={pair ? pair.after : (result ?? model.hero.after(heroCtx))}
            footLines={model.hero.footLines}
            example={!pair && !model.hero.afterPlain}
            result={!!pair || !!result}
          />
          {following && (
            <button
              type="button"
              aria-pressed={focus.paused}
              onClick={() => focus.setPaused(!focus.paused)}
              className="nr-pill absolute top-[0.7em] right-[0.7em] z-20 rounded-full px-[0.7em] py-[0.25em] text-[max(10.5px,0.78em)] font-semibold whitespace-nowrap focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {focus.paused ? t`Paused · Follow the run` : t`Following the run · Pause`}
            </button>
          )}
        </div>
      </div>
      {g.board && (
        <div className="flex shrink-0 flex-col">
          <RestLabel height={g.labelH}>{loading || !countKnown ? null : model.restLabel}</RestLabel>
          {countKnown ? (
            <FittedBoard model={model} board={g.board} width={g.W} dpr={dpr} loading={loading} focus={focus} />
          ) : (
            <div className="rounded-[0.6em] bg-muted motion-safe:animate-pulse" style={{ height: g.board.h }} />
          )}
        </div>
      )}
    </div>
  )
}
