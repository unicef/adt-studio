import { useMemo } from "react"
import { useLingui } from "@lingui/react/macro"
import { useVariant } from "@/components/app/lab/variants"
import { usePageAspect } from "@/components/app/screens/pipeline/shared/usePageAspect"
import { usePipelineState } from "@/components/app/screens/pipeline/shared/usePipelineState"
import type { RailPage } from "@/components/app/screens/pipeline/steps/shared/results/types"
import { Rail, RailOverlayContext } from "./Rail"
import { RailResizeHandle } from "./RailResizeHandle"
import type { RailEntry } from "./railModel"
import { useRailLayout } from "./useRailWidth"
import { useCountLabel } from "./StageRail"

/** The page view's column width for the embedded rail (a: stored / tier width, 72 px strip; b: tier width). */
export function useEmbeddedRailWidth(): number {
  const mode = useVariant("railview") === "b" ? "b" : "a"
  const layout = useRailLayout(mode)
  return mode === "a" ? layout.shown : layout.width
}

/**
 * The Review desk page view's rail in lab `railview` a/b (left-rail design §1, §7): the rail in its embedded form,
 * where the list folds to. The header's search drives it (the pages come filtered by it); its filter line has the
 * menu and the attention chips. Esc in the list goes back to all pages.
 */
export function ResultsPageRail({
  label,
  slug,
  title,
  hex,
  pages,
  current,
  onOpen,
  onBack,
  query,
  onClearQuery,
  railEntry,
}: {
  label: string
  slug: string
  title: string
  hex: string
  pages: readonly RailPage[]
  current: string
  onOpen: (pageId: string) => void
  onBack: () => void
  query?: string
  /** LR04: the empty state's Clear search clears the header's field. */
  onClearQuery?: () => void
  railEntry?: (page: RailPage) => Partial<RailEntry>
}) {
  const { t } = useLingui()
  const mode = useVariant("railview") === "b" ? "b" : "a"
  const layout = useRailLayout(mode)
  const { pages: book } = usePipelineState(label)
  const aspect = usePageAspect(label, book)
  const countWords = useCountLabel(slug)
  const entries = useMemo<RailEntry[]>(() => {
    const byId = new Map(book.map((page) => [page.pageId, page]))
    return pages.map((page) => {
      const summary = byId.get(page.pageId)
      const extra = railEntry?.(page) ?? {}
      return {
        key: page.pageId,
        kind: "page",
        title: t`Page ${page.pageNumber}`,
        pageNumber: page.pageNumber,
        thumb: { pageId: page.pageId, sectionIndex: null },
        text: summary?.textPreview.replace(/\n/g, " ") || undefined,
        leftOut: summary?.isDiscarded ?? false,
        ...extra,
        countLabel: extra.countLabel ?? (extra.count != null ? countWords(extra.count) : undefined),
      } satisfies RailEntry
    })
  }, [pages, book, railEntry, countWords, t])

  const rail = (
        <Rail
          form="embedded"
          label={label}
          slug={`${slug}:page-view`}
          title={title}
          hex={hex}
          entries={entries}
          selectedKey={current}
          onSelect={onOpen}
          onEnter={(key) => {
            onOpen(key)
            // LR02: Enter lands on the page's first field (a description, a word), past the header's controls.
            requestAnimationFrame(() => {
              const inspector = document.querySelector<HTMLElement>("[data-page-inspector]")
              const target =
                inspector?.querySelector<HTMLElement>(":scope > :not(header) textarea, :scope > :not(header) input:not([type=hidden])") ??
                inspector?.querySelector<HTMLElement>(":scope > :not(header) button") ??
                inspector
              target?.focus()
            })
          }}
          onEscape={onBack}
          externalQuery={query}
          onClearExternalQuery={onClearQuery}
          ratio={aspect.ratio}
        />
  )
  return (
    <div className="relative h-full min-h-0 rounded-xl border bg-card" style={{ ["--rail-hex" as string]: hex }}>
      <div className="h-full overflow-hidden rounded-xl">{rail}</div>
      {mode === "a" && !layout.mini && <RailResizeHandle width={layout.width} onWidth={layout.setWidth} onReset={layout.resetWidth} />}
      {layout.overlay && (
        <div
          className="absolute top-0 bottom-0 left-0 z-40 overflow-hidden rounded-xl border bg-card shadow-[12px_0_32px_-12px_rgba(15,23,42,0.35)] dark:shadow-[12px_0_32px_-10px_rgba(0,0,0,0.7)]"
          style={{ width: layout.tier.width }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation()
              layout.closeOverlay()
            }
          }}
        >
          <RailOverlayContext.Provider value={{ full: true, onPicked: layout.closeOverlay }}>{rail}</RailOverlayContext.Provider>
        </div>
      )}
    </div>
  )
}
