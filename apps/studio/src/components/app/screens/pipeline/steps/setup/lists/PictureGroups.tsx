import { useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { Check } from "lucide-react"
import { getImageThumbnailUrl } from "@/api/client"
import { cn } from "@/lib/utils"
import { SELECTED_ITEM } from "../../shared/results/ResultsFrame"
import type { FilteredImage } from "../../extract/prune-review/useFilteredImages"
import { LEFT_OUT_HEADLINE } from "../copy"
import type { KeptPicture } from "../useSetupChecks"

export interface PictureTileState {
  done: boolean
  decided: "back" | "kept" | null
}

function Heading({ children, count, action }: { children: ReactNode; count: number; action?: ReactNode }) {
  return (
    <h3 className="flex h-8 items-center gap-2 text-[0.85em] font-semibold text-foreground">
      {children}
      <span className="font-mono text-[0.9em] font-normal text-muted-foreground tabular-nums">{count}</span>
      <span className="flex-1" />
      {action}
    </h3>
  )
}

function Tile({
  label,
  imageId,
  pageNumber,
  caption,
  tone,
  selected,
  onSelect,
  small = false,
  tileKey,
  done = false,
}: {
  label: string
  imageId: string
  pageNumber: number
  caption?: ReactNode
  tone: "check" | "out" | "in"
  selected: boolean
  onSelect: () => void
  small?: boolean
  tileKey: string
  done?: boolean
}) {
  const { t } = useLingui()
  return (
    <button
      type="button"
      data-setup-key={tileKey}
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={[t`Page ${pageNumber}`, typeof caption === "string" ? caption : null].filter(Boolean).join(", ")}
      className={cn(
        "relative flex min-w-0 flex-col overflow-hidden rounded-lg border bg-card text-left transition-[border-color] hover:border-foreground/25 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        tone === "check" && !done && "border-2 border-dashed border-[#f59e0b] dark:border-[#fbbf24]",
        tone === "out" && "border-dashed",
        selected && SELECTED_ITEM,
        small ? "size-16 shrink-0" : "",
      )}
    >
      <span className={cn("relative block w-full bg-muted/60", small ? "h-full" : "aspect-[4/3]")}>
        <img src={getImageThumbnailUrl(label, imageId, small ? 128 : 300)} alt="" loading="lazy" className={cn("absolute inset-0 size-full object-contain p-1", tone !== "in" && "opacity-75")} />
        {done && (
          <span aria-hidden className="absolute top-1 right-1 grid size-4 place-items-center rounded-full bg-emerald-600 text-white">
            <Check className="size-3" strokeWidth={3} />
          </span>
        )}
      </span>
      {!small && (
        <span className="flex min-w-0 flex-col gap-0.5 px-2 py-1.5 text-[0.78em] leading-tight">
          <span className="font-semibold text-foreground">
            <Trans>Page {pageNumber}</Trans>
          </span>
          {caption && <span className="truncate text-muted-foreground">{caption}</span>}
        </span>
      )}
    </button>
  )
}

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(clamp(124px,13cqw,300px),1fr))] gap-2.5"

/**
 * The Pictures lens list (extract-sectioning design §3.2): **To check** (dashed amber tiles: the picture, `Page 1`,
 * the short reason) · **Left out** (a strip of small dashed tiles; `Show all` turns it into a grid in place) ·
 * **In the book**, then the whole count. Left-out pictures are always on the screen, with words (§2.5).
 */
export function PictureGroups({
  label,
  toCheck,
  leftOut,
  inBook,
  stateOf,
  selectedKey,
  onSelect,
  totals,
  pending,
}: {
  label: string
  toCheck: readonly FilteredImage[]
  leftOut: readonly FilteredImage[]
  inBook: readonly KeptPicture[]
  stateOf: (item: FilteredImage) => PictureTileState
  selectedKey: string | null
  onSelect: (key: string) => void
  totals: { found: number; kept: number; leftOut: number }
  /** The left-out pictures are still being looked at. */
  pending: boolean
}) {
  const { t, i18n } = useLingui()
  const [showAll, setShowAll] = useState(false)
  const reasonOf = (item: FilteredImage) => i18n._(LEFT_OUT_HEADLINE[item.reason.kind])
  return (
    <div className="absolute inset-0 overflow-y-auto overscroll-contain pr-1 pb-24 [scrollbar-width:thin] @container/pics">
      <section aria-label={t`To check`} className="flex flex-col gap-1.5">
        <Heading count={toCheck.length}>
          <Trans>To check</Trans>
        </Heading>
        {pending ? (
          <p className="text-[0.85em] text-muted-foreground">
            <Trans>Looking at the left-out pictures…</Trans>
          </p>
        ) : toCheck.length === 0 ? (
          <p className="text-[0.85em] text-muted-foreground">
            <Trans>No left-out picture looks needed.</Trans>
          </p>
        ) : (
          <div className={GRID}>
            {toCheck.map((item) => {
              const state = stateOf(item)
              return (
                <Tile
                  key={item.key}
                  tileKey={`pic:${item.key}`}
                  label={label}
                  imageId={item.imageId}
                  pageNumber={item.pageNumber}
                  caption={reasonOf(item)}
                  tone="check"
                  done={state.done}
                  selected={selectedKey === `pic:${item.key}`}
                  onSelect={() => onSelect(`pic:${item.key}`)}
                />
              )
            })}
          </div>
        )}
      </section>
      <section aria-label={t`Left out`} className="mt-4 flex flex-col gap-1.5">
        <Heading
          count={leftOut.length}
          action={
            leftOut.length > 0 && (
              <button type="button" onClick={() => setShowAll((value) => !value)} className="text-[0.92em] font-semibold text-foreground underline-offset-2 hover:underline">
                {showAll ? <Trans>Show fewer</Trans> : t`Show all ${leftOut.length}`}
              </button>
            )
          }
        >
          <Trans>Left out</Trans>
        </Heading>
        {leftOut.length === 0 ? (
          <p className="text-[0.85em] text-muted-foreground">
            <Trans>Nothing else was left out.</Trans>
          </p>
        ) : showAll ? (
          <div className={GRID}>
            {leftOut.map((item) => (
              <Tile
                key={item.key}
                tileKey={`pic:${item.key}`}
                label={label}
                imageId={item.imageId}
                pageNumber={item.pageNumber}
                caption={item.restored ? t`Brought back by you` : reasonOf(item)}
                tone={item.restored ? "in" : "out"}
                selected={selectedKey === `pic:${item.key}`}
                onSelect={() => onSelect(`pic:${item.key}`)}
              />
            ))}
          </div>
        ) : (
          <div className="flex h-16 gap-1.5 overflow-hidden">
            {leftOut.map((item) => (
              <Tile
                key={item.key}
                tileKey={`pic:${item.key}`}
                label={label}
                imageId={item.imageId}
                pageNumber={item.pageNumber}
                tone={item.restored ? "in" : "out"}
                small
                selected={selectedKey === `pic:${item.key}`}
                onSelect={() => onSelect(`pic:${item.key}`)}
              />
            ))}
          </div>
        )}
      </section>
      <section aria-label={t`In the book`} className="mt-4 flex flex-col gap-1.5">
        <Heading count={inBook.length}>
          <Trans>In the book</Trans>
        </Heading>
        <div className={GRID}>
          {inBook.map((picture) => (
            <Tile
              key={picture.key}
              tileKey={`kept:${picture.key}`}
              label={label}
              imageId={picture.imageId}
              pageNumber={picture.pageNumber}
              tone="in"
              selected={selectedKey === `kept:${picture.key}`}
              onSelect={() => onSelect(`kept:${picture.key}`)}
            />
          ))}
        </div>
      </section>
      <p className="mt-4 text-center text-[0.82em] text-muted-foreground">
        {t`${plural(totals.found, { one: "# picture found in the PDF", other: "# pictures found in the PDF" })}`}
        {" · "}
        {t`${plural(totals.kept, { one: "# in the book", other: "# in the book" })}`}
        {" · "}
        {t`${plural(totals.leftOut, { one: "# left out", other: "# left out" })}`}
      </p>
    </div>
  )
}
