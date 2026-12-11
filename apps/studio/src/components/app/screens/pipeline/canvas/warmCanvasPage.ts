import { useEffect } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useRouter, useRouterState } from "@tanstack/react-router"
import { getSectionScreenshotUrl } from "@/api/client"
import { pageQueryOptions, pagesQueryOptions } from "@/hooks/use-pages"
import { poolThumbnail } from "@/components/app/screens/pipeline/shared/page-thumbnail/thumbnailPool"
import { lastPage } from "@/components/app/screens/pipeline/shared/workspacePrefs"
import { STAGE_OUTPUT_SLUGS, stageOutputQuery } from "@/components/app/screens/pipeline/shared/stageOutput"
import { pictureUrl } from "@/components/app/screens/pipeline/steps/captions/pagebypage/CaptionCard"

/** The widest screenshot the server makes. */
export const CANVAS_SHOT_WIDTH = 384
const AFTER_SETTLE_MS = 1200
/** Image descriptions' first view: its first pages, and the pictures their cards draw (a few rows). */
const CAPTION_PAGES = 3
const CAPTION_PICTURES = 6

/**
 * Once a screen has settled, loads the screenshot of the page the Storyboard opens on (the last page open, else the
 * first) into the image pool: one request, at idle time. The Storyboard canvas then arrives on that picture of the page
 * instead of a grey skeleton while its own frame draws, on a first visit as on a revisit. The Storyboard's code and that
 * page's data are loaded too, so a first visit answers the click as fast as a revisit.
 *
 * The output of the stages that have one (`stageOutputQuery`) is loaded too: without it a first visit to such a stage
 * drew a blank frame first (nothing known yet), which the stage switch faded to before the stage drew a second time.
 *
 * So are the pictures at the top of Image descriptions (each with its blurred backdrop, see `PictureStage`): its cards
 * only pool a picture once it has loaded on screen, so a first visit faded to empty cards, a light pop.
 */
export function useWarmCanvasPage(label: string): void {
  const queryClient = useQueryClient()
  const router = useRouter()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  useEffect(() => {
    let idle: number | null = null
    let cancelled = false
    let left = CAPTION_PICTURES
    const warmCaptionPictures = async (pageIds: string[]) => {
      for (const pageId of pageIds) {
        if (cancelled || left <= 0) return
        const detail = await queryClient.fetchQuery(pageQueryOptions(label, pageId)).catch(() => null)
        for (const caption of detail?.imageCaptioning?.captions ?? []) {
          if (cancelled || left <= 0) return
          left -= 1
          const src = new URL(pictureUrl(label, caption.imageId), window.location.href).href
          poolThumbnail(src)
          // eslint-disable-next-line lingui/no-unlocalized-strings -- pool key of the blurred copy (PictureStage), not UI text
          poolThumbnail(`${src}#backdrop`)
        }
      }
    }
    const warm = () => {
      for (const slug of STAGE_OUTPUT_SLUGS) {
        const query = stageOutputQuery(label, slug)
        if (query && queryClient.getQueryData(query.queryKey) === undefined)
          void queryClient.prefetchQuery({ queryKey: query.queryKey, queryFn: query.queryFn }).catch(() => undefined)
      }
      const pages = queryClient.getQueryData(pagesQueryOptions(label).queryKey)
      if (!pages?.length) return
      void warmCaptionPictures(pages.slice(0, CAPTION_PAGES).map((candidate) => candidate.pageId))
      const remembered = lastPage(label)
      const page = pages.find((candidate) => candidate.pageId === remembered) ?? pages[0]
      void router
        .preloadRoute({ to: "/pipeline/$label/pages/$pageId", params: { label, pageId: page.pageId } })
        .catch(() => undefined)
      void queryClient.prefetchQuery(pageQueryOptions(label, page.pageId))
      const section = page.sections[0]
      if (!section || page.renderingVersion == null) return
      const src = getSectionScreenshotUrl(label, page.pageId, section.sectionIndex, {
        viewport: "desktop",
        cacheKey: page.renderingVersion,
        width: CANVAS_SHOT_WIDTH,
      })
      poolThumbnail(new URL(src, window.location.href).href)
    }
    const timer = setTimeout(() => {
      if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(warm, { timeout: 2000 })
      else warm()
    }, AFTER_SETTLE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
      if (idle != null) window.cancelIdleCallback(idle)
    }
  }, [label, pathname, queryClient, router])
}
