import { useMemo, useState } from "react"
import { useQueries } from "@tanstack/react-query"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { ImageOff } from "lucide-react"
import { getImageThumbnailUrl, type PageDetail, type PageSummaryItem } from "@/api/client"
import { pageQueryOptions, usePages } from "@/hooks/use-pages"
import { cn } from "@/lib/utils"
import { buildImageSectionMap } from "../../captions/sectionGroups"
import { LANDING_TILE, LandingCanvasFrame, LandingGrid, PAGE_CHIP_ON_IMAGE, tileEntrance } from "./LandingCanvasFrame"

const THUMB_WIDTH = 200

/** One picture that will get a description, with the section it sits in (when known). */
export interface WallImage {
  imageId: string
  pageId: string
  pageNumber: number
  sectionIndex: number | null
  sectionText: string
}

function picturesOf(page: PageDetail, summary: PageSummaryItem | undefined): WallImage[] {
  const sectionOf = buildImageSectionMap(page)
  const placed = [...sectionOf.keys()]
  const ids =
    placed.length > 0
      ? placed
      : (page.imageClassification?.images ?? []).filter((image) => !image.isPruned && !image.imageId.endsWith("_page")).map((image) => image.imageId)
  return ids.flatMap((imageId) => {
    const sectionIndex = sectionOf.get(imageId) ?? null
    const section = sectionIndex == null ? undefined : summary?.sections.find((item) => item.sectionIndex === sectionIndex)
    // Pictures in a left-out section never reach the reader, so they get no description.
    if (sectionIndex != null && summary && (summary.prunedSections.includes(sectionIndex) || section?.isPruned)) return []
    return [{ imageId, pageId: page.pageId, pageNumber: page.pageNumber, sectionIndex, sectionText: section?.textPreview.trim() ?? "" }]
  })
}

/** Every picture of the book that Image descriptions will describe, in reading order. */
export function useBookPictures(bookLabel: string) {
  const pagesQuery = usePages(bookLabel)
  const withImages = useMemo(() => (pagesQuery.data ?? []).filter((page) => page.imageCount > 0), [pagesQuery.data])
  const summaries = useMemo(() => new Map((pagesQuery.data ?? []).map((page) => [page.pageId, page])), [pagesQuery.data])
  const details = useQueries({ queries: withImages.map((page) => ({ ...pageQueryOptions(bookLabel, page.pageId), staleTime: 60_000 })) })
  const images = useMemo<WallImage[]>(
    () => details.flatMap((result) => (result.data ? picturesOf(result.data, summaries.get(result.data.pageId)) : [])),
    [details, summaries],
  )
  const expected = withImages.reduce((sum, page) => sum + (page.keptImageCount ?? page.imageCount), 0)
  const loading = pagesQuery.isPending || details.some((result) => result.isPending)
  return {
    images,
    expected,
    loading,
    pageCount: new Set(images.map((image) => image.pageNumber)).size,
  }
}

/** "11 pictures on 11 pages" */
export function usePicturesSummary(imageCount: number, pageCount: number): string | undefined {
  const { t } = useLingui()
  if (imageCount === 0) return undefined
  return t`${plural(imageCount, { one: "# picture", other: "# pictures" })} on ${plural(pageCount, { one: "# page", other: "# pages" })}`
}

function WallTile({ label, image, showContext }: { label: string; image: WallImage; showContext: boolean }) {
  const { t } = useLingui()
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading")
  return (
    <figure className="flex flex-col gap-1.5">
      <div className={cn(LANDING_TILE, "grid aspect-square place-items-center p-2")}>
        {state === "loading" && <div className="absolute inset-0 bg-muted motion-safe:animate-pulse" />}
        {state === "failed" ? (
          <ImageOff className="size-5 text-muted-foreground/60" strokeWidth={1.8} />
        ) : (
          <img
            src={getImageThumbnailUrl(label, image.imageId, THUMB_WIDTH)}
            srcSet={`${getImageThumbnailUrl(label, image.imageId, THUMB_WIDTH)} 1x, ${getImageThumbnailUrl(label, image.imageId, THUMB_WIDTH * 2)} 2x`}
            alt=""
            loading="lazy"
            decoding="async"
            onLoad={() => setState("loaded")}
            onError={() => setState("failed")}
            className={cn("relative max-h-full max-w-full object-contain transition-opacity duration-300 motion-reduce:transition-none", state === "loaded" ? "opacity-100" : "opacity-0")}
          />
        )}
        <span className={cn(PAGE_CHIP_ON_IMAGE, "absolute bottom-1.5 left-1.5")}>{t`p. ${image.pageNumber}`}</span>
      </div>
      {showContext && (
        // Two lines are always reserved, so tiles keep one height whether or not their text has arrived.
        <figcaption className="line-clamp-2 min-h-[2lh] px-0.5 text-[11px] leading-snug text-muted-foreground">{image.sectionText}</figcaption>
      )}
    </figure>
  )
}

/**
 * Not-run canvas for Image descriptions: the book's own pictures, the things that will get a description.
 * With `showContext`, each picture carries two lines of the text of the section it sits in.
 */
export function ImageWallCanvas({ bookLabel, showContext = true, note, noteKey }: { bookLabel: string; showContext?: boolean; note?: string; noteKey?: string }) {
  const { t } = useLingui()
  const { images, expected, loading, pageCount } = useBookPictures(bookLabel)
  const empty = !loading && images.length === 0
  const summary = usePicturesSummary(images.length, pageCount)
  const placeholders = loading ? Math.max(0, (expected || 12) - images.length) : 0

  return (
    <LandingCanvasFrame
      summary={empty ? undefined : summary}
      note={empty || loading ? undefined : (note ?? t`Each one gets a short description for screen readers.`)}
      noteKey={noteKey}
    >
      {empty ? (
        <div className="grid h-full min-h-[360px] place-items-center animate-in fade-in duration-300 motion-reduce:animate-none">
          <div className="flex max-w-sm flex-col items-center gap-3 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-card text-muted-foreground shadow-sm ring-1 ring-black/5 dark:ring-white/10">
              <ImageOff className="size-5" strokeWidth={1.8} />
            </span>
            <p className="text-[14px] font-semibold text-foreground">{t`No pictures to describe in this book`}</p>
            <p className="text-[12.5px] leading-relaxed text-muted-foreground">
              {t`Extract didn't keep any pictures, so there is nothing to describe. If the book does have pictures, check the picture settings in Extract and run it again.`}
            </p>
          </div>
        </div>
      ) : (
        <LandingGrid min={140}>
          {images.map((image, index) => {
            const entrance = tileEntrance(index)
            return (
              <div key={image.imageId} className={entrance.className} style={entrance.style}>
                <WallTile label={bookLabel} image={image} showContext={showContext} />
              </div>
            )
          })}
          {Array.from({ length: placeholders }, (_, index) => (
            <div key={`placeholder-${index}`} className="flex flex-col gap-1.5">
              <div className={cn(LANDING_TILE, "aspect-square bg-muted motion-safe:animate-pulse")} />
              {showContext && <span className="min-h-[2lh] text-[11px] leading-snug" />}
            </div>
          ))}
        </LandingGrid>
      )}
    </LandingCanvasFrame>
  )
}
