import { useCallback } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { pageQueryOptions } from "@/hooks/use-pages"
import { pageViewThumbnailUrl } from "@/components/app/screens/pipeline/shared/page-thumbnail/pageThumbnail"
import { decodePicture } from "./pageMotion"

/** Warms what the page view draws first (the page's detail query and its picture), for B's open in `pageMotion`. */
export function usePreparePage(label: string) {
  const queryClient = useQueryClient()
  return useCallback(
    (pageId: string) => Promise.all([queryClient.prefetchQuery(pageQueryOptions(label, pageId)), decodePicture(pageViewThumbnailUrl(label, pageId))]),
    [queryClient, label],
  )
}
