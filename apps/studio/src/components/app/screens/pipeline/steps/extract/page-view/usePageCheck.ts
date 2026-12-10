import { useCallback, useMemo, useState } from "react"
import type { BannerModel } from "../prune-review/banner/bannerModel"
import type { Opinion } from "../prune-review/second-opinion/opinionStore"
import type { Tier } from "../prune-review/tier"
import type { FilteredImage } from "../prune-review/useFilteredImages"
import type { PageDetailData, PageImageEntry } from "../page-detail/usePageDetailData"

/** What the page view decides with: the left-out review's model, shared with the banner and the grid. */
export interface CheckSource {
  model: BannerModel
  items: readonly FilteredImage[]
  checkedPages: ReadonlySet<string>
  ready: boolean
  /** The last Keep / Undo could not be saved (shown above the columns, so a click never silently does nothing). */
  failed?: string | null
}

export type Decision = "back" | "kept" | null

/** A left-out picture that could matter (`needed` / `look`), with its decision on this page. */
export interface CheckItem {
  item: FilteredImage
  tier: Tier
  decision: Decision
  busy: boolean
  opinion: Opinion | null
  /** The AI is looking at it now. */
  asking: boolean
}

/** A left-out picture that looks right (or one the user left out), with the review item when the review knows it. */
export interface OtherLeftOut {
  entry: PageImageEntry
  item: FilteredImage | null
}

const TIER_RANK: Record<Tier, number> = { needed: 0, look: 1, right: 2 }

/**
 * The Extract page view (design §2.4): the pictures of one page split into to check / kept / looks right, the
 * decisions (saved at once through the review's `bringBack` / session, with Undo) and the AI second look.
 */
export function usePageCheck({ source, pageId, data }: { source: CheckSource | null; pageId: string; data: PageDetailData }) {
  const model = source?.model ?? null
  const opinion = model?.ai.opinion ?? null
  const [lastKey, setLastKey] = useState<string | null>(null)

  const pageItems = useMemo(() => (source ? source.items.filter((item) => item.pageId === pageId) : []), [source, pageId])
  const run = opinion?.run ?? null
  const pending = useMemo(() => new Set(run && !run.finished ? run.keys.filter((key) => !run.done.includes(key)) : []), [run])

  const toCheck = useMemo<CheckItem[]>(() => {
    if (!model) return []
    return pageItems
      .flatMap((item) => {
        const tier = model.rankOf(item)?.tier
        if (tier !== "needed" && tier !== "look") return []
        return [{ item, tier, decision: model.decisionOf(item), busy: model.busyOf(item), opinion: model.ai.opinion.opinionOf(item), asking: pending.has(item.key) }]
      })
      .sort((a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier] || a.item.number - b.item.number)
  }, [model, pageItems, pending])

  const backIds = useMemo(() => new Set(toCheck.filter((entry) => entry.decision === "back").map((entry) => entry.item.imageId)), [toCheck])
  const checkIds = useMemo(() => new Set(toCheck.map((entry) => entry.item.imageId)), [toCheck])
  const itemById = useMemo(() => new Map(pageItems.map((item) => [item.imageId, item])), [pageItems])
  const kept = useMemo(() => data.entries.filter((entry) => !entry.isPruned && !backIds.has(entry.imageId)), [data.entries, backIds])
  const others = useMemo<OtherLeftOut[]>(
    () => data.entries.filter((entry) => entry.isPruned && !checkIds.has(entry.imageId)).map((entry) => ({ entry, item: itemById.get(entry.imageId) ?? null })),
    [data.entries, checkIds, itemById],
  )

  const open = toCheck.filter((entry) => entry.decision === null).length
  const decided = toCheck.length - open

  const keep = useCallback(
    (item: FilteredImage) => {
      if (!model) return
      model.onBringBack(item)
      setLastKey(item.key)
    },
    [model],
  )
  const leaveOut = useCallback(
    (item: FilteredImage) => {
      if (!model) return
      model.onLeaveOut(item)
      setLastKey(item.key)
    },
    [model],
  )
  const undo = useCallback(
    (item: FilteredImage) => {
      if (!model) return
      model.onUndo(item)
      setLastKey(null)
    },
    [model],
  )
  const undoLast = useCallback(() => {
    const last = toCheck.find((entry) => entry.item.key === lastKey && entry.decision !== null)
    if (last) undo(last.item)
  }, [toCheck, lastKey, undo])

  /** Leave out a kept picture: one brought back from the review goes back through the review (one write path). */
  const leaveOutKept = useCallback(
    (entry: PageImageEntry) => {
      const item = itemById.get(entry.imageId)
      if (item?.restored && model) model.onUndo(item)
      else data.images.togglePrune(entry.imageId)
    },
    [itemById, model, data.images],
  )
  /** Keep a left-out picture that looks right (or one the user left out). */
  const keepOther = useCallback(
    (other: OtherLeftOut) => {
      if (other.item && model && !other.item.restored) model.onBringBack(other.item)
      else data.images.togglePrune(other.entry.imageId)
    },
    [model, data.images],
  )

  const unanswered = useMemo(() => (opinion ? pageItems.filter((item) => !item.restored && !opinion.opinionOf(item)) : []), [opinion, pageItems])
  const askAi = useCallback(
    (force?: readonly FilteredImage[]) => {
      if (!opinion) return
      const list = force ?? unanswered
      if (list.length === 0) return
      void opinion.ask(list, !!force)
      // The page shows its own progress rows: no AI panel over the page.
      opinion.setView("closed")
    },
    [opinion, unanswered],
  )

  return {
    ready: !!source?.ready && !!data.page,
    model,
    toCheck,
    kept,
    others,
    open,
    decided,
    checked: toCheck.length > 0 && open === 0,
    keep,
    leaveOut,
    undo,
    undoLast,
    leaveOutKept,
    keepOther,
    ai: {
      canAsk: unanswered.length > 0 && !opinion?.running,
      running: !!opinion?.running,
      error: opinion?.error ?? null,
      ask: askAi,
      opinionOf: (item: FilteredImage) => opinion?.opinionOf(item) ?? null,
      pending: (item: FilteredImage) => pending.has(item.key),
    },
    blocked: model?.blocked ?? false,
  }
}

export type PageCheck = ReturnType<typeof usePageCheck>
