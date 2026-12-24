import { useEffect, useId } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { PanelRightClose, PanelRightOpen, Sparkles, UserRound } from "lucide-react"
import { focusPanelToggle, panelSlides, useRightPanelOpen } from "@/components/app/screens/pipeline/shared/panelFit"
import { useVariant } from "@/components/app/lab/variants"
import { cn } from "@/lib/utils"
import { useCanvasEditing } from "@/components/app/screens/pipeline/canvas/editing/CanvasEditing"
import { StyleSidePanel } from "@/components/app/screens/pipeline/canvas/editing/StyleSidePanel"
import { SegmentedTabs, tabPanelProps, type SegmentedTab } from "@/components/app/screens/pipeline/shared/SegmentedTabs"
import { RIGHT_PANEL_WIDTH_CLASS } from "@/components/app/screens/pipeline/shared/panelLayout"
import { setRightPanelTab, useRightPanelTab, type RightTab } from "@/components/app/screens/pipeline/shared/rightPanelTab"
import type { Viewport } from "@/components/app/screens/pipeline/shared/types"
import { AiEditPanel, aiPanelAvailable, type AiEditPanelProps } from "./AiEditPanel"
import { HumanEmpty } from "./HumanEmpty"
import { usePageComments } from "@/components/app/screens/pipeline/canvas/comments/PageComments"
import { ActivityPanel } from "./activity/ActivityPanel"
import { CommentsPanel } from "./comments/CommentsPanel"
import { SectionPanel } from "./SectionPanel"
import { useActivitySession } from "@/components/app/screens/pipeline/canvas/activity/ActivitySession"

export interface RightPanelProps {
  label: string
  viewport: Viewport
  editingEnabled: boolean
  ai: AiEditPanelProps
  /** Put away while the canvas compares with the PDF. The user's own open / closed choice is kept. */
  hidden?: boolean
  /** The page on the canvas, for its comments; null on a quiz. */
  pageName?: string | null
}

function useRightPanelContent(context: AiEditPanelProps["context"], comments: boolean) {
  const { t } = useLingui()
  const aiVariant = useVariant("ai")
  const ai = aiPanelAvailable(aiVariant, context)
  const name = comments ? (ai ? t`Agent, Human and Comments panel` : t`Human and Comments panel`) : ai ? t`Agent and Human panel` : t`Human panel`
  return {
    ai,
    regionLabel: comments ? (ai ? t`Agent, Human and Comments` : t`Human and Comments`) : ai ? t`Agent and Human` : t`Human`,
    hideLabel: t`Hide the ${name}`,
    showLabel: t`Show the ${name}`,
  }
}

export function RightPanel({ label, viewport, editingEnabled, ai, hidden = false, pageName = null }: RightPanelProps) {
  const { t } = useLingui()
  const [storedOpen, setOpen] = useRightPanelOpen()
  const open = storedOpen && !hidden
  const aiVariant = useVariant("ai")
  const comments = usePageComments()
  const shared = !!comments?.published
  const content = useRightPanelContent(ai.context, shared)
  const { selection } = useCanvasEditing()
  const activityOpen = !!useActivitySession()?.open
  const [tab, setTab] = useRightPanelTab()
  const idBase = useId()

  useEffect(() => () => setRightPanelTab("ai"), [])

  const waiting = comments?.total ?? 0
  const waitingLabel = waiting > 99 ? "99+" : waiting
  // Three have no room for icons.
  const tabs: SegmentedTab<RightTab>[] = [
    ...(content.ai ? [{ value: "ai" as const, label: <>{!shared && <Sparkles className="size-3.5" />}<Trans>Agent</Trans></> }] : []),
    { value: "edit", label: <>{!shared && <UserRound className="size-3.5" />}<Trans>Human</Trans></> },
    ...(shared
      ? [{
          value: "comments" as const,
          ariaLabel: waiting > 0 ? t`Comments, ${waiting} waiting on you` : undefined,
          label: <><span className="truncate"><Trans>Comments</Trans></span>{waiting > 0 && <span aria-hidden className="text-[11px] tabular-nums">{waitingLabel}</span>}</>,
        }]
      : []),
  ]
  const both = tabs.length > 1
  const active: RightTab = tabs.some((item) => item.value === tab) ? tab : tabs[0].value
  const bodyClassName = "min-h-0 flex-1 flex-col animate-in fade-in duration-150 motion-reduce:animate-none"

  return (
    <>
      <aside
        data-chrome="ai"
        aria-label={content.regionLabel}
        inert={!open}
        aria-hidden={!open}
        data-ai-panel={open && content.ai && aiVariant !== "mock" ? "open" : undefined}
        className={cn(
          "shrink-0 overflow-hidden",
          panelSlides() && "transition-[width,opacity] duration-300 ease-out motion-reduce:transition-none",
          open ? cn(RIGHT_PANEL_WIDTH_CLASS, "opacity-100") : "w-0 opacity-0",
        )}
      >
        <div className={cn("flex h-full flex-col border-l bg-card", panelSlides() && "transition-[width] duration-300 ease-out motion-reduce:transition-none", RIGHT_PANEL_WIDTH_CLASS)}>
          <div data-chrome="aihead" className="flex h-11 shrink-0 items-center gap-1.5 px-2.5">
            <button
              type="button"
              data-panel-toggle="ai-hide"
              onClick={() => {
                setOpen(false)
                focusPanelToggle("ai-show")
              }}
              title={content.hideLabel}
              aria-label={content.hideLabel}
              className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
            >
              <PanelRightClose className="size-3.5" />
            </button>
            {both ? (
              <SegmentedTabs
                idBase={idBase}
                label={t`Right panel`}
                value={active}
                onChange={setTab}
                tabs={tabs}
              />
            ) : (
              <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold">
                <Trans>Human</Trans>
              </h2>
            )}
          </div>

          <div {...(both ? tabPanelProps(idBase, "edit") : {})} className={cn(bodyClassName, active === "edit" ? "flex" : "hidden")}>
            {!selection && !activityOpen && <SectionPanel label={label} fallback={<HumanEmpty />} />}
            <ActivityPanel label={label} />
            <div
              className={cn(
                "flex min-h-0 flex-1 [&>*]:w-full [&>*>div]:w-full [&>*>div]:border-l-0 [&>*>div]:bg-transparent",
                !selection && "hidden",
              )}
            >
              <StyleSidePanel label={label} viewport={viewport} open={editingEnabled} as="div" />
            </div>
          </div>

          {content.ai && (
            <div {...(both ? tabPanelProps(idBase, "ai") : {})} className={cn(bodyClassName, active === "ai" ? "flex" : "hidden")}>
              <AiEditPanel {...ai} embedded header="none" selectedSectionIndex={selection?.sectionIndex ?? null} />
            </div>
          )}

          {shared && active === "comments" && (
            <div {...tabPanelProps(idBase, "comments")} className={cn(bodyClassName, "flex")}>
              <CommentsPanel pageName={pageName} />
            </div>
          )}
        </div>
      </aside>

      <button
        type="button"
        data-panel-toggle="ai-show"
        onClick={() => {
          setOpen(true)
          focusPanelToggle("ai-hide")
        }}
        inert={open || hidden}
        aria-hidden={open || hidden}
        title={content.showLabel}
        aria-label={content.showLabel}
        style={{ viewTransitionName: "step-ai-toggle" }}
        className={cn(
          "absolute top-6 right-6 z-20 grid size-8 place-items-center rounded-lg border bg-card/85 text-muted-foreground shadow-sm backdrop-blur-sm",
          "transition-[opacity,scale,background-color,color] ease-out hover:bg-muted hover:text-foreground motion-reduce:transition-none",
          open || hidden ? "pointer-events-none scale-90 opacity-0 duration-100" : "scale-100 opacity-100 delay-150 duration-200",
        )}
      >
        <PanelRightOpen className="size-3.5" />
      </button>
    </>
  )
}
