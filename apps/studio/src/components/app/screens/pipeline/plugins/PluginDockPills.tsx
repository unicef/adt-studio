import { useStagesToReview } from "@/components/app/screens/pipeline/steps/shared/review/useStagesToReview"
import { useLingui } from "@lingui/react/macro";
import { cn } from "@/lib/utils";
import { DOCK_GROUP_ORDER } from "@/components/app/screens/pipeline/shared/plugins";
import { usePipelineState, type DockItem } from "@/components/app/screens/pipeline/shared/usePipelineState";
import { withRememberedStates } from "@/components/app/screens/pipeline/shared/stageMemory";
import { useStoryboardStaleness } from "@/components/app/screens/pipeline/runs/useStoryboardStaleness";
import type { PluginDockProps } from "./PluginDock";
import { useVariant } from "@/components/app/lab/variants";
import { markJustAdded } from "@/components/app/lab/outputs";
import { isHiddenByJourney } from "@/components/app/lab/simulate";
import { useBookRun } from "@/hooks/use-book-run";
import { usePages } from "@/hooks/use-pages";
import { getBookCoverUrl } from "@/api/client";
import { usePipelineNavigation } from "@/components/app/screens/pipeline/shared/usePipelineNavigation";
import { DockLeading } from "./dock/DockLeading";
import type { StoryboardStatus } from "./dock/StoryboardEntry";
import { useContentFlow, useFlowCopy, useNextSuggestion } from "@/components/app/screens/pipeline/shared/contentFlow";

const PRESENT_STATES = new Set<DockItem["state"]>(["done", "running", "queued", "error"]);

export function PluginDockPills({
  foundations,
  plugins,
  activeSlug,
  onOpenPlugin,
  hint,
  onMinimize,
  minimized,
  bookLabel,
  onStoryboard = false,
}: PluginDockProps) {
  const { t } = useLingui();
  const featuresMode = useVariant("features") !== "current" && !!bookLabel;
  const { stageState: liveStageState, isStatusLoading, sourceUpdateStages = [] } = useBookRun();
  // While the status loads, the states remembered for this book: the Storyboard entry does not grow from "set up"
  // to "built" and the badges do not flip from "+" to "✓" on every reload.
  const stageState = withRememberedStates(bookLabel ?? "", liveStageState, isStatusLoading);
  const nav = usePipelineNavigation(bookLabel ?? "");
  const sbSim = useVariant("sbsim");
  const simulating = !!bookLabel?.startsWith("lab-") && sbSim !== "real";
  const boardState = stageState("storyboard");
  const pages = usePages(bookLabel ?? "");
  const staleness = useStoryboardStaleness(bookLabel ?? "", usePipelineState(bookLabel ?? "").pages);
  const storyboard = {
    active: onStoryboard,
    // An imported book has no Sectioning to wait for: its storyboard is the imported HTML.
    locked: stageState("sectioning") !== "done" && !foundations.some((item) => item.slug === "sectioning" && item.notNeeded),
    done: boardState === "done" && !(simulating && sbSim === "building"),
    state: boardState,
    status: (simulating && sbSim !== "setupfail" && sbSim !== "outdated"
      ? sbSim
      : boardState === "running" || boardState === "queued"
        ? "building"
        : boardState === "error"
          ? "failed"
          : staleness.isStale
            ? "outdated"
            : "ready") as StoryboardStatus,
    setupProblem: (simulating && sbSim === "setupfail") || foundations.some((item) => item.state === "error"),
    onClick: nav.openWorkspace,
    pageCount: pages.data?.length,
    coverUrl: bookLabel ? getBookCoverUrl(bookLabel) : undefined,
  };
  const present = (item: DockItem) =>
    item.slug === activeSlug ||
    (PRESENT_STATES.has(item.state) && !isHiddenByJourney(item.slug));
  const shownPlugins = featuresMode ? plugins.filter(present) : plugins;
  const available = featuresMode ? plugins.filter((item) => !present(item)) : [];
  const dockLayout = useVariant("docklayout");
  const dockPin = useVariant("dockpin") === "on";
  const flow = useContentFlow(bookLabel ?? "");
  const flowCopy = useFlowCopy();
  const toReview = useStagesToReview(bookLabel ?? "");
  // Quizzes, Glossary and Contents made before the last edit: their own screen says it under the page (develop's sidebar marks them too).
  const attention = [...(flow.outOfDate ? ["translate"] : []), ...toReview, ...sourceUpdateStages.filter((stage) => stage !== "storyboard")];
  const { next, skip } = useNextSuggestion(bookLabel ?? "");
  const flowNotices: Partial<Record<string, string>> = flow.unfinished.length > 0
    ? { translate: flowCopy.waitFor(flow.unfinished), speech: flowCopy.waitFor(flow.unfinished) }
    : flow.outOfDate
      ? { translate: flowCopy.outOfDate(flow.outOfDate) }
      : {};
  // Develop's warning beside Extract, on every screen.
  const notices = pages.data?.some((page) => page.extractionWarning)
    ? { ...flowNotices, extract: t`Some pages have no embedded text layer — text was recovered from the page image. Prefer a text-based PDF.` }
    : flowNotices;
  const addAndOpen = (slug: string) => {
    markJustAdded(slug);
    onOpenPlugin(slug);
  };
  const everything = [...foundations, ...shownPlugins];
  const tabGroups = DOCK_GROUP_ORDER.map((key) => ({ key, items: everything.filter((item) => item.group === key) }));

  return (
    <div
      inert={minimized}
      aria-hidden={minimized}
      data-pipeline-dock={minimized ? "hidden" : "shown"}
      style={{ viewTransitionName: "step-dock" }}
      className={cn(
        "fixed bottom-(--dock-bottom) left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-2 transition-[translate,opacity] duration-300 ease-out motion-reduce:transition-none [html[data-previewing]_&]:pointer-events-none [html[data-previewing]_&]:translate-y-[calc(100%+1.5rem)] [html[data-previewing]_&]:opacity-0",
        minimized ? "pointer-events-none translate-y-[calc(100%+1.5rem)] opacity-0" : "translate-y-0 opacity-100",
      )}
    >
      {/* The dock is centred on the window on every screen, the not-run screens included. */}
      {/* F30: the hint never floats over the canvas; it is read with the dock (locked icons say what they need on hover/focus). */}
      {hint && <span className="sr-only">{hint}</span>}
      <DockLeading
        layout={dockLayout}
        pinned={dockPin}
        next={next}
        notices={notices}
        attention={attention}
        onSkipNext={skip}
        book={bookLabel ?? ""}
        groups={tabGroups}
        available={available}
        activeSlug={activeSlug}
        storyboard={storyboard}
        onOpen={onOpenPlugin}
        onAdd={featuresMode ? addAndOpen : undefined}
        onMinimize={onMinimize}
      />
    </div>
  );
}
