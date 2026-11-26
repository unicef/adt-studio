import { useCallback } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { api, type LeftOutPage } from "@/api/client"
import { useBookConfig } from "@/hooks/use-book-config"
import { usePersistConfig } from "@/hooks/use-persist-config"
import { leftOutQueryKey, type FilteredImage } from "../extract/prune-review/useFilteredImages"
import type { KeptPicture, UseSetupChecks } from "./useSetupChecks"
import { LISTS } from "./checkStore"

/**
 * The decisions of Extract's checks (extract-sectioning design §2.4). Each can be undone: the item stays in its list
 * with its new state and the same two buttons. Nothing here adds an API route: pictures use the image-filtering save,
 * spreads the apply-spreads path the spread picker uses, and "Text is right" lives in the check store (per browser).
 */
export function useSetupActions(label: string, checks: UseSetupChecks) {
  const queryClient = useQueryClient()
  const { data: bookConfig } = useBookConfig(label)
  const persist = usePersistConfig(label)
  const { store, filtered } = checks
  const pairs = Array.isArray(bookConfig?.config?.spread_pairs) ? (bookConfig.config.spread_pairs as unknown[]).map(Number) : []

  const apply = useMutation({
    mutationFn: (next: number[]) => api.applySpreads(label, next),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
      void queryClient.invalidateQueries({ queryKey: ["books", label, "spread-suggestions"] })
    },
  })
  const setPairs = useCallback(
    (next: number[]) => {
      const sorted = [...new Set(next)].sort((a, b) => a - b)
      persist({ spread_pairs: sorted })
      apply.mutate(sorted)
    },
    [persist, apply],
  )

  const bringBack = useCallback(
    (item: FilteredImage) => {
      store.remove(LISTS.picturesKeptOut, item.key)
      if (!item.restored) void filtered.bringBack([item])
    },
    [store, filtered],
  )
  const keepOut = useCallback(
    (item: FilteredImage) => {
      store.add(LISTS.picturesKeptOut, item.key)
      if (item.restored) void filtered.undo([item])
    },
    [store, filtered],
  )
  const joinSpread = useCallback(
    (lead: number) => {
      store.remove(LISTS.spreadsKept, lead)
      store.add(LISTS.spreadsJoined, lead)
      setPairs([...pairs, lead])
    },
    [store, setPairs, pairs],
  )
  const keepApart = useCallback(
    (lead: number, joined: boolean) => {
      store.add(LISTS.spreadsKept, lead)
      store.remove(LISTS.spreadsJoined, lead)
      if (joined) setPairs(pairs.filter((pair) => pair !== lead))
    },
    [store, setPairs, pairs],
  )
  const setTextOk = useCallback((pageId: string, ok: boolean) => (ok ? store.add(LISTS.textOk, pageId) : store.remove(LISTS.textOk, pageId)), [store])

  const leaveOut = useMutation({
    mutationFn: async (picture: KeptPicture) => {
      const scan = queryClient.getQueryData<{ pages: LeftOutPage[] }>([...leftOutQueryKey(label), "all"])
      const entry = scan?.pages.find((page) => page.pageId === picture.pageId)
      const base = entry?.imageClassification ?? (await api.getPage(label, picture.pageId)).imageClassification
      if (!base) return
      const next = { ...base, images: base.images.map((image) => (image.imageId === picture.imageId ? { ...image, isPruned: true, reason: "manual" } : image)) }
      await api.updateImageClassification(label, picture.pageId, next)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: leftOutQueryKey(label) })
      void queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
    },
  })

  return {
    bringBack,
    keepOut,
    joinSpread,
    keepApart,
    setTextOk,
    leaveOutKept: (picture: KeptPicture) => leaveOut.mutate(picture),
    busy: apply.isPending || leaveOut.isPending || filtered.busy.size > 0,
    error: (apply.error as Error | null) ?? (leaveOut.error as Error | null) ?? (filtered.failed ? new Error(filtered.failed) : null),
  }
}

export type SetupActions = ReturnType<typeof useSetupActions>
