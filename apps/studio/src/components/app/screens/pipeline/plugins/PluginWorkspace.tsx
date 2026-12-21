import { useRef } from "react"
import { pageNumbersOf } from "../steps/shared/list/pageJump"
import { useLingui } from "@lingui/react/macro"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { cn } from "@/lib/utils"
import { RailShell } from "@/components/app/screens/pipeline/rail/RailShell"
import { panelSlides } from "@/components/app/screens/pipeline/shared/panelFit"
import type { DockEntry } from "@/components/app/screens/pipeline/shared/plugins"
import { ScrollArea } from "@/components/ui/scroll-area"
import { useChromeRoot } from "@/components/app/lab/chrome"
import { usePanelFit } from "@/components/app/screens/pipeline/shared/panelFit"
import { TopBar } from "@/components/app/screens/pipeline/chrome/PipelineChrome"
import { usePageParam } from "@/components/app/screens/pipeline/steps/shared/usePageParam"
import { usePipelineState } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { STEP_CARD, hasPickedChrome } from "@/components/app/screens/pipeline/steps/shared/stepCard"

export interface PluginWorkspaceProps {
  label: string
  plugin: DockEntry
  headerExtra?: React.ReactNode
  rail: React.ReactNode
  railEmpty?: boolean
  children: React.ReactNode
  onBack: () => void
  onOpenSettings?: () => void
  bodyViewportClassName?: string
}

export function PluginWorkspace({
  label,
  plugin,
  headerExtra,
  rail,
  railEmpty,
  children,
  onBack,
  onOpenSettings,
  bodyViewportClassName,
}: PluginWorkspaceProps) {
  const { t } = useLingui()
  const name = getStageLabelI18n(plugin.slug)

  const chrome = useChromeRoot(plugin.hex)
  // Picked chrome (white frame, grey panel, content card): stages get it as they are built.
  const card = hasPickedChrome(plugin.slug)
  const rowRef = useRef<HTMLDivElement>(null)
  usePanelFit(rowRef)
  const { pageParam, closeDetail } = usePageParam(label, plugin.slug)
  const { pages } = usePipelineState(label)
  const detailPage = pageParam ? pages.find((page) => page.pageId === pageParam) : undefined
  const pageWords = (page: { pageId: string; pageNumber: number }) => {
    const numbers = pageNumbersOf(page)
    const first = numbers[0]
    const last = numbers[numbers.length - 1]
    return numbers.length > 1 ? t`Pages ${first}–${last}` : t`Page ${page.pageNumber}`
  }

  const topChrome = (
    <TopBar
      tone={{ hex: plugin.hex, stage: true }}
      location={{
        icon: plugin.icon,
        hex: plugin.hex,
        area: name,
        onArea: closeDetail,
        // A spread reads "Pages 4–5", as the page's own title does (SF16).
        item: detailPage ? pageWords(detailPage) : undefined,
        version: headerExtra,
      }}
      settings={onOpenSettings ? { label: t`${name} settings`, onOpen: onOpenSettings } : undefined}
    />
  )

  return (
    <div {...chrome} data-step-card={card || undefined} className="flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
      {topChrome}

      <div ref={rowRef} data-chrome="row" className="relative flex min-h-0 flex-1 ">
        {/* The rail draws its own chrome; nothing to list = no rail (no fold, no width jump). */}
        {!railEmpty && <RailShell hex={plugin.hex}>{rail}</RailShell>}

        <main id="pipeline-canvas" tabIndex={-1} aria-label={name} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none">
          <div data-chrome="center" className="flex min-h-0 flex-1 flex-col" style={{ viewTransitionName: "step-center" }}>
          <ScrollArea
            horizontal
            data-step-card={card ? "" : undefined}
            className={cn("min-h-0 min-w-0 flex-1", card && STEP_CARD)}
            viewportClassName={cn(
              "flex px-6 [&>div]:mx-auto",
              // F27 / R14 (round 2): the padding slides only after a user toggles the rail; a view switch
              // (results → live landing, loader → landing) takes its padding at once, so nothing reflows.
              panelSlides() && "transition-[padding] duration-300 ease-out motion-reduce:transition-none",
              bodyViewportClassName,
            )}
          >
            {children}
          </ScrollArea>
          </div>
        </main>
      </div>

    </div>
  )
}
