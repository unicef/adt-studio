import type { OutputStatus } from "@adt/types"
import type { PageDetail } from "@/api/client"
import type { CaptionEntry } from "@/components/pipeline/stages/captions/lib/types"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import type { CaptionFilter } from "../useCaptionStats"
import { visibleCaptions } from "./captionMatch"

export interface Picture {
  id: string
  /** Its place among the page's pictures, from 1. */
  number: number
  /** Its saved description; undefined until its page is loaded, or when no run has made one yet. */
  entry: CaptionEntry | undefined
  output: OutputStatus | undefined
}

export interface PicturePage {
  page: PipelinePage
  pictures: Picture[]
  /** How many pictures the page has, also before it is loaded. */
  total: number
  loaded: boolean
}

/** The page whose descriptions hold this picture: the one it was cut from, wherever the book shows it. */
export function homeOf(output: OutputStatus, pageIds: ReadonlySet<string>): string | null {
  const parts = output.identity.id.split("_")
  for (let end = parts.length - 1; end > 0; end--) {
    const pageId = parts.slice(0, end).join("_")
    if (pageIds.has(pageId)) return pageId
  }
  return output.pageIds.find((pageId) => pageIds.has(pageId)) ?? null
}

/**
 * Every page with pictures, in book order. A page's own descriptions say which pictures it has; the output review adds
 * the ones no run has described yet, and stands in for a page that isn't loaded.
 */
export function bookPictures(pages: readonly PipelinePage[], outputs: Iterable<OutputStatus>, details: ReadonlyMap<string, PageDetail>, isFailed: (pageId: string) => boolean): PicturePage[] {
  const ids = new Set(pages.map((page) => page.pageId))
  const byPage = new Map<string, Map<string, OutputStatus>>()
  for (const output of outputs) {
    const home = homeOf(output, ids)
    if (!home) continue
    const own = byPage.get(home) ?? new Map<string, OutputStatus>()
    own.set(output.identity.id, output)
    byPage.set(home, own)
  }
  return pages.flatMap((page) => {
    const own = byPage.get(page.pageId)
    const detail = details.get(page.pageId)
    const entries = detail?.imageCaptioning?.captions ?? []
    const known = new Set(entries.map((entry) => entry.imageId))
    const pictures = [
      ...entries.map((entry) => ({ id: entry.imageId, entry, output: own?.get(entry.imageId) })),
      ...[...(own?.values() ?? [])].filter((output) => !known.has(output.identity.id)).map((output) => ({ id: output.identity.id, entry: undefined, output })),
    ].map((picture, index): Picture => ({ ...picture, number: index + 1 }))
    const total = detail ? pictures.length : Math.max(page.captionCount, pictures.length)
    return total > 0 || isFailed(page.pageId) ? [{ page, pictures, total, loaded: !!detail }] : []
  })
}

const isMissing = (picture: Picture) => picture.output?.missing ?? false

/** How many of a page's pictures have no description: the page's own count, or the review's for a page no run has reached. */
export function undescribedOn({ page, pictures }: PicturePage): number {
  return Math.max(page.uncaptionedCount, pictures.filter(isMissing).length)
}

/** The pictures of a page that a filter and a search show. Of a page that isn't loaded, only what the review knows. */
export function picturesShown(pictures: readonly Picture[], filter: CaptionFilter, query: string): Picture[] {
  if (filter === "all" && !query.trim()) return [...pictures]
  const matching = new Set(visibleCaptions(pictures.flatMap((picture) => picture.entry ?? []), filter, query).map((entry) => entry.imageId))
  return pictures.filter((picture) => (picture.entry ? matching.has(picture.id) : filter === "describe" && !query.trim() && isMissing(picture)))
}
