import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link2 } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { api, type TocEntry } from "@/api/client"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { BuiltPage, type FrameTone } from "../../shared/bookpage/BuiltPage"
import { PageHead, type PageStep } from "../../shared/bookpage/PageHead"
import { EntryPageSkeleton } from "./ContentsSkeleton"
import { openingText, textsBySection } from "./openingText"
import { usePageWords } from "../../shared/list/pageWords"

const EMPTY = "mx-2 mt-1 mb-3 flex min-h-60 shrink flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed px-8 text-center text-[14px] text-balance text-muted-foreground"

/** The page the selected entry opens on, with a frame around where it opens; the arrows go along the entries. */
export function EntryPage({
  label,
  pages,
  entry,
  here,
  pageNumber,
  failed,
  onRetry,
  previous,
  next,
  neighbours,
  onSelect,
}: {
  label: string
  pages: readonly PipelinePage[]
  entry: TocEntry
  /** Every entry that opens on that page. */
  here: readonly TocEntry[]
  /** null: no page yet; undefined while the sections load. */
  pageNumber: number | null | undefined
  /** Where the entries open couldn't be loaded. */
  failed: boolean
  onRetry: () => void
  previous: PageStep
  next: PageStep
  /** The pages the arrows go to. */
  neighbours: readonly number[]
  onSelect: (entryId: string) => void
}) {
  const { t } = useLingui()
  const pageWords = usePageWords()
  const catalog = useQuery({ queryKey: ["books", label, "text-catalog"], queryFn: () => api.getTextCatalog(label) })
  const texts = useMemo(() => textsBySection(catalog.data?.entries ?? []), [catalog.data])
  const textId = openingText(entry, texts)
  const entryAt = useMemo(() => {
    const out = new Map<string, string>()
    for (const candidate of here) {
      const id = openingText(candidate, texts)
      if (id && !out.has(id)) out.set(id, candidate.id)
    }
    return out
  }, [here, texts])
  const ids = useMemo(() => [...new Set([...(textId ? [textId] : []), ...entryAt.keys()])], [textId, entryAt])
  const tones = useMemo(() => new Map<string, FrameTone>(textId ? [[textId, "selected"]] : []), [textId])
  const near = useMemo(() => pages.filter((page) => neighbours.includes(page.pageNumber)).map((page) => page.pageId), [pages, neighbours])

  if (failed)
    return (
      <>
        <PageHead title={t`Page not known`} sub="" previous={previous} next={next} />
        <div role="alert" className={EMPTY}>
          <p className="text-[15px] font-semibold text-foreground">
            <Trans>Couldn't load where the entries open</Trans>
          </p>
          <p>
            <Trans>The titles are all here. Try again to see their pages.</Trans>
          </p>
          <button type="button" onClick={onRetry} className="mt-1.5 h-8 rounded-lg border bg-card px-3 text-[13px] font-medium text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <Trans>Retry</Trans>
          </button>
        </div>
      </>
    )
  if (pageNumber === undefined) return <EntryPageSkeleton />
  const page = pages.find((candidate) => candidate.pageNumber === pageNumber)
  if (!page)
    return (
      <>
        <PageHead title={t`No page yet`} sub="" previous={previous} next={next} />
        <div className={EMPTY}>
          <Link2 aria-hidden className="mb-1 size-5" />
          <p className="text-[15px] font-semibold text-foreground">
            <Trans>This entry doesn't open anywhere yet</Trans>
          </p>
          <p>
            <Trans>Pick the page it opens on.</Trans>
          </p>
        </div>
      </>
    )
  return (
    <>
      <PageHead title={pageWords.page(page)} sub={here.length > 1 ? t`${plural(here.length, { one: "# entry opens here", other: "# entries open here" })}` : t`Opens here`} previous={previous} next={next} />
      <BuiltPage
        label={label}
        page={page}
        ids={ids}
        tones={tones}
        selectedId={textId}
        onPick={(id) => {
          const target = entryAt.get(id)
          if (target && id !== textId) onSelect(target)
        }}
        neighbours={near}
      />
    </>
  )
}
