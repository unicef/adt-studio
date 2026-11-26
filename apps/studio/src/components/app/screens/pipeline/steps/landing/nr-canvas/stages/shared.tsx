import type { ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { getImageThumbnailUrl, getPageThumbnailUrl, type PageDetail, type PageSummaryItem } from "@/api/client"
import { STAGES } from "@/components/pipeline/stage-config"
import { pageQueryOptions } from "@/hooks/use-pages"
import { buildImageSectionMap } from "@/components/app/screens/pipeline/steps/captions/sectionGroups"
import { keptImageIds } from "@/components/app/screens/pipeline/canvas/StoryboardSectionsWall"
import { NON_STORY_TYPES } from "../../book-canvas/SpeechCanvas.helpers"
import type { KeptSection } from "../../book-canvas/useKeptSections"
import { Mat } from "../parts/Mat"
import { rememberedSingleRatio } from "@/components/app/screens/pipeline/shared/usePageAspect"

export function stageHex(slug: string, fallback: string): string {
  return STAGES.find((stage) => stage.slug === slug)?.hex ?? fallback
}

/** Ratio of page-image tiles (they sit on a mat, so any page shape fills them). */
export const PAGE_TILE_RATIO = 1
/** Ratio of built-page tiles (desktop screenshots). */
export const BUILT_TILE_RATIO = 16 / 10
/** Ratio of text tiles. */
export const TEXT_TILE_RATIO = 1.5

export function pageImage(bookLabel: string, pageId: string, width: number): string {
  return getPageThumbnailUrl(bookLabel, pageId, Math.max(100, width))
}

export function isStorySection(section: Pick<KeptSection, "sectionType">): boolean {
  return !NON_STORY_TYPES.has(section.sectionType)
}

/** Page ids that hold at least one kept story section (not a cover, credits or contents page). */
export function storyPageIds(sections: readonly KeptSection[]): Set<string> {
  return new Set(sections.filter(isStorySection).map((section) => section.pageId))
}

export function sortedPages(pages: readonly PageSummaryItem[]): PageSummaryItem[] {
  return [...pages].sort((a, b) => a.pageNumber - b.pageNumber)
}

/**
 * The first kept picture of one page: a single page-detail request (never one per page). Falls back to
 * the page image while the detail loads or when the page has no separate picture.
 */
export function useHeroPicture(bookLabel: string, pageId: string | undefined): { srcFor: (width: number) => string | undefined; imageId?: string; detail?: PageDetail } {
  const detail = useQuery({ ...pageQueryOptions(bookLabel, pageId ?? ""), enabled: !!pageId, staleTime: 60_000 })
  if (!pageId || detail.isPending) return { srcFor: () => undefined }
  const placed = [...buildImageSectionMap(detail.data).keys()]
  const imageId = placed[0] ?? keptImageIds(detail.data)[0]
  return {
    imageId,
    detail: detail.data,
    srcFor: (width) => (imageId ? getImageThumbnailUrl(bookLabel, imageId, Math.max(100, width)) : pageImage(bookLabel, pageId, width)),
  }
}

/** Hero body: the picture on its mat. */
export function MatBody({ src, dim, children }: { src: string | undefined; dim?: boolean; children?: ReactNode }) {
  return (
    <div className="absolute inset-0">
      <Mat src={src} dim={dim}>
        {children}
      </Mat>
    </div>
  )
}

/** One foot line, clamped to a single line. */
export function FootLine({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={`flex min-w-0 items-center gap-[0.4em] truncate text-[0.9em] ${className ?? "text-muted-foreground"}`}>{children}</p>
}

/** A hero body that is text: padded, clipped at the bottom with a soft fade. */
export function TextBody({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={`absolute inset-0 overflow-hidden px-[1.4em] pt-[3em] pb-[1em] [mask-image:linear-gradient(to_bottom,black_calc(100%-2em),transparent)] ${className ?? ""}`}>
      {children}
    </div>
  )
}

/**
 * A split hero body for text stages (design §7, F25): the page's picture on the left (42%) and the text
 * on the right. The picture column exists only when the pages summary says the page has a picture
 * (known at mount), so the card's layout never changes after load; otherwise the card is text only.
 */
export function PictureTextBody({ src, picture = true, children }: { src: string | undefined; picture?: boolean; children: ReactNode }) {
  return (
    <div className="absolute inset-0 flex pt-[2.4em]">
      {picture && (
        <div className="relative w-[42%] shrink-0">
          <Mat src={src} />
        </div>
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col justify-[safe_center] overflow-hidden px-[1.2em] py-[0.9em] [mask-image:linear-gradient(to_bottom,black_calc(100%-1.2em),transparent)]">
        {children}
      </div>
    </div>
  )
}

/** Hero card ratios (width / height) per kind (design §7, F25). */
export const RATIO = {
  picture: [0.84, 0.84],
  built: [1.23, 1.23],
  quiz: [1.24, 1.24],
  contents: [1.09, 1.09],
  splitText: [1.6, 1.6],
} as const satisfies Record<string, readonly [number, number]>

/** Comfortable / compact content heights in em for content heroes. */
export const EM = {
  quiz: { emH: 21, emHMin: 17 },
  contents: { emH: 22, emHMin: 18 },
  splitText: { emH: 20, emHMin: 13 },
} as const

/** Text tiles are wide and short (3 lines + chip), so the board picks more columns (F29). */
export const TEXT_BOARD_RATIO = 2.2

/** A source page's ratio from the summary; first run: the remembered single-page ratio, else 650 / 812. */
export function sourcePageRatio(label: string, page?: { pageWidth?: number | null; pageHeight?: number | null }): number {
  if (page?.pageWidth && page.pageHeight) return page.pageWidth / page.pageHeight
  return rememberedSingleRatio(label) ?? 650 / 812
}
