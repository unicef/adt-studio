import { useEffect, useRef } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ImageOff } from "lucide-react";
import { getSectionScreenshotUrl, type PageSummarySection } from "@/api/client";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import {
  CANVAS_PADDING,
  CAPTURE_WIDTH,
  COMPARE_PADDING,
  canvasContentWidth,
  canvasDeviceFit,
  desktopFitScale,
  deviceAvailable,
  publishCanvasFit,
  useCanvasPane,
  useCanvasWheelZoom,
} from "./canvasLayout";
import { InteractiveBlock } from "./InteractiveBlock";
import { findPooledThumbnail } from "@/components/app/screens/pipeline/shared/page-thumbnail/thumbnailPool";
import { PageDeviceFrame } from "./PageDeviceFrame";
import { PageEmptyState } from "./PageEmptyState";
import { sectionPreviewUrl } from "./previewUrls";
import { SectionSkeleton } from "./PageSkeleton";
import { useActivitySession } from "./activity/ActivitySession";
import { SectionPins } from "./comments/SectionPins";
import { useCanvasEditing } from "./editing/CanvasEditing";
import { EditableSectionSlice } from "./editing/EditableSectionSlice";
import { SectionFrame } from "./editing/SectionFrame";
import { withPendingPrune } from "./editing/sectioningDraft";
import { useStoryboardTools } from "./tools/StoryboardToolsContext";
import type { Viewport } from "@/components/app/screens/pipeline/shared/types";
import type { SectioningRun } from "@/components/app/screens/pipeline/runs/useSectioningRun";
import type { PipelinePage } from "@/components/app/screens/pipeline/shared/usePipelineState";
import { useRightPanelOpen } from "@/components/app/screens/pipeline/shared/panelFit";
import { useRightPanelTab } from "@/components/app/screens/pipeline/shared/rightPanelTab";
import { useDockMinimized } from "@/components/app/screens/pipeline/shared/workspacePrefs";

const SECTION_FRAME_HEIGHT = 640;

export interface PageCanvasProps {
  label: string;
  page: PipelinePage;
  viewport: Viewport;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  sectioning: SectioningRun;
  storyboardRunning?: boolean;
  onOpenSectioning: () => void;
  notice?: React.ReactNode;
  /** In a card of the compare view: the card has its own title and margins, so the page starts at the top. */
  compare?: boolean;
}

/**
 * A desktop screenshot of this section at this rendering that the rail has already loaded (the largest one), if any.
 * The screenshots are desktop ones, so the other viewports get none.
 */
function sectionShotPlaceholder(
  label: string,
  page: PipelinePage,
  sectionIndex: number,
  viewport: Viewport,
): string | null {
  if (viewport !== "desktop" || !page.hasRendering) return null;
  let base: string
  try {
    base = new URL(getSectionScreenshotUrl(label, page.pageId, sectionIndex), window.location.href).href
  } catch {
    return null
  }
  const version = page.renderingVersion == null ? null : String(page.renderingVersion)
  return findPooledThumbnail((url) => {
    if (!url.startsWith(`${base}?`)) return false
    const params = new URL(url).searchParams
    return params.get("viewport") === "desktop" && params.get("v") === version
  })
}

function SectionSlice({
  label,
  page,
  section,
  viewport,
  contentWidth,
  animateHeight,
  steps,
  onPick,
}: {
  label: string;
  page: PipelinePage;
  section: PageSummarySection;
  viewport: Viewport;
  contentWidth: number;
  animateHeight: boolean;
  /** Its step-by-step version, by the version of those: the readers get it instead of the page's own. */
  steps?: string;
  /** The activity isn't being tried: a click picks its section instead of answering. */
  onPick?: () => void;
}) {
  const { t } = useLingui();
  const sectionIndex = section.sectionIndex;

  if (!page.hasRendering) {
    return (
      <div className="flex flex-col items-center gap-2 border-b border-dashed py-14 text-muted-foreground last:border-b-0">
        <ImageOff className="size-5" />
        <span className="text-[12.5px]">
          <Trans>No preview rendered for this section yet</Trans>
        </span>
      </div>
    );
  }

  const block = (
    <InteractiveBlock
      src={sectionPreviewUrl(
        label,
        page.pageId,
        sectionIndex,
        steps ?? page.renderingVersion,
      )}
      frameTitle={
        section.isActivity
          ? t`Page ${page.pageNumber}, activity in section ${sectionIndex + 1}`
          : t`Page ${page.pageNumber}, section ${sectionIndex + 1}`
      }
      frameWidth={CAPTURE_WIDTH[viewport]}
      frameHeight={SECTION_FRAME_HEIGHT}
      displayWidth={contentWidth}
      animateHeight={animateHeight}
      className="border-b last:border-b-0"
      placeholderSrc={steps ? null : sectionShotPlaceholder(label, page, sectionIndex, viewport)}
      drawnLater={!!steps}
    />
  );
  // Steps keep their wrapper while they are tried: without it the reader's page would load again.
  if (!onPick && !steps) return block;
  return (
    <div onClick={onPick}>
      <div inert={!!onPick}>{block}</div>
    </div>
  );
}

export function PageCanvas({
  label,
  page,
  viewport,
  zoom,
  onZoomChange,
  sectioning,
  storyboardRunning,
  onOpenSectioning,
  notice,
  compare = false,
}: PageCanvasProps) {
  const { t } = useLingui();
  const scrollRef = useRef<HTMLDivElement>(null);
  const editing = useCanvasEditing();
  const tools = useStoryboardTools();
  const session = useActivitySession();
  const highlighted = tools?.highlighted ?? null;
  const [rightTab] = useRightPanelTab();
  const [rightOpen] = useRightPanelOpen();
  // With the section's settings on the right, the page shows which section they are for.
  const settingsOf =
    editing.enabled && !editing.selection && !compare && rightOpen && rightTab === "edit" && page.hasRendering
      ? (tools?.current?.sectionIndex ?? null)
      : null;
  const sections = withPendingPrune(page.sections, editing.pendingSectioning);
  const building =
    !!storyboardRunning && !page.hasRendering && !page.isDiscarded;
  const empty = sections.length === 0 || building;
  const { pane, resizing } = useCanvasPane(scrollRef, !empty);
  const [dockMinimized] = useDockMinimized();
  useCanvasWheelZoom(scrollRef, zoom, onZoomChange);
  const padding = compare ? COMPARE_PADDING : CANVAS_PADDING;
  const available = deviceAvailable(pane, dockMinimized);
  const fit =
    viewport === "desktop"
      ? desktopFitScale(pane, padding)
      : canvasDeviceFit(viewport, available);
  useEffect(() => {
    if (!empty) publishCanvasFit(fit);
  }, [empty, fit]);

  if (empty) {
    return (
      <div className="flex min-h-0 w-full flex-1 items-center justify-center px-6 pb-24">
        <PageEmptyState
          label={label}
          page={page}
          sectioning={sectioning}
          storyboardRunning={storyboardRunning}
          onOpenSectioning={onOpenSectioning}
        />
      </div>
    );
  }

  const contentWidth = canvasContentWidth(viewport, pane, zoom, padding);
  const pageScale =
    viewport === "desktop" ? contentWidth / CAPTURE_WIDTH.desktop : undefined;

  const slices = sections.map((section) => {
    const { sectionIndex } = section;
    const sectionType = editing.sectionTree?.sections[sectionIndex]?.sectionType ?? section.sectionType;
    const activity = sectionType.startsWith("activity_");
    const steps = session?.stepper(sectionIndex, sectionType);
    const trying = session?.mode === "try" && session.open?.pageId === page.pageId && session.open.sectionIndex === sectionIndex;
    const own = editing.enabled && page.hasRendering;
    return <SectionFrame
      key={section.sectionId}
      sectionIndex={section.sectionIndex}
      pruned={section.isPruned}
      highlighted={highlighted === section.sectionIndex}
      current={settingsOf === section.sectionIndex && !trying}
      activity={activity}
      pins={compare ? undefined : <SectionPins sectionIndex={section.sectionIndex} />}
    >
      {own && activity && session && !session.ready ? (
        <div data-skeleton="section">
          <SectionSkeleton className="min-h-80 rounded-none border-0" />
        </div>
      ) : own && !steps && !trying ? (
        <EditableSectionSlice
          label={label}
          pageId={page.pageId}
          pageNumber={page.pageNumber}
          section={section}
          viewport={viewport}
          maxScale={pageScale}
          placeholderSrc={sectionShotPlaceholder(
            label,
            page,
            section.sectionIndex,
            viewport,
          )}
        />
      ) : (
        <SectionSlice
          label={label}
          page={page}
          section={section}
          viewport={viewport}
          contentWidth={contentWidth}
          animateHeight={!resizing}
          steps={steps && `ea${session?.version ?? 0}`}
          onPick={own && !trying ? () => editing.focusSection(sectionIndex) : undefined}
        />
      )}
    </SectionFrame>;
  });

  if (viewport !== "desktop") {
    return (
      <ScrollArea ref={scrollRef} horizontal viewportLabel={t`Page ${page.pageNumber}`} className="min-h-0 w-full flex-1">
        <div
          className={cn(
            "flex min-w-max flex-col items-center gap-4 px-6 transition-[padding] duration-300 ease-out motion-reduce:transition-none",
            compare ? "pt-2" : "pt-(--canvas-top,4rem)",
            dockMinimized ? "pb-10" : "pb-24",
          )}
        >
          {notice}
          <PageDeviceFrame
            viewport={viewport}
            screenWidth={CAPTURE_WIDTH[viewport]}
            zoom={zoom}
            available={available}
          >
            {slices}
          </PageDeviceFrame>
        </div>
      </ScrollArea>
    );
  }

  return (
    <ScrollArea ref={scrollRef} horizontal viewportLabel={t`Page ${page.pageNumber}`} className="min-h-0 w-full flex-1">
      <div className={cn("flex min-w-max justify-center pb-[190px]", compare ? "px-3" : "px-6 pt-(--canvas-top,4rem)")}>
        <div
          className={cn(
            "flex flex-col gap-4",
            !resizing && "transition-[width] duration-200",
          )}
          style={{ width: contentWidth }}
        >
          {notice}

          <div className={cn("isolate overflow-hidden rounded-lg bg-card", compare && "border")}>{slices}</div>
        </div>
      </div>
    </ScrollArea>
  );
}
