import { memo, useEffect, useState, type ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { EyeOff, ImageOff, LayoutGrid, Puzzle } from "lucide-react"
import { getImageThumbnailUrl, type PageDetail, type PageSummaryItem } from "@/api/client"
import { getSectionTypeLabel } from "@/lib/section-constants"
import { useVariant } from "@/components/app/lab/variants"
import { tint } from "@/components/app/screens/pipeline/shared/tint"
import { buildImageSectionMap } from "@/components/app/screens/pipeline/steps/captions/sectionGroups"
import {
  LANDING_TILE,
  LandingCanvasFrame,
  LandingGrid,
  PAGE_CHIP,
  PAGE_CHIP_ON_IMAGE,
  tileEntrance,
} from "@/components/app/screens/pipeline/steps/landing/book-canvas/LandingCanvasFrame"
import { isSectionKept } from "@/components/app/screens/pipeline/steps/landing/book-canvas/useKeptSections"
import { cn } from "@/lib/utils"
import { cleanSectionText } from "@/components/app/screens/pipeline/steps/landing/book-canvas/useKeptSections"
import type { LayoutEntry } from "@/components/pipeline/stages/storyboard/components/RenderStrategyVisual"

const THUMB_WIDTH = 240

type CardShape = "auto" | "fixed"

export interface WallCard {
  key: string
  pageNumber: number
  /** Section type (`null` before sectioning: the card stands for a whole extracted page). */
  sectionType: string | null
  isActivity: boolean
  isPruned: boolean
  text: string
  imageIds: string[]
  /** The card will have a picture, but its page details (and so the image ids) are still loading. */
  picturePending: boolean
  /** Position in the reader's book; only kept sections get one. */
  readerPage: number | null
}

type DetailsById = ReadonlyMap<string, PageDetail>

function byPageNumber(pages: readonly PageSummaryItem[]): PageSummaryItem[] {
  return [...pages].sort((a, b) => a.pageNumber - b.pageNumber)
}

/** Whether the page list says this page keeps at least one picture. */
export function pageHasPictures(page: PageSummaryItem): boolean {
  return (page.keptImageCount ?? page.imageCount) > 0
}

/** Kept pictures of an extracted page, before sectioning places them. */
export function keptImageIds(page: PageDetail | undefined): string[] {
  return (page?.imageClassification?.images ?? [])
    .filter((image) => !image.isPruned && !image.imageId.endsWith("_page"))
    .map((image) => image.imageId)
}


/**
 * Sections in reading order, numbered as the reader will see them, with the pictures placed in each.
 * `loading` holds the ids of pages whose details are still being fetched.
 */
export function sectionCards(pages: readonly PageSummaryItem[], details: DetailsById, loading: ReadonlySet<string>): WallCard[] {
  let readerPage = 0
  return byPageNumber(pages).flatMap((page) => {
    const detail = details.get(page.pageId)
    const imageSection = buildImageSectionMap(detail)
    // Until the details arrive we only know the page has pictures, not which section holds them:
    // reserve the slot on the page's first kept section.
    const pending = !detail && loading.has(page.pageId) && pageHasPictures(page)
    let pendingPlaced = false
    return [...page.sections]
      .sort((a, b) => a.sectionIndex - b.sectionIndex)
      .map((section) => {
        const isPruned = !isSectionKept(page, section.sectionIndex, section.isPruned)
        const picturePending = pending && !isPruned && !pendingPlaced
        if (picturePending) pendingPlaced = true
        return {
          key: section.sectionId,
          pageNumber: page.pageNumber,
          sectionType: section.sectionType,
          isActivity: section.isActivity,
          isPruned,
          text: cleanSectionText(section.textPreview),
          imageIds: [...imageSection].filter(([, index]) => index === section.sectionIndex).map(([imageId]) => imageId),
          picturePending,
          readerPage: isPruned ? null : ++readerPage,
        }
      })
  })
}

/** Extracted pages as content (text and pictures), before sectioning splits them. */
export function extractedCards(pages: readonly PageSummaryItem[], details: DetailsById, loading: ReadonlySet<string>): WallCard[] {
  return byPageNumber(pages).map((page) => {
    const detail = details.get(page.pageId)
    return {
      key: page.pageId,
      pageNumber: page.pageNumber,
      sectionType: null,
      isActivity: false,
      isPruned: false,
      text: cleanSectionText(page.textPreview),
      imageIds: keptImageIds(detail),
      picturePending: !detail && loading.has(page.pageId) && pageHasPictures(page),
      readerPage: null,
    }
  })
}

function CardImage({ bookLabel, imageId }: { bookLabel: string; imageId: string }) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading")
  if (state === "failed")
    return (
      <div className="grid size-full place-items-center text-muted-foreground/60">
        <ImageOff className="size-4" strokeWidth={1.8} />
      </div>
    )
  return (
    <>
      {state === "loading" && <div className="absolute inset-0 bg-muted motion-safe:animate-pulse" />}
      <img
        src={getImageThumbnailUrl(bookLabel, imageId, THUMB_WIDTH)}
        srcSet={`${getImageThumbnailUrl(bookLabel, imageId, THUMB_WIDTH)} 1x, ${getImageThumbnailUrl(bookLabel, imageId, THUMB_WIDTH * 2)} 2x`}
        alt=""
        loading="lazy"
        decoding="async"
        onLoad={() => setState("loaded")}
        onError={() => setState("failed")}
        className={cn(
          "size-full object-cover object-top transition-opacity duration-300 motion-reduce:transition-none",
          state === "loaded" ? "opacity-100" : "opacity-0",
        )}
      />
    </>
  )
}

type CardLayout = Pick<LayoutEntry, "id" | "Icon">

const GLYPH = "col-start-1 row-start-1 size-3"

/** The chosen layout's icon; when the layout changes, the old icon fades out as the new one fades in. */
function LayoutGlyph({ layout }: { layout?: CardLayout }) {
  const [shown, setShown] = useState(layout)
  const [previous, setPrevious] = useState<CardLayout | undefined>(undefined)
  if (layout?.id !== shown?.id) {
    setPrevious(shown)
    setShown(layout)
  }
  useEffect(() => {
    if (!previous) return
    const timer = window.setTimeout(() => setPrevious(undefined), 150)
    return () => window.clearTimeout(timer)
  }, [previous])
  if (!shown && !previous) return null
  return (
    <span aria-hidden className="inline-grid size-3 shrink-0 text-muted-foreground">
      {previous && (
        <previous.Icon
          key={`out-${previous.id}`}
          className={cn(GLYPH, "animate-out fade-out-0 fill-mode-forwards duration-150 motion-reduce:hidden")}
          strokeWidth={2}
        />
      )}
      {shown && (
        <shown.Icon
          key={shown.id}
          className={cn(GLYPH, "animate-in fade-in-0 duration-150 motion-reduce:animate-none")}
          strokeWidth={2}
        />
      )}
    </span>
  )
}

const SectionCard = memo(function SectionCard({
  bookLabel,
  card,
  hex,
  shape,
  layout,
}: {
  bookLabel: string
  card: WallCard
  hex: string
  shape: CardShape
  layout?: CardLayout
}) {
  const { t } = useLingui()
  const fixed = shape === "fixed"
  const [firstImage] = card.imageIds
  const moreImages = card.imageIds.length - 1
  const hasPictureSlot = !!firstImage || card.picturePending
  const isSection = card.sectionType != null
  const Icon = card.isActivity ? Puzzle : LayoutGrid
  const pictureSlot = cn("relative shrink-0 overflow-hidden bg-muted", fixed ? "h-[45%]" : "aspect-[4/3]")

  return (
    <article className={cn(LANDING_TILE, "flex flex-col", fixed && "aspect-[3/4]", card.isPruned && "opacity-50 grayscale")}>
      {firstImage ? (
        <div className={pictureSlot}>
          <CardImage bookLabel={bookLabel} imageId={firstImage} />
          {moreImages > 0 && <span className={cn(PAGE_CHIP_ON_IMAGE, "absolute right-1.5 bottom-1.5 font-sans")}>+{moreImages}</span>}
        </div>
      ) : card.picturePending ? (
        <div className={cn(pictureSlot, "motion-safe:animate-pulse")} />
      ) : null}
      <div className={cn("flex flex-col gap-2 p-3", fixed && "min-h-0 flex-1")}>
        {(isSection || card.isPruned) && (
          <header className="flex items-center gap-1.5">
            {isSection && (
              <span
                className="flex min-w-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold"
                style={{ color: hex, backgroundColor: tint(hex, 0.12) }}
              >
                <Icon className="size-3 shrink-0" strokeWidth={2.4} />
                <span className="truncate first-letter:uppercase">{getSectionTypeLabel(card.sectionType ?? "")}</span>
              </span>
            )}
            {card.isPruned && (
              <span className="ml-auto flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-muted-foreground">
                <EyeOff className="size-3" strokeWidth={2.2} />
                {t`Left out`}
              </span>
            )}
          </header>
        )}
        {card.text ? (
          <p
            className={cn(
              "min-h-0 overflow-hidden whitespace-pre-line text-[11.5px] leading-snug text-foreground/80",
              !fixed ? "line-clamp-6" : hasPictureSlot ? "line-clamp-4" : "line-clamp-[10]",
            )}
          >
            {card.text}
          </p>
        ) : (
          <p className="text-[11.5px] italic text-muted-foreground">{t`No text`}</p>
        )}
        <footer className={cn("flex items-center gap-2 pt-1 text-[10.5px] text-muted-foreground", fixed && "mt-auto")}>
          <span className={PAGE_CHIP}>{t`p. ${card.pageNumber}`}</span>
          {!card.isPruned && <LayoutGlyph layout={layout} />}
          {card.readerPage != null && (
            <span className="ml-auto font-medium tabular-nums" style={{ color: hex }}>
              {t`Reader page ${card.readerPage}`}
            </span>
          )}
        </footer>
      </div>
    </article>
  )
})

/** Landing canvas that shows a stage's real input as content cards instead of PDF page images. */
export function StoryboardSectionsWall({
  bookLabel,
  cards,
  hex,
  summary,
  note,
  noteKey,
  layout,
}: {
  bookLabel: string
  cards: readonly WallCard[]
  hex: string
  summary: ReactNode
  note: ReactNode
  noteKey?: string
  /** The book-wide layout; its icon sits in each kept card's footer. */
  layout?: CardLayout
}) {
  const shape = useVariant("sbcards")
  return (
    <LandingCanvasFrame summary={summary} note={note} noteKey={noteKey}>
      <LandingGrid>
        {cards.map((card, index) => {
          const entrance = tileEntrance(index)
          return (
            <div key={card.key} className={entrance.className} style={entrance.style}>
              <SectionCard bookLabel={bookLabel} card={card} hex={hex} shape={shape} layout={layout} />
            </div>
          )
        })}
      </LandingGrid>
    </LandingCanvasFrame>
  )
}
