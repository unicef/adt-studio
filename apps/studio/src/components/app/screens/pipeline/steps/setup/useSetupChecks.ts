import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import { api, type LeftOutPage } from "@/api/client"
import { useVariant } from "@/components/app/lab/variants"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { leftOutQueryKey, useFilteredImages, type FilteredImage, type FilteredImagesApi } from "../extract/prune-review/useFilteredImages"
import { rankItems, type Ranks } from "../extract/prune-review/ranking"
import type { Tier } from "../extract/prune-review/tier"
import type { SpreadReview } from "../extract/useSpreadReview"
import { buildSetupChecks, type SetupChecks, type SetupChecksInput } from "./buildSetupChecks"
import { useCheckStore, type CheckStore } from "./checkStore"

/** A joined page has the id `pgAAABBB` (two page numbers). */
export const MERGED_PAGE_ID = /^pg(\d{3})(\d{3})$/

/** `Page 6` or, for a joined page, `Pages 6–7` (design §2.5): the numbers, never the id. */
export function pageNumbersOf(page: Pick<PipelinePage, "pageId" | "pageNumber">): [number, number | null] {
  const merged = MERGED_PAGE_ID.exec(page.pageId)
  if (merged) return [Number(merged[1]), Number(merged[2])]
  return [page.pageNumber, null]
}

export interface KeptPicture {
  key: string
  pageId: string
  pageNumber: number
  imageId: string
  number: number
}

export interface SpreadItem {
  lead: number
  /** The page that starts the pair (for the preview), when it exists in the book. */
  pageId: string | null
  /** suggested: possible spread; kept: kept as two pages by you; joined: one page now. */
  state: "suggested" | "kept" | "joined"
}

export interface UseSetupChecks extends SetupChecks {
  store: CheckStore
  filtered: FilteredImagesApi
  ranks: Ranks
  tierOf: (item: FilteredImage) => Tier | null
  /** Every picture kept in the book (from the one left-out read), in page order. */
  kept: KeptPicture[]
  spreadItems: SpreadItem[]
  /** Lab `exbstate` is simulating the picture checks. */
  simulated: string | null
}

/** All pictures of the book in one read (the left-out endpoint returns every page with pictures). */
function useAllPictures(label: string, enabled: boolean) {
  return useQuery({
    queryKey: [...leftOutQueryKey(label), "all"],
    queryFn: () => api.getLeftOut(label),
    enabled,
    staleTime: 30_000,
  })
}

function keptOf(pages: readonly PipelinePage[], scan: readonly LeftOutPage[] | undefined): KeptPicture[] {
  if (!scan) return []
  const byId = new Map(pages.map((page) => [page.pageId, page]))
  const out: KeptPicture[] = []
  for (const entry of scan) {
    const page = byId.get(entry.pageId)
    if (!page) continue
    const order = new Map(entry.imagesMeta.map((meta, index) => [meta.imageId, index]))
    const images = entry.imageClassification.images
      .filter((image) => image.imageId !== `${entry.pageId}_page`)
      .sort((a, b) => (order.get(a.imageId) ?? Infinity) - (order.get(b.imageId) ?? Infinity) || a.imageId.localeCompare(b.imageId))
    images.forEach((image, index) => {
      if (!image.isPruned) out.push({ key: `${entry.pageId}/${image.imageId}`, pageId: entry.pageId, pageNumber: page.pageNumber, imageId: image.imageId, number: index + 1 })
    })
  }
  return out.sort((a, b) => a.pageNumber - b.pageNumber || a.number - b.number)
}

/**
 * Extract and Sectioning's checks for one book (extract-sectioning design §2.2), from the real data: possible spreads
 * (`useSpreadReview`, with "kept as two pages" remembered in the check store), left-out pictures in tier `needed` or
 * `look` (`useFilteredImages` + the tiers; `null` until every page was looked at, so the count appears once), pages read
 * from their picture, and Sectioning's parts when the caller passes them.
 */
export function useSetupChecks(
  label: string,
  pages: PipelinePage[],
  spreads: SpreadReview,
  { parts = null, blocked = false }: { parts?: SetupChecksInput["parts"]; blocked?: boolean } = {},
): UseSetupChecks {
  const store = useCheckStore(label)
  const exbstate = useVariant("exbstate")
  const simulated = exbstate !== "real" && label.startsWith("lab-") ? exbstate : null
  const filtered = useFilteredImages(label, pages, { enabled: true, blocked })
  const all = useAllPictures(label, pages.length > 0)
  const { ranks } = useMemo(() => rankItems(filtered.items, filtered.contexts), [filtered.items, filtered.contexts])
  const tierOf = useMemo(() => (item: FilteredImage) => ranks.get(item.key)?.tier ?? null, [ranks])
  const kept = useMemo(() => keptOf(pages, all.data?.pages), [pages, all.data])

  const spreadItems = useMemo<SpreadItem[]>(() => {
    const byNumber = new Map(pages.map((page) => [page.pageNumber, page.pageId]))
    const items: SpreadItem[] = []
    const kept = new Set(store.checks.spreadsKept)
    for (const lead of spreads.pendingLeads) items.push({ lead, pageId: byNumber.get(lead) ?? null, state: kept.has(lead) ? "kept" : "suggested" })
    for (const lead of store.checks.spreadsKept) if (!spreads.pendingLeads.includes(lead)) items.push({ lead, pageId: byNumber.get(lead) ?? null, state: "kept" })
    for (const page of pages) {
      const merged = MERGED_PAGE_ID.exec(page.pageId)
      if (merged) items.push({ lead: Number(merged[1]), pageId: page.pageId, state: "joined" })
    }
    const order = { suggested: 0, kept: 1, joined: 2 } as const
    return items.sort((a, b) => order[a.state] - order[b.state] || a.lead - b.lead)
  }, [pages, spreads.pendingLeads, store.checks.spreadsKept])

  const input = useMemo<SetupChecksInput>(() => {
    const keptOut = new Set(store.checks.picturesKeptOut)
    const pictureChecks =
      simulated === "loading" || filtered.loading
        ? null
        : filtered.items.map((item, index) => {
            const tier = simulated === "fine" ? "right" : tierOf(item)
            const decided = item.restored || keptOut.has(item.key)
            // Lab `exbstate`: before-ai / open / warning = nothing decided; checking = the first half decided; finished = all.
            const done =
              simulated === "finished" ? true : simulated === "checking" ? index % 2 === 0 : simulated === "before-ai" || simulated === "open" || simulated === "warning" ? false : decided
            return { key: item.key, pageId: item.pageId, pageNumber: item.pageNumber, number: item.number, tier, done }
          })
    const textOk = new Set(store.checks.textOk)
    const keptApart = new Set(store.checks.spreadsKept)
    const joinedHere = new Set(store.checks.spreadsJoined)
    return {
      spreads: spreadItems
        .filter((item) => item.state !== "joined" || joinedHere.has(item.lead))
        .map((item) => ({ lead: item.lead, pageId: item.pageId ?? `lead-${item.lead}`, pageNumber: item.lead, done: keptApart.has(item.lead) || item.state === "joined" })),
      pictures: pictureChecks,
      textPages: pages.filter((page) => !!page.extractionWarning).map((page) => ({ pageId: page.pageId, pageNumber: page.pageNumber, done: textOk.has(page.pageId) })),
      parts,
    }
  }, [store.checks, simulated, filtered.loading, filtered.items, tierOf, spreadItems, pages, parts])

  const checks = useMemo(() => buildSetupChecks(input), [input])
  return { ...checks, store, filtered, ranks, tierOf, kept, spreadItems, simulated }
}
