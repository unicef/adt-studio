import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { PluginRailEmpty } from "@/components/app/screens/pipeline/plugins/PluginRailEmpty"
import { cn } from "@/lib/utils"
import { StepShell } from "../StepShell"
import type { StepProps } from "../types"
import { ResultsFrame } from "../results/ResultsFrame"
import { SaveStatusProvider } from "../results/SaveTick"
import type { ResultsSearch } from "../results/ResultsHeader"
import type { ActionMenuEntry } from "@/components/ui/action-menu"
import type { FilterChipsProps } from "./FilterChips"
import { PageByPageHeader } from "./PageByPageHeader"
import { PageList, type PageLegendLabels, type PageListEntry } from "./PageList"
import { useScrollSpy } from "./useScrollSpy"
import { LIST_COLUMNS, useRoomy } from "./useRoomy"

// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const FULL_BODY = "px-0 [&>div]:h-full [&>div]:w-full"

export interface PageByPageDef<T extends string = string> {
  title: ReactNode
  /** One count ("36 pictures"); undefined while loading. */
  count?: ReactNode
  help: { title: ReactNode; body: ReactNode }
  search?: ResultsSearch
  searchWidth?: number
  /** Right after the count (Languages' target language, Read aloud's voice language). */
  picker?: ReactNode
  /** The filter chips (no "All", none with a 0 count, at most one active). */
  chips?: FilterChipsProps<T>
  /** The step's extra buttons, before its rerun ("Translate 4 missing", "Upload videos"). */
  actions?: ReactNode
  /** The rerun button; the running meter takes its slot while the step runs. */
  rerun?: ReactNode
  /** After the rerun: the book-level version picker. */
  after?: ReactNode
  /** ⋯ items before "How it works". */
  menu?: ActionMenuEntry[]
  /** The notice row (`ResultsStatusRow look="notice"`): renders only after a failed run, without AI access or on an old version. */
  notice?: ReactNode
  /** Page list rows (null while loading). Their keys are the groups' `data-page-anchor`s. */
  entries: readonly PageListEntry[] | null
  listCount?: ReactNode
  /** What the list's status marks mean (the legend shows only the marks in use). */
  listLegendLabels?: PageLegendLabels
  listLabel: string
  /** The list's heading ("Pages" when left out). */
  listTitle?: ReactNode
  /** The page groups (or a skeleton, or "no matches"). */
  children: ReactNode
  /** Shown in place of the groups (Image descriptions' zoom view); the groups keep their scroll spot. */
  overlay?: ReactNode
  /** While the overlay shows: the page it is on (marked in the list instead of the scroll spy's). */
  overlayPage?: string | null
  /** While the overlay shows: a click in the page list (closes the overlay first). */
  onOverlayGo?: (key: string) => void
  /** Dialogs and other portals of the step. */
  extra?: ReactNode
}

export interface PageByPageApi {
  /** Scroll to a page group (the page list's click). */
  go: (key: string, options?: { instant?: boolean }) => void
}

/**
 * The page-by-page results screen (results figma §1, round 9): one header row, a notice row only while a run
 * goes or after it failed, then the
 * page list (scroll spy) beside one scrolling column of page groups. The frame rows are fixed from the
 * first frame; only the column scrolls. An overlay (the zoom view) sits over the column without
 * unmounting it, so going back lands on the same scroll spot.
 */
export function PageByPageScreen<T extends string>({
  stepProps,
  def,
  apiRef,
}: {
  stepProps: StepProps
  def: PageByPageDef<T>
  apiRef?: RefObject<PageByPageApi | null>
}) {
  const { plugin, pages, frame } = stepProps
  const scroller = useRef<HTMLDivElement>(null)
  const keys = useMemo(() => (def.entries ?? []).map((entry) => entry.key), [def.entries])
  const spy = useScrollSpy(scroller, keys)
  const go = spy.go
  useLayoutEffect(() => {
    if (apiRef) apiRef.current = { go }
  }, [apiRef, go])
  const zoomed = !!def.overlay
  const onOverlayGo = def.onOverlayGo
  const onGo = useCallback((key: string) => (zoomed && onOverlayGo ? onOverlayGo(key) : go(key)), [go, zoomed, onOverlayGo])
  const active = zoomed && def.overlayPage ? def.overlayPage : spy.active
  const roomy = useRoomy()
  // The person's fold choice wins until the window crosses the width again.
  const [foldChoice, setFoldChoice] = useState<{ folded: boolean; roomy: boolean } | null>(null)
  const folded = foldChoice && foldChoice.roomy === roomy ? foldChoice.folded : !roomy
  const onFold = useCallback((next: boolean) => setFoldChoice({ folded: next, roomy }), [roomy])

  const header = (
    <PageByPageHeader
      slug={plugin.slug}
      title={def.title}
      count={def.count}
      picker={def.picker}
      chips={def.chips}
      help={def.help}
      search={def.search}
      searchWidth={def.searchWidth}
      actions={def.actions}
      rerun={def.rerun}
      after={def.after}
      menu={def.menu}
    />
  )
  return (
    <StepShell
      {...stepProps}
      chips={[]}
      railEmpty
      bodyViewportClassName={FULL_BODY}
      rail={<PluginRailEmpty hex={plugin.hex} title={getStageLabelI18n(plugin.slug)} pageCount={pages.length} sectionCount={frame.sectionCount} />}
    >
      <SaveStatusProvider>
        <ResultsFrame oneRow hex={plugin.hex} header={header} status={def.notice}>
          <div
            className={cn("grid h-full min-h-0 gap-6 pt-2 pb-3.5", LIST_COLUMNS[folded ? "folded" : "open"])}
            style={{ "--pbp-surface": "var(--chrome-center-bg, var(--background))" } as CSSProperties}
          >
            <div className="min-h-0">
              <PageList entries={def.entries} active={active} onGo={onGo} count={def.listCount} legendLabels={def.listLegendLabels} ariaLabel={def.listLabel} title={def.listTitle} folded={folded} onFold={onFold} />
            </div>
            <div className="relative min-h-0 min-w-0">
              <div
                ref={scroller}
                data-pbp-scroller=""
                inert={zoomed}
                className={cn("@container/pbp absolute inset-0 overflow-y-auto overscroll-contain pr-1 [scrollbar-width:thin]", zoomed && "invisible")}
              >
                <div className="pb-[40vh]">{def.children}</div>
              </div>
              {zoomed && <div className="absolute inset-0">{def.overlay}</div>}
            </div>
          </div>
        </ResultsFrame>
        {def.extra}
      </SaveStatusProvider>
    </StepShell>
  )
}
