import { useEffect, useRef } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Link } from "@tanstack/react-router"
import { ExternalLink, HelpCircle } from "lucide-react"
import type { QuizItem } from "@/api/client"
import { ScrollArea } from "@/components/ui/scroll-area"
import { cn } from "@/lib/utils"
import {
  CAPTURE_WIDTH,
  canvasContentWidth,
  canvasDeviceFit,
  desktopFitScale,
  deviceAvailable,
  publishCanvasFit,
  useCanvasPane,
  useCanvasWheelZoom,
} from "./canvasLayout"
import { InteractiveBlock } from "./InteractiveBlock"
import { PageDeviceFrame } from "./PageDeviceFrame"
import { PageThumb } from "./PageThumb"
import { quizPreviewUrl } from "./previewUrls"
import type { Viewport } from "@/components/app/screens/pipeline/shared/types"
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { useDockMinimized } from "@/components/app/screens/pipeline/shared/workspacePrefs"
import { usePageWords } from "@/components/app/screens/pipeline/steps/shared/list/pageWords"

const QUIZ_FRAME_HEIGHT = 520

export interface QuizCanvasProps {
  label: string
  quiz: QuizItem
  version: number | null
  pages: PipelinePage[]
  viewport: Viewport
  zoom: number
  onZoomChange: (zoom: number) => void
}

function SourcePages({
  label,
  quiz,
  pages,
}: {
  label: string
  quiz: QuizItem
  pages: PipelinePage[]
}) {
  const { t } = useLingui()
  const pageWords = usePageWords()
  const sources = quiz.pageIds
    .map((pageId) => pages.find((page) => page.pageId === pageId))
    .filter((page): page is PipelinePage => !!page)

  if (sources.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        <Trans>Drawn from</Trans>
      </span>
      {sources.map((page) => (
        <span
          key={page.pageId}
          title={pageWords.page(page)}
          className="flex items-center gap-1.5 rounded-md border bg-card py-1 pl-1 pr-2"
        >
          <PageThumb
            label={label}
            pageId={page.pageId}
            sectionIndex={page.sections[0]?.sectionIndex ?? null}
            cacheKey={page.renderingVersion}
            className="h-[30px] w-[22px]"
          />
          <span className="font-mono text-[10px] text-muted-foreground">
            {t`pg ${page.pageNumber}`}
          </span>
        </span>
      ))}
    </div>
  )
}

export function QuizCanvas({
  label,
  quiz,
  version,
  pages,
  viewport,
  zoom,
  onZoomChange,
}: QuizCanvasProps) {
  const { t } = useLingui()
  const pageWords = usePageWords()
  const scrollRef = useRef<HTMLDivElement>(null)
  const { pane, resizing } = useCanvasPane(scrollRef, true)
  const [dockMinimized] = useDockMinimized()
  useCanvasWheelZoom(scrollRef, zoom, onZoomChange)
  const available = deviceAvailable(pane, dockMinimized)
  const fit = viewport === "desktop" ? desktopFitScale(pane) : canvasDeviceFit(viewport, available)
  useEffect(() => publishCanvasFit(fit), [fit])

  const contentWidth = canvasContentWidth(viewport, pane, zoom)
  const afterPage = pages.find((page) => page.pageId === quiz.afterPageId)

  const header = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="flex items-center gap-1.5 rounded-md bg-orange-100 px-1.5 py-1 text-[11px] font-semibold text-orange-700 dark:bg-orange-950/50 dark:text-orange-300">
        <HelpCircle className="size-3" />
        <Trans>Quiz</Trans>
      </span>
      {afterPage && (
        <span className="text-[11.5px] text-muted-foreground">
          {t`after ${pageWords.pageInText(afterPage)}`}
        </span>
      )}
      <SourcePages label={label} quiz={quiz} pages={pages} />
      <Link
        to="/pipeline/$label/$step"
        params={{ label, step: "quizzes" }}
        title={t`Open the Quizzes stage to edit this quiz`}
        className="ml-auto flex h-7 items-center gap-1.5 rounded-md bg-orange-100 px-2.5 text-xs font-medium text-orange-700 transition-colors hover:bg-orange-200 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:bg-orange-950/50 dark:text-orange-300 dark:hover:bg-orange-950"
      >
        <ExternalLink aria-hidden className="size-3" />
        <Trans>Edit in Quizzes</Trans>
      </Link>
    </div>
  )

  const block = (
    <InteractiveBlock
      src={quizPreviewUrl(label, quiz.quizIndex, version)}
      frameTitle={t`Quiz ${quiz.quizIndex + 1}`}
      frameWidth={CAPTURE_WIDTH[viewport]}
      frameHeight={QUIZ_FRAME_HEIGHT}
      displayWidth={contentWidth}
      animateHeight={!resizing}
    />
  )

  if (viewport !== "desktop") {
    return (
      <ScrollArea ref={scrollRef} horizontal className="min-h-0 w-full flex-1">
        <div
          className={cn(
            "flex min-w-max flex-col items-center gap-4 px-6 pt-6 transition-[padding] duration-300 ease-out motion-reduce:transition-none",
            dockMinimized ? "pb-10" : "pb-24",
          )}
        >
          {header}
          <PageDeviceFrame
            viewport={viewport}
            screenWidth={CAPTURE_WIDTH[viewport]}
            zoom={zoom}
            available={available}
          >
            {block}
          </PageDeviceFrame>
        </div>
      </ScrollArea>
    )
  }

  return (
    <ScrollArea ref={scrollRef} horizontal className="min-h-0 w-full flex-1">
      <div className="flex min-w-max justify-center px-6 pb-[190px] pt-6">
        <div
          className={cn(
            "flex flex-col gap-4",
            !resizing && "transition-[width] duration-200",
          )}
          style={{ width: contentWidth }}
        >
          {header}

          <div className="overflow-hidden rounded-lg bg-card">{block}</div>
        </div>
      </div>
    </ScrollArea>
  )
}
