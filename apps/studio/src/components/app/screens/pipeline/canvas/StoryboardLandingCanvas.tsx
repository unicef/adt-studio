import { useMemo } from "react"
import { useQueries } from "@tanstack/react-query"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { useBook } from "@/hooks/use-books"
import { useBookConfig } from "@/hooks/use-book-config"
import type { PageDetail } from "@/api/client"
import { pageQueryOptions, usePages } from "@/hooks/use-pages"
import { useSourcePdfInfo } from "@/hooks/use-source-pdf-info"
import { STORYBOARD_HEX } from "@/components/app/screens/pipeline/shared/plugins"
import { LandingBookCanvas } from "@/components/app/screens/pipeline/steps/landing/book-canvas/LandingBookCanvas"
import type { LayoutEntry } from "@/components/pipeline/stages/storyboard/components/RenderStrategyVisual"
import { StoryboardSectionsWall, extractedCards, pageHasPictures, sectionCards } from "./StoryboardSectionsWall"

export function StoryboardLandingCanvas({
  bookLabel,
  strategyName,
  layout,
}: {
  bookLabel: string
  strategyName: string
  /** The chosen layout; its icon marks every card. */
  layout?: Pick<LayoutEntry, "id" | "Icon">
}) {
  const { t } = useLingui()
  const { data: pages } = usePages(bookLabel)
  const { data: bookConfigData } = useBookConfig(bookLabel)
  const { data: book } = useBook(bookLabel)
  const { data: sourcePdfInfo, isError: sourcePdfFailed } = useSourcePdfInfo(bookLabel)
  const withImages = useMemo(() => (pages ?? []).filter(pageHasPictures), [pages])
  const detailResults = useQueries({
    queries: withImages.map((page) => ({ ...pageQueryOptions(bookLabel, page.pageId), staleTime: 60_000 })),
  })
  const details = new Map<string, PageDetail>()
  for (const result of detailResults) if (result.data) details.set(result.data.pageId, result.data)
  // Pages whose details are still on their way: their cards reserve a picture slot so they keep their shape.
  const loading = new Set<string>()
  detailResults.forEach((result, index) => {
    if (result.isPending) loading.add(withImages[index].pageId)
  })

  if (pages && pages.length > 0) {
    const sectioned = pages.some((page) => page.sectionCount > 0)
    const cards = sectioned ? sectionCards(pages, details, loading) : extractedCards(pages, details, loading)
    const kept = cards.filter((card) => !card.isPruned).length
    return (
      <StoryboardSectionsWall
        bookLabel={bookLabel}
        cards={cards}
        hex={STORYBOARD_HEX}
        summary={
          sectioned
            ? t`${plural(kept, { one: "# part of the book", other: "# parts of the book" })}`
            : t`${plural(pages.length, { one: "# page, not split yet", other: "# pages, not split yet" })}`
        }
        note={
          sectioned
            ? t`Each part becomes a page for the reader. Layout: ${strategyName}.`
            : t`Storyboard splits them into parts, then lays out each one. Layout: ${strategyName}.`
        }
        noteKey={strategyName}
        layout={layout}
      />
    )
  }

  const totalPages = sourcePdfInfo?.pageCount ?? book?.pageCount ?? 0
  const config = bookConfigData?.config
  const start = config?.start_page != null ? Number(config.start_page) : 1
  const end = config?.end_page != null ? Number(config.end_page) : Math.max(start, totalPages || 1)
  return <LandingBookCanvas bookLabel={bookLabel} range={[start, end]} spread={config?.spread_mode === true} totalPages={totalPages} failed={sourcePdfFailed} />
}
